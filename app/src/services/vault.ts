/**
 * Settings › Safety › Vault (P07): keys, sign-ins, passwords, Vaultwarden, the recovery PIN,
 * browser profiles and the key backup, read and changed through Core (PLAN P07 build notes).
 *
 * A secret is taken from its SecureField once, at send, and goes in a secure call; it is never
 * kept in state, a store, the query cache or a log. The key backup goes from Core's answer
 * straight to a file.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { setup, vault as copy } from "../copy/strings";
import { tokens } from "../design/tokens";
import { healthOf, type LimitWindow } from "../protocol/contractA/methods/vault";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { useBotRows } from "./bots";
import { refusal } from "./howitworks";
import { useChange, when } from "./safety";
import { useServices } from "./services";
import { useCoreSettings } from "./settings";

/** Core's key slots, in the order the Vault lists them. */
export const KEY_SLOTS = ["openai", "anthropic", "gemini", "mistral", "xai", "deepseek", "ollama", "codex", "claude"] as const;
export type KeySlot = (typeof KEY_SLOTS)[number];

export const keyLabel = (slot: string): string => copy.keys.names[slot] ?? slot;

/** Cindro's own face for the ChatGPT sign-in card once signed in (S11's card takes it, as the setup page does). */
export function useCindroLook(): { botName: string; botColor: string; botBody: string } {
  const exec = useBotRows().rows?.find((r) => r.kind === "executive");
  return { botName: exec?.name ?? setup.cindro, botColor: exec?.color || tokens.botPalette[0], botBody: exec?.body ?? "blob" };
}

/** Which keys Core holds (never the keys themselves); undefined until Core says. */
export function useKeysSet(): Readonly<Record<string, boolean>> | undefined {
  return useCoreSettings().data?.api_keys_set;
}

/** Saves or removes one key: a secure, possibly held change. */
export function useKeyChange() {
  // Scoped: the Safety switches and About's auto-update are settings.set too, and wait apart.
  return useChange("settings.set", [qk.coreSettings()], undefined, { secure: true, scope: "keys" });
}

// ------------------------------------------------------------------ sign-ins

export function useChatgpt() {
  return useCoreQuery(qk.chatgpt(), (l) => l.call("auth.chatgpt.status", {}));
}

export function useChatgptLimits(when: boolean) {
  return useCoreQuery(qk.chatgptLimits(), (l) => l.call("auth.chatgpt.limits", {}), { when });
}

const windowWords = (mins: number | undefined): string => {
  if (!mins || mins === 1440) return copy.signIns.day;
  if (mins % 10_080 === 0) return copy.signIns.week;
  return copy.signIns.hours(Math.round(mins / 60));
};

/** "42% of 5 hours used · resets 3:30 PM": one ChatGPT limit window (Core's resetsAt is in seconds). */
export function limitLine(w: LimitWindow): string {
  const used = copy.signIns.used(w.usedPercent, windowWords(w.windowDurationMins));
  return w.resetsAt ? `${used} · ${copy.signIns.resets(when(w.resetsAt * 1000))}` : used;
}

export function useHealth() {
  return useCoreQuery(qk.health(), (l) => l.call("auth.health", {}));
}

/** Whether a service is signed in by Core's health check: undefined when Core says nothing. */
export function useSignedIn(service: string): { ok: boolean } | undefined {
  const h = useHealth().data;
  const r = healthOf(h, service);
  // `unknown`: Core can't tell from here (say nothing rather than "signed in").
  return r && r.unknown !== true ? { ok: r.ok } : undefined;
}

/** What Core's health check says of one sign-in: in, broken, can't tell, or nothing. */
export type HealthSays = "in" | "broken" | "unknown" | undefined;
export const healthSays = (h: Record<string, unknown> | undefined, ...services: string[]): HealthSays => {
  for (const service of services) {
    const r = healthOf(h, service);
    if (!r) continue;
    if (r.unknown === true) return "unknown";
    return r.ok ? "in" : "broken";
  }
  return undefined;
};

/** Who is signed in by name, from Core's health check alone (it asks no service's account). */
export function signedInNames(h: Record<string, unknown> | undefined): string[] {
  const names: string[] = [];
  if (healthSays(h, "codex") === "in") names.push(copy.signIns.chatgpt);
  if (healthSays(h, "claude", "server_claude") === "in") names.push(copy.signIns.claude);
  return names;
}

/** Sign out of ChatGPT; Core's `auth.chatgpt.login {}` reads the sign-ins again. */
export function useChatgptSignOut() {
  return useChange("auth.chatgpt.logout", [qk.auth()]);
}

export type ClaudeSignIn =
  | { step: "idle" }
  | { step: "starting"; loginId: string }
  | { step: "link"; url: string; loginId: string }
  | { step: "finishing"; url: string; loginId: string }
  | { step: "done" }
  | { step: "elsewhere" }
  | { step: "failed" };

/** How often Claude's sign-in is read while its page is being opened, in case the event is missed. */
export const CLAUDE_POLL_MS = 1000;

const claudeOf = (d: unknown) => {
  const o = (d ?? {}) as Record<string, unknown>;
  return {
    loginId: typeof o.login_id === "string" ? o.login_id : "",
    url: typeof o.url === "string" ? o.url : "",
    done: o.done === true,
    success: o.success === true,
  };
};

const sameLogin = (a: string, b: string) => !a || !b || a === b;

/**
 * Claude's sign-in. On a Core server, `auth.claude.login` answers before the sign-in page exists;
 * the page's address comes in an `auth.claude.login` event (and is read again every second while
 * starting, in case that event is missed). The code is sent in a secure call; signed in is only
 * said once Core's `done` event says it worked. Anywhere else Core answers `unsupported`, and the
 * app says where Claude signs in instead.
 */
export function useClaudeSignIn() {
  const { link } = useServices();
  const client = useQueryClient();
  const [state, setState] = useState<ClaudeSignIn>({ step: "idle" });

  useEffect(() => {
    if (!link) return undefined;
    return link.onEvent((e) => {
      if (e.event !== "auth.claude.login") return;
      const d = claudeOf(e.data);
      if (d.done) {
        setState((s) => {
          if (s.step !== "starting" && s.step !== "link" && s.step !== "finishing") return s;
          if (!sameLogin(s.loginId, d.loginId)) return s;
          return d.success ? { step: "done" } : { step: "failed" };
        });
        void client.invalidateQueries({ queryKey: qk.auth() });
        return;
      }
      if (!d.url) return;
      setState((s) => (s.step === "starting" && sameLogin(s.loginId, d.loginId) ? { step: "link", url: d.url, loginId: d.loginId || s.loginId } : s));
    });
  }, [link, client]);

  // The backstop while starting: read the sign-in again until its page is there.
  const starting = state.step === "starting";
  useEffect(() => {
    if (!link || !starting) return undefined;
    const t = setInterval(() => {
      link.call("auth.claude.status", {}).then(
        (r) => {
          if (!r.url) return;
          setState((s) => (s.step === "starting" && sameLogin(s.loginId, r.login_id) ? { step: "link", url: r.url, loginId: r.login_id || s.loginId } : s));
        },
        () => undefined,
      );
    }, CLAUDE_POLL_MS);
    return () => { clearInterval(t); };
  }, [link, starting]);

  const start = useCallback(async () => {
    if (!link) return;
    setState({ step: "starting", loginId: "" });
    try {
      const r = await link.call("auth.claude.login", {});
      setState((s) => {
        if (s.step !== "starting") return s;
        return r.url ? { step: "link", url: r.url, loginId: r.login_id } : { step: "starting", loginId: r.login_id };
      });
    } catch (e) {
      setState(codeOf(e) === "unsupported" ? { step: "elsewhere" } : { step: "failed" });
    }
  }, [link]);

  /** Sends the code from its field (which clears it) in a secure call; Core's event says how it went. */
  const finish = useCallback(
    async (take: () => string) => {
      if (!link || state.step !== "link") return;
      const { url, loginId } = state;
      const code = take();
      if (!code) return;
      setState({ step: "finishing", url, loginId });
      try {
        await link.call("auth.claude.code", { login_id: loginId, code }, { secure: true });
      } catch {
        setState((s) => (s.step === "finishing" ? { step: "failed" } : s));
      }
    },
    [link, state],
  );

  /** Stops a sign-in that's open (Core closes its page). */
  const cancel = useCallback(async () => {
    if (!link) return;
    const loginId = state.step === "starting" || state.step === "link" || state.step === "finishing" ? state.loginId : "";
    setState({ step: "idle" });
    try {
      await link.call("auth.claude.cancel", loginId ? { login_id: loginId } : {});
    } catch {
      // Nothing to stop: the sign-in had already ended.
    }
  }, [link, state]);

  return { state, start, finish, cancel };
}

const codeOf = (e: unknown): string => (e && typeof e === "object" && "code" in e && typeof e.code === "string" ? e.code : "");

// ------------------------------------------------------------------ passwords

export function usePasswords(when: boolean) {
  return useCoreQuery(qk.passwords(), (l) => l.call("vault.list", {}), { when });
}

export const siteOf = (origin: string): string => {
  try {
    return new URL(origin).host || origin;
  } catch {
    return origin;
  }
};

export function usePasswordStyle() {
  return useChange("vault.update", [qk.passwords()]);
}
export function usePasswordRemove() {
  return useChange("vault.remove", [qk.passwords()]);
}
export function usePasswordAdd() {
  return useChange("vault.add", [qk.passwords()], undefined, { secure: true });
}
export function useVaultwardenConnect() {
  return useChange("vault.vaultwarden.configure", [qk.passwords()], undefined, { secure: true });
}
export function useVaultwardenSync() {
  return useChange("vault.vaultwarden.sync", [qk.passwords()]);
}

// ------------------------------------------------------------------ recovery PIN

export function useRecoveryPin() {
  return useCoreQuery(qk.recoveryPin(), (l) => l.call("recovery_pin.status", {}));
}

/** PIN rule: 6 to 12 digits. */
export const pinOk = (length: number, digits: boolean): boolean => digits && length >= 6 && length <= 12;

/**
 * Sets or changes the recovery PIN (secure, possibly held). A wrong current PIN uses up a try but
 * Core answers `bad_request`, so the status is read again after every answer to show a lock.
 */
export function usePinChange() {
  const client = useQueryClient();
  const change = useChange("recovery_pin.set", [qk.recoveryPin()], undefined, { secure: true });
  const { run: send } = change;
  const run = useCallback(
    async (params: { pin: string; current_pin?: string }) => {
      const r = await send(params);
      void client.invalidateQueries({ queryKey: qk.recoveryPin() });
      return r;
    },
    [send, client],
  );
  return { ...change, run };
}

// ------------------------------------------------------------------ browser profiles

export function useBrowserProfiles(when: boolean) {
  return useCoreQuery(qk.browserProfiles(), (l) => l.call("browser.profile.list", {}), { when });
}
export function useProfileShare() {
  return useChange("browser.profile.share", [qk.browserProfiles()]);
}
export function useProfileRemove() {
  return useChange("browser.profile.remove", [qk.browserProfiles()]);
}
export function useProfileCreate() {
  return useChange("browser.profile.create", [qk.browserProfiles()]);
}

// ------------------------------------------------------------------ key backup

/** Saves text as a download (the native save dialog is A07's, as for files Core offers). */
export function saveText(name: string, text: string, type = "text/plain"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export type BackupState = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; why: string };

/**
 * The key backup: Core wraps the vault's key with the recovery PIN. The answer goes straight to a
 * file; it is never shown, kept or sent with a request id (Core would keep the answer).
 */
export function useKeyBackup() {
  const { link } = useServices();
  const client = useQueryClient();
  const [state, setState] = useState<BackupState>({ kind: "idle" });
  const save = useCallback(
    async (take: () => string) => {
      if (!link) return;
      const pin = take();
      if (!pin) return;
      setState({ kind: "saving" });
      try {
        const r = await link.call("vault.recovery.export", { pin }, { secure: true });
        saveText(`cindro-vault-key-${new Date().toISOString().slice(0, 10)}.txt`, r.blob);
        setState({ kind: "saved" });
      } catch (e) {
        setState({ kind: "error", why: refusal(e) });
      } finally {
        // A wrong PIN uses up a try: read the PIN's lock again.
        void client.invalidateQueries({ queryKey: qk.recoveryPin() });
      }
    },
    [link, client],
  );
  return { state, save };
}

export function useKeyRestore() {
  return useChange("vault.recovery.restore", [qk.vault()], undefined, { secure: true });
}
