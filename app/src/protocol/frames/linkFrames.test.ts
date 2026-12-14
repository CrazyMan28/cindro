/** F12: every link hands split binary frames to onFrame; a frame that does not split is a diagnostic. */
import { afterEach, describe, expect, it } from "vitest";
import { fakeTauri } from "../../../tests/contract/fakeTauri";
import { startFakeDaemon, type FakeDaemon } from "../../../tests/contract/fakeDaemon";
import type { CoreLink, Diagnostic } from "../link/CoreLink";
import { FakeCore, FakeLink } from "../link/FakeLink";
import { TauriLink } from "../link/TauriLink";
import { WsLink } from "../link/WsLink";
import { encodeFrame, type BinaryFrame } from "./binaryFrame";
import { fakeJpeg } from "./testFrames";

const good = () => encodeFrame({ t: "desktop.frame", watch_id: "w1", desk_id: "d1" }, fakeJpeg(8));
const bad = () => new Uint8Array([0, 0, 0, 0, 1, 2]);

async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}

function collect(link: CoreLink) {
  const frames: BinaryFrame[] = [];
  const diags: Diagnostic[] = [];
  const off = link.onFrame((f) => frames.push(f));
  link.onDiagnostic((d) => diags.push(d));
  return { frames, diags, off };
}

describe("FakeLink frames", () => {
  it("delivers pushed frames while connected and drops bad ones with a reason", async () => {
    const core = new FakeCore();
    const link = new FakeLink(core);
    const got = collect(link);
    core.pushFrame(good());
    expect(got.frames).toHaveLength(0);
    await link.connect();
    core.pushFrame(good());
    core.pushFrame(bad());
    expect(got.frames).toHaveLength(1);
    expect(got.frames[0]).toMatchObject({ t: "desktop.frame", watchId: "w1", deskId: "d1" });
    expect(got.diags).toContainEqual({ kind: "frame_dropped", reason: "header_size" });
    got.off();
    core.pushFrame(good());
    expect(got.frames).toHaveLength(1);
    link.close();
  });
});

describe("WsLink frames", () => {
  let d: FakeDaemon | undefined;
  let link: WsLink | undefined;
  afterEach(async () => {
    link?.close();
    await d?.close();
  });

  it("reads binary messages as frames", async () => {
    d = await startFakeDaemon({ token: "t" });
    link = new WsLink({ url: d.url, token: "t" });
    const got = collect(link);
    await link.connect();
    d.sendBinary(good());
    d.sendBinary(bad());
    await until(() => got.frames.length === 1 && got.diags.some((x) => x.kind === "frame_dropped"));
    expect(got.frames[0]?.image.length).toBe(8);
  });
});

describe("TauriLink frames", () => {
  it("opens one link_frames channel and reads what Rust sends on it", async () => {
    const core = new FakeCore();
    const ipc = fakeTauri(core);
    const link = new TauriLink(ipc);
    const got = collect(link);
    await Promise.all([link.connect(), link.connect()]);
    expect(ipc.invoked().filter((c) => c === "link_frames")).toHaveLength(1);
    core.pushFrame(good());
    core.pushFrame(bad());
    expect(got.frames).toHaveLength(1);
    expect(got.diags).toContainEqual({ kind: "frame_dropped", reason: "header_size" });
    link.close();
  });

  it("acks every message it reads from the channel, so Rust sends the next", async () => {
    const core = new FakeCore();
    const ipc = fakeTauri(core);
    const link = new TauriLink(ipc);
    await link.connect();
    core.pushFrame(good());
    core.pushFrame(bad());
    core.pushFrame(good());
    expect(ipc.invoked().filter((c) => c === "link_frames_ack")).toHaveLength(3);
    link.close();
  });
});
