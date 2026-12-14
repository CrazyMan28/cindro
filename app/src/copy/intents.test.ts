import { describe, expect, it } from "vitest";
import { INTENTS, matchIntent } from "./intents";

describe("intent table (S05)", () => {
  it("matches a phrase anywhere in the draft, any case", () => {
    expect(matchIntent("Can you OPEN MY INBOX please")?.id).toBe("inbox");
    expect(matchIntent("set up my phone")?.id).toBe("pair");
    expect(matchIntent("pair my phone")?.id).toBe("pair");
  });
  it("matches nothing in ordinary text or an empty draft", () => {
    expect(matchIntent("write me a haiku")).toBeUndefined();
    expect(matchIntent("")).toBeUndefined();
    expect(matchIntent("   ")).toBeUndefined();
  });
  it("matches whole words only", () => {
    expect(matchIntent("reopen my inboxes")).toBeUndefined();
  });
  it("every entry has a chip label (the chip draws the Tab key, so no ↵) and a place to go", () => {
    for (const i of INTENTS) {
      expect(i.label).toMatch(/^(Open|Show) /); // S11: the pair intent shows its card in a chat
      expect(i.label).not.toContain("↵");
      expect(i.to.startsWith("/")).toBe(true);
      expect(i.phrases.length).toBeGreaterThan(0);
    }
  });
});

describe("S11 card intents", () => {
  it("the pair intent shows the pair card in the chat", () => {
    expect(matchIntent("set up my phone")).toMatchObject({ id: "pair", card: "pair", label: "Show the pair card" });
  });
});
