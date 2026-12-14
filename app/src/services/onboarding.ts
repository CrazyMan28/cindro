/**
 * Setup (S11, PLAN S11 build notes): Core's v2 onboarding state and its actions, Stage mode,
 * ChatGPT's device code sign-in, and provider keys saved through the vault card. Every action puts
 * Core's answer straight into the `onboarding` query; `onboarding.changed` refetches it.
 *
 * Secrets: a provider key is read from its SecureField once, at Save, and goes out in a secure
 * call (never recorded, never queued). Nothing here keeps it: not state, not a store, not a log.
 */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { setup as copy } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import type { OnboardingState, Provider } from "../protocol/contractA/methods/onboarding";
import type { CoreLink } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import type { SecureFieldHandle } from "../ui/SecureField";
import { useChatSession } from "./chat";
import { setDraft } from "./composer";
import { useCoreQuery } from "./coreQuery";
import { useAppData, useServices } from "./services";

export type { OnboardingState, Provider };

const EXEC = "exec";

/** Core's own words for a refusal (setup shows them as they are), else the app's plain words. */
export function coreWords(e: unknown): string {
  if (e instanceof CoreError) return e.message || e.copy.what;
  return e instanceof Error ? e.message : String(e);
}

const finished = (d: unknown): boolean => {
  const st = d as Partial<OnboardingState> | undefined;
  return st?.done === true || st?.phase === "completed";
};

/**
 * Core's onboarding state. A finished setup stays fresh (no `onboarding.get` at every start, which
 * makes Core look Codex up again); `onboarding.changed` still refetches it.
 */
function useOnboardingQuery() {
  return useCoreQuery(qk.onboarding(), (link) => link.call("onboarding.get", {}), {
    staleTime: (q) => (finished(q.state.data) ? Infinity : 0),
  });
}

export function useOnboarding(): OnboardingState | undefined {
  return useOnboardingQuery().data;
}

/** Stage mode: a first run, or a setup in progress, keeps the app on /setup. An older Core (no phase) never does. */
export function stageNeedsSetup(st: Pick<OnboardingState, "phase" | "done"> | undefined): boolean {
  if (!st?.phase || st.done === true) return false;
  return st.phase === "appearance" || st.phase === "active";
}

const FREE_PATHS = ["/setup", "/connect"];

/**
 * Sends every other page to /setup while Stage mode holds (Shell runs it). Only Core's own fresh
 * answer counts: a state restored from the last visit may be out of date (setup finished on
 * another device), and redirecting on it would lose a deep link.
 */
export function useStageRedirect(): void {
  const q = useOnboardingQuery();
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const navigate = useNavigate();
  const needs = q.isFetchedAfterMount && stageNeedsSetup(q.data);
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

/** The shared element the executive's face glides through from Wake into the setup chat (MOTION §3.1). */
export const SETUP_FACE = "setup-face";

/**
 * Puts "Help me set up …" in Cindro's composer and opens Cindro's chat. Before Cindro's session is
 * known the words wait under `bot:exec`, the composer's early draft, so they are never lost.
 */
export function useDoItNow(): (objective: string) => void {
  const navigate = useNavigate();
  const { sid } = useChatSession(EXEC, undefined);
  return useCallback(
    (objective: string) => {
      setDraft(sid ?? `bot:${EXEC}`, copy.helpMe(objective));
      void navigate({ to: "/team/$botId", params: { botId: EXEC } });
    },
    [navigate, sid],
  );
}

/** A glance item: puts "Let's set up …" in the setup chat's composer (BRIEF §6.15: tap to talk about it). */
export function useTalkAbout(sessionId: string | undefined): (objective: string) => void {
  return useCallback(
    (objective: string) => { setDraft(sessionId ?? `bot:${EXEC}`, copy.letsSetUp(objective)); },
    [sessionId],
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

const callLogin = (link: CoreLink, fresh: boolean) => link.call("auth.chatgpt.login", fresh ? { device: true, fresh: true } : { device: true });
type LoginReply = Awaited<ReturnType<typeof callLogin>>;

/**
 * One sign-in shared by every card that shows it (Core merges them: a second ask joins the start
 * in flight or gets the live code back). Per link: the ask in flight, and how many cards hold each
 * loginId. A code is cancelled only when no card holds it and no ask could still hand it out.
 */
interface Logins {
  asking: Promise<LoginReply> | undefined;
  held: Map<string, number>;
}
const logins = new WeakMap<CoreLink, Logins>();
const loginsOf = (link: CoreLink): Logins => {
  let l = logins.get(link);
  if (!l) {
    l = { asking: undefined, held: new Map() };
    logins.set(link, l);
  }
  return l;
};

function askCode(link: CoreLink, fresh: boolean): Promise<LoginReply> {
  const l = loginsOf(link);
  if (!fresh && l.asking) return l.asking;
  const ask = callLogin(link, fresh);
  l.asking = ask;
  const done = () => { if (l.asking === ask) l.asking = undefined; };
  ask.then(done, done);
  return ask;
}

const hold = (link: CoreLink, id: string) => { const h = loginsOf(link).held; h.set(id, (h.get(id) ?? 0) + 1); };

/** Cancels `id` once nothing holds it; waits for an ask in flight, which may hand it to a new card. */
function dropUnheld(link: CoreLink, id: string): void {
  const l = loginsOf(link);
  const check = () => {
    if ((l.held.get(id) ?? 0) > 0) return;
    if (l.asking) {
      l.asking.then(check, check);
      return;
    }
    l.held.delete(id);
    void link.call("auth.chatgpt.cancel", { login_id: id }).catch(() => undefined);
  };
  queueMicrotask(check);
}

function release(link: CoreLink, id: string): void {
  const h = loginsOf(link).held;
  h.set(id, Math.max(0, (h.get(id) ?? 0) - 1));
  dropUnheld(link, id);
}

/**
 * Asks Core for a ChatGPT device code while mounted. Only an `auth.chatgpt.login` event with a
 * `success` for the code this card holds ends it (Core also broadcasts each fresh code, and `{}`
 * on a sign-out). Leaving cancels the sign-in once no other card shows it.
 */
export function useDeviceCode(): { state: DeviceCode; again: () => void } {
  const { link, query } = useServices();
  const [state, setState] = useState<DeviceCode>({ step: "asking" });
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!link) return undefined;
    let live = true;
    let mine: string | undefined;
    const off = link.onEvent((e) => {
      if (e.event !== "auth.chatgpt.login") return;
      const d = (e.data ?? {}) as LoginEvent;
      if (typeof d.success !== "boolean" || !mine || d.loginId !== mine) return;
      const id = mine;
      mine = undefined;
      release(link, id);
      if (d.success) {
        setState({ step: "signed" });
        void query.invalidateQueries({ queryKey: qk.onboarding() });
      } else {
        setState({ step: "failed", error: typeof d.error === "string" && d.error ? d.error : copy.expired });
      }
    });
    askCode(link, round > 0)
      .then((r) => {
        const id = r.loginId ?? "";
        if (!live) {
          if (id) dropUnheld(link, id);
          return;
        }
        if (id) {
          mine = id;
          hold(link, id);
        }
        const until = typeof r.expiresAt === "number" && r.expiresAt > 0 ? r.expiresAt : Date.now() + CODE_LIFE_MS;
        setState({ step: "code", code: r.userCode ?? "", url: r.verificationUrl ?? "", loginId: id, until });
      })
      .catch((e: unknown) => {
        if (live) setState({ step: "failed", error: coreWords(e) });
      });
    return () => {
      live = false;
      off();
      if (mine) release(link, mine);
      mine = undefined;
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

/** Core's id for Codex: `chatgpt` (signed out or with ChatGPT), `codex` with an API-key account. */
export const isChatgpt = (id: string): boolean => id === "chatgpt" || id === "codex" || id.startsWith("codex");

/** A brain's name for people: a known name, its label, or a plain stand-in; never its raw id. */
export function brainName(p: Pick<Provider, "id" | "label">): string {
  if (p.id.startsWith("api:")) {
    const word = p.id.slice(4);
    const vendor = copy.apiVendors[word];
    if (vendor) return copy.apiBrain(vendor);
    return p.label && p.label.toLowerCase() !== word ? p.label : copy.otherBrain;
  }
  if (isChatgpt(p.id)) return copy.brainNames.chatgpt ?? copy.otherBrain;
  return copy.brainNames[p.id] || p.label || copy.otherBrain;
}

/** An API brain's vendor name alone ("OpenAI"). */
export function vendorName(p: Pick<Provider, "id" | "label">): string {
  const word = p.id.replace(/^api:/, "");
  return copy.apiVendors[word] ?? (p.label && p.label.toLowerCase() !== word ? p.label : word);
}

/** What fixes a brain that isn't ready: a ChatGPT code, a key, another brain, or a fresh look. */
export type BrainFix = "none" | "code" | "key" | "another" | "recheck";
export interface BrainStatus {
  /** Plain words for the tile. */
  short: string;
  /** Plain words for the fix area (none for a code or a key: their card says it). */
  long: string;
  fix: BrainFix;
}

/**
 * Core's status line in plain words, with its one fix (BRIEF #18: no dead ends; DESIGN §9: no
 * "provider", no "go to Settings"). Core's own words stay for the fix area's details.
 */
export function brainStatus(p: Pick<Provider, "id" | "status" | "available">): BrainStatus {
  const w = copy.status;
  if (p.available) return { short: w.ready, long: "", fix: "none" };
  const raw = p.status;
  if (isChatgpt(p.id)) {
    if (/not installed/i.test(raw)) return { short: w.notInstalled, long: w.codexMissing, fix: "another" };
    if (/^checking/i.test(raw)) return { short: w.checking, long: w.checkingLong, fix: "recheck" };
    if (/did not return any/i.test(raw)) return { short: w.noModel, long: w.noModelLong, fix: "recheck" };
    if (/^sign in/i.test(raw)) return { short: w.signIn, long: "", fix: "code" };
    return { short: w.notReady, long: w.notReadyLong, fix: "recheck" };
  }
  if (p.id.startsWith("api:")) {
    if (/api key/i.test(raw)) return { short: w.needsKey, long: "", fix: "key" };
    if (/model/i.test(raw)) return { short: w.noModel, long: w.keyNoModel, fix: "recheck" };
    return { short: w.notReady, long: w.notReadyLong, fix: "recheck" };
  }
  if (/sign-in has not been verified/i.test(raw)) return { short: w.signIn, long: w.claudeHere, fix: "another" };
  if (/model/i.test(raw)) return { short: w.noModel, long: w.noModelLong, fix: "recheck" };
  return { short: w.notReady, long: w.notReadyLong, fix: "recheck" };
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

export type KeySave =
  | { step: "idle" }
  | { step: "saving" }
  /** Core holds the key until the phone OKs it (host security). */
  | { step: "waiting" }
  | { step: "saved" }
  | { step: "failed"; error: string };

/**
 * Saves a provider key: takes it from the field (which clears it), sends it once in a secure
 * call, then refetches what Core says about providers and keys. When Core holds it for the
 * user's OK (`needs_approval`), it is only saved once `security.configuration_applied` says so.
 */
export function useSaveProviderKey(providerId: string): { state: KeySave; save: (field: SecureFieldHandle | null) => void } {
  const { link, app } = useServices();
  const [local, setLocal] = useState<KeySave>({ step: "idle" });
  const [approval, setApproval] = useState<string | undefined>(undefined);
  const wait = useAppData((d) => (approval ? d.security[approval] : undefined));
  const save = useCallback(
    (field: SecureFieldHandle | null) => {
      if (!link || !field) return;
      const patch = { api_keys: { [keyName(providerId)]: field.take() } };
      setLocal({ step: "saving" });
      setApproval(undefined);
      link
        .call("settings.set", { patch }, { secure: true })
        .then((r) => {
          const id = typeof r.approval_id === "string" ? r.approval_id : "";
          if (id && (r.needs_approval === true || r.applied === false)) {
            // The store follows the wait (X5). Never the params: they hold the key.
            app.getState().applyResult("settings.set", {}, r);
            setApproval(id);
            setLocal({ step: "waiting" });
            return;
          }
          setLocal({ step: "saved" });
        })
        .catch((e: unknown) => { setLocal({ step: "failed", error: coreWords(e) }); });
    },
    [link, app, providerId],
  );
  let state = local;
  if (local.step === "waiting" && wait?.state === "applied") state = { step: "saved" };
  else if (local.step === "waiting" && wait?.state === "failed") state = { step: "failed", error: copy.keyRefused };
  return { state, save };
}

/** After a key is saved: refetch the brains once it lands (an applied wait needs one too). */
export function useRefetchWhenSaved(saved: boolean): void {
  const { query } = useServices();
  useEffect(() => {
    if (saved) void query.invalidateQueries({ queryKey: qk.onboarding() });
  }, [saved, query]);
}

// ── a setup card in a chat ─────────────────────────────────────────────────

/** The `card_type`s of a chat card row that is a setup card. */
export const SETUP_CARD_TYPES: ReadonlySet<string> = new Set(["setup_review", "specialist_review"]);

const PLACE_SHEET: Record<string, "you" | "connected" | "safety"> = {
  phone: "connected", device: "connected", connections: "connected", folder: "connected",
  permissions: "safety", voice: "you", progress: "you",
};
/** Places that live on the executive's own page (BRIEF §2 rule 2: memory and routines are the bot's). */
const BOT_PLACES: ReadonlySet<string> = new Set(["memory", "routine"]);

/**
 * Opens the place a card's own control lives in, over the current page: a Cindro sheet tile, or
 * Cindro's own panel. The setup page has no bars, so Shell hosts both layers there too.
 */
export function useOpenSetupPlace(): (place: string) => void {
  const navigate = useNavigate();
  const onSetup = useRouterState({ select: (r) => r.location.pathname.startsWith("/setup") });
  return useCallback(
    (place: string) => {
      if (BOT_PLACES.has(place)) {
        if (onSetup) void navigate({ to: ".", search: (prev: Record<string, unknown>) => ({ ...prev, panel: EXEC }) });
        else void navigate({ to: "/team/$botId", params: { botId: EXEC }, search: { panel: EXEC } });
        return;
      }
      // The phone's place opens Devices ready to add a phone (row=pair), without making a code yet.
      const row = place === "phone" ? { row: "pair" } : {};
      void navigate({ to: ".", search: (prev: Record<string, unknown>) => ({ ...prev, sheet: PLACE_SHEET[place] ?? "connected", ...row }) });
    },
    [navigate, onSetup],
  );
}

export interface LiveCard {
  busy: boolean;
  waiting: boolean;
  error: string | undefined;
  apply: (changes: Record<string, string>) => void;
  skip: () => void;
}

/**
 * One card's actions: Apply or Skip through `onboarding.card`, at the card's revision. An approval
 * id means Core waits for the user's OK: the wait ends when that approval is resolved (a refusal
 * says so and gives the buttons back; an OK lands as the card's new state).
 */
export function useLiveSetupCard(id: string, revision: number): LiveCard {
  const actions = useSetupActions();
  const [busy, setBusy] = useState(false);
  const [approval, setApproval] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const resolved = useAppData((d) => (approval ? d.resolved[approval] : undefined));
  const act = (action: "apply" | "dismiss", changes: Record<string, string>) => {
    setBusy(true);
    setError(undefined);
    setApproval(undefined);
    actions
      .card(id, action, changes, revision)
      .then((a) => { setApproval(a); })
      .catch((e: unknown) => { setError(coreWords(e)); })
      .finally(() => { setBusy(false); });
  };
  const refused = resolved !== undefined && resolved.decision !== "allow" && !resolved.decision.startsWith("allow");
  return {
    busy,
    waiting: approval !== undefined && resolved === undefined,
    error: error ?? (refused ? copy.card.refused : undefined),
    apply: (c) => { act("apply", c); },
    skip: () => { act("dismiss", {}); },
  };
}

/** Asks Core for the onboarding state again (the setup page's Try again while it loads). */
export function useReloadOnboarding(): () => void {
  const { query } = useServices();
  return useCallback(() => { void query.invalidateQueries({ queryKey: qk.onboarding() }); }, [query]);
}
