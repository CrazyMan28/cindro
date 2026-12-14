/** P08: a skill's Markdown read as blocks the app renders itself (no HTML is ever injected). */
import { describe, expect, it } from "vitest";
import { parseMarkdown } from "./markdown";

describe("parseMarkdown", () => {
  it("headings, paragraphs, lists and code blocks", () => {
    expect(parseMarkdown("# Plan\n\nThink first.\nThen act.\n\n- one\n- two\n\n1. first\n2. second\n\n```\nnpm test\n```")).toEqual([
      { type: "heading", level: 1, text: "Plan" },
      { type: "paragraph", text: "Think first. Then act." },
      { type: "list", ordered: false, items: ["one", "two"] },
      { type: "list", ordered: true, items: ["first", "second"] },
      { type: "code", text: "npm test" },
    ]);
  });

  it("frontmatter is not part of the page", () => {
    expect(parseMarkdown("---\nname: x\n---\nHello")).toEqual([{ type: "paragraph", text: "Hello" }]);
  });

  it("HTML stays text", () => {
    expect(parseMarkdown("<script>alert(1)</script>")).toEqual([{ type: "paragraph", text: "<script>alert(1)</script>" }]);
  });
});
