/** L03: a live card's revisions fold into one thread item (PLAN L03 build notes). */
import { describe, expect, it } from "vitest";
import { threadItems, type Row } from "./thread";

const row = (seq: number, ev: Record<string, unknown>): Row => ({ seq, ts: 1_000 + seq, ev });
const card = (seq: number, title: string, spec: unknown, cardId = "widget_a") => row(seq, { kind: "chat_card", card_id: cardId, card_type: "widget", title, spec });

describe("chat_card revisions", () => {
  it("keep the first one's place and take the newest title and spec", () => {
    const items = threadItems([
      row(0, { kind: "message", role: "user", text: "show cpu" }),
      card(1, "CPU", { type: "text", text: "v1" }),
      row(2, { kind: "message", role: "assistant", text: "here" }),
      card(3, "CPU now", { type: "text", text: "v2" }),
    ], { detail: "simple" });
    const cards = items.filter((i) => i.type === "card");
    expect(cards).toHaveLength(1);
    expect(items.map((i) => i.type)).toEqual(["message", "card", "message"]);
    expect(cards[0]).toMatchObject({ cardId: "widget_a", cardType: "widget", title: "CPU now", spec: { type: "text", text: "v2" } });
  });

  it("different cards stay apart", () => {
    const items = threadItems([card(1, "A", {}, "widget_a"), card(2, "B", {}, "widget_b")], { detail: "simple" });
    expect(items.filter((i) => i.type === "card").map((i) => (i.type === "card" ? i.cardId : ""))).toEqual(["widget_a", "widget_b"]);
  });
});
