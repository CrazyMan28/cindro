import { describe, expect, it } from "vitest";
import { parseSlash, slashGroups, type SlashSources } from "./slash";

const SRC: SlashSources = {
  manifest: [
    { name: "new", kind: "session", description: "fresh" },
    { name: "stop", kind: "session", description: "cancel" },
    { name: "goal", kind: "session", description: "goal" },
    { name: "y", kind: "session", description: "approve" },
    { name: "n", kind: "session", description: "deny" },
    { name: "home", kind: "navigate", target: "home", description: "Home" },
    { name: "canvas", kind: "navigate", target: "canvas", description: "Canvas" },
    { name: "help", kind: "help", description: "help" },
  ],
  commands: [{ name: "watch-video", description: "Watch" }],
  skills: [{ name: "internal_docs", description: "Docs" }],
  agents: [{ name: "researcher", description: "Digs" }],
  bots: [{ id: "exec", name: "Cindro", role: "Your executive" }],
  brains: { brain: "codex", models: ["fast-model", "deep-model"] },
};

describe("/ menu groups (S05)", () => {
  it("builds Commands, Skills, Agents, Bots and Brains in that order", () => {
    const g = slashGroups(SRC, "");
    expect(g.map((x) => x.name)).toEqual(["Commands", "Skills", "Agents", "Bots", "Brains"]);
    expect(g[0]?.items.map((i) => i.label)).toEqual(["/stop", "/goal", "/home", "/watch-video"]);
  });
  it("filters by the text after /, any case, and drops empty groups", () => {
    const g = slashGroups(SRC, "DEEP");
    expect(g.map((x) => x.name)).toEqual(["Brains"]);
    expect(g[0]?.items[0]).toMatchObject({ label: "deep-model", pick: { kind: "brain", brain: "codex", model: "deep-model" } });
  });
  it("gives each item what picking it does", () => {
    const all = slashGroups(SRC, "").flatMap((x) => x.items);
    expect(all.find((i) => i.label === "/home")?.pick).toEqual({ kind: "navigate", to: "/home" });
    expect(all.find((i) => i.label === "@Cindro")?.pick).toEqual({ kind: "bot", id: "exec" });
    expect(all.find((i) => i.label === "/internal_docs")?.pick).toEqual({ kind: "insert", text: "/internal_docs " });
  });
});

describe("parseSlash (S05)", () => {
  it("reads a known command and its arguments", () => {
    expect(parseSlash("/watch-video https://x.invalid", SRC)).toEqual({ kind: "command", name: "watch-video", args: "https://x.invalid" });
    expect(parseSlash("/internal_docs  what now ", SRC)).toEqual({ kind: "skill", name: "internal_docs", args: "what now" });
    expect(parseSlash("/researcher find it", SRC)).toEqual({ kind: "agent", name: "researcher", args: "find it" });
    expect(parseSlash("/goal ship it", SRC)).toEqual({ kind: "goal", args: "ship it" });
    expect(parseSlash("/stop", SRC)).toEqual({ kind: "stop" });
  });
  it("is plain text when it isn't a / command it knows", () => {
    expect(parseSlash("/shrug ok", SRC)).toEqual({ kind: "text" });
    expect(parseSlash("hello /stop", SRC)).toEqual({ kind: "text" });
    expect(parseSlash("/y", SRC)).toEqual({ kind: "text" });
  });
});
