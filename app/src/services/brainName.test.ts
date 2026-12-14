/** S11: a brain's name for people, from what Core lists (live Core labels API brains "openai"). */
import { describe, expect, it } from "vitest";
import { brainName } from "./onboarding";

describe("brainName", () => {
  it("keeps Core's own label for a CLI brain", () => {
    expect(brainName({ id: "codex", label: "Codex" })).toBe("Codex");
  });

  it("names an API brain by its vendor, even when Core labels it with the bare word", () => {
    expect(brainName({ id: "api:openai", label: "openai" })).toBe("OpenAI API");
    expect(brainName({ id: "api:anthropic", label: "" })).toBe("Anthropic API");
    expect(brainName({ id: "api:gemini", label: "gemini" })).toBe("Gemini API");
  });

  it("never shows a raw id", () => {
    expect(brainName({ id: "api:somevendor", label: "" })).toBe("Another brain");
    expect(brainName({ id: "mystery", label: "" })).toBe("Another brain");
  });
});
