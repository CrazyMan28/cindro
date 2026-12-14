/** F12 watches (FEATURES N.agent-desktop-mirror): shared, widest width wins, re-watch when stale. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoreError } from "../contractA/errors";
import { FakeCore, FakeLink } from "../link/FakeLink";
import { encodeFrame, type DesktopFrame } from "./binaryFrame";
import { fakeJpeg } from "./testFrames";
import { createDesktopWatches, STALE_MS } from "./watches";

const flush = () => vi.advanceTimersByTimeAsync(0);

function setup(opts: { refuse?: string; up?: boolean; clamp?: number } = {}) {
  const core = new FakeCore();
  let n = 0;
  core.handle("desktop.watch", (p) =>
    opts.refuse ? { error: { code: opts.refuse, message: "This desktop is asleep" } } : { watch_id: `w${String(++n)}`, desk_id: "exec:1", up: opts.up ?? true, mode: p.mode, width: Math.min(Number(p.width), opts.clamp ?? Infinity), fps: 4, frame_format: "jpeg", transport: "binary" },
  );
  core.handle("desktop.unwatch", () => ({ removed: true }));
  const link = new FakeLink(core);
  const watches = createDesktopWatches(link);
  const frame = (watchId: string) => { core.pushFrame(encodeFrame({ t: "desktop.frame", watch_id: watchId, desk_id: "exec:1" }, fakeJpeg(8))); };
  const watched = () => core.seen("desktop.watch");
  const unwatched = () => core.seen("desktop.unwatch").map((p) => p.watch_id);
  return { core, link, watches, frame, watched, unwatched };
}

const holder = () => {
  const frames: DesktopFrame[] = [];
  const errors: CoreError[] = [];
  let waiting = 0;
  return {
    frames,
    errors,
    waits: () => waiting,
    onFrame: (f: DesktopFrame) => frames.push(f),
    onError: (e: CoreError) => errors.push(e),
    onWaiting: () => { waiting++; },
  };
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("desktop watches", () => {
  it("re-watches after 6 s with no frame", async () => {
    expect(STALE_MS).toBe(6000);
    const t = setup();
    await t.link.connect();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, holder());
    await flush();
    await vi.advanceTimersByTimeAsync(STALE_MS - 100);
    expect(t.watched()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(t.watched()).toHaveLength(2);
    expect(t.unwatched()).toEqual(["w1"]);
  });

  it("holders of one target and mode share one Core watch and both get its frames", async () => {
    const t = setup();
    await t.link.connect();
    const a = holder(), b = holder();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, a);
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, b);
    await flush();
    expect(t.watched()).toEqual([{ session_id: "s1", mode: "thumb", width: 320 }]);
    t.frame("w1");
    t.frame("someone-else");
    expect([a.frames.length, b.frames.length]).toEqual([1, 1]);
    expect(a.frames[0]).toMatchObject({ watchId: "w1", deskId: "exec:1" });
  });

  it("the widest width wins: a wider holder re-watches, then the old watch is let go", async () => {
    const t = setup();
    await t.link.connect();
    const a = holder(), b = holder(), c = holder();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "live" }, a);
    await flush();
    const offB = t.watches.watch({ sessionId: "s1" }, { width: 960, mode: "live" }, b);
    await flush();
    expect(t.watched().map((p) => p.width)).toEqual([320, 960]);
    expect(t.unwatched()).toEqual(["w1"]);
    t.watches.watch({ sessionId: "s1" }, { width: 640, mode: "live" }, c);
    await flush();
    expect(t.watched()).toHaveLength(2);
    t.frame("w2");
    expect([a, b, c].map((h) => h.frames.length)).toEqual([1, 1, 1]);
    offB();
    await flush();
    expect(t.watched().map((p) => p.width)).toEqual([320, 960, 640]);
    expect(t.unwatched()).toEqual(["w1", "w2"]);
  });

  it("modes and targets are separate watches; a desk or bot target is sent as given", async () => {
    const t = setup();
    await t.link.connect();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, holder());
    t.watches.watch({ sessionId: "s1" }, { width: 960, mode: "live" }, holder());
    t.watches.watch({ deskId: "exec:1" }, { width: 320, mode: "thumb" }, holder());
    t.watches.watch({ botId: "exec" }, { width: 320, mode: "thumb" }, holder());
    await flush();
    expect(t.watched()).toEqual([
      { session_id: "s1", mode: "thumb", width: 320 },
      { session_id: "s1", mode: "live", width: 960 },
      { desk_id: "exec:1", mode: "thumb", width: 320 },
      { bot_id: "exec", mode: "thumb", width: 320 },
    ]);
    expect(t.watches.active()).toBe(4);
  });

  it("the last holder leaving unwatches", async () => {
    const t = setup();
    await t.link.connect();
    const offA = t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, holder());
    const offB = t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, holder());
    await flush();
    offA();
    await flush();
    expect(t.unwatched()).toEqual([]);
    offB();
    offB();
    await flush();
    expect(t.unwatched()).toEqual(["w1"]);
    expect(t.watches.active()).toBe(0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.watched()).toHaveLength(1);
  });

  it("leaving while the watch is still being made lets go of it once it answers", async () => {
    const t = setup();
    t.core.handle("desktop.watch", () => t.core.defer());
    await t.link.connect();
    const off = t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, holder());
    await flush();
    off();
    t.core.settle("desktop.watch", { watch_id: "late", desk_id: "d", up: true, mode: "thumb", width: 320, fps: 1, frame_format: "jpeg", transport: "binary" });
    await flush();
    expect(t.unwatched()).toEqual(["late"]);
  });

  it("release while a wider re-watch is pending lets go of the old watch and the new one", async () => {
    const t = setup();
    await t.link.connect();
    const offA = t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "live" }, holder());
    await flush();
    t.core.handle("desktop.watch", () => t.core.defer());
    const offB = t.watches.watch({ sessionId: "s1" }, { width: 960, mode: "live" }, holder());
    await flush();
    offA();
    offB();
    await flush();
    t.core.settle("desktop.watch", { watch_id: "w2", desk_id: "d", up: true, mode: "live", width: 960, fps: 4, frame_format: "jpeg", transport: "binary" });
    await flush();
    expect(t.unwatched().sort()).toEqual(["w1", "w2"]);
    expect(t.watches.watchIds()).toEqual([]);
  });

  it("release while a stale re-watch is pending lets go of the old watch and the new one", async () => {
    const t = setup();
    await t.link.connect();
    const off = t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, holder());
    await flush();
    t.core.handle("desktop.watch", () => t.core.defer());
    await vi.advanceTimersByTimeAsync(STALE_MS + 100);
    expect(t.watched()).toHaveLength(2);
    off();
    await flush();
    t.core.settle("desktop.watch", { watch_id: "w2", desk_id: "d", up: true, mode: "thumb", width: 320, fps: 1, frame_format: "jpeg", transport: "binary" });
    await flush();
    expect(t.unwatched().sort()).toEqual(["w1", "w2"]);
  });

  it("no frame for 6 s re-watches; frames keep a watch alive", async () => {
    const t = setup();
    await t.link.connect();
    const a = holder();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, a);
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    t.frame("w1");
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.watched()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.watched()).toHaveLength(2);
    expect(t.unwatched()).toEqual(["w1"]);
    t.frame("w1");
    t.frame("w2");
    expect(a.frames.map((f) => f.watchId)).toEqual(["w1", "w2"]);
  });

  it("waits for the link, and re-makes every watch after a reconnect", async () => {
    const t = setup();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, holder());
    await flush();
    expect(t.watched()).toHaveLength(0);
    await t.link.connect();
    await flush();
    expect(t.watched()).toHaveLength(1);
    t.core.drop();
    await flush();
    await t.link.retryNow();
    await flush();
    expect(t.watched()).toHaveLength(2);
    // Core's watches died with the old socket: nothing to unwatch.
    expect(t.unwatched()).toEqual([]);
  });

  it("tells holders why it cannot watch, and tries again after 6 s", async () => {
    const t = setup({ refuse: "no_agent_desktop" });
    await t.link.connect();
    const a = holder();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "live" }, a);
    await flush();
    expect(a.errors).toHaveLength(1);
    expect(a.errors[0]).toBeInstanceOf(CoreError);
    expect(a.errors[0]?.code).toBe("no_agent_desktop");
    await vi.advanceTimersByTimeAsync(6100);
    expect(t.watched()).toHaveLength(2);
  });

  it("dispose lets go of everything", async () => {
    const t = setup();
    await t.link.connect();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, holder());
    t.watches.watch({ sessionId: "s2" }, { width: 320, mode: "thumb" }, holder());
    await flush();
    t.watches.dispose();
    await flush();
    expect(t.unwatched().sort()).toEqual(["w1", "w2"]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.watched()).toHaveLength(2);
  });
});

describe("desktop watches: when to try again", () => {
  it("an up:false watch is not stale: no re-watch while the desktop sleeps", async () => {
    const t = setup({ up: false });
    await t.link.connect();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, holder());
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.watched()).toHaveLength(1);
    expect(t.unwatched()).toEqual([]);
  });

  it("desktop.changed up:true for the watched desktop starts the 6 s check; its first frame does too", async () => {
    const t = setup({ up: false });
    await t.link.connect();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, holder());
    t.watches.watch({ botId: "exec" }, { width: 320, mode: "thumb" }, holder());
    await flush();
    t.core.emit("desktop.changed", { session_id: "other", bot_id: "", desk_id: "x", up: true });
    t.core.emit("desktop.changed", { session_id: "s1", desk_id: "exec:1", state: "user_control" });
    await vi.advanceTimersByTimeAsync(STALE_MS + 100);
    expect(t.watched()).toHaveLength(2);
    t.core.emit("desktop.changed", { session_id: "s1", bot_id: "exec", desk_id: "exec:1", up: true });
    await vi.advanceTimersByTimeAsync(STALE_MS + 100);
    expect(t.watched()).toHaveLength(4);
    // A frame on an up:false watch means the desktop woke: it is checked from then on.
    const u = setup({ up: false });
    await u.link.connect();
    u.watches.watch({ sessionId: "s2" }, { width: 320, mode: "thumb" }, holder());
    await flush();
    await vi.advanceTimersByTimeAsync(20_000);
    u.frame("w1");
    await vi.advanceTimersByTimeAsync(STALE_MS + 100);
    expect(u.watched()).toHaveLength(2);
  });

  it("desktop.changed up:false stops the 6 s check and tells holders to wait", async () => {
    const t = setup();
    await t.link.connect();
    const a = holder();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, a);
    await flush();
    t.core.emit("desktop.changed", { session_id: "s1", desk_id: "exec:1", up: false });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(t.watched()).toHaveLength(1);
    expect(a.waits()).toBe(1);
  });

  it("errors are tried again with a growing pause, at most a minute apart", async () => {
    const t = setup({ refuse: "desktop_busy" });
    await t.link.connect();
    const a = holder();
    t.watches.watch({ sessionId: "s1" }, { width: 960, mode: "live" }, a);
    await flush();
    const at: number[] = [];
    const start = Date.now();
    let seen = 1;
    for (let s = 0; s < 400; s++) {
      await vi.advanceTimersByTimeAsync(1000);
      if (t.watched().length > seen) { seen = t.watched().length; at.push(Math.round((Date.now() - start) / 1000)); }
    }
    expect(at.slice(0, 5)).toEqual([6, 18, 42, 90, 150]);
    expect(at[5]).toBe(210);
    expect(a.errors.length).toBe(t.watched().length);
  });

  it("forbidden and bad_request are not tried again on their own; a new holder or a reconnect tries again", async () => {
    for (const code of ["forbidden", "bad_request"]) {
      const t = setup({ refuse: code });
      await t.link.connect();
      const a = holder();
      t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, a);
      await flush();
      await vi.advanceTimersByTimeAsync(300_000);
      expect(t.watched(), code).toHaveLength(1);
      expect(a.errors.map((e) => e.code)).toEqual([code]);
      t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, holder());
      await flush();
      expect(t.watched(), code).toHaveLength(2);
      t.core.drop();
      await flush();
      await t.link.retryNow();
      await flush();
      expect(t.watched(), code).toHaveLength(3);
    }
  });

  it("a holder that joins a watch waiting to try again hears its error at once", async () => {
    const t = setup({ refuse: "no_agent_desktop" });
    await t.link.connect();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "live" }, holder());
    await flush();
    const late = holder();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "live" }, late);
    expect(late.errors.map((e) => e.code)).toEqual(["no_agent_desktop"]);
    expect(t.watched()).toHaveLength(1);
  });

  it("a watch cut off by a disconnect is no error: holders wait, and it is made again on reconnect", async () => {
    const t = setup();
    t.core.handle("desktop.watch", () => t.core.defer());
    await t.link.connect();
    const a = holder();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, a);
    await flush();
    t.core.drop();
    await flush();
    expect(a.errors).toEqual([]);
    expect(a.waits()).toBe(1);
    t.core.handle("desktop.watch", () => ({ watch_id: "w9", desk_id: "d", up: true, mode: "thumb", width: 320, fps: 1, frame_format: "jpeg", transport: "binary" }));
    await t.link.retryNow();
    await flush();
    expect(t.watches.watchIds()).toEqual(["w9"]);
  });

  it("holders hear 'waiting' when the picture stops: a disconnect, 6 s with no frame, or a retry that worked", async () => {
    const t = setup();
    await t.link.connect();
    const a = holder();
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, a);
    await flush();
    expect(a.waits()).toBe(0);
    await vi.advanceTimersByTimeAsync(STALE_MS + 100);
    expect(a.waits()).toBe(1);
    t.core.drop();
    await flush();
    expect(a.waits()).toBe(2);
    const b = setup({ refuse: "no_agent_desktop" });
    await b.link.connect();
    const h = holder();
    b.watches.watch({ sessionId: "s1" }, { width: 320, mode: "live" }, h);
    await flush();
    expect(h.errors).toHaveLength(1);
    b.core.handle("desktop.watch", () => ({ watch_id: "ok", desk_id: "d", up: true, mode: "live", width: 320, fps: 4, frame_format: "jpeg", transport: "binary" }));
    await vi.advanceTimersByTimeAsync(STALE_MS + 100);
    expect(h.waits()).toBe(1);
  });

  it("a width change through the handle re-watches without letting go", async () => {
    const t = setup();
    await t.link.connect();
    const a = holder();
    const off = t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "live" }, a);
    await flush();
    off.setWidth(960);
    await flush();
    expect(t.watched().map((p) => p.width)).toEqual([320, 960]);
    expect(t.unwatched()).toEqual(["w1"]);
    expect(t.watches.active()).toBe(1);
    off();
    off.setWidth(1200);
    await flush();
    expect(t.watched()).toHaveLength(2);
    expect(t.unwatched()).toEqual(["w1", "w2"]);
  });

  it("a width Core clamped is not asked for again", async () => {
    const t = setup({ clamp: 320 });
    await t.link.connect();
    t.watches.watch({ sessionId: "s1" }, { width: 400, mode: "thumb" }, holder());
    await flush();
    const off = t.watches.watch({ sessionId: "s1" }, { width: 640, mode: "thumb" }, holder());
    await flush();
    expect(t.watched().map((p) => p.width)).toEqual([400]);
    off();
    await flush();
    expect(t.watched()).toHaveLength(1);
  });

  it("a watch answered for a socket that has since closed is not kept", async () => {
    const t = setup();
    await t.link.connect();
    let answer: ((r: unknown) => void) | undefined;
    vi.spyOn(t.link, "call").mockImplementationOnce(() => new Promise((r) => { answer = r; }) as never);
    t.watches.watch({ sessionId: "s1" }, { width: 320, mode: "thumb" }, holder());
    await flush();
    t.core.drop();
    await flush();
    await t.link.retryNow();
    await flush();
    // The old socket's reply lands after the link came back (a TauriLink can see that order).
    answer?.({ watch_id: "old", desk_id: "d", up: true, mode: "thumb", width: 320, fps: 1, frame_format: "jpeg", transport: "binary" });
    await flush();
    expect(t.watches.watchIds()).toEqual(["w1"]);
  });
});
