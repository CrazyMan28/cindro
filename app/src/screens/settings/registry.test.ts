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

  it("a row with no card says why: Core has no card for it (P01)", () => {
    expect(Object.keys(NO_CARD).sort()).toEqual(["advanced", "capacity", "coding", "hooks", "houseRules", "lock", "look", "machines", "notifications", "offSwitches", "quiet", "record", "restorePoints", "reviewer", "safetyCheck", "standingOks", "tools", "updates", "usage", "vault", "vms"]);
    for (const [id, why] of Object.entries(NO_CARD)) {
      expect(SETTINGS_ROWS.find((r) => r.id === id)?.card, id).toBeNull();
      expect(why.length, id).toBeGreaterThan(10);
    }
  });

  it("You, Connected and Safety have rows; About shows Core's facts until P-phases add its rows", () => {
    for (const t of ["you", "connected", "safety"] as const) expect(SETTINGS_ROWS.some((r) => r.tile === t), t).toBe(true);
  });

  it("About's expert rows live under Advanced (DESIGN §6.12): search opens Advanced", () => {
    for (const id of ["capacity", "hooks"]) expect(SETTINGS_ROWS.find((r) => r.id === id)?.in, id).toBe("advanced");
    expect(SETTINGS_ROWS.find((r) => r.id === "advanced")).toMatchObject({ tile: "about", section: true });
  });

  it("the host-only note counts only rows that are Core's own computer's: Updates isn't one", () => {
    expect(visibleRows("about", "phone").hidden).toBe(1);
    expect(visibleRows("about", "phone").rows.some((r) => r.id === "updates")).toBe(false);
    expect(visibleRows("about", "client").hidden).toBe(1);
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
