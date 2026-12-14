/**
 * Settings › You (P01): the look prefs on `ui.prefs` (applied to <html> by PrefsSync), the names,
 * the voice library, quiet hours (Core's modes) and the background-news choice. Each change goes
 * to Core and shows Core's answer; a refusal shows Core's own words.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { z } from "zod";
import type { modeRulesSet } from "../protocol/contractA/methods/you";
import { you as t } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { unMojibake } from "./mojibake";
import { coreWords } from "./onboarding";
import { prefsPatchHandlers } from "./prefsPatch";
import { useServices } from "./services";

type Obj = Record<string, unknown>;

/**
 * Core's refusals in plain words (DESIGN §9, P01 review minor 21): the codes Core answers in
 * developer words are mapped; anything else is Core's own sentence.
 */
export function youWords(e: unknown): string {
  if (e instanceof Error && e.message === "no link") return t.offline;
  if (e instanceof CoreError) {
    const w = t.codes[e.code];
    if (w) return w;
  }
  return coreWords(e);
}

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
  const handlers = prefsPatchHandlers<LookPatch>(client, (patch) => ({ ...patch }));
  const m = useMutation({
    ...handlers,
    mutationFn: (patch: LookPatch) => {
      if (!link) return Promise.reject(new Error("no link"));
      return link.call("ui.prefs.set", { ...patch });
    },
    onMutate: (patch) => {
      setError(undefined);
      return handlers.onMutate(patch);
    },
    onError: (e, patch, ctx) => {
      handlers.onError(e, patch, ctx);
      setError(youWords(e));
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

export interface VoiceData {
  voices: VoiceRow[];
  defaultId: string | undefined;
}

type VoiceEntry = {
  id: string;
  label?: string | undefined;
  custom?: boolean | undefined;
  is_default?: boolean | undefined;
};

export type VoicesResult = {
  voices?: VoiceEntry[];
  default?: string | undefined;
};

/** Your own voices first, then the stock ones; the chosen one is Core's default when it is listed, else the flagged one. */
export function toVoiceData(r: VoicesResult): VoiceData {
  const list = r.voices ?? [];
  const rows = list.map((v) => {
    const custom = v.custom === true;
    const label = v.label ?? v.id;
    // Only Core's stock labels arrive garbled (fromLatin1); your own names are as you typed them.
    return { id: v.id, label: custom ? label : unMojibake(label), custom };
  });
  const flagged = list.find((v) => v.is_default === true)?.id;
  const listed = r.default !== undefined && list.some((v) => v.id === r.default);
  return {
    voices: [...rows.filter((v) => v.custom), ...rows.filter((v) => !v.custom)],
    defaultId: listed ? r.default : (flagged ?? r.default),
  };
}

/**
 * Core's voice-changing calls answer with your library only (`voices` holds just your own voices,
 * and a rename has no `default`). The stock voices come only from `voice.list_voices`, so they are
 * kept from what was shown; your own are replaced by Core's answer.
 */
export function mergeVoices(before: VoicesResult | undefined, answer: VoicesResult): VoicesResult {
  if (!before) return answer;
  const stock = (before.voices ?? []).filter((v) => v.custom !== true);
  const mine = answer.voices ?? (before.voices ?? []).filter((v) => v.custom === true);
  const flagged = mine.find((v) => v.is_default === true)?.id;
  return {
    voices: [...mine, ...stock],
    default: answer.default ?? flagged ?? before.default,
  };
}

/** A voice name as Core slugs it (VoiceLibrary::slug); "" when it has no letter or digit. */
export function voiceSlug(name: string): string {
  let out = "";
  for (const ch of name) {
    if (/[\p{L}\p{N}]/u.test(ch)) out += ch.toLowerCase();
    else if (ch === "-" || ch === "_") out += ch;
    else if (/\s/u.test(ch) || ch === "/" || ch === ".") out += "_";
  }
  return out.replace(/_{2,}/g, "_").replace(/^_+|_+$/g, "");
}

/** The id Core gives a voice of this name; undefined for a name Core can't use. */
export function voiceIdFor(name: string): string | undefined {
  const slug = voiceSlug(name);
  if (!/[\p{L}\p{N}]/u.test(slug)) return undefined;
  return slug === "jarvice" ? "jarvice" : `clone:${slug}`;
}

export function useVoices(): VoiceData | undefined {
  const data = useCoreQuery(qk.voices(), (l) =>
    l.call("voice.list_voices", {}),
  ).data;
  return data ? toVoiceData(data) : undefined;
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
      client.setQueryData<VoicesResult>(qk.voices(), (before) => mergeVoices(before, r));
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
        `data:${r.mime || "audio/wav"};base64,${r.audio_b64}`,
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

/**
 * A picked file's format for Core: the type's tail first ("audio/mpeg" → "mpeg", which Core reads
 * as mp3), then the extension, else "" so Core transcodes it.
 */
export function audioFormat(file: { name: string; type: string }): string {
  const [kind, tail] = file.type.toLowerCase().split("/");
  if (kind === "audio" && tail) return tail;
  const dot = file.name.lastIndexOf(".");
  return dot > 0 ? file.name.slice(dot + 1).toLowerCase() : "";
}

/** A picked audio file as base64 and its format. */
export function readAudio(
  file: File,
): Promise<{ b64: string; format: string }> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const url = typeof r.result === "string" ? r.result : "";
      resolve({
        b64: url.slice(url.indexOf(",") + 1),
        format: audioFormat(file),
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
    .replace(/[^\p{L}\p{N}]+/gu, "_")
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

/** "22:00": the 24-hour clock, used when no locale clock is given. */
export const hhmm = (min: number): string =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

export interface RuleLike {
  kind?: string | undefined;
  days: number[];
  start_min?: number | undefined;
  end_min?: number | undefined;
  signal?: string | undefined;
  calendar_match?: string | undefined;
  enabled?: boolean | undefined;
}

export interface RuleCopy {
  days: readonly string[];
  everyDay: string;
  weekdays: string;
  weekends: string;
  phoneSays: (s: string) => string;
  calendarSays: (s: string) => string;
  ruleOff: string;
}

/**
 * A rule's parts in plain words: ["Sleep", "Mon–Fri", "22:00–07:00"], ["Focus", "when your phone
 * says driving"]; a rule that is off ends with "off". `clock` formats a minute of the day.
 */
export function ruleParts(rule: RuleLike, label: string, copy: RuleCopy, clock: (min: number) => string = hhmm): string[] {
  const parts = [label];
  if (rule.kind === "signal") parts.push(copy.phoneSays(rule.signal ?? ""));
  else if (rule.kind === "calendar") parts.push(copy.calendarSays(rule.calendar_match ?? ""));
  else {
    const d = [...new Set(rule.days)].sort((a, b) => a - b);
    if (d.length === 0 || d.length === 7) parts.push(copy.everyDay);
    else if (d.join() === "1,2,3,4,5") parts.push(copy.weekdays);
    else if (d.join() === "6,7") parts.push(copy.weekends);
    else parts.push(d.map((x) => copy.days[x - 1] ?? "").join(", "));
    if ((rule.start_min ?? -1) >= 0 && (rule.end_min ?? -1) >= 0)
      parts.push(`${clock(rule.start_min ?? 0)}–${clock(rule.end_min ?? 0)}`);
  }
  if (rule.enabled === false) parts.push(copy.ruleOff);
  return parts;
}

/** A rule in plain words: "Sleep · Mon–Fri · 22:00–07:00", "Focus · when your phone says driving". */
export function ruleWords(rule: RuleLike, label: string, copy: RuleCopy, clock?: (min: number) => string): string {
  return ruleParts(rule, label, copy, clock).join(" · ");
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
