/** F12: useDesktopFrames ties a watch to a portal canvas; only the newest frame waits for decode. */
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeFrame } from "../protocol/frames/binaryFrame";
import { fakeJpeg } from "../protocol/frames/testFrames";
import { FakeCore, FakeLink } from "../protocol/link/FakeLink";
import { CanvasPortalProvider, CanvasSlot } from "../ui/CanvasPortal";
import { useDesktopFrames, type FrameDecoder } from "./desktopFrames";
import { createServices, ServicesContext } from "./services";

const flush = () => act(() => vi.advanceTimersByTimeAsync(0));

function Probe({ decode }: { decode: FrameDecoder }) {
  const s = useDesktopFrames("desk", { sessionId: "s1" }, { width: 960, mode: "live" }, { decode });
  return (
    <>
      <span data-testid="state">{s.state}{s.state === "error" ? `:${s.error.code}` : ""}</span>
      <CanvasSlot portalKey="desk" label="screen" />
    </>
  );
}

function setup(refuse?: string) {
  const core = new FakeCore();
  core.handle("desktop.watch", () => (refuse ? { error: { code: refuse, message: "asleep" } } : { watch_id: "w1", desk_id: "d", up: true, mode: "live", width: 960, fps: 4, frame_format: "jpeg", transport: "binary" }));
  core.handle("desktop.unwatch", () => ({ removed: true }));
  const link = new FakeLink(core);
  const services = createServices(link, { persist: null });
  const frame = () => { core.pushFrame(encodeFrame({ t: "desktop.frame", watch_id: "w1", desk_id: "d" }, fakeJpeg(8))); };
  return { core, link, services, frame };
}

function bitmap(): { bmp: ImageBitmap; closed: ReturnType<typeof vi.fn> } {
  const closed = vi.fn();
  const bmp: unknown = { width: 2, height: 2, close: closed };
  return { bmp: bmp as ImageBitmap, closed };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useDesktopFrames", () => {
  it("waits, then draws each frame into the portal canvas and goes live", async () => {
    const t = setup();
    await t.link.connect();
    const b = bitmap();
    const decode = vi.fn(() => Promise.resolve(b.bmp));
    const { getByTestId, unmount } = render(
      <ServicesContext.Provider value={t.services}><CanvasPortalProvider><Probe decode={decode} /></CanvasPortalProvider></ServicesContext.Provider>,
    );
    await flush();
    expect(getByTestId("state").textContent).toBe("waiting");
    act(() => { t.frame(); });
    await flush();
    expect(getByTestId("state").textContent).toBe("live");
    expect(decode).toHaveBeenCalledOnce();
    expect(b.closed).toHaveBeenCalledOnce();
    unmount();
    await flush();
    expect(t.core.seen("desktop.unwatch")).toEqual([{ watch_id: "w1" }]);
  });

  it("while one frame decodes only the newest waits; the ones between are dropped", async () => {
    const t = setup();
    await t.link.connect();
    const gates: ((b: ImageBitmap) => void)[] = [];
    const decode = vi.fn(() => new Promise<ImageBitmap>((r) => gates.push(r)));
    render(<ServicesContext.Provider value={t.services}><CanvasPortalProvider><Probe decode={decode} /></CanvasPortalProvider></ServicesContext.Provider>);
    await flush();
    act(() => { t.frame(); t.frame(); t.frame(); t.frame(); });
    await flush();
    expect(decode).toHaveBeenCalledTimes(1);
    const first = bitmap();
    await act(async () => { gates[0]?.(first.bmp); await vi.advanceTimersByTimeAsync(0); });
    expect(decode).toHaveBeenCalledTimes(2);
    expect(first.closed).toHaveBeenCalledOnce();
  });

  it("says why there is no picture", async () => {
    const t = setup("no_agent_desktop");
    await t.link.connect();
    const { getByTestId } = render(<ServicesContext.Provider value={t.services}><CanvasPortalProvider><Probe decode={vi.fn()} /></CanvasPortalProvider></ServicesContext.Provider>);
    await flush();
    expect(getByTestId("state").textContent).toBe("error:no_agent_desktop");
  });

  it("a width change keeps the watch and the picture: the new watch is made before the old goes", async () => {
    const t = setup();
    const order: string[] = [];
    let n = 0;
    t.core.handle("desktop.watch", (p) => {
      order.push(`watch:${String(p.width)}`);
      return { watch_id: `w${String(++n)}`, desk_id: "d", up: true, mode: "live", width: p.width, fps: 4, frame_format: "jpeg", transport: "binary" };
    });
    t.core.handle("desktop.unwatch", (p) => { order.push(`unwatch:${String(p.watch_id)}`); return { removed: true }; });
    await t.link.connect();
    const decode = vi.fn(() => Promise.resolve(bitmap().bmp));
    function Sized({ width }: { width: number }) {
      const s = useDesktopFrames("desk", { sessionId: "s1" }, { width, mode: "live" }, { decode });
      return <span data-testid="state">{s.state}</span>;
    }
    const ui = (width: number) => <ServicesContext.Provider value={t.services}><CanvasPortalProvider><Sized width={width} /></CanvasPortalProvider></ServicesContext.Provider>;
    const { getByTestId, rerender } = render(ui(960));
    await flush();
    act(() => { t.frame(); });
    await flush();
    expect(getByTestId("state").textContent).toBe("live");
    rerender(ui(1920));
    expect(getByTestId("state").textContent).toBe("live");
    await flush();
    expect(order).toEqual(["watch:960", "watch:1920", "unwatch:w1"]);
    expect(getByTestId("state").textContent).toBe("live");
  });

  it("goes back to waiting when the link drops, and a disconnect mid-watch is no error", async () => {
    const t = setup();
    await t.link.connect();
    const decode = vi.fn(() => Promise.resolve(bitmap().bmp));
    const { getByTestId } = render(<ServicesContext.Provider value={t.services}><CanvasPortalProvider><Probe decode={decode} /></CanvasPortalProvider></ServicesContext.Provider>);
    await flush();
    act(() => { t.frame(); });
    await flush();
    expect(getByTestId("state").textContent).toBe("live");
    t.core.handle("desktop.watch", () => t.core.defer());
    act(() => { t.core.drop(); });
    await flush();
    expect(getByTestId("state").textContent).toBe("waiting");
    await act(() => t.link.retryNow());
    await flush();
    act(() => { t.core.drop(); });
    await flush();
    expect(getByTestId("state").textContent).toBe("waiting");
  });

  it("after an error, a retry that works shows waiting again", async () => {
    const t = setup("no_agent_desktop");
    await t.link.connect();
    const { getByTestId } = render(<ServicesContext.Provider value={t.services}><CanvasPortalProvider><Probe decode={vi.fn()} /></CanvasPortalProvider></ServicesContext.Provider>);
    await flush();
    expect(getByTestId("state").textContent).toBe("error:no_agent_desktop");
    t.core.handle("desktop.watch", () => ({ watch_id: "w1", desk_id: "d", up: true, mode: "live", width: 960, fps: 4, frame_format: "jpeg", transport: "binary" }));
    await act(() => vi.advanceTimersByTimeAsync(6100));
    expect(getByTestId("state").textContent).toBe("waiting");
  });

  it("two hooks on one portal key: only the live, wider one draws", async () => {
    const t = setup();
    t.core.handle("desktop.watch", (p) => ({ watch_id: `w-${String(p.mode)}`, desk_id: "d", up: true, mode: p.mode, width: p.width, fps: 4, frame_format: "jpeg", transport: "binary" }));
    await t.link.connect();
    const thumbDecode = vi.fn(() => Promise.resolve(bitmap().bmp));
    const liveDecode = vi.fn(() => Promise.resolve(bitmap().bmp));
    function Both() {
      const a = useDesktopFrames("desk", { sessionId: "s1" }, { width: 320, mode: "thumb" }, { decode: thumbDecode });
      const b = useDesktopFrames("desk", { sessionId: "s1" }, { width: 960, mode: "live" }, { decode: liveDecode });
      return <span data-testid="state">{a.state}/{b.state}</span>;
    }
    const { getByTestId } = render(<ServicesContext.Provider value={t.services}><CanvasPortalProvider><Both /><CanvasSlot portalKey="desk" label="screen" /></CanvasPortalProvider></ServicesContext.Provider>);
    await flush();
    const push = (id: string) => { t.core.pushFrame(encodeFrame({ t: "desktop.frame", watch_id: id, desk_id: "d" }, fakeJpeg(8))); };
    act(() => { push("w-thumb"); push("w-live"); });
    await flush();
    expect(liveDecode).toHaveBeenCalledOnce();
    expect(thumbDecode).not.toHaveBeenCalled();
    expect(getByTestId("state").textContent).toBe("live/live");
  });
});
