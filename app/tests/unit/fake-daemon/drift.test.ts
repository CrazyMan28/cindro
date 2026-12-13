/**
 * F07 review: the nightly drift check re-records a cassette from live jarvisd and compares it
 * with the committed one. What changes on every run (timestamps, session/thread/job ids,
 * request ids, the handoff note, how many times Core sent an event) is not drift; a renamed
 * method or event, a key that appeared or went away, or a value of another type is.
 */
import { describe, expect, it } from "vitest";
import { readCassette, type Cassette, type Frame } from "../../fake-daemon/cassette";
import { diffCassettes } from "../../fake-daemon/drift";

const committed = readCassette("api-chat-turn.json");

/** The cassette with `edit` applied to every frame's JSON. */
function edited(c: Cassette, edit: (f: Record<string, unknown>, frame: Frame) => Record<string, unknown> | undefined): Cassette {
  return {
    ...c,
    frames: c.frames.flatMap((frame) => {
      const out = edit(JSON.parse(frame.text) as Record<string, unknown>, frame);
      return out ? [{ ...frame, text: JSON.stringify(out) }] : [];
    }),
  };
}

/** Rewrites every string and number the way a fresh run would change them. */
function freshRun(c: Cassette): Cassette {
  const text = JSON.stringify(c)
    .replace(/sess_[0-9a-f]{32}/g, "sess_0123456789abcdef0123456789abcdef")
    .replace(/api_[0-9a-f]{16}/g, "api_fedcba9876543210")
    .replace(/(\\"(?:ts|created|updated)\\":)\d+/g, "$11800000000000")
    .replace(/running on [a-z]+ \(model-1\)/g, "running on claude (model-1)");
  const out = JSON.parse(text) as Cassette;
  // Request ids counted from 11.
  return edited(out, (f) => (typeof f.id === "number" ? { ...f, id: f.id + 10 } : f));
}

const sendOf = (c: Cassette, method: string) => c.frames.find((f) => f.dir === "send" && f.text.includes(`"method":"${method}"`));

describe("cassette drift", () => {
  it("finds none between a cassette and itself", () => {
    expect(diffCassettes(committed, committed)).toEqual([]);
  });

  it("ignores timestamps, session/thread ids, request ids and the handoff note", () => {
    expect(diffCassettes(committed, freshRun(committed))).toEqual([]);
  });

  it("ignores how many times Core sent an event", () => {
    const meter = committed.frames.find((f) => f.text.includes('"event":"context.meter"'));
    const twice: Cassette = { ...committed, frames: committed.frames.flatMap((f) => (f === meter ? [f, f] : [f])) };
    expect(diffCassettes(committed, twice)).toEqual([]);
  });

  it("reports a renamed method", () => {
    expect(sendOf(committed, "session.switch_brain")).toBeDefined();
    const renamed = edited(committed, (f) => (f.method === "session.switch_brain" ? { ...f, method: "session.set_brain" } : f));
    expect(diffCassettes(committed, renamed).join("\n")).toMatch(/session\.switch_brain[\s\S]*session\.set_brain|session\.set_brain[\s\S]*session\.switch_brain/);
  });

  it("reports an event that went away or a session event kind that changed", () => {
    const noMeter = edited(committed, (f) => (f.event === "context.meter" ? undefined : f));
    expect(diffCassettes(committed, noMeter).join("\n")).toContain("context.meter");
    const renamedKind = edited(committed, (f) => {
      const data = f.data as { ev?: { kind?: string } } | undefined;
      return data?.ev?.kind === "final" ? { ...f, data: { ...data, ev: { ...data.ev, kind: "turn_done" } } } : f;
    });
    expect(diffCassettes(committed, renamedKind).join("\n")).toMatch(/final|turn_done/);
  });

  it("reports a reply key that appeared or went away, with its path", () => {
    const fewer = edited(committed, (f) => {
      const r = f.result as Record<string, unknown> | undefined;
      if (!r || !("bot_id" in r)) return f;
      const rest = { ...r };
      delete rest.bot_id;
      return { ...f, result: { ...rest, bot_ref: "exec" } };
    });
    const drift = diffCassettes(committed, fewer).join("\n");
    expect(drift).toContain("bots.standing");
    expect(drift).toContain("result.bot_id");
    expect(drift).toContain("result.bot_ref");
  });

  it("reports a value that changed type", () => {
    const typed = edited(committed, (f) => {
      const r = f.result as Record<string, unknown> | undefined;
      return r && "handoff_tokens" in r ? { ...f, result: { ...r, handoff_tokens: "71" } } : f;
    });
    expect(diffCassettes(committed, typed).join("\n")).toMatch(/result\.handoff_tokens[\s\S]*number[\s\S]*string|result\.handoff_tokens[\s\S]*string[\s\S]*number/);
  });
});
