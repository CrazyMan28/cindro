/**
 * F12 live: desktop.watch / desktop.unwatch against a real jarvisd, through the typed methods
 * and the shared watches. Frames need an agent desktop (sway and the computer-use engine); that
 * case runs where CINDRO_AGENT_DESKTOP=1 says the machine has one (the self-hosted runner).
 */
import { afterEach, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods/desktop";
import { CoreError } from "../../src/protocol/contractA/errors";
import { createDesktopWatches } from "../../src/protocol/frames/watches";
import type { DesktopFrame } from "../../src/protocol/frames/binaryFrame";
import { WsLink } from "../../src/protocol/link/WsLink";
import { memoryStore } from "../../src/protocol/outbox";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";

let d: Jarvisd | undefined;
let link: WsLink | undefined;
afterEach(async () => {
  link?.close();
  await d?.stop();
  link = undefined;
});

async function open(): Promise<{ link: WsLink; sid: string }> {
  d = await startJarvisd();
  link = new WsLink({ url: d.url, token: d.adminToken, outbox: memoryStore() });
  await link.connect();
  const standing = (await link.callRaw("bots.standing", { id: "exec" })) as { session_id?: string };
  if (!standing.session_id) throw new Error("bots.standing gave no session_id");
  return { link, sid: standing.session_id };
}

describe("desktop watching against live jarvisd", () => {
  it("watch answers a watch_id for a real session, and unwatch removes it", async () => {
    const { link, sid } = await open();
    const w = await link.call("desktop.watch", { session_id: sid, mode: "thumb", width: 320 });
    expect(w.watch_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(w).toMatchObject({ mode: "thumb", width: 320, frame_format: "jpeg", transport: "binary" });
    // A thumbnail watch on a session with no agent desktop is made anyway, answering up:false;
    // Core starts sending when the desktop comes up.
    if (process.env.CINDRO_AGENT_DESKTOP !== "1") expect(w.up).toBe(false);
    await expect(link.call("desktop.unwatch", { watch_id: w.watch_id })).resolves.toEqual({ removed: true });
    await expect(link.call("desktop.unwatch", { watch_id: w.watch_id })).resolves.toEqual({ removed: false });
  });

  it("a bot target and a too-wide thumbnail are clamped by Core", async () => {
    const { link } = await open();
    const w = await link.call("desktop.watch", { bot_id: "exec", mode: "thumb", width: 4000 });
    expect(w.width).toBe(320);
    await link.call("desktop.unwatch", { watch_id: w.watch_id });
  });

  it("an unknown session is no_agent_desktop", async () => {
    const { link } = await open();
    const err = await link.call("desktop.watch", { session_id: "sess_nope", mode: "thumb", width: 320 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CoreError);
    expect((err as CoreError).code).toBe("no_agent_desktop");
  });

  it("the shared watches make one Core watch and let it go", async () => {
    const { link, sid } = await open();
    const watches = createDesktopWatches(link);
    const off1 = watches.watch({ sessionId: sid }, { width: 320, mode: "thumb" }, { onFrame: () => undefined });
    const off2 = watches.watch({ sessionId: sid }, { width: 320, mode: "thumb" }, { onFrame: () => undefined });
    const until = async (ok: () => boolean) => {
      const end = Date.now() + 5000;
      while (!ok()) {
        if (Date.now() > end) throw new Error("timed out");
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    await until(() => watches.watchIds().length === 1);
    const [id = ""] = watches.watchIds();
    off1();
    off2();
    await until(() => watches.watchIds().length === 0);
    await expect(link.call("desktop.unwatch", { watch_id: id })).resolves.toEqual({ removed: false });
    watches.dispose();
  });

  it.runIf(process.env.CINDRO_AGENT_DESKTOP === "1")("an agent desktop sends at least 3 frames, and unwatch stops them", async () => {
    const { link, sid } = await open();
    const watches = createDesktopWatches(link);
    const frames: DesktopFrame[] = [];
    const off = watches.watch({ sessionId: sid }, { width: 960, mode: "live" }, { onFrame: (f) => frames.push(f) });
    const end = Date.now() + 60_000;
    while (frames.length < 3 && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
    expect(frames.length).toBeGreaterThanOrEqual(3);
    expect(frames.every((f) => f.image[0] === 0xff && f.image[1] === 0xd8)).toBe(true);
    off();
    await new Promise((r) => setTimeout(r, 1500));
    const after = frames.length;
    await new Promise((r) => setTimeout(r, 2000));
    expect(frames.length).toBe(after);
    watches.dispose();
  }, 90_000);
});
