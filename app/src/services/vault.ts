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
import { vault as copy } from "../copy/strings";
import { healthOf, type LimitWindow } from "../protocol/contractA/methods/vault";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { refusal } from "./howitworks";
import { useChange, when } from "./safety";
import { useServices } from "./services";
import { useCoreSettings } from "./settings";

/** Core's key slots, in the order the Vault lists them. */
export const KEY_SLOTS = ["openai", "anthropic", "gemini", "mistral", "xai", "deepseek", "ollama", "codex", "claude"] as const;
export type KeySlot = (typeof KEY_SLOTS)[number];

export const keyLabel = (slot: string): string => copy.keys.names[slot] ?? slot;

/** Which keys Core holds (never the keys themselves); undefined until Core says. */
export function useKeysSet(): Readonly<Record<string, boolean>> | undefined {
  return useCoreSettings().data?.api_keys_set;
}

/** Saves or removes one key: a secure, possibly held change. */
export function useKeyChange() {
  return useChange("settings.set", [qk.coreSettings()], undefined, { secure: true });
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

/** Sign out of ChatGPT; Core's `auth.chatgpt.login {}` reads the sign-ins again. */
export function useChatgptSignOut() {
  return useChange("auth.chatgpt.logout", [qk.auth()]);
}

export type ClaudeSignIn =
  | { step: "idle" }
  | { step: "starting" }
  | { step: "link"; url: string; loginId: string }
  | { step: "finishing"; url: string; loginId: string }
  | { step: "done" }
  | { step: "elsewhere" }
  | { step: "failed"; why: string };

/**
 * Claude's sign-in: on a Core server, Core opens a sign-in page and waits for the code it shows;
 * anywhere else Core answers `unsupported` and the app says where to sign in instead.
 */
export function useClaudeSignIn() {
  const { link } = useServices();
  const client = useQueryClient();
  const [state, setState] = useState<ClaudeSignIn>({ step: "idle" });

  useEffect(() => {
    if (!link) return undefined;
    return link.onEvent((e) => {
      if (e.event !== "auth.claude.login") return;
      const d = (e.data ?? {}) as { done?: unknown; success?: unknown };
      if (d.done !== true) return;
      setState(d.success === true ? { step: "done" } : { step: "failed", why: copy.signIns.needsAgain(copy.signIns.claude) });
      void client.invalidateQueries({ queryKey: qk.auth() });
    });
  }, [link, client]);

  const start = useCallback(async () => {
    if (!link) return;
    setState({ step: "starting" });
    try {
      const r = await link.call("auth.claude.login", {});
      setState(r.url ? { step: "link", url: r.url, loginId: r.login_id } : { step: "failed", why: copy.signIns.needsAgain(copy.signIns.claude) });
    } catch (e) {
      setState(codeOf(e) === "unsupported" ? { step: "elsewhere" } : { step: "failed", why: refusal(e) });
    }
  }, [link]);

  /** Sends the code from its field (which clears it) in a secure call. */
  const finish = useCallback(
    async (take: () => string) => {
      if (!link || (state.step !== "link" && state.step !== "finishing")) return;
      const { url, loginId } = state;
      const code = take();
      if (!code) return;
      setState({ step: "finishing", url, loginId });
      try {
        await link.call("auth.claude.code", { login_id: loginId, code }, { secure: true });
        setState({ step: "done" });
        void client.invalidateQueries({ queryKey: qk.auth() });
      } catch (e) {
        setState({ step: "failed", why: refusal(e) });
      }
    },
    [link, client, state],
  );
  return { state, start, finish };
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
      }
    },
    [link],
  );
  return { state, save };
}

export function useKeyRestore() {
  return useChange("vault.recovery.restore", [qk.vault()], undefined, { secure: true });
}
