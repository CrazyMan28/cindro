/**
 * P08 review: a schema that exists to drop what the app must never keep (a skill's path, a
 * command's target, a memory's source) fails closed. In production a shape mismatch elsewhere logs
 * a diagnostic and passes Core's answer on; for these methods the raw answer would carry the
 * private fields into the cache (persisted to disk), so the call fails instead.
 */
import { describe, expect, it } from "vitest";
import "../contractA/methods";
import { ShapeError } from "../contractA/errors";
import { FakeCore, FakeLink } from "./FakeLink";

function link(answers: Record<string, unknown>) {
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  for (const [m, a] of Object.entries(answers)) c.handle(m, () => a);
  return new FakeLink(c, { strict: false });
}

describe("schemas that strip private fields fail closed", () => {
  it("a malformed skills.list never hands back a path, even in production", async () => {
    const l = link({ "skills.list": { skills: [{ name: "planning", pinned: "yes", path: "/home/sam/skills/planning/SKILL.md" }] } });
    await l.connect();
    const seen: string[] = [];
    l.onDiagnostic((d) => { seen.push(d.kind); });
    await expect(l.call("skills.list", {})).rejects.toBeInstanceOf(ShapeError);
    expect(seen).toContain("shape");
  });

  it("the same for command.list's target, memory.list's source and skills.get's path", async () => {
    const l = link({
      "command.list": { commands: [{ name: 3, action_target: "scripts/x.sh" }] },
      "memory.list": { memories: [{ id: 1, text: "x", source_ref: "s_forge" }] },
      "skills.get": { frontmatter: "x", body: "", path: "/home/sam/x" },
    });
    await l.connect();
    await expect(l.call("command.list", {})).rejects.toBeInstanceOf(ShapeError);
    await expect(l.call("memory.list", { owner: "forge" })).rejects.toBeInstanceOf(ShapeError);
    await expect(l.call("skills.get", { name: "x" })).rejects.toBeInstanceOf(ShapeError);
  });

  it("a method with nothing private still passes Core's answer on in production", async () => {
    const l = link({ "ui.manifest.get": { commands: "not a list" } });
    await l.connect();
    await expect(l.call("ui.manifest.get", {})).resolves.toEqual({ commands: "not a list" });
  });
});
