/**
 * Setup (S11, PLAN S11 build notes): Core's v2 onboarding state and its actions, Stage mode,
 * ChatGPT's device code sign-in, and provider keys saved through the vault card. Every action puts
 * Core's answer straight into the `onboarding` query; `onboarding.changed` refetches it.
 *
 * Secrets: a provider key is read from its SecureField once, at Save, and goes out in a secure
 * call (never recorded, never queued). Nothing here keeps it: not state, not a store, not a log.
 */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { setup as copy } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import type { OnboardingState, Provider } from "../protocol/contractA/methods/onboarding";
import type { CoreLink } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import type { SecureFieldHandle } from "../ui/SecureField";
import { useChatSession } from "./chat";
import { setDraft } from "./composer";
import { useCoreQuery } from "./coreQuery";
import { useServices } from "./services";

export type { OnboardingState, Provider };

const EXEC = "exec";

/** Core's own words for a refusal (setup shows them as they are), else the app's plain words. */
export function coreWords(e: unknown): string {
  if (e instanceof CoreError) return e.message || e.copy.what;
  return e instanceof Error ? e.message : String(e);
}

export function useOnboarding(): OnboardingState | undefined {
  return useCoreQuery(qk.onboarding(), (link) => link.call("onboarding.get", {})).data;
}

/** Stage mode: a first run, or a setup in progress, keeps the app on /setup. An older Core (no phase) never does. */
export function stageNeedsSetup(st: Pick<OnboardingState, "phase" | "done"> | undefined): boolean {
  if (!st?.phase || st.done === true) return false;
  return st.phase === "appearance" || st.phase === "active";
}

const FREE_PATHS = ["/setup", "/connect"];

/** Sends every other page to /setup while Stage mode holds (Shell runs it). */
export function useStageRedirect(): void {
  const st = useOnboarding();
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const navigate = useNavigate();
  const needs = stageNeedsSetup(st);
  useEffect(() => {
    if (needs && !FREE_PATHS.some((p) => pathname.startsWith(p))) void navigate({ to: "/setup", replace: true });
  }, [needs, pathname, navigate]);
}

export interface StartParams {
  body: string;
  colour: string;
  personality: string;
  provider: string;
  model: string;
  effort?: string;
}

export interface SetupActions {
  start(p: StartParams): Promise<void>;
  suspend(): Promise<void>;
  finish(): Promise<void>;
  resume(): Promise<void>;
  retry(): Promise<void>;
  /** Apply or dismiss a card; the approval id when Core waits for the user's OK. */
  card(id: string, action: "apply" | "dismiss", changes: Record<string, string>, revision: number): Promise<string | undefined>;
}

export function useSetupActions(): SetupActions {
  const { link, query } = useServices();
  const run = useCallback(
    async <T extends OnboardingState>(fn: (l: CoreLink) => Promise<T>): Promise<T> => {
      if (!link) throw new Error("no link");
      const st = await fn(link);
      query.setQueryData(qk.onboarding(), st);
      return st;
    },
    [link, query],
  );
  return {
    start: async (p) => { await run((l) => l.call("onboarding.start", { ...p })); },
    suspend: async () => { await run((l) => l.call("onboarding.suspend", {})); },
    finish: async () => { await run((l) => l.call("onboarding.finish", {})); },
    resume: async () => { await run((l) => l.call("onboarding.reset", {})); },
    retry: async () => { await run((l) => l.call("onboarding.retry", {})); },
    card: async (id, action, changes, revision) => {
      const st = await run((l) => l.call("onboarding.card", { card_id: id, action, changes, card_revision: revision }));
      return st.approval_id;
    },
  };
}

/** Puts "Help me set up …" in Cindro's composer and opens Cindro's chat. */
export function useDoItNow(): (what: string) => void {
  const navigate = useNavigate();
  const sid = useChatSession(EXEC, undefined);
  return useCallback(
    (what: string) => {
      if (sid) setDraft(sid, copy.helpMe(what));
      void navigate({ to: "/team/$botId", params: { botId: EXEC } });
    },
    [navigate, sid],
  );
}

// ── ChatGPT's device code ──────────────────────────────────────────────────

/** Codex's device codes work for 15 minutes. */
export const CODE_LIFE_MS = 15 * 60 * 1000;

export type DeviceCode =
  | { step: "asking" }
  | { step: "code"; code: string; url: string; loginId: string; until: number }
  | { step: "signed" }
  | { step: "failed"; error: string };

interface LoginEvent {
  success?: unknown;
  error?: unknown;
  loginId?: unknown;
}

/**
 * Asks Core for a ChatGPT device code while mounted; the `auth.chatgpt.login` event ends it.
 * Leaving before it ends cancels that sign-in.
 */
export function useDeviceCode(): { state: DeviceCode; again: () => void } {
  const { link, query } = useServices();
  const [state, setState] = useState<DeviceCode>({ step: "asking" });
  const [round, setRound] = useState(0);
  const pending = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!link) return undefined;
    let live = true;
    const off = link.onEvent((e) => {
      if (e.event !== "auth.chatgpt.login") return;
      const d = (e.data ?? {}) as LoginEvent;
      if (typeof d.loginId === "string" && pending.current && d.loginId !== pending.current) return;
      pending.current = undefined;
      if (d.success === true) {
        setState({ step: "signed" });
        void query.invalidateQueries({ queryKey: qk.onboarding() });
      } else {
        setState({ step: "failed", error: typeof d.error === "string" && d.error ? d.error : copy.expired });
      }
    });
    link
      .call("auth.chatgpt.login", { device: true })
      .then((r) => {
        if (!live) {
          if (r.loginId) void link.call("auth.chatgpt.cancel", { login_id: r.loginId }).catch(() => undefined);
          return;
        }
        pending.current = r.loginId;
        setState({ step: "code", code: r.userCode ?? "", url: r.verificationUrl ?? "", loginId: r.loginId ?? "", until: Date.now() + CODE_LIFE_MS });
      })
      .catch((e: unknown) => {
        if (live) setState({ step: "failed", error: coreWords(e) });
      });
    return () => {
      live = false;
      off();
      const id = pending.current;
      pending.current = undefined;
      if (id) void link.call("auth.chatgpt.cancel", { login_id: id }).catch(() => undefined);
    };
  }, [link, query, round]);

  const again = useCallback(() => {
    setState({ step: "asking" });
    setRound((n) => n + 1);
  }, []);
  return { state, again };
}

/** "14:59": minutes and seconds left, never below 0:00. */
export const clock = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(total / 60))}:${String(total % 60).padStart(2, "0")}`;
};

/** A brain's name for people: its label, a known name, or a plain stand-in; never its raw id. */
export function brainName(p: Pick<Provider, "id" | "label">): string {
  if (p.id.startsWith("api:")) {
    const word = p.id.slice(4);
    const vendor = copy.apiVendors[word];
    if (vendor) return copy.apiBrain(vendor);
    return p.label && p.label.toLowerCase() !== word ? p.label : copy.otherBrain;
  }
  return p.label || copy.brainNames[p.id] || copy.otherBrain;
}

/** Copies the code and opens ChatGPT's page in the browser. */
export function copyAndOpen(code: string, url: string): void {
  // Some webviews have no clipboard: then the code stays on screen to copy by hand.
  try {
    void navigator.clipboard.writeText(code).catch(() => undefined);
  } catch {
    // No clipboard here.
  }
  if (url) window.open(url, "_blank", "noopener");
}

// ── provider keys through the vault card ───────────────────────────────────

/** The `api_keys` name for an `api:<name>` provider. */
export const keyName = (providerId: string): string => providerId.replace(/^api:/, "");

export type KeySave = { step: "idle" } | { step: "saving" } | { step: "saved" } | { step: "failed"; error: string };

/**
 * Saves a provider key: takes it from the field (which clears it), sends it once in a secure
 * call, then refetches what Core says about providers and keys.
 */
export function useSaveProviderKey(providerId: string): { state: KeySave; save: (field: SecureFieldHandle | null) => void } {
  const { link, query } = useServices();
  const [state, setState] = useState<KeySave>({ step: "idle" });
  const save = useCallback(
    (field: SecureFieldHandle | null) => {
      if (!link || !field) return;
      const patch = { api_keys: { [keyName(providerId)]: field.take() } };
      setState({ step: "saving" });
      link
        .call("settings.set", { patch }, { secure: true })
        .then(() => {
          setState({ step: "saved" });
          void query.invalidateQueries({ queryKey: qk.onboarding() });
        })
        .catch((e: unknown) => { setState({ step: "failed", error: coreWords(e) }); });
    },
    [link, query, providerId],
  );
  return { state, save };
}

// ── a setup card in a chat ─────────────────────────────────────────────────

/** The `card_type`s of a chat card row that is a setup card. */
export const SETUP_CARD_TYPES: ReadonlySet<string> = new Set(["setup_review", "specialist_review"]);

const PLACE_SHEET: Record<string, "you" | "connected" | "safety"> = {
  phone: "connected", device: "connected", connections: "connected", folder: "connected",
  permissions: "safety", voice: "you", memory: "you", routine: "you", progress: "you",
};

/** Opens the place a card's own control lives in (a Cindro sheet tile), over the current page. */
export function useOpenSetupPlace(): (place: string) => void {
  const navigate = useNavigate();
  return useCallback(
    (place: string) => {
      // The phone's place opens Devices ready to add a phone (row=pair), without making a code yet.
      const row = place === "phone" ? { row: "pair" } : {};
      void navigate({ to: ".", search: (prev: Record<string, unknown>) => ({ ...prev, sheet: PLACE_SHEET[place] ?? "connected", ...row }) });
    },
    [navigate],
  );
}

export interface LiveCard {
  busy: boolean;
  waiting: boolean;
  error: string | undefined;
  apply: (changes: Record<string, string>) => void;
  later: () => void;
}

/** One card's actions: Apply or Later through `onboarding.card`, at the card's revision. */
export function useLiveSetupCard(id: string, revision: number): LiveCard {
  const actions = useSetupActions();
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const act = (action: "apply" | "dismiss", changes: Record<string, string>) => {
    setBusy(true);
    setError(undefined);
    actions
      .card(id, action, changes, revision)
      .then((approval) => { if (approval) setWaiting(true); })
      .catch((e: unknown) => { setError(coreWords(e)); })
      .finally(() => { setBusy(false); });
  };
  return { busy, waiting, error, apply: (c) => { act("apply", c); }, later: () => { act("dismiss", {}); } };
}

/** Asks Core for the onboarding state again (the setup page's Try again while it loads). */
export function useReloadOnboarding(): () => void {
  const { query } = useServices();
  return useCallback(() => { void query.invalidateQueries({ queryKey: qk.onboarding() }); }, [query]);
}
