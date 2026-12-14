/** S11: a brain's name for people, from what Core lists (live Core labels API brains "openai"). */
import { describe, expect, it } from "vitest";
import { brainName } from "./onboarding";

describe("brainName", () => {
  it("names the Codex brain ChatGPT, the account it signs in with, whichever id Core gives it", () => {
    expect(brainName({ id: "chatgpt", label: "Codex" })).toBe("ChatGPT");
    expect(brainName({ id: "codex", label: "Codex" })).toBe("ChatGPT");
  });

  it("keeps Core's own label for a CLI brain it has no name for", () => {
    expect(brainName({ id: "gemini_cli", label: "Gemini CLI" })).toBe("Gemini CLI");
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
