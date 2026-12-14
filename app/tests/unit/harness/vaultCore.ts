/**
 * A Core for the Vault (Safety) and About flow tests (P07), shaped like a live jarvisd's answers
 * (PLAN P07 build notes): two keys saved, ChatGPT signed in, one local and one Vaultwarden
 * password, no recovery PIN yet, a browser profile, a day of usage, default capacity, an update
 * ready, one hook and one finished task. A test overrides the methods it is about.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { createElement } from "react";
import { render, screen, within } from "@testing-library/react";
import { App } from "../../../src/app";
import { type FakeCore, FakeLink } from "../../../src/protocol/link/FakeLink";
import { memoryStore } from "../../../src/protocol/outbox";
import { safetyCore } from "./safetyCore";

const HOUR = 3_600_000;
export const NOW = Date.now();

export const KEYS_SET = { codex: false, claude: false, openai: true, anthropic: true, mistral: false, ollama: false, gemini: false, xai: false, deepseek: false };

export const LOCAL = { id: "V-1", origin: "https://shop.example.com", username: "sam@x.com", profile_id: "", domain: "personal", mode: "ask", source: "local", external_id: "", created: NOW - 48 * HOUR, last_used: NOW - HOUR };
export const SYNCED = { id: "V-2", origin: "https://bank.example.com", username: "sam", profile_id: "", domain: "personal", mode: "auto", source: "vaultwarden", external_id: "vw-9", created: NOW - 48 * HOUR, last_used: 0 };

export const PROFILE = { id: "bp-1", bot_id: "scout", trust_domain: "school", shared_with: [], vault_bound: false, lock_holder: "", locked_at: 0 };

export const USAGE_BY_BOT = {
  by: "agent",
  rows: [
    { agent: "exec", in_tokens: 12_000, out_tokens: 3_400, cost_est: 0, turns: 9, reported: 9, estimated: 0, unavailable: 0 },
    { agent: "scout", in_tokens: 4_000, out_tokens: 800, cost_est: 0.12, turns: 5, reported: 2, estimated: 3, unavailable: 0 },
  ],
  rate_limits: { claude: { resets_at: NOW + 2 * HOUR, type: "five_hour", source: "reported" } },
};

export const USAGE_BY_TASK = {
  by: "task",
  rows: [{ task: "T-42", in_tokens: 3_000, out_tokens: 600, cost_est: 0, turns: 3, reported: 3, estimated: 0, unavailable: 0 }],
  rate_limits: {},
};

/** The task Usage › By task names its row after (Core's usage rows carry only the task's id). */
export const TASK = { id: "T-42", title: "Tidy the shared notes", status: "done", owner_agent: "scout" };

export const CAPACITY = { provider_caps: { server_claude: 2, claude: 2, codex: 3, chatgpt: 3 }, reserved_interactive: 1, agent_budgets: {} };

export const HOOK = { type: "command", command: "/home/sam/bin/check-tool.sh", timeout: 60, allow_write: [], network: false };
export const HOOKS = {
  hooks: { PreToolUse: [{ matcher: "Bash", hooks: [HOOK] }] },
  events: ["PreToolUse", "PostToolUse", "UserPromptSubmit", "Notification", "Stop", "SubagentStop", "SessionStart", "SessionEnd", "PreCompact"],
};

export const LIMITS = {
  rateLimits: {
    primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: Math.round((NOW + 3 * HOUR) / 1000) },
    secondary: { usedPercent: 10, windowDurationMins: 10_080, resetsAt: Math.round((NOW + 72 * HOUR) / 1000) },
  },
};

export function vaultCore(): FakeCore {
  const c = safetyCore();
  c.handle("settings.get", () => ({ api_keys_set: KEYS_SET, let_jarvis_use_computer: false, auto_update: true, auto_update_apply: false, auto_update_interval_hours: 6, version: "1.4.2", has_desktop_pin: false }));
  c.handle("settings.set", () => ({ ok: true }));
  c.handle("auth.chatgpt.status", () => ({ signed_in: true, type: "chatgpt", email: "sam@x.com", plan: "plus" }));
  c.handle("auth.chatgpt.logout", () => ({}));
  c.handle("auth.chatgpt.limits", () => LIMITS);
  c.handle("auth.chatgpt.login", () => ({ type: "chatgptDeviceCode", loginId: "L1", verificationUrl: "https://auth.openai.com/codex/device", userCode: "ABCD-1234", expiresAt: NOW + 15 * 60_000 }));
  c.handle("auth.chatgpt.cancel", () => ({}));
  c.handle("auth.claude.status", () => ({ login_id: "", running: false, url: "", awaiting_code: false }));
  c.handle("auth.claude.login", () => ({ error: { code: "unsupported", message: "In-app Claude sign-in runs on a Cindro Core server. On this computer, sign in with `claude` in a terminal." } }));
  c.handle("auth.health", () => ({ codex: { ok: true, detail: "" }, claude: { ok: true, detail: "" }, _checked_at: NOW }));
  c.handle("vault.list", () => ({ entries: [LOCAL, SYNCED], open: true }));
  c.handle("vault.add", () => ({ id: "V-3" }));
  c.handle("vault.update", (p) => ({ id: p.id }));
  c.handle("vault.remove", () => ({ ok: true }));
  c.handle("vault.vaultwarden.configure", () => ({ ok: true }));
  c.handle("vault.vaultwarden.sync", () => ({ added: 2, updated: 1, removed: 0 }));
  c.handle("vault.recovery.export", () => ({ blob: "WRAPPED-KEY-BLOB-0001" }));
  c.handle("vault.recovery.restore", () => ({ ok: true }));
  c.handle("browser.profile.list", () => ({ profiles: [PROFILE] }));
  c.handle("browser.profile.create", () => ({ id: "bp-2", dir: "/home/sam/.local/share/jarvis/browser/bp-2" }));
  c.handle("browser.profile.share", () => ({ ok: true }));
  c.handle("browser.profile.remove", () => ({ ok: true }));
  c.handle("recovery_pin.status", () => ({ set: false, locked_until: 0, usable: true, approval_phones: [] }));
  c.handle("recovery_pin.set", () => ({ ok: true }));
  c.handle("usage.summary", (p) => (p.by === "task" ? USAGE_BY_TASK : USAGE_BY_BOT));
  c.handle("task.list", () => ({ tasks: [TASK] }));
  c.handle("capacity.get", () => CAPACITY);
  c.handle("capacity.set", (p) => ({ ...CAPACITY, ...p }));
  c.handle("update.check", () => ({ current: "a1b2c3d", latest: "e4f5a6b", behind: true, version: "1.4.2", ok: true }));
  c.handle("update.apply", () => ({ updated: true, to: "e4f5a6b", restart: "jarvisd" }));
  c.handle("hooks.list", () => HOOKS);
  c.handle("hooks.add", () => ({ ok: true }));
  c.handle("hooks.remove", () => ({ ok: true }));
  c.handle("hooks.test", () => ({ ran_any: true, blocked: false, block_reason: "", injected_context: "", notes: ["exit 0"] }));
  return c;
}

/** Opens the Cindro sheet on a tile and returns its panel. */
export async function openTile(tile: "safety" | "about", c: FakeCore, link: FakeLink = new FakeLink(c, { outbox: memoryStore() })) {
  const history = createMemoryHistory({ initialEntries: [`/home?sheet=${tile}`] });
  render(createElement(App, { link, history }));
  const d = await screen.findByRole("dialog", { name: "Cindro" });
  const panel = await within(d).findByRole("region", { name: tile === "safety" ? "Safety" : "About" });
  return { c, link, panel };
}
