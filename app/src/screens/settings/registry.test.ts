/**
 * S12: the Settings rows and the setup cards are one map. Every row stands for a setup card kind
 * (S11), and every kind that is a setting has a row; per-item kinds (one memory, one bot, one step)
 * have none. Search finds rows across tiles and says which words matched.
 */
import { describe, expect, it } from "vitest";
import { setupKinds } from "../../cards/SetupCard/kinds";
import { SHEETS } from "../../routes/search";
import { ITEM_KINDS, NO_CARD, SETTINGS_ROWS, searchRows, visibleRows } from "./registry";

describe("the Settings registry", () => {
  it("every row has a real card kind, a tile and a unique id", () => {
    const kinds = new Set(setupKinds());
    const ids = new Set<string>();
    for (const r of SETTINGS_ROWS) {
      if (r.card === null) expect(Object.keys(NO_CARD), r.id).toContain(r.id);
      else expect(kinds.has(r.card), r.id).toBe(true);
      expect(SHEETS).toContain(r.tile);
      expect(ids.has(r.id), r.id).toBe(false);
      ids.add(r.id);
    }
  });

  it("every card kind that is a setting has a row, and only per-item kinds have none", () => {
    const withRow = new Set(SETTINGS_ROWS.map((r) => r.card).filter((k) => k !== null));
    const without = setupKinds().filter((k) => !withRow.has(k));
    expect(without.sort()).toEqual([...ITEM_KINDS].sort());
    expect([...ITEM_KINDS].sort()).toEqual(["bot_update", "memory_edit", "memory_remove", "objective", "progress"]);
  });

  it("a row with no card says what is missing and who owns it: a unit or a Core gap (P01)", () => {
    expect(Object.keys(NO_CARD).sort()).toEqual(["lock", "look", "notifications", "quiet"]);
    for (const [id, gap] of Object.entries(NO_CARD)) {
      expect(SETTINGS_ROWS.find((r) => r.id === id)?.card, id).toBeNull();
      expect(gap.why.length, id).toBeGreaterThan(10);
      expect(gap.owner, id).toMatch(/^(?:[A-Z]\d{2}|Core gap)$/);
    }
    // Core has no card kind for these: the gap is Core's, not a reason no card could exist.
    for (const id of ["look", "quiet", "notifications"]) {
      expect(NO_CARD[id]?.owner, id).toBe("Core gap");
      expect(NO_CARD[id]?.why, id).toMatch(/no .* card kind/);
    }
  });

  it("Lock is a security switch in Safety, not in You (BRIEF §3)", () => {
    const lock = SETTINGS_ROWS.find((r) => r.id === "lock");
    expect(lock).toMatchObject({ tile: "safety", toggle: "lock" });
    expect(lock?.section).toBeUndefined();
  });

  it("You, Connected and Safety have rows; About shows Core's facts until P-phases add its rows", () => {
    for (const t of ["you", "connected", "safety"] as const) expect(SETTINGS_ROWS.some((r) => r.tile === t), t).toBe(true);
  });

  it("host-only rows are hidden on a client or a phone, and say so once", () => {
    const host = visibleRows("connected", "admin");
    const phone = visibleRows("connected", "phone");
    const client = visibleRows("connected", "client");
    expect(host.hidden).toBe(0);
    expect(host.rows.some((r) => r.id === "extension")).toBe(true);
    for (const v of [phone, client]) {
      expect(v.rows.some((r) => r.hostOnly)).toBe(false);
      expect(v.hidden).toBeGreaterThan(0);
    }
  });
});

describe("search", () => {
  it("finds rows by label or by their words, in any tile, ignoring case", () => {
    expect(searchRows("VOICE", "admin").map((h) => h.row.id)).toContain("voice");
    expect(searchRows("phone", "admin").map((h) => h.row.id)).toContain("pair");
    expect(searchRows("permission", "admin").map((h) => h.row.tile)).toContain("safety");
    expect(searchRows("gmail", "admin").map((h) => h.row.id)).toContain("accounts");
  });

  it("gives the matched part of the label to highlight", () => {
    const hit = searchRows("voi", "admin").find((h) => h.row.id === "voice");
    expect(hit?.parts).toEqual([{ text: "Voi", match: true }, { text: "ce", match: false }]);
  });

  it("finds nothing for nothing, and never a hidden host-only row", () => {
    expect(searchRows("", "admin")).toEqual([]);
    expect(searchRows("   ", "admin")).toEqual([]);
    expect(searchRows("extension", "phone")).toEqual([]);
    expect(searchRows("zzqx", "admin")).toEqual([]);
  });
});
