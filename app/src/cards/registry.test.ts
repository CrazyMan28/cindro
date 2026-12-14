/** S06: the card registry maps a kind to its card; anything unknown is a NoticeCard. */
import { describe, expect, it } from "vitest";
import { ApprovalCard } from "./ApprovalCard";
import { NoticeCard } from "./NoticeCard";
import { QuestionCard } from "./QuestionCard";
import { cardFor, cardKind, knownKinds } from "./registry";

describe("card registry", () => {
  it("maps approvals and questions to their cards", () => {
    expect(cardFor("approval")).toBe(ApprovalCard);
    expect(cardFor("question")).toBe(QuestionCard);
  });

  it("falls back to NoticeCard for a kind it doesn't know", () => {
    expect(cardFor("hologram")).toBe(NoticeCard);
    expect(cardFor("")).toBe(NoticeCard);
  });

  it("tells the thread which card a transcript card_type is, notice for anything unknown", () => {
    expect(cardKind("approval")).toBe("approval");
    expect(cardKind("question")).toBe("question");
    expect(cardKind("hologram")).toBe("notice");
    expect(cardKind("constructor")).toBe("notice");
  });

  it("never maps an inherited object key (toString, __proto__) to anything but NoticeCard", () => {
    expect(cardFor("toString")).toBe(NoticeCard);
    expect(cardFor("__proto__")).toBe(NoticeCard);
    expect(knownKinds()).toEqual(expect.arrayContaining(["approval", "question"]));
  });
});
