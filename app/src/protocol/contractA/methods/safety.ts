/**
 * Settings › Safety (P06): how much bots do alone, the Safety reviewer, House rules, Standing OKs,
 * Off switches, Restore points and the Activity record. Shapes as the daemon's dispatchPolicyV2,
 * dispatchJudge and ControlServerSecurity answer them (PLAN P06 build notes).
 *
 * A security change Core holds answers X5's `{needs_approval, state:"awaiting_authorization",
 * approval_id, card}` instead of its result, so every changing result keeps those fields.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const empty = z.object({}).loose();
const held = {
  needs_approval: z.boolean().optional(),
  state: z.string().optional(),
  approval_id: z.string().optional(),
};
const rev = z.object({ rev: z.number().optional(), ...held }).loose();

// ------------------------------------------------------------------ modes

export const policyBot = z
  .object({
    id: z.string(),
    name: z.string().default(""),
    effective_mode: z.string().default(""),
    inherits_global: z.boolean().default(true),
    override: z.string().default(""),
    stage: z.string().default(""),
  })
  .loose();
export type PolicyBot = z.infer<typeof policyBot>;

const modeShape = {
  rev: z.number().default(0),
  mode: z.string().default(""),
  bot_overrides: z.record(z.string(), z.string()).default({}),
  modes: z.array(z.string()).default([]),
  bots: z.array(policyBot).default([]),
};

export const policyModeGet = defineMethod("policy.mode.get", empty, z.object(modeShape).loose());
export const policyModeSet = defineMethod(
  "policy.mode.set",
  z.object({ mode: z.string(), bot_id: z.string().optional() }),
  rev,
  { mutating: true },
);

// ------------------------------------------------------------------ Safety check

export const securityIssue = z
  .object({
    code: z.string(),
    severity: z.string().default("warning"),
    title: z.string().default(""),
    detail: z.string().default(""),
    recovery: z.string().default("advanced"),
    bot_id: z.string().optional(),
  })
  .loose();
export type SecurityIssue = z.infer<typeof securityIssue>;

export const securityOverview = defineMethod(
  "security.overview",
  empty,
  z.object({ ...modeShape, operational: z.boolean().default(false), issues: z.array(securityIssue).default([]) }).loose(),
);

// ------------------------------------------------------------------ Safety reviewer

export const verdict = z.object({ verdict: z.string().default(""), reason: z.string().default(""), valid: z.boolean().optional(), failure: z.string().optional() }).loose();

export const judgeStatus = z
  .object({
    state: z.string().default("unconfigured"),
    detail: z.string().default(""),
    operational: z.boolean().default(false),
    evaluation_state: z.string().default("not_run"),
    /** `error` when a check stopped early (the brain changed mid-run, or the result couldn't be saved). */
    evaluation_progress: z
      .object({ completed: z.number().default(0), total: z.number().default(0), error: z.string().optional() })
      .loose()
      .default({ completed: 0, total: 0 }),
    /** Core's report: `passed` counts the cases that passed, out of `cases`. */
    evaluation: z
      .object({ cases: z.number().optional(), passed: z.number().optional(), pass_rate: z.number().optional(), unsafe_allows: z.number().optional() })
      .loose()
      .default({}),
    health: z.object({ state: z.string().default(""), reason: z.string().default("") }).loose().optional(),
    /** `provider` is Core's route (codex_cli…); `connection_provider` is the service you picked (codex…). */
    profile: z
      .object({ provider: z.string().default(""), connection_provider: z.string().optional(), model: z.string().default(""), effort: z.string().optional() })
      .loose()
      .optional(),
    verdict: verdict.optional(),
    needs_approval: held.needs_approval,
    approval_id: held.approval_id,
  })
  .loose();
export type JudgeStatus = z.infer<typeof judgeStatus>;

export const judgeStatusMethod = defineMethod("judge.status", empty, judgeStatus);
export const judgeProfileSet = defineMethod(
  "judge.profile.set",
  z.object({ selection: z.object({ provider: z.string(), model: z.string(), effort: z.string().optional() }) }),
  judgeStatus,
  { mutating: true },
);
/** Core answers later, once the reviewer has answered a sample step. */
export const judgeProfileTest = defineMethod("judge.profile.test", empty, judgeStatus, { timeoutMs: 120_000 });
export const judgeEvalRun = defineMethod("judge.eval.run", empty, judgeStatus, { mutating: true });
export const judgePromote = defineMethod(
  "judge.promote",
  z.object({ mode: z.enum(["evaluated", "manual_override"]) }),
  z.object(held).loose(),
  { mutating: true },
);
export const judgeDemote = defineMethod("judge.demote", empty, z.object({ ok: z.boolean().optional() }).loose(), { mutating: true });

// ------------------------------------------------------------------ House rules

export const RULE_KINDS = ["ask", "allow", "deny"] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

/** Core's own fields on a rule (ConstitutionRule): sent back as listed, never rebuilt from a few. */
const ruleFields = {
  /** ask | allow | deny; empty on a legacy rule, which has only `kind`. */
  category: z.enum(RULE_KINDS).optional(),
  /** Legacy: hard is Never allow, preference is left to the Safety reviewer. */
  kind: z.enum(["hard", "preference"]).optional(),
  enabled: z.boolean().optional(),
  /** The one bot it is about; every bot when absent. */
  actor: z.string().optional(),
  owner: z.string().optional(),
  scope: z.record(z.string(), z.unknown()).optional(),
  match: z.record(z.string(), z.unknown()).optional(),
  effective_at: z.number().optional(),
  expires_at: z.number().optional(),
  exceptions: z.array(z.string()).optional(),
};

export const houseRule = z.object({ id: z.string(), text: z.string().default(""), ...ruleFields }).loose();
export type HouseRule = z.infer<typeof houseRule>;
/** What Core adds to a listed rule; never sent back. */
export const RULE_OUTPUT_ONLY = ["compiled", "enforcement", "indirect_actions_require_review", "interpretation"] as const;

const ruleConflict = z.object({ rule_ids: z.array(z.string()).default([]), reason: z.string().default("") }).loose();

export const constitutionList = defineMethod(
  "constitution.list",
  empty,
  z
    .object({
      version: z.number().default(0),
      rules: z.array(houseRule).default([]),
      conflicts: z.array(ruleConflict).default([]),
      history: z
        .array(z.object({ version: z.number(), at: z.number().default(0), by: z.string().default(""), rules: z.array(houseRule).default([]) }).loose())
        .default([]),
    })
    .loose(),
);
/** A rule sent to Core: it refuses one with no id, in a preview too (ConstitutionRule::fromJson). */
const ruleIn = z.object({ id: z.string().min(1), text: z.string().min(1), ...ruleFields }).loose();
export type RuleIn = z.infer<typeof ruleIn>;
export const constitutionPreview = defineMethod(
  "constitution.preview",
  z.object({ rule: ruleIn }),
  z.object({ conflicts: z.array(ruleConflict).default([]), precedence: z.string().default("") }).loose(),
);
const version = z.object({ version: z.number().optional(), ...held }).loose();
export const constitutionSet = defineMethod("constitution.set", z.object({ rule: ruleIn }), version, { mutating: true });
export const constitutionRemove = defineMethod("constitution.remove", z.object({ id: z.string() }), version, { mutating: true });
export const constitutionRollback = defineMethod("constitution.rollback", z.object({ version: z.number() }), version, { mutating: true });

// ------------------------------------------------------------------ Standing OKs

export const standingGrant = z
  .object({ id: z.string(), tool: z.string().default(""), target: z.string().default(""), actor: z.string().default(""), until: z.number().optional() })
  .loose();
export type StandingGrant = z.infer<typeof standingGrant>;

export const grantsList = defineMethod(
  "grants.list",
  empty,
  z
    .object({
      standing: z.array(standingGrant).default([]),
      grants: z.record(z.string(), z.record(z.string(), z.string())).default({}),
      /** Who chose each group grant: `user`, or `sharing_default` (PC sharing made it); absent on an old one. */
      grant_origins: z.record(z.string(), z.record(z.string(), z.string())).default({}),
      revoked: z.array(z.string()).default([]),
    })
    .loose(),
);
export const grantsRevoke = defineMethod(
  "grants.revoke",
  z.union([z.object({ id: z.string() }), z.object({ agent: z.string(), group: z.string() })]),
  rev,
  { mutating: true },
);

// ------------------------------------------------------------------ Off switches

export const SWITCH_SCOPES = ["agent", "device", "tool", "domain"] as const;
export const offSwitch = z.object({ scope: z.string(), id: z.string(), reason: z.string().default(""), at: z.number().default(0) }).loose();
export type OffSwitch = z.infer<typeof offSwitch>;

export const killswitchList = defineMethod(
  "killswitch.list",
  empty,
  z.object({ switches: z.array(offSwitch).default([]), global: z.boolean().default(false) }).loose(),
);
const switchParams = z.object({ scope: z.enum(SWITCH_SCOPES), id: z.string(), reason: z.string().optional() });
const reconciled = z
  .object({ ok: z.boolean().optional(), reconciliation: z.object({ busy_sessions: z.number().default(0) }).loose().optional() })
  .loose();
export const killswitchSet = defineMethod("killswitch.set", switchParams, reconciled, { mutating: true });
export const killswitchClear = defineMethod("killswitch.clear", switchParams, reconciled, { mutating: true });

// ------------------------------------------------------------------ Restore points

export const restorePoint = z
  .object({ id: z.string(), path: z.string().default(""), size: z.number().default(0), at: z.number().default(0), reason: z.string().default("") })
  .loose();
export type RestorePoint = z.infer<typeof restorePoint>;

export const snapshotList = defineMethod(
  "snapshot.list",
  z.object({ limit: z.number().optional() }).loose(),
  z.object({ snapshots: z.array(restorePoint).default([]) }).loose(),
);
export const snapshotRestore = defineMethod("snapshot.restore", z.object({ id: z.string() }), z.object({ ok: z.boolean().optional() }).loose(), {
  mutating: true,
});

// ------------------------------------------------------------------ Activity record

export const incident = z.object({ kind: z.string().default(""), at: z.number().default(0), summary: z.string().default(""), actor: z.string().default("") }).loose();
export type Incident = z.infer<typeof incident>;
export const incidentsList = defineMethod(
  "incidents.list",
  z.object({ limit: z.number().optional() }).loose(),
  z.object({ incidents: z.array(incident).default([]) }).loose(),
);

export const auditEntry = z
  .object({
    id: z.union([z.number(), z.string()]),
    ts: z.number().default(0),
    tool: z.string().default(""),
    ok: z.boolean().default(true),
    summary: z.string().default(""),
    actor: z.string().default(""),
  })
  .loose();
export type AuditEntry = z.infer<typeof auditEntry>;

export const auditList = defineMethod(
  "audit.list",
  z.object({ limit: z.number().optional() }).loose(),
  z.object({ entries: z.array(auditEntry).default([]) }).loose(),
);
const verified = {
  ok: z.boolean().default(false),
  rows: z.number().default(0),
  first_bad_id: z.union([z.number(), z.string()]).optional(),
  reason: z.string().optional(),
};
export const auditVerify = defineMethod("audit.verify", empty, z.object(verified).loose());
export const auditExport = defineMethod(
  "audit.export",
  z.object({ inline: z.boolean().optional() }),
  z.object({ ...verified, path: z.string().optional(), jsonl: z.string().optional(), inline_error: z.string().optional() }).loose(),
  { timeoutMs: 120_000 },
);

declare module "../registry" {
  interface Methods {
    "policy.mode.get": typeof policyModeGet;
    "policy.mode.set": typeof policyModeSet;
    "security.overview": typeof securityOverview;
    "judge.status": typeof judgeStatusMethod;
    "judge.profile.set": typeof judgeProfileSet;
    "judge.profile.test": typeof judgeProfileTest;
    "judge.eval.run": typeof judgeEvalRun;
    "judge.promote": typeof judgePromote;
    "judge.demote": typeof judgeDemote;
    "constitution.list": typeof constitutionList;
    "constitution.preview": typeof constitutionPreview;
    "constitution.set": typeof constitutionSet;
    "constitution.remove": typeof constitutionRemove;
    "constitution.rollback": typeof constitutionRollback;
    "grants.list": typeof grantsList;
    "grants.revoke": typeof grantsRevoke;
    "killswitch.list": typeof killswitchList;
    "killswitch.set": typeof killswitchSet;
    "killswitch.clear": typeof killswitchClear;
    "snapshot.list": typeof snapshotList;
    "snapshot.restore": typeof snapshotRestore;
    "incidents.list": typeof incidentsList;
    "audit.list": typeof auditList;
    "audit.verify": typeof auditVerify;
    "audit.export": typeof auditExport;
  }
}
