/**
 * L01 the Stage and the Computer view through the real app and a FakeCore shaped like a live
 * jarvisd (PLAN L01 build notes): the peek's thumbnail grows into the live view on the same
 * canvas; you take the controls, drive with mouse, keys and touch, open apps and hand back;
 * the limits sit under More; on a phone the live view is the biometric mirror.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APPS, deskFrame, deskInfo, deviceLink, fakePixels, mirrorFrame, openStage, stageCore, takeoverStatus } from "../../../tests/unit/harness/stageCore";

const stage = () => screen.findByRole("region", { name: "Forge's computer" });
const picture = async () => (await stage()).querySelector("canvas") as HTMLCanvasElement;
const flush = () => act(() => vi.advanceTimersByTimeAsync(0));

beforeEach(() => {
  fakePixels();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function takeControls() {
  const s = await stage();
  fireEvent.click(await within(s).findByRole("button", { name: "Take the controls" }));
  await within(s).findByRole("button", { name: "Hand back" });
  return s;
}

describe("the peek on the bot's panel", () => {
  it("shows a thumbnail watch of the bot's computer and holds the viewing lease", async () => {
    const { c } = openStage("/team/forge");
    const fig = await screen.findByRole("figure", { name: "Forge's computer" });
    await waitFor(() => { expect(c.seen("desktop.watch")).toContainEqual(expect.objectContaining({ bot_id: "forge", mode: "thumb", width: 320 })); });
    expect(within(fig).getByRole("img", { name: "Forge's screen" }).tagName).toBe("CANVAS");
    await waitFor(() => { expect(c.seen("widget.viewing")).toContainEqual({ scope: "desktop-bot:forge", kind: "desktop", active: true }); });
    expect(c.seen("widget.viewing")[0]).not.toHaveProperty("request_id");
  });

  it("renews the lease every 15 s while shown and lets it go when hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c } = openStage("/team/forge");
    await screen.findByRole("figure", { name: "Forge's computer" });
    await waitFor(() => { expect(c.seen("widget.viewing")).toHaveLength(1); });
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(c.seen("widget.viewing").filter((p) => p.active === true)).toHaveLength(2);
    const p = await screen.findByRole("region", { name: "Forge's panel" });
    fireEvent.click(within(p).getByRole("tab", { name: "Tasks" }));
    await waitFor(() => { expect(c.seen("widget.viewing").at(-1)).toEqual({ scope: "desktop-bot:forge", kind: "desktop", active: false }); });
  });

  it("Open grows the same canvas into the Stage (shared element #5)", async () => {
    const { c, history } = openStage("/team/forge");
    const fig = await screen.findByRole("figure", { name: "Forge's computer" });
    const thumb = within(fig).getByRole("img", { name: "Forge's screen" });
    fireEvent.click(within(fig).getByRole("button", { name: "Open Forge's computer" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge/task/computer"); });
    expect(await picture()).toBe(thumb);
    await waitFor(() => { expect(c.seen("desktop.watch")).toContainEqual(expect.objectContaining({ bot_id: "forge", mode: "live" })); });
  });
});

describe("the Stage", () => {
  it("has a Close, the bot's face and name, and says where the computer runs", async () => {
    openStage();
    const s = await stage();
    expect(within(s).getByRole("heading", { name: "Forge's computer" })).toBeInTheDocument();
    expect(within(s).getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(await within(s).findByText("Forge's server desktop")).toBeInTheDocument();
    expect(s).not.toHaveTextContent("SECRET");
    expect(s).not.toHaveTextContent("forge:default");
  });

  it("names a laptop's isolated desktop", async () => {
    const c = stageCore();
    c.handle("agent_desktop.info", () => deskInfo({ location: "local", isolated: true }));
    openStage(undefined, c);
    expect(await within(await stage()).findByText("Isolated desktop on your laptop")).toBeInTheDocument();
  });

  it("watches live at the view's width (never more than 1920) and unwatches on Close", async () => {
    const { c, history } = openStage("/team/forge");
    await screen.findByRole("figure", { name: "Forge's computer" });
    act(() => { history.push("/team/forge/task/computer"); });
    await waitFor(() => { expect(c.seen("desktop.watch").find((p) => p.mode === "live")).toBeDefined(); });
    const live = c.seen("desktop.watch").find((p) => p.mode === "live");
    expect(live).toMatchObject({ bot_id: "forge" });
    expect(Number(live?.width)).toBeLessThanOrEqual(1920);
    expect(live).not.toHaveProperty("request_id");
    fireEvent.click(within(await stage()).getByRole("button", { name: "Close" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
    await waitFor(() => { expect(c.seen("desktop.unwatch").map((p) => p.watch_id)).toContain(live && "w2"); });
  });

  it("says it is waking the computer until the first frame, then shows the picture", async () => {
    const { c } = openStage();
    const s = await stage();
    expect(await within(s).findByText("Waking Forge's computer…")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("desktop.watch")).toHaveLength(1); });
    act(() => { deskFrame(c, "w1"); });
    await waitFor(() => { expect(within(s).queryByText("Waking Forge's computer…")).toBeNull(); });
    expect(s.querySelector("[data-picture]")?.getAttribute("data-picture")).toBe("live");
  });

  it("a stream that stops says Reconnecting video and is watched again after 6 s (DoD)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c } = openStage();
    const s = await stage();
    await waitFor(() => { expect(c.seen("desktop.watch")).toHaveLength(1); });
    act(() => { deskFrame(c, "w1"); });
    await waitFor(() => { expect(s.querySelector("[data-picture]")?.getAttribute("data-picture")).toBe("live"); });
    await act(() => vi.advanceTimersByTimeAsync(6_500));
    expect(await within(s).findByText("Reconnecting video")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("desktop.watch").length).toBeGreaterThan(1); });
    act(() => { deskFrame(c, `w${String(c.seen("desktop.watch").length)}`); });
    await waitFor(() => { expect(within(s).queryByText("Reconnecting video")).toBeNull(); });
  });

  it("a bot with no computer says so, in words", async () => {
    const c = stageCore();
    c.handle("desktop.watch", () => ({ error: { code: "no_agent_desktop", message: "SECRET core words" } }));
    openStage(undefined, c);
    const s = await stage();
    expect(await within(s).findByText("Forge has no computer yet")).toBeInTheDocument();
    expect(s).not.toHaveTextContent("SECRET");
  });

  it("Esc closes the Stage when you don't hold the controls", async () => {
    const { history } = openStage("/team/forge");
    await screen.findByRole("figure", { name: "Forge's computer" });
    act(() => { history.push("/team/forge/task/computer"); });
    fireEvent.keyDown(await stage(), { key: "Escape" });
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
  });

  it("a desktop.changed event reads where it runs and who holds the controls again", async () => {
    const { c } = openStage();
    await stage();
    await waitFor(() => { expect(c.seen("desktop.takeover.status")).toHaveLength(1); });
    const infos = c.seen("agent_desktop.info").length;
    act(() => { c.emit("desktop.changed", { session_id: "s_forge_desk", desk_id: "forge:default", state: "user_control" }); });
    await waitFor(() => { expect(c.seen("desktop.takeover.status")).toHaveLength(2); });
    expect(c.seen("agent_desktop.info").length).toBeGreaterThan(infos);
  });
});

describe("taking the controls", () => {
  it("Take the controls asks Core for them by bot, then Hand back gives them back", async () => {
    const { c } = openStage();
    const s = await takeControls();
    expect(c.seen("desktop.takeover.begin")).toEqual([{ bot_id: "forge" }]);
    expect(s).toHaveTextContent("Forge waits while you drive");
    fireEvent.click(within(s).getByRole("button", { name: "Hand back" }));
    await within(s).findByRole("button", { name: "Take the controls" });
    expect(c.seen("desktop.takeover.end")).toEqual([{ bot_id: "forge" }]);
  });

  it("leaving the Stage while you hold the controls hands them back", async () => {
    const { c } = openStage();
    const s = await takeControls();
    fireEvent.click(within(s).getByRole("button", { name: "Close" }));
    await waitFor(() => { expect(c.seen("desktop.takeover.end")).toEqual([{ bot_id: "forge" }]); });
  });

  it("someone else holding them is said, and Take the controls waits", async () => {
    const c = stageCore();
    c.handle("desktop.takeover.status", () => takeoverStatus({ user_control: true, held_by_you: false, state: "user_control" }));
    openStage(undefined, c);
    const s = await stage();
    expect(await within(s).findByText("Someone else has the controls")).toBeInTheDocument();
    expect(within(s).getByRole("button", { name: "Take the controls" })).toHaveAttribute("aria-disabled", "true");
  });

  it("a computer that is still waking is tried again once after 2 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = stageCore();
    let tries = 0;
    c.handle("desktop.takeover.begin", () => (++tries === 1 ? { error: { code: "desktop_starting", message: "x" } } : { ok: true, held: true }));
    c.handle("desktop.takeover.status", () => takeoverStatus({ held_by_you: tries > 1, user_control: tries > 1, input_ready: tries > 1 }));
    openStage(undefined, c);
    const s = await stage();
    fireEvent.click(await within(s).findByRole("button", { name: "Take the controls" }));
    expect(await within(s).findByText("Waking the computer…")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    await within(s).findByRole("button", { name: "Hand back" });
    expect(tries).toBe(2);
  });

  it("an emergency stop is said in words, never Core's", async () => {
    const c = stageCore();
    c.handle("desktop.takeover.begin", () => ({ error: { code: "emergency_stop", message: "SECRET core words" } }));
    openStage(undefined, c);
    const s = await stage();
    fireEvent.click(await within(s).findByRole("button", { name: "Take the controls" }));
    expect(await within(s).findByText("Everything is stopped right now.")).toBeInTheDocument();
    expect(s).not.toHaveTextContent("SECRET");
  });
});

describe("driving the computer", () => {
  async function drive(c = stageCore()) {
    const r = openStage(undefined, c);
    await waitFor(() => { expect(r.c.seen("desktop.watch")).toHaveLength(1); });
    act(() => { deskFrame(r.c, "w1"); });
    const s = await takeControls();
    const canvas = s.querySelector("canvas") as HTMLCanvasElement;
    await waitFor(() => { expect(canvas.width).toBe(1600); });
    return { ...r, s, canvas };
  }
  const inputs = (c: ReturnType<typeof stageCore>) => c.seen("desktop.input");

  it("nothing is sent before you hold the controls", async () => {
    const { c } = openStage();
    await waitFor(() => { expect(c.seen("desktop.watch")).toHaveLength(1); });
    act(() => { deskFrame(c, "w1"); });
    const canvas = await picture();
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    expect(inputs(c)).toEqual([]);
  });

  it("a click lands where you clicked on the picture, not the bars", async () => {
    const { c, canvas } = await drive();
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    await waitFor(() => { expect(inputs(c)).toEqual([{ bot_id: "forge", event: { kind: "click", nx: 0.5, ny: 0.5, button: "left" } }]); });
    expect(inputs(c)[0]).not.toHaveProperty("request_id");
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 20, button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 20, button: 0, pointerType: "mouse" });
    expect(inputs(c)).toHaveLength(1);
  });

  it("a right click is a right click, and the browser's menu stays shut", async () => {
    const { c, canvas } = await drive();
    fireEvent.pointerDown(canvas, { clientX: 0, clientY: 75, button: 2, pointerType: "mouse" });
    fireEvent.pointerUp(canvas, { clientX: 0, clientY: 75, button: 2, pointerType: "mouse" });
    await waitFor(() => { expect(inputs(c)).toEqual([{ bot_id: "forge", event: { kind: "click", nx: 0, ny: 0, button: "right" } }]); });
    expect(fireEvent.contextMenu(canvas)).toBe(false);
  });

  it("press, move and release is a drag", async () => {
    const { c, canvas } = await drive();
    fireEvent.pointerDown(canvas, { clientX: 200, clientY: 187.5, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(canvas, { clientX: 300, clientY: 250, pointerType: "mouse" });
    fireEvent.pointerUp(canvas, { clientX: 600, clientY: 412.5, button: 0, pointerType: "mouse" });
    await waitFor(() => { expect(inputs(c)).toEqual([{ bot_id: "forge", event: { kind: "drag", nx: 0.25, ny: 0.25, nx2: 0.75, ny2: 0.75, button: "left" } }]); });
  });

  it("wheel turns are summed and sent as one scroll every 50 ms", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c, canvas } = await drive();
    fireEvent.wheel(canvas, { clientX: 400, clientY: 300, deltaY: 100 });
    fireEvent.wheel(canvas, { clientX: 400, clientY: 300, deltaY: 140 });
    expect(inputs(c)).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(inputs(c)).toEqual([{ bot_id: "forge", event: { kind: "scroll", nx: 0.5, ny: 0.5, dx: 0, dy: 240 } }]);
  });

  it("typing is sent as text; a shortcut is sent as one key; Esc goes to the computer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c, s, history } = await drive();
    const view = within(s).getByRole("application", { name: "Forge's screen, you have the controls" });
    fireEvent.keyDown(view, { key: "h" });
    fireEvent.keyDown(view, { key: "i" });
    await act(() => vi.advanceTimersByTimeAsync(50));
    fireEvent.keyDown(view, { key: "l", ctrlKey: true });
    fireEvent.keyDown(view, { key: "Escape" });
    await flush();
    expect(inputs(c).map((p) => p.event)).toEqual([
      { kind: "type", text: "hi" },
      { kind: "key", key: "ctrl+l" },
      { kind: "key", key: "escape" },
    ]);
    expect(history.location.pathname).toBe("/team/forge/task/computer");
  });

  it("touch: a tap clicks, a long press right-clicks", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c, canvas } = await drive();
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "touch", pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "touch", pointerId: 1 });
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "touch", pointerId: 2 });
    await act(() => vi.advanceTimersByTimeAsync(500));
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "touch", pointerId: 2 });
    await waitFor(() => { expect(inputs(c).map((p) => p.event)).toEqual([
      { kind: "click", nx: 0.5, ny: 0.5, button: "left" },
      { kind: "click", nx: 0.5, ny: 0.5, button: "right" },
    ]); });
  });

  it("input the computer refuses is said in words", async () => {
    const c = stageCore();
    const { canvas, s } = await drive(c);
    c.handle("desktop.input", () => ({ error: { code: "desktop_unavailable", message: "SECRET engine 400" } }));
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    expect(await within(s).findByText("The computer didn't answer.")).toBeInTheDocument();
    expect(s).not.toHaveTextContent("SECRET");
  });
});

describe("apps", () => {
  it("the apps drawer opens only while you hold the controls and lists apps by name", async () => {
    const { c } = openStage();
    const s = await stage();
    expect(within(s).queryByRole("button", { name: "Apps" })).toBeNull();
    await takeControls();
    fireEvent.click(within(s).getByRole("button", { name: "Apps" }));
    const drawer = await within(s).findByRole("dialog", { name: "Apps" });
    expect(await within(drawer).findByRole("button", { name: /Firefox/ })).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: /Files/ })).toBeInTheDocument();
    expect(drawer).not.toHaveTextContent("SECRET");
    expect(c.seen("desktop.apps")).toEqual([{ bot_id: "forge", operation: "list" }]);
  });

  it("opening an app launches it by id and says so, never what Core ran", async () => {
    const { c } = openStage();
    const s = await takeControls();
    fireEvent.click(within(s).getByRole("button", { name: "Apps" }));
    const drawer = await within(s).findByRole("dialog", { name: "Apps" });
    fireEvent.click(await within(drawer).findByRole("button", { name: /Firefox/ }));
    await waitFor(() => { expect(c.seen("desktop.apps").at(-1)).toEqual({ bot_id: "forge", operation: "launch", app: APPS[0]?.id }); });
    expect(await within(s).findByText("Opening Firefox…")).toBeInTheDocument();
    expect(s).not.toHaveTextContent("SECRET");
  });
});

describe("limits under More", () => {
  it("shows the computer limits and changes one (desktop.budget.set), then reads them again", async () => {
    const { c } = openStage();
    const s = await stage();
    fireEvent.click(within(s).getByRole("button", { name: "More" }));
    const limits = await within(s).findByRole("group", { name: "Computer limits" });
    const cpu = within(limits).getByRole("radiogroup", { name: "Processor" });
    expect(within(cpu).getByRole("radio", { name: "100%" })).toBeChecked();
    fireEvent.click(within(cpu).getByRole("radio", { name: "50%" }));
    await waitFor(() => { expect(c.seen("desktop.budget.set")).toEqual([{ cpu_percent: 50, memory_mib: 2048, active_cap: 2, request_id: expect.any(String) as unknown }]); });
    await waitFor(() => { expect(c.seen("desktop.budget.get").length).toBeGreaterThan(1); });
  });

  it("where limits aren't enforced it says why and offers no controls", async () => {
    const c = stageCore();
    c.handle("desktop.budget.get", () => ({ cpu_percent: 100, memory_mib: 2048, enforced: false, active_cap: 0 }));
    openStage(undefined, c);
    const s = await stage();
    fireEvent.click(within(s).getByRole("button", { name: "More" }));
    const limits = await within(s).findByRole("group", { name: "Computer limits" });
    expect(within(limits).getByText("Limits work when Cindro Core runs as a server.")).toBeInTheDocument();
    for (const r of within(limits).getAllByRole("radio")) expect(r).toBeDisabled();
  });

  it("a change held for your OK says it is waiting", async () => {
    const c = stageCore();
    c.handle("desktop.budget.set", () => ({ needs_approval: true, pending_approval: true, approval_id: "ap1", state: "awaiting_authorization" }));
    openStage(undefined, c);
    const s = await stage();
    fireEvent.click(within(s).getByRole("button", { name: "More" }));
    const limits = await within(s).findByRole("group", { name: "Computer limits" });
    fireEvent.click(within(within(limits).getByRole("radiogroup", { name: "Memory" })).getByRole("radio", { name: "1 GB" }));
    expect(await within(limits).findByText(/Waiting for your OK/)).toBeInTheDocument();
  });
});

describe("on a phone", () => {
  it("the live view is the biometric mirror by session, and its frames show", async () => {
    const c = stageCore();
    c.handle("mirror.start", (p) => ({ ok: true, session_id: p.session_id, width: 1600, height: 900, frame_format: "jpeg", transport: "binary" }));
    c.handle("mirror.stop", () => ({ ok: true }));
    const { link, confirm } = deviceLink(c, "phone", { "mirror.start": "biometric" });
    openStage(undefined, c, link, 390);
    const s = await stage();
    await waitFor(() => { expect(c.seen("mirror.start")).toEqual([expect.objectContaining({ session_id: "s_forge_desk", fps: 4 })]); });
    expect(confirm).toHaveBeenCalled();
    expect(c.seen("desktop.watch").filter((p) => p.mode === "live")).toEqual([]);
    act(() => { mirrorFrame(c); });
    await waitFor(() => { expect(s.querySelector("[data-picture]")?.getAttribute("data-picture")).toBe("live"); });
  });

  it("a stalled mirror is stopped and started again after 6 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = stageCore();
    c.handle("mirror.start", (p) => ({ ok: true, session_id: p.session_id, width: 1600, height: 900 }));
    c.handle("mirror.stop", () => ({ ok: true }));
    const { link } = deviceLink(c, "phone");
    openStage(undefined, c, link, 390);
    const s = await stage();
    await waitFor(() => { expect(c.seen("mirror.start")).toHaveLength(1); });
    act(() => { mirrorFrame(c); });
    await waitFor(() => { expect(s.querySelector("[data-picture]")?.getAttribute("data-picture")).toBe("live"); });
    await act(() => vi.advanceTimersByTimeAsync(6_500));
    expect(await within(s).findByText("Reconnecting video")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("mirror.stop")).toEqual([{ session_id: "s_forge_desk" }]); });
    await waitFor(() => { expect(c.seen("mirror.start")).toHaveLength(2); });
  });

  it("reads who holds the controls every 5 s (phones get no desktop.changed)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = stageCore();
    c.handle("mirror.start", (p) => ({ ok: true, session_id: p.session_id, width: 1600, height: 900 }));
    c.handle("mirror.stop", () => ({ ok: true }));
    const { link } = deviceLink(c, "phone");
    openStage(undefined, c, link, 390);
    await stage();
    await waitFor(() => { expect(c.seen("desktop.takeover.status")).toHaveLength(1); });
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() => { expect(c.seen("desktop.takeover.status")).toHaveLength(2); });
  });

  it("a paired computer (client) watches live like the admin app, without the mirror", async () => {
    const c = stageCore();
    const { link } = deviceLink(c, "client");
    openStage(undefined, c, link);
    await stage();
    await waitFor(() => { expect(c.seen("desktop.watch")).toContainEqual(expect.objectContaining({ mode: "live" })); });
    expect(c.seen("mirror.start")).toEqual([]);
  });
});
