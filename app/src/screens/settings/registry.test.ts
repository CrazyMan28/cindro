/**
 * S12: the Settings rows and the setup cards are one map. Every row stands for a setup card kind
 * (S11), and every kind that is a setting has a row or lives on a bot's page (BRIEF §2 rule 2);
 * per-item kinds (one memory, one bot, one step) have none. Search finds rows across tiles and
 * says which words matched.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { setupKinds } from "../../cards/SetupCard/kinds";
import { SHEETS } from "../../routes/search";
import { BOT_PAGE_KINDS, hiddenHere, ITEM_KINDS, NO_CARD, SETTINGS_ROWS, searchRows, visibleRows } from "./registry";

/** The card kinds Core's `cleanCard` accepts (daemon/src/ControlServerOnboarding.cpp). */
function coreCardKinds(): string[] {
  const text = readFileSync(join(import.meta.dirname, "../../../../daemon/src/ControlServerOnboarding.cpp"), "utf8");
  const body = /QJsonObject cleanCard\([\s\S]*?static const QHash<QString, QStringList> fields = \{([\s\S]*?)\n\s*\};/.exec(text)?.[1] ?? "";
  return [...body.matchAll(/\{QStringLiteral\("([a-z_]+)"\), \{/g)].map((m) => m[1] ?? "");
}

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

  // An explicit table: a swapped mapping (calls → workspace, say) fails here.
  it("each row stands for exactly its card kind", () => {
    expect(Object.fromEntries(SETTINGS_ROWS.map((r) => [r.id, r.card]))).toEqual({
      names: "identity",
      look: null,
      voice: "voice",
      quiet: null,
      notifications: null,
      brain: "model",
      team: "bot",
      briefing: "briefing",
      routines: "automation",
      accounts: "connections",
      tools: null,
      pair: "pair",
      devices: "device",
      extension: "device",
      coding: null,
      calls: "calls",
      folders: "workspace",
      machines: null,
      vms: null,
      computer: "permissions",
      lock: null,
      // P06's Safety sections: only the bots' step has a card kind.
      safetyCheck: null,
      botPermissions: "bot_permission",
      reviewer: null,
      houseRules: null,
      standingOks: null,
      offSwitches: null,
      restorePoints: null,
      record: null,
      // P07's Vault (in Safety) and About's sections: none has a card kind.
      vault: null,
      accountAccess: "connector_access",
      usage: null,
      updates: null,
      advanced: null,
      capacity: null,
      hooks: null,
    });
  });

  it("every card kind that is a setting has a row or a bot-page home; only per-item kinds have neither", () => {
    const withRow = new Set(SETTINGS_ROWS.map((r) => r.card).filter((k) => k !== null));
    const without = setupKinds().filter((k) => !withRow.has(k) && !BOT_PAGE_KINDS.has(k));
    expect(without.sort()).toEqual([...ITEM_KINDS].sort());
    expect([...ITEM_KINDS].sort()).toEqual(["bot_update", "memory_edit", "memory_remove", "objective", "progress"]);
    // BRIEF §2 rule 2: a bot's memory lives on its page (S08's panel, Library › Memory).
    expect([...BOT_PAGE_KINDS].sort()).toEqual(["memory", "memory_review"]);
  });

  it("a row with no card says what is missing and who owns it: a unit or a Core gap (P01)", () => {
    expect(Object.keys(NO_CARD).sort()).toEqual(["advanced", "capacity", "coding", "hooks", "houseRules", "lock", "look", "machines", "notifications", "offSwitches", "quiet", "record", "restorePoints", "reviewer", "safetyCheck", "standingOks", "tools", "updates", "usage", "vault", "vms"]);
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

  it("the app knows every card kind Core's cleanCard accepts, and no other", () => {
    const core = coreCardKinds();
    expect(core.length).toBeGreaterThan(15);
    expect([...setupKinds()].sort()).toEqual([...core].sort());
  });

  it("every tile has rows: You, Connected and Safety, and About since P07", () => {
    for (const t of ["you", "connected", "safety", "about"] as const) expect(SETTINGS_ROWS.some((r) => r.tile === t), t).toBe(true);
    expect(SETTINGS_ROWS.filter((r) => r.tile === "about").map((r) => r.id)).toEqual(["usage", "updates", "advanced", "capacity", "hooks"]);
  });

  it("the rows set on Cindro's page say where they open (P02)", () => {
    const opens = Object.fromEntries(SETTINGS_ROWS.flatMap((r) => ("opens" in r ? [[r.id, r.opens]] : [])));
    expect(opens).toEqual({ brain: "brain", briefing: "chief", routines: "routines" });
    // Team opens the team page through S12's `place`.
    expect(SETTINGS_ROWS.find((r) => r.id === "team")?.place).toBe("/team");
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
      expect(v.rows.some((r) => r.id === "extension")).toBe(false);
      expect(v.hidden).toBeGreaterThan(0);
    }
  });

  // X8: some methods are refused only on a phone (channel_not_allowed), so hiding is per role.
  it("a row can be hidden on a phone and still shown on a client", () => {
    expect(hiddenHere({ hiddenOn: ["phone"] }, "phone")).toBe(true);
    expect(hiddenHere({ hiddenOn: ["phone"] }, "client")).toBe(false);
    expect(hiddenHere({ hiddenOn: ["client", "phone"] }, "client")).toBe(true);
    expect(hiddenHere({}, "phone")).toBe(false);
    expect(hiddenHere({ hiddenOn: ["client", "phone"] }, "admin")).toBe(false);
  });
});

describe("search", () => {
  const ids = (q: string, role: "admin" | "phone" = "admin") => searchRows(q, role).map((h) => h.row.id);

  it("finds rows by label or by their words, in any tile, ignoring case", () => {
    expect(ids("VOICE")).toContain("voice");
    expect(ids("phone")).toContain("pair");
    expect(searchRows("permission", "admin").map((h) => h.row.tile)).toContain("safety");
    expect(ids("gmail")).toContain("accounts");
  });

  it("gives the matched part of the label to highlight", () => {
    const hit = searchRows("voi", "admin").find((h) => h.row.id === "voice");
    expect(hit?.parts).toEqual([{ text: "Voi", match: true }, { text: "ce", match: false }]);
  });

  it("marks every word a query term starts, not just the first", () => {
    const hit = searchRows("pair phone", "admin").find((h) => h.row.id === "pair");
    expect(hit?.parts.filter((p) => p.match).map((p) => p.text)).toEqual(["Pair", "phone"]);
    expect(ids("pair phone")).toEqual(["pair"]);
  });

  it("says which of a row's words matched when its label doesn't hold the query", () => {
    const hit = searchRows("gmail", "admin").find((h) => h.row.id === "accounts");
    expect(hit?.parts.some((p) => p.match)).toBe(false);
    expect(hit?.matched).toBe("gmail");
    expect(searchRows("voi", "admin").find((h) => h.row.id === "voice")?.matched).toBeUndefined();
  });

  it("matches the starts of words, never across two words", () => {
    // "Phone calls" holds "e c" across its two words; each term must start a word of its own.
    expect(ids("e c")).not.toContain("calls");
    expect(ids("y a")).toEqual([]);
    expect(ids("ame")).toEqual([]);
  });

  it("takes any characters as plain text", () => {
    for (const q of ["(", ".", "*", "[a", "\\"]) expect(ids(q), q).toEqual([]);
  });

  it("ranks a label that starts with the query first, then a word in the label, then the row's words", () => {
    const a = ids("a");
    expect(a.indexOf("accounts")).toBeLessThan(a.indexOf("brain"));
    expect(a.indexOf("accountAccess")).toBeLessThan(a.indexOf("brain"));
    expect(ids("phone").slice(0, 2).sort()).toEqual(["calls", "pair"]);
  });

  it("finds nothing for nothing, and never a hidden host-only row", () => {
    expect(searchRows("", "admin")).toEqual([]);
    expect(searchRows("   ", "admin")).toEqual([]);
    expect(searchRows("extension", "phone")).toEqual([]);
    expect(searchRows("zzqx", "admin")).toEqual([]);
  });
});
