/** S11: a raw `CINDRO_CARD` line from a model is never shown (Core strips it; the app does too). */
import { describe, expect, it } from "vitest";
import { stripCardLines, threadItems, type Row } from "./thread";

describe("raw card lines", () => {
  it("drops every CINDRO_CARD line and keeps the rest", () => {
    expect(stripCardLines("Hi!\nCINDRO_CARD {\"kind\":\"pair\"}\nBye")).toBe("Hi!\nBye");
    expect(stripCardLines("  CINDRO_CARD {}")).toBe("");
    expect(stripCardLines("Talk about CINDRO_CARD lines")).toBe("Talk about CINDRO_CARD lines");
  });

  it("a message that was only a card line is not shown at all", () => {
    const rows: Row[] = [
      { seq: 0, ts: 1, ev: { kind: "message", role: "assistant", text: "CINDRO_CARD {\"kind\":\"pair\"}" } },
      { seq: 1, ts: 2, ev: { kind: "message", role: "assistant", text: "Here.\nCINDRO_CARD {}" } },
    ];
    const items = threadItems(rows, { detail: "simple" });
    expect(items.map((i) => (i.type === "message" ? i.full : i.type))).toEqual(["Here."]);
  });
});
