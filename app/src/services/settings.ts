/**
 * Settings in the Cindro sheet (S12): the tiles' live summaries, Ask Cindro instead, and the
 * computer toggle, which waits for your fingerprint (X5) through F08's `security` slice.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { settings as copy, ui } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import { qk } from "../query/keys";
import type { Sheet } from "../routes/search";
import type { Toggle3Value } from "../ui/Toggle3";
import { useBotRows } from "./bots";
import { useChatSession } from "./chat";
import { setDraft } from "./composer";
import { useCoreQuery } from "./coreQuery";
import { useOnboarding } from "./onboarding";
import { useAppData, useServices } from "./services";

const EXEC = "exec";

export function useCoreSettings() {
  return useCoreQuery(qk.coreSettings(), (l) => l.call("settings.get", {}));
}

function useCoreStatus() {
  return useCoreQuery(qk.coreStatus(), (l) => l.call("status.get", {}));
}

/** Which onboarding steps each tile covers (Core's v2 objectives). */
const TILE_STEPS: Partial<Record<Sheet, readonly string[]>> = {
  you: ["identity", "preferences", "routines", "goals", "team", "memory", "proactivity"],
  connected: ["connections", "devices"],
};

function openSteps(objectives: Readonly<Record<string, string>> | undefined, tile: Sheet): number | undefined {
  if (!objectives) return undefined;
  return (TILE_STEPS[tile] ?? []).filter((k) => objectives[k] === "open").length;
}

/** Each tile's summary from what Core said; undefined while it hasn't said. */
export function useTileSummaries(): Record<Sheet, string | undefined> {
  const name = useBotRows()?.find((r) => r.id === EXEC)?.name;
  const onboarding = useOnboarding();
  const core = useCoreSettings().data;
  const status = useCoreStatus().data;
  const objectives = onboarding?.objectives;
  const youOpen = openSteps(objectives, "you");
  const connectedOpen = openSteps(objectives, "connected");
  const you = [name, youOpen ? copy.toSetUp(youOpen) : undefined].filter(Boolean).join(" · ");
  let connected: string | undefined;
  if (connectedOpen !== undefined) connected = connectedOpen > 0 ? copy.toSetUp(connectedOpen) : copy.allConnected;
  let safety: string | undefined;
  if (core) safety = core.let_jarvis_use_computer === true ? copy.canUsePc : copy.cantUsePc;
  return {
    you: you || undefined,
    connected,
    safety,
    about: status ? copy.coreVersion(status.version) : undefined,
  };
}

export function useCoreVersion(): string | undefined {
  return useCoreStatus().data?.version;
}

/**
 * Closes the sheet and pre-fills Cindro's composer with "Help me with {what}: ", or with a whole
 * sentence when one is given ("Keep me quiet on weekdays after 10 pm.").
 */
export function useAskCindro(): (what: string, sentence?: string) => void {
  const navigate = useNavigate();
  const sid = useChatSession(EXEC, undefined);
  return useCallback(
    (what: string, sentence?: string) => {
      // Before the session is known, the words wait under the chat's early key (S11 adoptDraft).
      setDraft(sid ?? `bot:${EXEC}`, sentence ?? ui.askCindroPrefill(what));
      void navigate({ to: "/team/$botId", params: { botId: EXEC }, replace: true });
    },
    [navigate, sid],
  );
}

export type ComputerNote = { kind: "pin" } | { kind: "refused"; why: string } | { kind: "error"; why: string };

export interface ComputerToggle {
  /** Undefined until Core says. */
  value: Toggle3Value | undefined;
  note: ComputerNote | undefined;
  set: (on: boolean) => void;
}

/** The host security switches Core holds for an independent OK when they weaken security (X5). */
export type SecurityKey = "let_jarvis_use_computer" | "auth_lock_enabled";

/**
 * A security switch: a change Core holds waits for your fingerprint (F08's `security` slice) and
 * lands where you asked once Core applies it; a change Core applies at once lands at once.
 */
export function useSecurityToggle(key: SecurityKey): ComputerToggle {
  const { link, app } = useServices();
  const client = useQueryClient();
  const coreQ = useCoreSettings();
  const core = coreQ.data;
  const [ask, setAsk] = useState<{ id: string; want: boolean } | undefined>(undefined);
  const [error, setError] = useState<{ code: string; why: string } | undefined>(undefined);
  const wait = useAppData((st) => (ask ? st.security[ask.id] : undefined));

  // Once Core has applied a held change, read the setting again: after that read, the switch
  // follows what Core says (another client may have changed it since).
  const applied = wait?.state === "applied";
  useEffect(() => {
    if (applied) void client.invalidateQueries({ queryKey: qk.coreSettings() });
  }, [applied, client]);
  const readSince = applied && coreQ.dataUpdatedAt > (wait.settledAt ?? 0);

  let value: Toggle3Value | undefined;
  if (wait?.state === "awaiting") value = "pending";
  else if (applied && ask && !readSince) value = ask.want ? "on" : "off";
  else if (core) value = core[key] === true ? "on" : "off";

  let note: ComputerNote | undefined;
  if (error?.code === "independent_authorization_required") note = { kind: "pin" };
  else if (error) note = { kind: "error", why: error.why };
  else if (wait?.state === "failed") note = { kind: "refused", why: copy.refusedWhy[wait.error ?? ""] ?? wait.error ?? "" };

  const set = useCallback(
    (on: boolean) => {
      if (!link) return;
      setError(undefined);
      setAsk(undefined);
      const params = { patch: { [key]: on } };
      link.call("settings.set", params).then(
        (r) => {
          app.getState().applyResult("settings.set", params, r);
          const id = (r as Record<string, unknown>).needs_approval === true ? r.approval_id : undefined;
          if (id) setAsk({ id, want: on });
          else void client.invalidateQueries({ queryKey: qk.coreSettings() });
        },
        (e: unknown) => {
          setError(e instanceof CoreError ? { code: e.code, why: e.message || e.copy.what } : { code: "", why: String(e) });
        },
      );
    },
    [link, app, client, key],
  );
  return { value, note, set };
}

/** "Let Cindro use this computer": on needs an independent approval; off applies at once. */
export function useComputerToggle(): ComputerToggle {
  return useSecurityToggle("let_jarvis_use_computer");
}
