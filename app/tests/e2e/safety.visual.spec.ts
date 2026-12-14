import { expect, type Page, test } from "@playwright/test";

// P06 review fixes: Settings › Safety with data, at the phone size and the desktop size, dark and
// light. A stand-in Core answers the app's control socket in the page (Playwright's
// routeWebSocket), so the shots show the strip, the ladder, Standing OKs and Restore points as a
// real Core fills them, and the step ladder's held change "Waiting for your OK". The clock is
// fixed so "an hour ago" never moves.
const NOW = Date.UTC(2026, 11, 14, 10, 0, 0);
const HOUR = 3_600_000;
type Obj = Record<string, unknown>;

const modeState = (mode: string): Obj => ({
  rev: 3,
  mode,
  global_mode: mode,
  bot_overrides: { scout: "Ask" },
  judge_shadow: true,
  profiles: {},
  modes: ["Auto", "Run Everything", "Ask", "Read-only"],
  bots: [
    { id: "exec", name: "Cindro", global_mode: mode, approval_mode: mode, effective_mode: mode, inherits_global: true, override: "", stage: "trusted", stage_source: "global" },
    { id: "scout", name: "Scout", global_mode: mode, approval_mode: "Ask", effective_mode: "Ask", inherits_global: false, override: "Ask", stage: "inherit", stage_source: "user" },
  ],
});

const JUDGE_OFF: Obj = {
  state: "unconfigured",
  detail: "No reviewer is set up.",
  operational: false,
  shadow: true,
  activation_required: true,
  evaluation_state: "not_run",
  evaluation_progress: { completed: 0, total: 0 },
  evaluation: {},
  health: { state: "unconfigured", reason: "" },
};

// Core's own words; the app shows its own by the code.
const ISSUES = [
  { code: "reviewer_inactive", severity: "error", title: "Auto-review needs attention", detail: "The reviewer is inactive.", recovery: "reviewer" },
  { code: "rule_conflict", severity: "warning", title: "Rules conflict", detail: "Two rules disagree.", recovery: "rules" },
];

const ANSWERS: Record<string, (p: Obj) => unknown> = {
  ping: () => ({ pong: true }),
  "session.subscribe": (p) => ({ subscribed: p.session_ids }),
  "events.since": () => ({ events: [], has_more: false, last_gseq: 0 }),
  "bots.list": () => ({
    bots: [
      { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec" },
      { id: "scout", name: "Scout", kind: "specialist", standing_session_id: "s_scout", identity: { name: "Scout", body: "blob", colour: "#7FA88A" } },
    ],
  }),
  "bots.standing": (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }),
  "jobs.list": () => ({ jobs: [] }),
  "approval.pending": () => ({ approvals: [] }),
  "question.list": () => ({ questions: [] }),
  "phone.calls.list": () => ({ live: [] }),
  "status.get": () => ({ version: "1.4.2" }),
  "home.summary": () => ({}),
  "auth.health": () => ({}),
  "onboarding.get": () => ({ version: 2, phase: "completed", done: true, objectives: {} }),
  "settings.get": () => ({ api_keys_set: {}, user_name: "Sam", assistant_name: "Cindro", let_jarvis_use_computer: true, auth_lock_enabled: false }),
  "session.history": (p) => ({ events: [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: -1 }),
  "connector.list": () => ({ connections: [], grants: {}, scopes: [], google_oauth_configured: false }),
  "devices.overview": () => ({
    server: { id: "server", name: "cindro-core", kind: "server", online: true },
    devices: [{ id: "lap1", name: "Work laptop", kind: "laptop", role: "client", online: true }],
    machines: [],
    work_waiting: 0,
  }),
  "policy.mode.get": () => modeState("Auto"),
  "policy.mode.set": () => ({
    needs_approval: true,
    pending_approval: true,
    applied: false,
    state: "awaiting_authorization",
    approval_id: "ask-1",
    card: { title: "Change Security & Permissions", why: "This changes what bots may do alone.", risk: "high", choices: ["once", "deny"] },
  }),
  "security.overview": () => ({ ...modeState("Auto"), operational: false, reviewer: JUDGE_OFF, issues: ISSUES }),
  "judge.status": () => JUDGE_OFF,
  "recovery_pin.status": () => ({ set: true, approval_phones: [] }),
  "constitution.list": () => ({
    version: 2,
    rules: [
      { id: "r1", text: "Never send money", category: "deny", enabled: true },
      { id: "r2", text: "Ask before emailing someone new", category: "ask", enabled: true },
    ],
    conflicts: [],
    history: [{ version: 2, at: NOW - HOUR, by: "admin", rules: [] }],
  }),
  "grants.list": () => ({
    rev: 3,
    rules: [],
    standing: [{ id: "g1", tool: "calendar.event.create", target: "calendar:primary", actor: "exec", until: NOW + 48 * HOUR }],
    grants: { scout: { mail: "y" } },
    grant_origins: { scout: { mail: "user" } },
    revoked: [],
  }),
  "killswitch.list": () => ({ switches: [], global: false }),
  "snapshot.list": () => ({
    snapshots: [
      { id: "S-1-a", path: "/home/sam/Documents/Clients/2026/acme-master-services-agreement-v7-signed.pdf", size: 204_800, at: NOW - HOUR, reason: "before write", session_id: "s1" },
      { id: "S-2-b", path: "/home/sam/notes/plan.md", size: 2048, at: NOW - 3 * HOUR, reason: "before write", session_id: "s1" },
    ],
  }),
  "incidents.list": () => ({ incidents: [] }),
  "audit.list": () => ({ entries: [] }),
  "team.links.list": () => ({ links: [] }),
};

async function standInCore(page: Page) {
  await page.routeWebSocket(/\/control\/ws/, (ws) => {
    ws.onMessage((text) => {
      const f = JSON.parse(String(text)) as { id: number; method: string; params?: Obj };
      const answer = ANSWERS[f.method];
      ws.send(
        JSON.stringify(
          answer
            ? { v: 1, id: f.id, ok: true, result: answer(f.params ?? {}) }
            : { v: 1, id: f.id, ok: false, error: { code: "unknown_method", message: f.method } },
        ),
      );
    });
  });
}

async function openSafety(page: Page, theme: string, width: number, height: number) {
  await page.clock.setFixedTime(NOW);
  await standInCore(page);
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const frag = new URLSearchParams({ core: "ws://127.0.0.1:9/control/ws", key: "k" }).toString();
  await page.goto(`/home?theme=${theme}&sheet=safety#${frag}`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  const panel = page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Safety" });
  await expect(panel.getByText("2 things need a look")).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByRole("radio", { name: "Safety reviewer decides" })).toBeVisible();
  await expect(panel.getByText("2 restore points")).toBeVisible();
  await expect(panel.getByText("2 standing OKs")).toBeVisible();
  return panel;
}

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of [["compact", 390, 844], ["expanded", 1280, 800]] as const) {
    test(`safety ${theme} ${size}, with data`, async ({ page }) => {
      await openSafety(page, theme, width, height);
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`safety-${theme}-${size}.png`);
    });

    test(`safety ${theme} ${size}, a step change waiting for your OK`, async ({ page }) => {
      const panel = await openSafety(page, theme, width, height);
      await panel.getByRole("radio", { name: "Ask first" }).click();
      await panel.getByRole("button", { name: "Use this" }).click();
      await expect(panel.getByText("Waiting for your OK")).toBeVisible();
      await panel.getByText("Waiting for your OK").scrollIntoViewIfNeeded();
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`safety-${theme}-${size}-waiting.png`);
    });
  }
}
