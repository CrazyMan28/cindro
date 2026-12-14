/**
 * Settings in the Cindro sheet (S12): the tiles' live summaries, Ask Cindro instead, and the
 * computer toggle, which waits for your fingerprint (X5) through F08's `security` slice.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { connected as connectedCopy, settings as copy, errors, ui } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import { qk } from "../query/keys";
import { sharedClock } from "../store/clock";
import type { AppState, AppStore, SecurityChange } from "../store/ingest";
import { type Sheet, type SetupPart, setupRow } from "../routes/search";
import type { Toggle3Value } from "../ui/Toggle3";
import { useBotRows } from "./bots";
import { useChatSession } from "./chat";
import { useConnectedNeeds } from "./connected";
import { askInDraft } from "./composer";
import { useCoreQuery } from "./coreQuery";
import { useOnboarding } from "./onboarding";
import { useAppData, useReadiness, useServices } from "./services";

const EXEC = "exec";

/** Core's settings. Read again whenever the sheet shows them: Core sends no `settings.changed`. */
export function useCoreSettings() {
  return useCoreQuery(qk.coreSettings(), (l) => l.call("settings.get", {}), { refetchOnMount: "always" });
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

/** A tile's summary: Core's words, and whether they need you or wait on you. */
export interface Summary {
  text: string;
  tone?: "needs" | "wait" | "off";
}

const OFFLINE: Summary = { text: copy.notConnected, tone: "off" };

/** Each tile's summary from what Core said; undefined while it hasn't said; "Not connected" offline. */
export function useTileSummaries(): Record<Sheet, Summary | undefined> {
  const name = useBotRows().rows?.find((r) => r.id === EXEC)?.name;
  const onboarding = useOnboarding();
  const computer = useComputerToggle().value;
  const version = useCoreVersion().version;
  const offline = useNoCore();
  const objectives = onboarding?.objectives;
  const youOpen = openSteps(objectives, "you");
  const connectedOpen = openSteps(objectives, "connected");
  const youText = [name, youOpen ? copy.toSetUp(youOpen) : undefined].filter(Boolean).join(" · ");
  const you: Summary | undefined = youText ? { text: youText, ...(youOpen ? { tone: "needs" as const } : {}) } : undefined;
  // P03: what needs you (an account to sign in again, a tool to OK) comes before "All connected".
  const needs = useConnectedNeeds();
  let connected: Summary | undefined;
  if (needs) connected = { text: connectedCopy.needYou(needs), tone: "needs" };
  else if (connectedOpen !== undefined) connected = connectedOpen > 0 ? { text: copy.toSetUp(connectedOpen), tone: "needs" } : { text: copy.allConnected };
  let safety: Summary | undefined;
  if (computer === "pending") safety = { text: copy.waitingOk, tone: "wait" };
  else if (computer) safety = { text: computer === "on" ? copy.canUsePc : copy.cantUsePc };
  const about: Summary | undefined = version ? { text: copy.coreVersion(version) } : undefined;
  // What Core said before the link went stays; what it never said reads "Not connected".
  return {
    you: you ?? (offline ? OFFLINE : undefined),
    connected: connected ?? (offline ? OFFLINE : undefined),
    safety: safety ?? (offline ? OFFLINE : undefined),
    about: about ?? (offline ? OFFLINE : undefined),
  };
}

/** Whether Core can't be reached: no link at all, or one that is down. */
export function useNoCore(): boolean {
  const readiness = useReadiness();
  return readiness === "none" || readiness === "offline";
}

/** Whether a row's onboarding step is still open (Core's objectives); undefined until Core says. */
export function useOpenObjectives(): ReadonlySet<string> | undefined {
  const objectives = useOnboarding()?.objectives;
  return useMemo(() => (objectives ? new Set(Object.keys(objectives).filter((k) => objectives[k] === "open")) : undefined), [objectives]);
}

export interface CoreVersion {
  version: string | undefined;
  /** Neither `status.get` nor `settings.get` gave one. */
  failed: boolean;
  retry: () => void;
}

/**
 * Core's version: `status.get`, or `settings.get` where that is refused (DeviceServer allows a
 * client or a phone only the second).
 */
export function useCoreVersion(): CoreVersion {
  const status = useCoreStatus();
  const settings = useCoreSettings();
  const version = status.data?.version ?? settings.data?.version;
  const { refetch: again } = status;
  const { refetch: againSettings } = settings;
  const retry = useCallback(() => {
    void again();
    void againSettings();
  }, [again, againSettings]);
  return { version, failed: !version && status.isError && (settings.isError || settings.isSuccess), retry };
}

/**
 * Closes the sheet and asks Cindro in its chat: the words go under anything already typed there
 * (on a new line), and the composer takes focus.
 */
export function useAskCindro(): (text: string) => void {
  const navigate = useNavigate();
  const sid = useChatSession(EXEC, undefined).sid;
  return useCallback(
    (text: string) => {
      // Before the session is known, the words wait under the chat's early key (S11 adoptDraft).
      askInDraft(sid, `bot:${EXEC}`, text);
      void navigate({ to: "/team/$botId", params: { botId: EXEC }, replace: true });
    },
    [navigate, sid],
  );
}

/** Asks Cindro about something ("Help me with {what}: "), for the P05 sections' fragment asks. */
export function useAskCindroAbout(): (what: string) => void {
  const ask = useAskCindro();
  return useCallback((what: string) => { ask(ui.askCindroPrefill(what)); }, [ask]);
}

/**
 * A Settings row that is set on Cindro's page (P02): its How it works part opens there, focused
 * (the panel's sheet on medium and compact).
 */
export function useOpenRow(): (to: SetupPart) => void {
  const navigate = useNavigate();
  return useCallback(
    (to: SetupPart) => {
      void navigate({ to: "/team/$botId", params: { botId: EXEC }, search: { panel: EXEC, row: setupRow(to) } });
    },
    [navigate],
  );
}

/** Closes the sheet and opens a place (BRIEF §3: bots are hired on Team). */
export function useOpenPlace(): (to: "/team") => void {
  const navigate = useNavigate();
  return useCallback((to: "/team") => { void navigate({ to, replace: true }); }, [navigate]);
}

/**
 * A note under a security switch: set a recovery PIN first (X5), how a held change ended (a no is
 * quiet, a run-out offers to ask again, only a real failure is red), or an error in plain words.
 */
export type ComputerNote =
  | { kind: "pin" }
  | { kind: "refused"; tone: RefusalTone; why: string }
  | { kind: "error"; why: string };
export type RefusalTone = "quiet" | "ran_out" | "failed";

export interface ComputerToggle {
  /** Undefined until Core says. */
  value: Toggle3Value | undefined;
  /** A change is on its way to Core: further presses wait for it. */
  busy: boolean;
  note: ComputerNote | undefined;
  /** What the last change asked for (the note says "didn't turn on" or "didn't turn off"). */
  want: boolean | undefined;
  set: (on: boolean) => void;
  /** Sends the last change again (after a run-out or an error). */
  again: () => void;
  /** Saves a first recovery PIN, sends the change again, and OKs it with that PIN (X5). */
  setPinAndSend: (pin: string) => void;
}

/** The host security switches Core holds for an independent OK when they weaken security (X5). */
export type SecurityKey = "let_jarvis_use_computer" | "auth_lock_enabled";

interface ToggleStore {
  /** Switches with a change on its way to Core. */
  busy: Readonly<Record<string, true>>;
  /** The last error per switch, with what it asked for. */
  errors: Readonly<Record<string, { code: string; why: string; want: boolean }>>;
  /** Per switch: the wait whose ending the user has already moved on from (pressed again). */
  seen: Readonly<Record<string, string>>;
}

// One per services (like the approval flows): it outlives the sheet, so closing it or switching
// tiles keeps a change in flight and its note.
const toggleStores = new WeakMap<StoreApi<AppStore>, StoreApi<ToggleStore>>();
function toggleStore(app: StoreApi<AppStore>): StoreApi<ToggleStore> {
  let st = toggleStores.get(app);
  if (!st) {
    st = createStore<ToggleStore>()(() => ({ busy: {}, errors: {}, seen: {} }));
    toggleStores.set(app, st);
  }
  return st;
}

const without = <T,>(rec: Readonly<Record<string, T>>, key: string): Record<string, T> => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== key));

/** The newest held change of this switch (the store keeps them in arrival order). */
function newestWait(security: AppState["security"], key: string): SecurityChange | undefined {
  let last: SecurityChange | undefined;
  for (const w of Object.values(security)) if (w.patch && key in w.patch) last = w;
  return last;
}

/** True once a waiting change is past its approval's expiry, by the shared clock (F08). */
function useRanOut(wait: SecurityChange | undefined): boolean {
  const end = wait?.state === "awaiting" ? wait.expiresAt : undefined;
  const subscribe = useCallback((on: () => void) => (end === undefined ? () => undefined : sharedClock().subscribe(on)), [end]);
  return useSyncExternalStore(subscribe, () => end !== undefined && sharedClock().now() > end, () => false);
}

/** Plain words for a refused call: Core's own words only for codes this app has none for. */
function plainWhy(e: unknown): { code: string; why: string } {
  if (!(e instanceof CoreError)) return { code: "", why: errors.unknown.what };
  const own = copy.errorWhy[e.code];
  if (own) return { code: e.code, why: own };
  const known = e.copy.what !== errors.unknown.what;
  return { code: e.code, why: known || !e.message ? e.copy.what : e.message };
}

const isHeld = (r: { needs_approval?: boolean | undefined; state?: string | undefined; approval_id?: string | undefined }) =>
  r.needs_approval === true && r.state === "awaiting_authorization" && !!r.approval_id;

/**
 * A security switch (X5). A change Core holds waits for an independent OK in F08's `security`
 * slice, found again by its switch after a remount; it lands where you asked once Core applies it,
 * or once Core already reads the wanted value (a phone gets no configuration_applied, and a
 * reconnect may have missed it). A deny, a run-out or a failure lands it back with words. A change
 * Core applies at once lands at once. Never optimistic: the switch shows Core's value or the wait.
 */
export function useSecurityToggle(key: SecurityKey): ComputerToggle {
  const { link, app } = useServices();
  const client = useQueryClient();
  const store = toggleStore(app);
  const settings = useCoreSettings();
  const core = settings.data?.[key];
  const coreValue = typeof core === "boolean" ? core : undefined;
  const wait = useAppData((st) => newestWait(st.security, key));
  const ranOut = useRanOut(wait);
  const busy = useStore(store, (st) => st.busy[key] === true);
  const error = useStore(store, (st) => st.errors[key]);
  const seen = useStore(store, (st) => st.seen[key]);

  const want = wait?.patch?.[key];
  let state = wait?.state;
  let ended = wait?.error;
  if (state === "awaiting" && coreValue !== undefined && coreValue === want) state = "applied";
  else if (state === "awaiting" && ranOut) {
    state = "failed";
    ended = "expired";
  }

  let value: Toggle3Value | undefined;
  const appliedNewer = state === "applied" && want !== undefined && (coreValue === undefined || settings.dataUpdatedAt < (wait?.settledAt ?? 0));
  if (state === "awaiting") value = "pending";
  else if (appliedNewer) value = want ? "on" : "off";
  else if (coreValue !== undefined) value = coreValue ? "on" : "off";

  let note: ComputerNote | undefined;
  if (error?.code === "independent_authorization_required") note = { kind: "pin" };
  else if (error) note = { kind: "error", why: error.why };
  else if (state === "failed" && wait && seen !== wait.approval_id && coreValue !== want) {
    const tone: RefusalTone = ended === "deny" || ended === "cancelled" ? "quiet" : ended === "expired" ? "ran_out" : "failed";
    note = { kind: "refused", tone, why: copy.refusedWhy[ended ?? ""] ?? ended ?? "" };
  }

  const send = useCallback(
    async (on: boolean, pin?: string): Promise<void> => {
      const mark = (patch: Partial<ToggleStore>) => { store.setState(patch); };
      if (!link) {
        mark({ errors: { ...store.getState().errors, [key]: { code: "offline", why: errors.offline.what, want: on } } });
        return;
      }
      if (store.getState().busy[key]) return;
      const last = newestWait(app.getState().data.security, key);
      const st = store.getState();
      mark({ busy: { ...st.busy, [key]: true }, errors: without(st.errors, key), seen: last ? { ...st.seen, [key]: last.approval_id } : st.seen });
      try {
        if (pin !== undefined) await link.call("recovery_pin.set", { pin });
        const params = { patch: { [key]: on } };
        const r = await link.call("settings.set", params);
        app.getState().applyResult("settings.set", params, r);
        if (isHeld(r) && r.approval_id) {
          // The PIN was just set here: OK the held change with it. Anything Core says instead
          // (a phone can approve, say) leaves the switch waiting, as it would be anyway.
          if (pin !== undefined) await link.call("approval.respond", { session_id: "", approval_id: r.approval_id, decision: "allow", recovery_pin: pin }).catch(() => undefined);
        } else {
          await client.invalidateQueries({ queryKey: qk.coreSettings() });
        }
      } catch (e) {
        mark({ errors: { ...store.getState().errors, [key]: { ...plainWhy(e), want: on } } });
      } finally {
        mark({ busy: without(store.getState().busy, key) });
      }
    },
    [link, app, client, store, key],
  );

  const lastWant = error?.want ?? want;
  return {
    value,
    busy,
    note,
    want: lastWant,
    set: useCallback((on: boolean) => { void send(on); }, [send]),
    again: useCallback(() => { if (lastWant !== undefined) void send(lastWant); }, [send, lastWant]),
    setPinAndSend: useCallback((pin: string) => { void send(lastWant ?? true, pin); }, [send, lastWant]),
  };
}

/** "Let Cindro use this computer": on needs an independent approval; off applies at once. */
export function useComputerToggle(): ComputerToggle {
  return useSecurityToggle("let_jarvis_use_computer");
}
