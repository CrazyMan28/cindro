/**
 * P01, found live: Core builds its stock voice labels with QString::fromLatin1 on UTF-8 text, so
 * "Paul — neutral" arrives as "Paul â\u0080\u0094 neutral". The app repairs such text and leaves
 * real Latin-1 words ("café", "Ångström") alone.
 */
import { describe, expect, it } from "vitest";
import { unMojibake } from "./mojibake";

describe("unMojibake", () => {
  it("repairs UTF-8 read as Latin-1", () => {
    expect(unMojibake("Paul â\u0080\u0094 neutral (EN)")).toBe(
      "Paul — neutral (EN)",
    );
    expect(unMojibake("RenÃ©e")).toBe("Renée");
  });

  it("leaves good text alone", () => {
    for (const s of ["Paul — neutral (EN)", "café", "Ångström", "plain", ""])
      expect(unMojibake(s)).toBe(s);
  });
});
