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

  it("a page that opens with a rule keeps everything (only a block of key: value lines is frontmatter)", () => {
    expect(parseMarkdown("---\nIntro words\n\n---\nMore words")).toEqual([
      { type: "rule" },
      { type: "paragraph", text: "Intro words" },
      { type: "rule" },
      { type: "paragraph", text: "More words" },
    ]);
  });

  it("a code block closes only with the fence that opened it", () => {
    expect(parseMarkdown("```\na\n~~~\nb\n```\nafter")).toEqual([
      { type: "code", text: "a\n~~~\nb" },
      { type: "paragraph", text: "after" },
    ]);
    expect(parseMarkdown("~~~~\nx\n```\n~~~\ny\n~~~~")).toEqual([{ type: "code", text: "x\n```\n~~~\ny" }]);
  });

  it("HTML stays text", () => {
    expect(parseMarkdown("<script>alert(1)</script>")).toEqual([{ type: "paragraph", text: "<script>alert(1)</script>" }]);
  });
});
