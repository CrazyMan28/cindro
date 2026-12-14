/**
 * A fresh Core for the Safety tile's flow tests (P06): Auto with no Safety reviewer, as a
 * just-installed Core answers, plus a few rules, Standing OKs, a restore point and an activity
 * record so each section has something to show. A test overrides the methods it is about.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { createElement } from "react";
import { render, screen, within } from "@testing-library/react";
import { App } from "../../../src/app";
import { type FakeCore, FakeLink } from "../../../src/protocol/link/FakeLink";
import { memoryStore } from "../../../src/protocol/outbox";
import { connectedCore, type Obj } from "./connectedCore";

export const MODES = ["Auto", "Run Everything", "Ask", "Read-only"];
const HOUR = 3_600_000;
export const NOW = Date.now();

export function modeState(mode = "Auto", scout = "Ask"): Obj {
  return {
    rev: 3,
    mode,
    global_mode: mode,
    bot_overrides: scout ? { scout } : {},
    judge_shadow: true,
    profiles: {},
    modes: MODES,
    bots: [
      { id: "exec", name: "Cindro", global_mode: mode, approval_mode: mode, effective_mode: mode, inherits_global: true, override: "", stage: "trusted", stage_source: "global" },
      {
        id: "scout",
        name: "Scout",
        global_mode: mode,
        approval_mode: scout || mode,
        effective_mode: scout || mode,
        inherits_global: !scout,
        override: scout,
        stage: "inherit",
        stage_source: "user",
      },
    ],
  };
}

export const JUDGE_OFF: Obj = {
  state: "unconfigured",
  detail: "No Safety reviewer is set up.",
  operational: false,
  shadow: true,
  activation_required: true,
  evaluation_state: "not_run",
  evaluation_progress: { completed: 0, total: 0 },
  evaluation: {},
  health: { state: "unconfigured", reason: "" },
};

/** Core's own words (probe: fresh.security.overview); the app shows its own by the code. */
export const REVIEWER_ISSUE = {
  code: "reviewer_inactive",
  severity: "error",
  title: "Auto-review needs attention",
  detail: "The reviewer is inactive. Configure it, test the connection, run the safety evaluation and activate it.",
  recovery: "reviewer",
};

export const RULES = [
  { id: "r1", text: "Never send money", category: "deny", enabled: true },
  { id: "r2", text: "Ask before emailing someone new", category: "ask", enabled: true },
];

export const STANDING = { id: "g1", tool: "calendar.event.create", target: "calendar:primary", actor: "exec", until: NOW + 48 * HOUR };

export const SNAPSHOT = { id: "S-1-a", path: "/home/sam/notes/plan.md", size: 2048, at: NOW - HOUR, reason: "before write", session_id: "s1" };

export const ENTRY = { id: 7, ts: NOW - HOUR, tool: "gmail.send", ok: true, risk: "low", summary: "Sent mail to Dana", actor: "exec", remote: false, prev_hash: "a", hash: "b" };

export const INCIDENT = { kind: "denied_action", at: NOW - HOUR, summary: "policy.decide denied files.delete for scout", actor: "scout" };

export function safetyCore(): FakeCore {
  const c = connectedCore();
  c.handle("settings.get", () => ({ api_keys_set: {}, let_jarvis_use_computer: false }));
  c.handle("policy.mode.get", () => modeState());
  c.handle("policy.mode.set", () => ({ rev: 4 }));
  c.handle("security.overview", () => ({ ...modeState(), operational: false, reviewer: JUDGE_OFF, issues: [REVIEWER_ISSUE] }));
  c.handle("judge.status", () => JUDGE_OFF);
  c.handle("profile.list", () => ({ profiles: [], roles: [], providers: ["codex", "claude"], efforts: { codex: ["low", "medium", "high"] } }));
  c.handle("constitution.list", () => ({
    version: 2,
    rules: RULES,
    conflicts: [],
    history: [
      { version: 1, at: NOW - 2 * HOUR, by: "admin" },
      { version: 2, at: NOW - HOUR, by: "admin" },
    ],
  }));
  // Core refuses a rule with no id (ConstitutionRule::fromJson), in a preview too.
  const noId = { error: { code: "bad_request", message: "A rule needs an id, text of at most 1000 characters, and category ask, allow or deny (or legacy kind hard/preference)." } };
  const hasId = (p: Obj) => typeof (p.rule as Obj | undefined)?.id === "string" && (p.rule as Obj).id !== "";
  c.handle("constitution.preview", (p) => (hasId(p) ? { rule: p.rule, conflicts: [], precedence: "Never allow > Always ask > Allow without asking" } : noId));
  c.handle("constitution.set", (p) => (hasId(p) ? { version: 3 } : noId));
  c.handle("grants.list", () => ({
    rev: 3,
    rules: [],
    standing: [STANDING],
    grants: { scout: { mail: "y", files: "a" } },
    grant_origins: { scout: { mail: "user", files: "user" } },
    revoked: ["scout:files"],
  }));
  c.handle("grants.revoke", () => ({ rev: 4 }));
  c.handle("killswitch.list", () => ({ switches: [], global: false }));
  c.handle("killswitch.set", () => ({ ok: true, reconciliation: { busy_sessions: 2, busy_session_ids: ["s1", "s2"], pending_approvals: 0, clean: false } }));
  c.handle("killswitch.clear", () => ({ ok: true, reconciliation: { busy_sessions: 0, clean: true } }));
  c.handle("snapshot.list", () => ({ snapshots: [SNAPSHOT] }));
  c.handle("snapshot.restore", () => ({ ok: true }));
  c.handle("incidents.list", () => ({ incidents: [INCIDENT] }));
  c.handle("audit.list", () => ({ entries: [ENTRY] }));
  c.handle("audit.verify", () => ({ ok: true, rows: 7, head_id: 7, head_hash: "b" }));
  c.handle("audit.export", () => ({ ok: true, rows: 7, head_id: 7, head_hash: "b", path: "/home/sam/.local/share/jarvis/exports/audit-1.jsonl", jsonl: '{"id":7}\n' }));
  return c;
}

/** The held answer Core gives a security change while its computer was ever exposed (X5). */
export const held = (id: string): Obj => ({
  needs_approval: true,
  pending_approval: true,
  applied: false,
  state: "awaiting_authorization",
  approval_id: id,
  card: { title: "Change Security & Permissions", why: "This changes what bots may do alone.", risk: "high", choices: ["once", "deny"] },
});

/** Opens the Cindro sheet on Safety. */
export async function openSafety(c: FakeCore, link: FakeLink = new FakeLink(c, { outbox: memoryStore() })) {
  const history = createMemoryHistory({ initialEntries: ["/home?sheet=safety"] });
  render(createElement(App, { link, history }));
  const d = await screen.findByRole("dialog", { name: "Cindro" });
  const panel = await within(d).findByRole("region", { name: "Safety" });
  return { c, link, panel };
}
