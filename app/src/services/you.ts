/**
 * Settings › You (P01): the look prefs on `ui.prefs` (applied to <html> by PrefsSync), the names,
 * the voice library, quiet hours (Core's modes) and the background-news choice. Each change goes
 * to Core and shows Core's answer; a refusal shows Core's own words.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { z } from "zod";
import type { modeRulesSet } from "../protocol/contractA/methods/you";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { unMojibake } from "./mojibake";
import { coreWords } from "./onboarding";
import { useServices } from "./services";

type Obj = Record<string, unknown>;

export type Theme = "dark" | "light" | "system";
export type Detail = "simple" | "detailed";
export type Motion = "full" | "reduced";
export interface LookPatch {
  theme?: Theme;
  detail?: Detail;
  motion?: Motion;
}

export function usePrefs() {
  return useCoreQuery(qk.prefs(), (l) => l.call("ui.prefs.get", {})).data;
}

/** A look change: shown at once, sent to Core, rolled back with Core's words if it says no. */
export function useSetLook(): {
  set: (patch: LookPatch) => void;
  error: string | undefined;
} {
  const { link } = useServices();
  const client = useQueryClient();
  const [error, setError] = useState<string | undefined>(undefined);
  const m = useMutation({
    mutationFn: (patch: LookPatch) => {
      if (!link) return Promise.reject(new Error("no link"));
      return link.call("ui.prefs.set", { ...patch });
    },
    onMutate: async (patch) => {
      setError(undefined);
      await client.cancelQueries({ queryKey: qk.prefs() });
      const before = client.getQueryData<Obj>(qk.prefs());
      client.setQueryData<Obj>(qk.prefs(), (p) => ({ ...p, ...patch }));
      return { before };
    },
    onError: (e, _patch, ctx) => {
      client.setQueryData(qk.prefs(), ctx?.before);
      setError(coreWords(e));
    },
    onSuccess: (r) => {
      client.setQueryData(qk.prefs(), r);
    },
  });
  const { mutate } = m;
  return {
    set: useCallback(
      (patch: LookPatch) => {
        mutate(patch);
      },
      [mutate],
    ),
    error,
  };
}

/** One plain `settings.set` patch (no security keys: those go through useSecurityToggle). */
export function useSaveSetting(): (patch: Obj) => Promise<void> {
  const { link } = useServices();
  const client = useQueryClient();
  return useCallback(
    async (patch: Obj) => {
      if (!link) throw new Error("no link");
      await link.call("settings.set", { patch });
      await client.invalidateQueries({ queryKey: qk.coreSettings() });
    },
    [link, client],
  );
}

// ── voices ────────────────────────────────────────────────────────────────

export interface VoiceRow {
  id: string;
  label: string;
  custom: boolean;
}

interface VoiceData {
  voices: VoiceRow[];
  defaultId: string | undefined;
}

type VoicesResult = {
  voices?: {
    id: string;
    label?: string | undefined;
    custom?: boolean | undefined;
    is_default?: boolean | undefined;
  }[];
  default?: string | undefined;
};

function toData(r: VoicesResult, keepDefault?: string): VoiceData {
  const list = r.voices ?? [];
  const rows = list.map((v) => ({
    id: v.id,
    label: unMojibake(v.label ?? v.id),
    custom: v.custom === true,
  }));
  const flagged = list.find((v) => v.is_default === true)?.id;
  return {
    voices: [...rows.filter((v) => v.custom), ...rows.filter((v) => !v.custom)],
    defaultId: r.default ?? keepDefault ?? flagged,
  };
}

export function useVoices(): VoiceData | undefined {
  const data = useCoreQuery(qk.voices(), (l) =>
    l.call("voice.list_voices", {}),
  ).data;
  return data ? toData(data) : undefined;
}

/** Core cannot speak yet: no voice key, or no local voice. */
export const VOICE_OFF: ReadonlySet<string> = new Set([
  "no_voice_key",
  "voice_unavailable",
]);

export function useVoiceActions() {
  const { link } = useServices();
  const client = useQueryClient();
  const put = useCallback(
    (r: VoicesResult) => {
      const before = client.getQueryData<VoicesResult>(qk.voices());
      client.setQueryData<VoicesResult>(qk.voices(), {
        voices: r.voices ?? before?.voices ?? [],
        default: r.default ?? before?.default,
      });
    },
    [client],
  );
  const need = useCallback(() => {
    if (!link) throw new Error("no link");
    return link;
  }, [link]);
  return {
    setDefault: async (voice: string) => {
      const before = client.getQueryData<VoicesResult>(qk.voices());
      client.setQueryData<VoicesResult>(qk.voices(), {
        ...before,
        default: voice,
      });
      try {
        put(await need().call("voice.set_default", { voice }));
      } catch (e) {
        client.setQueryData(qk.voices(), before);
        throw e;
      }
    },
    /** Plays Core's sample of the voice. */
    preview: async (voice: string) => {
      const r = await need().call("voice.preview_clone", { voice });
      await new Audio(
        `data:${r.mime ?? "audio/wav"};base64,${r.audio_b64}`,
      ).play();
    },
    rename: async (id: string, name: string) => {
      put(await need().call("voice.rename_clone", { id, name }));
    },
    remove: async (id: string) => {
      put(await need().call("voice.delete_clone", { id }));
    },
    create: async (name: string, file: { b64: string; format: string }) => {
      put(
        await need().call("voice.create_clone", {
          name,
          audio_b64: file.b64,
          format: file.format,
          source: "upload",
          clean: false,
        }),
      );
    },
  };
}

/** A picked audio file as base64 and its format (the file's extension). */
export function readAudio(
  file: File,
): Promise<{ b64: string; format: string }> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const url = typeof r.result === "string" ? r.result : "";
      const dot = file.name.lastIndexOf(".");
      resolve({
        b64: url.slice(url.indexOf(",") + 1),
        format: dot >= 0 ? file.name.slice(dot + 1).toLowerCase() : "wav",
      });
    };
    r.onerror = () => {
      reject(r.error ?? new Error("read failed"));
    };
    r.readAsDataURL(file);
  });
}

// ── quiet hours (modes) ──────────────────────────────────────────────────

export function useModes() {
  return useCoreQuery(qk.modeList(), (l) => l.call("mode.list", {})).data;
}

export type NewRule = z.input<(typeof modeRulesSet)["params"]>["rule"];
export type ReachLevel = "low" | "normal" | "high" | "critical";

/** "Deep work" → "deep_work": Core's name for a mode the user labels. */
export const modeName = (label: string): string =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

export function useModeActions() {
  const { link } = useServices();
  const client = useQueryClient();
  const need = useCallback(() => {
    if (!link) throw new Error("no link");
    return link;
  }, [link]);
  const refresh = () => client.invalidateQueries({ queryKey: qk.mode() });
  return {
    /** Normal clears the override; another mode is set for an hour or until changed. */
    switchTo: async (mode: string, hour: boolean) => {
      const r =
        mode === "normal"
          ? await need().call("mode.clear_override", {})
          : await need().call(
              "mode.set_override",
              hour ? { mode, minutes: 60 } : { mode },
            );
      client.setQueryData(qk.mode(), r);
    },
    addRule: async (rule: NewRule) => {
      await need().call("mode.rules.set", { rule });
      await refresh();
    },
    removeRule: async (id: string) => {
      await need().call("mode.rules.remove", { id });
      await refresh();
    },
    define: async (label: string, allow: ReachLevel) => {
      await need().call("mode.define", {
        mode: { name: modeName(label), label: label.trim(), allow_from: allow },
      });
      await refresh();
    },
  };
}

const hhmm = (min: number): string =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** A rule in plain words: "Sleep · Mon–Fri · 22:00–07:00", "Focus · when your phone says driving". */
export function ruleWords(
  rule: {
    kind?: string | undefined;
    days: number[];
    start_min?: number | undefined;
    end_min?: number | undefined;
    signal?: string | undefined;
  },
  label: string,
  copy: {
    days: readonly string[];
    everyDay: string;
    weekdays: string;
    weekends: string;
    phoneSays: (s: string) => string;
  },
): string {
  if (rule.kind === "signal")
    return `${label} · ${copy.phoneSays(rule.signal ?? "")}`;
  const d = [...new Set(rule.days)].sort((a, b) => a - b);
  let days: string;
  if (d.length === 0 || d.length === 7) days = copy.everyDay;
  else if (d.join() === "1,2,3,4,5") days = copy.weekdays;
  else if (d.join() === "6,7") days = copy.weekends;
  else days = d.map((x) => copy.days[x - 1] ?? "").join(", ");
  const parts = [label, days];
  if ((rule.start_min ?? -1) >= 0 && (rule.end_min ?? -1) >= 0)
    parts.push(`${hhmm(rule.start_min ?? 0)}–${hhmm(rule.end_min ?? 0)}`);
  return parts.join(" · ");
}

// ── this device ──────────────────────────────────────────────────────────

const NOTIFY_KEY = "cindro.notify.desktop";

/** This computer's own notifications switch (N01/N02 show the toasts): on unless turned off here. */
export function useDesktopNotify(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(
    () => localStorage.getItem(NOTIFY_KEY) !== "off",
  );
  return [
    on,
    useCallback((next: boolean) => {
      localStorage.setItem(NOTIFY_KEY, next ? "on" : "off");
      setOn(next);
    }, []),
  ];
}
