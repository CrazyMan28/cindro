/**
 * Settings › Safety › Vault and Settings › About (P07): sign-ins, passwords, Vaultwarden, the key
 * backup, browser profiles, usage, capacity, updates and hooks. Shapes as the daemon's
 * dispatchVault, dispatchIntel and the update and hooks handlers answer them (PLAN P07 notes).
 *
 * Secrets only ever go in: `password`, `pin`, `blob`, Vaultwarden's three secrets and Claude's
 * code are sent in secure calls. The one secret Core answers with, `vault.recovery.export`'s
 * `blob`, is never `mutating`: Core keeps the answer to any call with a `request_id`.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const empty = z.object({}).loose();
const ok = z.object({ ok: z.boolean().optional() }).loose();
/** A change Core may hold for an OK (X5) answers with these instead of its result. */
const held = {
  needs_approval: z.boolean().optional(),
  state: z.string().optional(),
  approval_id: z.string().optional(),
};
const okOrHeld = z.object({ ok: z.boolean().optional(), ...held }).loose();

// ------------------------------------------------------------------ sign-ins

export const chatgptLogout = defineMethod("auth.chatgpt.logout", empty, empty, { mutating: true });

const limitWindow = z
  .object({ usedPercent: z.number().default(0), windowDurationMins: z.number().optional(), resetsAt: z.number().optional() })
  .loose();
export type LimitWindow = z.infer<typeof limitWindow>;
export const rateLimits = z
  .object({ rateLimits: z.object({ primary: limitWindow.nullish(), secondary: limitWindow.nullish() }).loose().nullish() })
  .loose();
export const chatgptLimits = defineMethod("auth.chatgpt.limits", empty, rateLimits);

export const claudeLogin = z
  .object({ login_id: z.string().default(""), running: z.boolean().default(false), url: z.string().default(""), awaiting_code: z.boolean().default(false) })
  .loose();
export type ClaudeLogin = z.infer<typeof claudeLogin>;
export const claudeStatus = defineMethod("auth.claude.status", empty, claudeLogin);
export const claudeStart = defineMethod("auth.claude.login", empty, claudeLogin);
export const claudeCode = defineMethod("auth.claude.code", z.object({ login_id: z.string(), code: z.string() }), empty);
export const claudeCancel = defineMethod("auth.claude.cancel", z.object({ login_id: z.string().optional() }).loose(), empty);

const health = z.object({ ok: z.boolean().default(false), unknown: z.boolean().optional(), detail: z.string().default("") }).loose();
/** `{<service>: {ok, detail}, _checked_at}`: a service missing from it has nothing to say. */
export const authHealth = defineMethod("auth.health", z.object({ refresh: z.boolean().optional() }).loose(), z.record(z.string(), z.unknown()));
export const healthOf = (h: Record<string, unknown> | undefined, service: string) => {
  const r = health.safeParse(h?.[service]);
  return r.success ? r.data : undefined;
};

// ------------------------------------------------------------------ passwords

export const VAULT_MODES = ["auto", "ask"] as const;
export const vaultEntry = z
  .object({
    id: z.string(),
    origin: z.string().default(""),
    username: z.string().default(""),
    profile_id: z.string().default(""),
    domain: z.string().default("personal"),
    mode: z.string().default("ask"),
    source: z.string().default("local"),
    last_used: z.number().default(0),
  })
  .loose();
export type VaultEntry = z.infer<typeof vaultEntry>;
export const vaultList = defineMethod("vault.list", empty, z.object({ entries: z.array(vaultEntry).default([]), open: z.boolean().default(true) }).loose());

const entryFields = {
  origin: z.string(),
  username: z.string().default(""),
  profile_id: z.string().optional(),
  domain: z.string().optional(),
  mode: z.enum(VAULT_MODES),
};
export const vaultAdd = defineMethod("vault.add", z.object({ ...entryFields, password: z.string() }), z.object({ id: z.string() }).loose(), { mutating: true });
/** Core rebuilds the entry from what it is sent: always send the whole entry. */
export const vaultUpdate = defineMethod(
  "vault.update",
  z.object({ id: z.string(), ...entryFields, password: z.string().optional() }),
  z.object({ id: z.string() }).loose(),
  { mutating: true },
);
export const vaultRemove = defineMethod("vault.remove", z.object({ id: z.string() }), ok, { mutating: true });

export const vaultwardenConfigure = defineMethod(
  "vault.vaultwarden.configure",
  z.object({ server: z.string(), collection_id: z.string(), client_id: z.string(), client_secret: z.string(), master_password: z.string() }).loose(),
  ok,
  { timeoutMs: 120_000 },
);
/** Several `bw` runs of up to a minute each. */
export const vaultwardenSync = defineMethod(
  "vault.vaultwarden.sync",
  empty,
  z.object({ added: z.number().default(0), updated: z.number().default(0), removed: z.number().default(0) }).loose(),
  { timeoutMs: 600_000 },
);

/** Never mutating: its answer is the key backup, which Core would keep with a request_id. */
export const vaultExport = defineMethod("vault.recovery.export", z.object({ pin: z.string() }), z.object({ blob: z.string() }).loose());
export const vaultRestore = defineMethod("vault.recovery.restore", z.object({ blob: z.string(), pin: z.string() }), ok);

// ------------------------------------------------------------------ browser profiles

export const DOMAINS = ["personal", "school", "business", "lab", "production"] as const;
export const browserProfile = z
  .object({
    id: z.string(),
    bot_id: z.string().default(""),
    trust_domain: z.string().default("personal"),
    shared_with: z.array(z.string()).default([]),
    vault_bound: z.boolean().default(false),
    lock_holder: z.string().default(""),
  })
  .loose();
export type BrowserProfile = z.infer<typeof browserProfile>;
export const browserProfileList = defineMethod("browser.profile.list", empty, z.object({ profiles: z.array(browserProfile).default([]) }).loose());
/** Core answers with the profile's folder on its computer too, which the app never shows. */
export const browserProfileCreate = defineMethod(
  "browser.profile.create",
  z.object({ bot_id: z.string(), domain: z.string().optional(), vault_bound: z.boolean().optional() }),
  z.object({ id: z.string() }).loose(),
  { mutating: true },
);
export const browserProfileShare = defineMethod("browser.profile.share", z.object({ id: z.string(), bot_id: z.string(), on: z.boolean() }), ok, { mutating: true });
export const browserProfileRemove = defineMethod("browser.profile.remove", z.object({ id: z.string() }), ok, { mutating: true });

// ------------------------------------------------------------------ usage and capacity

export const usageRow = z
  .object({
    agent: z.string().optional(),
    task: z.string().optional(),
    in_tokens: z.number().default(0),
    out_tokens: z.number().default(0),
    cost_est: z.number().default(0),
    turns: z.number().default(0),
    reported: z.number().default(0),
    estimated: z.number().default(0),
    unavailable: z.number().default(0),
  })
  .loose();
export type UsageRow = z.infer<typeof usageRow>;
const resetInfo = z.object({ resets_at: z.number().default(0), type: z.string().default("") }).loose();
export const usageSummary = defineMethod(
  "usage.summary",
  z.object({ by: z.enum(["agent", "task", "provider", "model"]), hours: z.number() }),
  z.object({ rows: z.array(usageRow).default([]), rate_limits: z.record(z.string(), resetInfo).default({}) }).loose(),
);

export const capacity = z
  .object({
    provider_caps: z.record(z.string(), z.number()).default({}),
    reserved_interactive: z.number().default(0),
    agent_budgets: z.record(z.string(), z.number()).default({}),
  })
  .loose();
export type Capacity = z.infer<typeof capacity>;
export const capacityGet = defineMethod("capacity.get", empty, capacity);
/** Without `merge` Core replaces each map it is given; the app always merges. 0 removes an entry. */
export const capacitySet = defineMethod(
  "capacity.set",
  z.object({
    provider_caps: z.record(z.string(), z.number()).optional(),
    reserved_interactive: z.number().optional(),
    agent_budgets: z.record(z.string(), z.number()).optional(),
    merge: z.literal(true),
  }),
  z.object({ ...capacity.shape, ...held }).partial().loose(),
  { mutating: true },
);

// ------------------------------------------------------------------ updates

/** Blocks Core for up to 30 s. */
export const updateCheck = defineMethod(
  "update.check",
  empty,
  z.object({ current: z.string().default(""), latest: z.string().default(""), behind: z.union([z.boolean(), z.number()]).default(false), version: z.string().default(""), ok: z.boolean().default(false), reason: z.string().default("") }).loose(),
  { timeoutMs: 45_000 },
);
/** Up to 10 minutes; on a git checkout Core restarts itself, so the answer is usually lost. */
export const updateApply = defineMethod(
  "update.apply",
  empty,
  z.object({ updated: z.boolean().optional(), to: z.string().optional(), reason: z.string().optional(), restart_required: z.boolean().optional(), ...held }).loose(),
  { timeoutMs: 660_000, mutating: true },
);

// ------------------------------------------------------------------ hooks (Core's own computer)

export const hookCommand = z
  .object({ command: z.string().default(""), timeout: z.number().default(60), allow_write: z.array(z.string()).default([]), network: z.boolean().default(false) })
  .loose();
const hookGroup = z.object({ matcher: z.string().default(""), hooks: z.array(hookCommand).default([]) }).loose();
export const hooksList = defineMethod(
  "hooks.list",
  empty,
  z.object({ hooks: z.record(z.string(), z.array(hookGroup)).default({}), events: z.array(z.string()).default([]) }).loose(),
);
export const hooksAdd = defineMethod(
  "hooks.add",
  z.object({ event: z.string(), matcher: z.string(), command: z.string(), timeout: z.number(), network: z.boolean(), allow_write: z.array(z.string()) }),
  okOrHeld,
  { mutating: true },
);
export const hooksRemove = defineMethod("hooks.remove", z.object({ event: z.string(), index: z.number() }), okOrHeld, { mutating: true });
export const hooksTest = defineMethod(
  "hooks.test",
  z.object({ event: z.string(), match_key: z.string(), input: z.record(z.string(), z.unknown()) }),
  z
    .object({ ran_any: z.boolean().default(false), blocked: z.boolean().default(false), block_reason: z.string().default(""), notes: z.array(z.string()).default([]), ...held })
    .loose(),
  { mutating: true, timeoutMs: 120_000 },
);

declare module "../registry" {
  interface Methods {
    "auth.chatgpt.logout": typeof chatgptLogout;
    "auth.chatgpt.limits": typeof chatgptLimits;
    "auth.claude.status": typeof claudeStatus;
    "auth.claude.login": typeof claudeStart;
    "auth.claude.code": typeof claudeCode;
    "auth.claude.cancel": typeof claudeCancel;
    "auth.health": typeof authHealth;
    "vault.list": typeof vaultList;
    "vault.add": typeof vaultAdd;
    "vault.update": typeof vaultUpdate;
    "vault.remove": typeof vaultRemove;
    "vault.vaultwarden.configure": typeof vaultwardenConfigure;
    "vault.vaultwarden.sync": typeof vaultwardenSync;
    "vault.recovery.export": typeof vaultExport;
    "vault.recovery.restore": typeof vaultRestore;
    "browser.profile.list": typeof browserProfileList;
    "browser.profile.create": typeof browserProfileCreate;
    "browser.profile.share": typeof browserProfileShare;
    "browser.profile.remove": typeof browserProfileRemove;
    "usage.summary": typeof usageSummary;
    "capacity.get": typeof capacityGet;
    "capacity.set": typeof capacitySet;
    "update.check": typeof updateCheck;
    "update.apply": typeof updateApply;
    "hooks.list": typeof hooksList;
    "hooks.add": typeof hooksAdd;
    "hooks.remove": typeof hooksRemove;
    "hooks.test": typeof hooksTest;
  }
}
