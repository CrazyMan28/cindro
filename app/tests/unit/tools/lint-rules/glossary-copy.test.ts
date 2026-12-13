import { describe, expect, it } from "vitest";
import rule, { BANNED } from "../../../../tools/lint-rules/glossary-copy.js";
import { glossary } from "../../../../src/copy/glossary";
import { SRC, tester } from "./tester";

const copy = `${SRC}/copy/strings.ts`;
const screen = `${SRC}/screens/home/Home.tsx`;

describe("glossary-copy terms", () => {
  it("bans exactly the internal words in src/copy/glossary.ts", () => {
    expect([...BANNED].sort()).toEqual(glossary.flatMap((g) => g.banned).sort());
  });
});

tester.run("cindro/glossary-copy", rule, {
  valid: [
    { code: 'export const s = { chat: "Open the chat", ok: "Needs your OK" };', filename: copy },
    // Keys, method names and ids are not copy.
    { code: 'export const s = { session: "Open the chat" };', filename: copy },
    { code: 'link.call("session.send", {})', filename: screen },
    { code: '<Row key="session" data-kind="job" />', filename: screen },
    // Words that merely contain a term are fine.
    { code: 'export const s = "Sessionless approvals of grants"; ', filename: `${SRC}/protocol/x.ts` },
    { code: 'export const s = "Grantham jobsite";', filename: copy },
    // Detailed-only places may use internal words.
    { code: 'export const detailed = { worker: "Worker for Atlas" };', filename: copy },
    { code: "<p>Worker for Atlas</p>", filename: `${SRC}/screens/bot/WorkerDetailed.tsx` },
    { code: "<p>Worker for Atlas</p>", filename: `${SRC}/screens/bot/detailed/Workers.tsx` },
    { code: "<Detailed><p>Worker for Atlas</p></Detailed>", filename: screen },
  ],
  invalid: [
    { code: 'export const s = "Your session ended";', filename: copy, errors: [{ messageId: "banned", data: { term: "session", shown: "chat" } }] },
    { code: 'export const s = { a: "The daemon is down" };', filename: copy, errors: [{ messageId: "banned" }] },
    { code: "export const s = (n: number) => `${n} jobs running`;", filename: copy, errors: [{ messageId: "banned" }] },
    { code: 'export const s = "Kill switch on";', filename: copy, errors: [{ messageId: "banned" }] },
    { code: 'export const s = "Add an MCP server";', filename: copy, errors: [{ messageId: "banned" }] },
    { code: "<p>Approve this approval</p>", filename: screen, errors: [{ messageId: "banned" }] },
    { code: '<Button title="Open plugin" />', filename: screen, errors: [{ messageId: "banned" }] },
    { code: '<input placeholder="Connector name" />', filename: screen, errors: [{ messageId: "banned" }] },
    { code: '<img alt="jarvisd logo" />', filename: screen, errors: [{ messageId: "banned" }] },
  ],
});
