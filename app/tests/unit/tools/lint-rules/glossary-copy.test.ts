import { describe, expect, it } from "vitest";
import rule, { BANNED, SHOWN } from "../../../../tools/lint-rules/glossary-copy.js";
import { glossary } from "../../../../src/copy/glossary";
import { SRC, tester } from "./tester";

const copy = `${SRC}/copy/strings.ts`;
const screen = `${SRC}/screens/home/Home.tsx`;
const banned = (term: string, shown: string) => ({ messageId: "banned", data: { term, shown } });
const deadEnd = { messageId: "deadEnd" };

describe("glossary-copy terms", () => {
  it("bans exactly the internal words in src/copy/glossary.ts", () => {
    expect([...BANNED].sort()).toEqual(glossary.flatMap((g) => g.banned).sort());
  });

  it("shows exactly the words in src/copy/glossary.ts", () => {
    expect(SHOWN).toBeDefined();
    for (const g of glossary) for (const b of g.banned) expect(SHOWN[b]).toBe(g.shown);
  });
});

tester.run("cindro/glossary-copy", rule, {
  valid: [
    { code: 'export const s = { chat: "Open the chat", ok: "Needs your OK" };', filename: copy },
    // Keys, method names and ids are not copy.
    { code: 'export const s = { session: "Open the chat" };', filename: copy },
    { code: 'link.call("session.send", {})', filename: screen },
    { code: '<Row key="session" data-kind="job" />', filename: screen },
    { code: '<div className={b ? "session-row" : "row"} />', filename: screen },
    { code: "<p>{session.title}</p>", filename: screen },
    { code: 'const items = [{ id: "session", label: "Chat" }];', filename: screen },
    { code: '<NextLane label="Pair" steps={[{ id: "session", label: "Pair", state: "done" }]} />', filename: screen },
    // In copy, schema literals, switch cases and lookups by key are not copy either.
    { code: 'export const k = z.literal("session");', filename: copy },
    { code: 'export const f = (k: string) => { switch (k) { case "session": return "Chat"; default: return ""; } };', filename: copy },
    { code: 'const m: Record<string, string> = {}; export const f = () => m["session"];', filename: copy },
    // Words that merely contain a term are fine.
    { code: 'export const s = "Sessionless approvals of grants"; ', filename: `${SRC}/protocol/x.ts` },
    { code: 'export const s = "Grantham jobsite";', filename: copy },
    // The allowed phrases (DESIGN.md §9).
    { code: "<p>Safety reviewer is on</p>", filename: screen },
    { code: '<a href="/p">Privacy Policy</a>', filename: screen },
    { code: "<p>Browser profiles</p>", filename: screen },
    { code: "<p>Add a home-screen widget</p>", filename: screen },
    { code: "<button>Grant microphone access</button>", filename: screen },
    { code: 'export const s = "Grant access";', filename: copy },
    // Detailed-only places may use internal words.
    { code: 'export const detailed = { worker: "Worker for Atlas" };', filename: copy },
    { code: 'export const s = { detailed: { worker: "Worker for Atlas" } };', filename: copy },
    { code: "<p>Worker for Atlas</p>", filename: `${SRC}/screens/bot/WorkerDetailed.tsx` },
    { code: "<p>Worker for Atlas</p>", filename: `${SRC}/screens/bot/WorkerDetailedOnly.tsx` },
    { code: "<p>Worker for Atlas</p>", filename: `${SRC}/screens/bot/detailed/Workers.tsx` },
    { code: "<Detailed><p>Worker for Atlas</p></Detailed>", filename: screen },
    { code: '<DetailedOnly><p title="Job 4">{"jobs"}</p></DetailedOnly>', filename: screen },
    { code: "<p>Worker for Atlas</p>", filename: "C:\\repo\\app\\src\\screens\\detailed\\Workers.tsx" },
    // Tests and style files are not copy.
    { code: "<p>Your session ended</p>", filename: `${SRC}/ui/Thing.test.tsx` },
    { code: "<p>Your session ended</p>", filename: "C:\\repo\\app\\src\\ui\\Thing.test.tsx" },
    { code: "globalStyle(\".x::after\", { content: '\"Session\"' });", filename: `${SRC}/ui/ui.css.ts` },
    // An action in place is not a dead end.
    { code: "<Button>Open Settings</Button>", filename: screen },
  ],
  invalid: [
    { code: 'export const s = "Your session ended";', filename: copy, errors: [banned("session", "chat")] },
    { code: 'export const s = { a: "The daemon is down" };', filename: copy, errors: [{ messageId: "banned" }] },
    { code: "export const s = (n: number) => `${n} jobs running`;", filename: copy, errors: [{ messageId: "banned" }] },
    { code: 'export const s = "Kill switch on";', filename: copy, errors: [{ messageId: "banned" }] },
    { code: 'export const s = "Add an MCP server";', filename: copy, errors: [{ messageId: "banned" }] },
    { code: "<p>Approve this approval</p>", filename: screen, errors: [{ messageId: "banned" }] },
    { code: '<Button title="Open plugin" />', filename: screen, errors: [{ messageId: "banned" }] },
    { code: '<input placeholder="Connector name" />', filename: screen, errors: [{ messageId: "banned" }] },
    { code: '<img alt="jarvisd logo" />', filename: screen, errors: [{ messageId: "banned" }] },
    // Every banned word in a string, not only the first.
    { code: "<p>Your session ended and the job stopped</p>", filename: screen, errors: [banned("session", "chat"), banned("job", "task")] },
    { code: 'export const s = "Sessions, jobs and plugins";', filename: copy, errors: [{ messageId: "banned" }, { messageId: "banned" }, { messageId: "banned" }] },
    // Plurals, hyphens and line breaks.
    { code: 'export const s = "Two task queues";', filename: copy, errors: [banned("task queues", "Queue")] },
    { code: 'export const s = "Kill switches";', filename: copy, errors: [{ messageId: "banned" }] },
    { code: 'export const s = "Kill-switch on";', filename: copy, errors: [{ messageId: "banned" }] },
    { code: 'export const s = "Audit logs";', filename: copy, errors: [{ messageId: "banned" }] },
    { code: 'export const s = "Daemons";', filename: copy, errors: [{ messageId: "banned" }] },
    { code: 'export const s = "Model profiles";', filename: copy, errors: [{ messageId: "banned" }] },
    { code: 'export const s = "Judges";', filename: copy, errors: [{ messageId: "banned" }] },
    { code: 'export const s = "Two policies";', filename: copy, errors: [{ messageId: "banned" }] },
    { code: "<p>Open the audit\n      log</p>", filename: screen, errors: [{ messageId: "banned" }] },
    // "reviewer" only in "Safety reviewer"; "provider" and "schedule" even as verbs.
    { code: "<p>The reviewer blocked this</p>", filename: screen, errors: [banned("reviewer", "Safety reviewer")] },
    { code: "<button>Schedule a call</button>", filename: screen, errors: [{ messageId: "banned" }] },
    { code: "<p>Choose a provider</p>", filename: screen, errors: [{ messageId: "banned" }] },
    { code: "<p>Grant it</p>", filename: screen, errors: [{ messageId: "banned" }] },
    // Strings inside JSX expressions and attribute expressions.
    { code: '<p>{"Your session ended"}</p>', filename: screen, errors: [{ messageId: "banned" }] },
    { code: "<p>{`${n} jobs running`}</p>", filename: screen, errors: [{ messageId: "banned" }] },
    { code: '<p>{b && "Session over"}</p>', filename: screen, errors: [{ messageId: "banned" }] },
    { code: "<button title={`Open ${x} plugin`} />", filename: screen, errors: [{ messageId: "banned" }] },
    { code: '<button title={b ? "Session" : "Chat"} />', filename: screen, errors: [{ messageId: "banned" }] },
    // The text props of the app's own components.
    { code: '<CommitButton effect="stop 3 jobs" onClick={f}>Stop</CommitButton>', filename: screen, errors: [{ messageId: "banned" }] },
    { code: '<div aria-description="Daemon status" />', filename: screen, errors: [{ messageId: "banned" }] },
    {
      code: '<ErrorState what="The daemon stopped" why="The worker crashed" action={a} />',
      filename: screen,
      errors: [banned("daemon", "Cindro Core"), banned("worker", "task")],
    },
    {
      code: '<EmptyState title="x" body="No sessions yet" action={{ label: "Open plugin", onClick: f }} />',
      filename: screen,
      errors: [{ messageId: "banned" }, { messageId: "banned" }],
    },
    { code: '<ReceiptPill tone="done" parts={["Approved", "by your session"]} />', filename: screen, errors: [{ messageId: "banned" }] },
    { code: '<NextLane label="Pair" steps={[{ id: "a", label: "Add a connector", state: "done" }]} />', filename: screen, errors: [{ messageId: "banned" }] },
    { code: '<AskCindro panel="Policies" onAsk={f} />', filename: screen, errors: [{ messageId: "banned" }] },
    { code: 'const items = [{ label: "Plugins" }, { title: "Snapshots" }];', filename: screen, errors: [{ messageId: "banned" }, { messageId: "banned" }] },
    // Only *Detailed.tsx, *DetailedOnly.tsx and /detailed/ under src/ are exempt.
    { code: "<p>Show sessions</p>", filename: `${SRC}/ui/DetailedToggle.tsx`, errors: [{ messageId: "banned" }] },
    { code: "<p>Show sessions</p>", filename: `${SRC}/screens/detailedView/Sessions.tsx`, errors: [{ messageId: "banned" }] },
    { code: "<p>Show sessions</p>", filename: "/home/me/detailed/cindro/app/src/screens/Home.tsx", errors: [{ messageId: "banned" }] },
    // Paths: Windows separators, and a tests/ folder above the app is not a test.
    { code: 'export const s = "Your session ended";', filename: "C:\\repo\\app\\src\\copy\\strings.ts", errors: [{ messageId: "banned" }] },
    { code: 'export const s = "Your session ended";', filename: "/home/ci/tests/cindro/app/src/copy/strings.ts", errors: [{ messageId: "banned" }] },
    // Dead ends (P.no-dead-ends, DESIGN.md §0 rule 4): put the action in place instead.
    { code: 'export const s = "Open a terminal and run this command";', filename: copy, errors: [deadEnd, deadEnd] },
    { code: "<p>Go to Settings to fix it</p>", filename: screen, errors: [deadEnd] },
    { code: '<ErrorState what="It stopped" why="Paste this in a terminal" action={a} />', filename: screen, errors: [deadEnd] },
    { code: "<p>{`Run the command ${cmd}`}</p>", filename: screen, errors: [deadEnd] },
  ],
});
