/** F06: the outbox (ARCHITECTURE 4.4), against the vectors Rust shares (tests/vectors/outbox.json). */
import { describe, expect, it, vi } from "vitest";
import vectors from "../../tests/vectors/outbox.json";
import { browserStore, classifySend, memoryStore, Outbox, type OutboxItem, type SendReply } from "./outbox";

const msg = (text: string, session_id = "s1") => ({ session_id, text });
let ids = 0;
const fresh = (store = memoryStore()) =>
  new Outbox(store, { now: () => 1_000, timeZone: () => "Europe/Berlin", newId: () => `rid-${String(++ids)}` });

describe("outbox: what a reply means", () => {
  it.each(vectors.classify)("$reply → $is", ({ reply, is }) => {
    expect(classifySend(reply as SendReply)).toBe(is);
  });
});

describe("outbox: flushing (shared vectors)", () => {
  it.each(vectors.flush)("$name", async (v) => {
    const box = fresh();
    for (const t of v.queue) box.enqueue(msg(t));
    const replies = [...v.replies] as SendReply[];
    const sentTexts: string[] = [];
    await box.flush((item) => {
      const r = replies.shift();
      if (!r) throw new Error(`no reply scripted for ${item.text}`);
      if (r.ok) sentTexts.push(item.text);
      return Promise.resolve(r);
    });
    if ("then_flush_replies" in v) {
      await box.flush((item) => Promise.reject(new Error(`${item.text} was sent again`)));
    }
    expect(sentTexts).toEqual(v.sent);
    expect(box.items().map((i) => i.text)).toEqual(v.left);
    expect(box.items().filter((i) => i.failed).map((i) => i.text)).toEqual(v.failed);
  });
});

describe("outbox: items", () => {
  it("stamps request_id, time_zone and queued_at, and client_message_id is the request_id (Core honours it only then)", () => {
    const box = fresh();
    const a = box.enqueue({ ...msg("hi"), images: [{ name: "x.png" }] });
    expect(a).toMatchObject({ session_id: "s1", text: "hi", time_zone: "Europe/Berlin", queued_at: 1_000, images: [{ name: "x.png" }] });
    expect(a.request_id).toMatch(/^rid-/);
    expect(a.client_message_id).toBe(a.request_id);
  });

  it("a caller's lowercase UUID client_message_id becomes the request_id too; anything else is not sent as one", () => {
    const box = fresh();
    const bubble = "0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b";
    const b = box.enqueue({ ...msg("mine"), client_message_id: bubble });
    expect([b.request_id, b.client_message_id]).toEqual([bubble, bubble]);
    const c = box.enqueue({ ...msg("not a uuid"), client_message_id: "bubble-7" });
    expect(c.request_id).toMatch(/^rid-/);
    expect(c.client_message_id).toBe(c.request_id);
    const d = box.enqueue({ ...msg("upper"), client_message_id: bubble.toUpperCase() });
    expect(d.client_message_id).toBe(d.request_id);
    expect(d.request_id).toMatch(/^rid-/);
  });

  it("the same client_message_id twice is one item, not two", () => {
    const box = fresh();
    const bubble = "0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b";
    const first = box.enqueue({ ...msg("once"), client_message_id: bubble });
    const again = box.enqueue({ ...msg("once"), client_message_id: bubble });
    expect(again).toEqual(first);
    expect(box.items()).toHaveLength(1);
  });

  it("sends every attempt of an item with the same request_id", async () => {
    const box = fresh();
    box.enqueue(msg("once"));
    const seen: string[] = [];
    await box.flush((i) => { seen.push(i.request_id); return Promise.resolve({ ok: false, code: "timeout" }); });
    await box.flush((i) => { seen.push(i.request_id); return Promise.resolve({ ok: true, result: { idempotent_replay: true } }); });
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(seen[1]);
    expect(box.items()).toEqual([]);
  });

  it("one flush at a time: a second flush while one runs waits for it and sends nothing twice", async () => {
    const box = fresh();
    box.enqueue(msg("a"));
    box.enqueue(msg("b"));
    const sent: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const send = async (i: OutboxItem): Promise<SendReply> => {
      sent.push(i.text);
      if (i.text === "a") await gate;
      return { ok: true, result: { accepted: true } };
    };
    const first = box.flush(send);
    const second = box.flush(send);
    release();
    await Promise.all([first, second]);
    expect(sent).toEqual(["a", "b"]);
  });

  it("reports what a flush did", async () => {
    const box = fresh();
    box.enqueue(msg("ok"));
    box.enqueue(msg("bad"));
    box.enqueue(msg("later"));
    const replies: SendReply[] = [{ ok: true, result: { accepted: true } }, { ok: false, code: "forbidden", message: "no" }, { ok: false, code: "offline" }];
    const r = await box.flush(() => Promise.resolve(replies.shift() ?? { ok: false, code: "offline" }));
    expect(r.sent.map((i) => i.text)).toEqual(["ok"]);
    expect(r.failed.map((i) => [i.text, i.failed?.code])).toEqual([["bad", "forbidden"]]);
    expect(r.stopped).toBe("offline");
  });

  it("retry clears a failure and discard removes the item; unknown ids say false", async () => {
    const box = fresh();
    const a = box.enqueue(msg("a"));
    await box.flush(() => Promise.resolve({ ok: false, code: "no_session" }));
    expect(box.items()[0]?.failed?.code).toBe("no_session");
    expect(box.retry(a.request_id)).toBe(true);
    expect(box.items()[0]?.failed).toBeUndefined();
    expect(box.discard(a.request_id)).toBe(true);
    expect(box.items()).toEqual([]);
    expect(box.retry("nope")).toBe(false);
    expect(box.discard("nope")).toBe(false);
  });

  it("tells listeners on every change", async () => {
    const box = fresh();
    const counts: number[] = [];
    const off = box.onChange((items) => counts.push(items.length));
    box.enqueue(msg("a"));
    await box.flush(() => Promise.resolve({ ok: true, result: { accepted: true } }));
    off();
    box.enqueue(msg("b"));
    expect(counts).toEqual([1, 0]);
  });
});

describe("outbox: persistence", () => {
  it("survives a restart: items in order, failures and the resume cursor", async () => {
    const store = memoryStore();
    const box = fresh(store);
    box.enqueue(msg("one"));
    box.enqueue(msg("two"));
    await box.flush((i) => Promise.resolve(i.text === "one" ? { ok: false, code: "forbidden" } : { ok: false, code: "offline" }));
    box.cursor.note("s1", 12);
    box.cursor.setGseq(40);
    // Cursor moves are saved after a short wait; stopping the link writes the pending one.
    box.flushSaves();
    const again = fresh(store);
    expect(again.items().map((i) => [i.text, i.failed?.code ?? null])).toEqual([["one", "forbidden"], ["two", null]]);
    expect(again.cursor.lastSeq()).toEqual({ s1: 12 });
    expect(again.cursor.gseq).toBe(40);
  });

  it("starts empty from a missing or unreadable file instead of throwing", () => {
    for (const junk of [undefined, null, 42, "nope", { version: 9 }, { version: 1, items: "x" }]) {
      const box = new Outbox(memoryStore(junk));
      expect(box.items()).toEqual([]);
      expect(box.cursor.lastSeq()).toEqual({});
    }
  });

  it("drops stored items that are not well formed and keeps the rest", () => {
    const good: OutboxItem = { request_id: "r1", client_message_id: "c1", session_id: "s", text: "t", time_zone: "UTC", queued_at: 1 };
    const box = new Outbox(memoryStore({ version: 1, items: [good, { text: 3 }, null], last_seq: { s: 2, t: "x" } }));
    expect(box.items()).toEqual([good]);
    expect(box.cursor.lastSeq()).toEqual({ s: 2 });
  });

  it("browserStore keeps the file in localStorage under its key", () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => { data.set(k, v); },
    };
    const box = new Outbox(browserStore("cindro.test.outbox", storage));
    box.enqueue(msg("kept"));
    expect(JSON.parse(data.get("cindro.test.outbox") ?? "{}")).toMatchObject({ version: 1, items: [{ text: "kept" }] });
    expect(new Outbox(browserStore("cindro.test.outbox", storage)).items().map((i) => i.text)).toEqual(["kept"]);
  });
});

describe("outbox: saving", () => {
  type Saved = { last_seq: Record<string, number>; items: unknown[] };
  const spy = () => {
    const saves: Saved[] = [];
    return { saves, store: { load: () => undefined, save: (f: unknown) => { saves.push(structuredClone(f) as Saved); } } };
  };

  it("saves cursor moves once per window, never once per event", () => {
    vi.useFakeTimers();
    try {
      const { saves, store } = spy();
      const box = new Outbox(store, { saveDelayMs: 1000 });
      for (let seq = 1; seq <= 50; seq++) box.cursor.note("s", seq);
      box.cursor.setGseq(9);
      expect(saves).toHaveLength(0);
      vi.advanceTimersByTime(999);
      expect(saves).toHaveLength(0);
      vi.advanceTimersByTime(1);
      expect(saves).toHaveLength(1);
      expect(saves[0]?.last_seq).toEqual({ s: 50 });
      vi.advanceTimersByTime(5000);
      expect(saves).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves a new, sent, failed or discarded item at once, with any cursor move still pending", async () => {
    vi.useFakeTimers();
    try {
      const { saves, store } = spy();
      const box = new Outbox(store, { saveDelayMs: 1000 });
      box.cursor.note("s", 4);
      const a = box.enqueue(msg("a"));
      expect(saves).toHaveLength(1);
      expect(saves[0]?.last_seq).toEqual({ s: 4 });
      vi.advanceTimersByTime(5000);
      expect(saves).toHaveLength(1);
      await box.flush(() => Promise.resolve({ ok: false, code: "forbidden" }));
      expect(saves).toHaveLength(2);
      box.discard(a.request_id);
      expect(saves).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("flushSaves writes a pending cursor move now, and only once", () => {
    vi.useFakeTimers();
    try {
      const { saves, store } = spy();
      const box = new Outbox(store, { saveDelayMs: 1000 });
      box.flushSaves();
      expect(saves).toHaveLength(0);
      box.cursor.note("s", 7);
      box.flushSaves();
      expect(saves.map((f) => f.last_seq)).toEqual([{ s: 7 }]);
      vi.advanceTimersByTime(5000);
      expect(saves).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
