/**
 * L01 the Stage and the Computer view through the real app and a FakeCore shaped like a live
 * jarvisd (PLAN L01 build notes): the peek's thumbnail grows into the live view on the same
 * canvas; you take the controls, drive with mouse, keys and touch, open apps and hand back;
 * the limits sit under More; on a phone the live view is the biometric mirror.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APPS, CORE_TIERS, deskFrame, deskInfo, deviceLink, fakePixels, mirrorFrame, openStage, stageCore, takeoverStatus } from "../../../tests/unit/harness/stageCore";

const stage = () => screen.findByRole("region", { name: "Forge's computer" });
const picture = async () => (await stage()).querySelector("canvas") as HTMLCanvasElement;
const flush = () => act(() => vi.advanceTimersByTimeAsync(0));
/** Lets queued promises and a short real (or advancing fake) timer run, with or without fake timers. */
const tick = () => act(() => new Promise<void>((r) => { setTimeout(r, 10); }));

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

  it("an asleep computer is neither watched nor asked about (the peek never wakes it)", async () => {
    const c = stageCore();
    c.handle("bots.panel", (p) => ({
      bot: { id: p.id, name: "Forge" },
      standing_session_id: `s_${String(p.id)}`,
      activity: { label: "Idle" },
      computer: { state: "none" },
      tasks: [],
      library: { files: [], root: "", memories: 0, skills: [] },
      voice_brain: { provider: "codex", model: "gpt-5.5", voice: "" },
      suggestions: [],
    }));
    openStage("/team/forge", c);
    const fig = await screen.findByRole("figure", { name: "Forge's computer" });
    await within(fig).findByText("Asleep");
    await tick();
    await tick();
    expect(c.seen("desktop.watch")).toEqual([]);
    expect(c.seen("widget.viewing")).toEqual([]);
    expect(c.seen("agent_desktop.info")).toEqual([]);
  });

  it("Open grows the same canvas into the Stage (shared element #5)", async () => {
    const { c, history } = openStage("/team/forge");
    const fig = await screen.findByRole("figure", { name: "Forge's computer" });
    const thumb = within(fig).getByRole("img", { name: "Forge's screen" });
    fireEvent.click(within(fig).getByRole("button", { name: /^Open Forge's computer/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge/task/computer"); });
    expect(await picture()).toBe(thumb);
    await waitFor(() => { expect(c.seen("desktop.watch")).toContainEqual(expect.objectContaining({ bot_id: "forge", mode: "live" })); });
  });

  it("on wide, the peek leaves as the Stage arrives, in one commit (a shared element needs both at once)", async () => {
    openStage("/team/forge");
    const fig = await screen.findByRole("figure", { name: "Forge's computer" });
    const batches: { removedPeek: boolean; addedStage: boolean }[] = [];
    const watcher = new MutationObserver((records) => {
      const has = (nodes: NodeList, sel: string) => [...nodes].some((n) => n instanceof Element && (n.matches(sel) || n.querySelector(sel) !== null));
      batches.push({
        removedPeek: records.some((r) => has(r.removedNodes, "figure")),
        addedStage: records.some((r) => has(r.addedNodes, "section")),
      });
    });
    watcher.observe(document.body, { subtree: true, childList: true });
    fireEvent.click(within(fig).getByRole("button", { name: /^Open Forge's computer/ }));
    await screen.findByRole("region", { name: "Forge's computer" });
    await waitFor(() => { expect(screen.queryByRole("figure", { name: "Forge's computer" })).toBeNull(); });
    watcher.disconnect();
    const gone = batches.findIndex((b) => b.removedPeek);
    const came = batches.findIndex((b) => b.addedStage);
    expect(came).toBeGreaterThanOrEqual(0);
    // The Stage is there no later than the commit that takes the peek away.
    expect(came).toBeLessThanOrEqual(gone);
  });
});

describe("the peek's words", () => {
  it("Open's name holds the words it shows (WCAG 2.5.3)", async () => {
    openStage("/team/forge");
    const fig = await screen.findByRole("figure", { name: "Forge's computer" });
    const open = within(fig).getByRole("button", { name: /^Open Forge's computer/ });
    expect(open).toHaveAccessibleName(/Awake/);
    expect(open).toHaveAccessibleName(/Ready to work\./);
  });

  it("Open with a thumbnail already drawn says nothing over it while the live picture comes", async () => {
    const { c } = openStage("/team/forge");
    const fig = await screen.findByRole("figure", { name: "Forge's computer" });
    await waitFor(() => { expect(c.seen("desktop.watch")).toHaveLength(1); });
    act(() => { deskFrame(c, "w1"); });
    await waitFor(() => { expect(within(fig).getByRole<HTMLCanvasElement>("img").width).toBe(1600); });
    fireEvent.click(within(fig).getByRole("button", { name: /^Open Forge's computer/ }));
    const s = await stage();
    await waitFor(() => { expect(c.seen("desktop.watch").some((p) => p.mode === "live")).toBe(true); });
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(within(s).queryByText("Waking Forge's computer…")).toBeNull();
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

  it("names a laptop's desktop that isn't isolated (or isn't up yet)", async () => {
    const c = stageCore();
    c.handle("agent_desktop.info", () => deskInfo({ location: "local", isolated: false, up: false }));
    openStage(undefined, c);
    expect(await within(await stage()).findByText("Desktop on your laptop")).toBeInTheDocument();
  });

  it("Close goes back where you came from; with nowhere to go back to, to the bot's page", async () => {
    const { history } = openStage("/home");
    act(() => { history.push("/team/forge/task/computer"); });
    fireEvent.click(within(await stage()).getByRole("button", { name: "Close" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
  });

  it("a Stage opened from a link closes to the bot's page", async () => {
    const { history } = openStage();
    fireEvent.click(within(await stage()).getByRole("button", { name: "Close" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
  });

  it("on a phone the bottom bar and the floating ask make room for the Stage", async () => {
    openStage(undefined, stageCore(), undefined, 390);
    await stage();
    expect(document.querySelector("[data-region='bottom-bar']")).toBeNull();
    expect(document.querySelector("[data-region='ask']")).toBeNull();
    expect(document.querySelector("[data-region='strip']")).not.toBeNull();
  });

  it("the first frame draws without React warning about an update during render", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { c } = openStage();
    const s = await stage();
    await waitFor(() => { expect(c.seen("desktop.watch")).toHaveLength(1); });
    act(() => { deskFrame(c, "w1"); });
    await waitFor(() => { expect(s.querySelector("[data-picture]")?.getAttribute("data-picture")).toBe("live"); });
    expect(errors.mock.calls.map((a) => String(a[0])).filter((m) => m.includes("while rendering a different component"))).toEqual([]);
  });

  it("another bot's Stage starts fresh: it is waking, not reconnecting", async () => {
    const { c, history } = openStage();
    const s = await stage();
    await waitFor(() => { expect(c.seen("desktop.watch")).toHaveLength(1); });
    act(() => { deskFrame(c, "w1"); });
    await waitFor(() => { expect(s.querySelector("[data-picture]")?.getAttribute("data-picture")).toBe("live"); });
    act(() => { history.push("/team/exec/task/computer"); });
    const other = await screen.findByRole("region", { name: "Cindro's computer" });
    expect(await within(other).findByText("Waking Cindro's computer…")).toBeInTheDocument();
    expect(within(other).queryByText(/Reconnecting/)).toBeNull();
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
    expect(await within(s).findByText("Reconnecting video…")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("desktop.watch").length).toBeGreaterThan(1); });
    act(() => { deskFrame(c, `w${String(c.seen("desktop.watch").length)}`); });
    await waitFor(() => { expect(within(s).queryByText("Reconnecting video…")).toBeNull(); });
  });

  it("a bot with no computer says so, in words", async () => {
    const c = stageCore();
    c.handle("desktop.watch", () => ({ error: { code: "no_agent_desktop", message: "SECRET core words" } }));
    openStage(undefined, c);
    const s = await stage();
    expect(await within(s).findByText("Forge has no computer yet")).toBeInTheDocument();
    expect(s).not.toHaveTextContent("SECRET");
  });

  it("a bot with no computer offers nothing to take, and one next step", async () => {
    const c = stageCore();
    c.handle("desktop.watch", () => ({ error: { code: "no_agent_desktop", message: "x" } }));
    c.handle("desktop.takeover.status", () => ({ error: { code: "no_agent_desktop", message: "Choose an active bot computer." } }));
    c.handle("agent_desktop.info", () => deskInfo({ session_id: "", up: false, state: "asleep" }));
    const { history } = openStage(undefined, c);
    const s = await stage();
    expect(await within(s).findByText("Forge has no computer yet")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("desktop.takeover.status").length).toBeGreaterThan(0); });
    await tick();
    expect(within(s).queryByRole("button", { name: "Take the controls" })).toBeNull();
    fireEvent.click(within(s).getByRole("button", { name: "Give Forge a task" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
  });

  it("a picture that can't come offers Try again, which watches again", async () => {
    const c = stageCore();
    c.handle("desktop.watch", () => ({ error: { code: "forbidden", message: "x" } }));
    openStage(undefined, c);
    const s = await stage();
    expect(await within(s).findByText("This device can't watch Forge's computer")).toBeInTheDocument();
    const before = c.seen("desktop.watch").length;
    fireEvent.click(within(s).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("desktop.watch").length).toBeGreaterThan(before); });
  });

  it("Esc closes More first, and focus goes back to More", async () => {
    openStage();
    const s = await stage();
    const more = within(s).getByRole("button", { name: "More" });
    fireEvent.click(more);
    const limits = await within(s).findByRole("group", { name: "Computer limits" });
    fireEvent.keyDown((await within(limits).findAllByRole("radio"))[0] as HTMLElement, { key: "Escape" });
    await waitFor(() => { expect(within(s).queryByRole("group", { name: "Computer limits" })).toBeNull(); });
    expect(more).toHaveFocus();
    expect(await stage()).toBeInTheDocument();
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

  it("someone else holding them (still connected) is said, and nothing is offered to take", async () => {
    const c = stageCore();
    c.handle("desktop.takeover.status", () => takeoverStatus({ user_control: true, held_by_you: false, controller_connected: true, state: "user_control" }));
    openStage(undefined, c);
    const s = await stage();
    expect(await within(s).findByText("Someone else has the controls")).toBeInTheDocument();
    expect(within(s).queryByRole("button", { name: "Take the controls" })).toBeNull();
  });

  it("controls held for a window that has gone can be taken back or handed back", async () => {
    const c = stageCore();
    let stranded = true;
    c.handle("desktop.takeover.status", () => takeoverStatus(stranded ? { user_control: true, held_by_you: false, controller_connected: false, state: "user_control" } : {}));
    c.handle("desktop.takeover.end", () => { stranded = false; return { ok: true, held: false }; });
    openStage(undefined, c);
    const s = await stage();
    expect(await within(s).findByText("Forge is paused for a window that closed")).toBeInTheDocument();
    expect(within(s).queryByText("Someone else has the controls")).toBeNull();
    expect(within(s).getByRole("button", { name: "Take the controls" })).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(within(s).getByRole("button", { name: "Hand back" }));
    await waitFor(() => { expect(c.seen("desktop.takeover.end")).toEqual([{ bot_id: "forge" }]); });
    await waitFor(() => { expect(within(s).queryByText("Forge is paused for a window that closed")).toBeNull(); });
  });

  it("taking back controls held for a window that has gone re-attaches them", async () => {
    const c = stageCore();
    c.handle("desktop.takeover.status", () => takeoverStatus({ user_control: true, held_by_you: c.seen("desktop.takeover.begin").length > 0, controller_connected: c.seen("desktop.takeover.begin").length > 0 }));
    openStage(undefined, c);
    const s = await stage();
    fireEvent.click(await within(s).findByRole("button", { name: "Take the controls" }));
    await within(s).findByRole("button", { name: "Hand back" });
    expect(c.seen("desktop.takeover.begin")).toEqual([{ bot_id: "forge" }]);
  });

  it("closing while it is still waking takes nothing after you have gone", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = stageCore();
    c.handle("desktop.takeover.begin", () => ({ error: { code: "desktop_starting", message: "x" } }));
    openStage(undefined, c);
    const s = await stage();
    fireEvent.click(await within(s).findByRole("button", { name: "Take the controls" }));
    expect(await within(s).findByText("Waking the computer…")).toBeInTheDocument();
    fireEvent.click(within(s).getByRole("button", { name: "Close" }));
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(c.seen("desktop.takeover.begin")).toHaveLength(1);
  });

  it("controls granted after you have gone are handed straight back", async () => {
    const c = stageCore();
    c.handle("desktop.takeover.begin", () => c.defer());
    openStage(undefined, c);
    const s = await stage();
    fireEvent.click(await within(s).findByRole("button", { name: "Take the controls" }));
    await waitFor(() => { expect(c.seen("desktop.takeover.begin")).toHaveLength(1); });
    fireEvent.click(within(s).getByRole("button", { name: "Close" }));
    await waitFor(() => { expect(screen.queryByRole("region", { name: "Forge's computer" })).toBeNull(); });
    act(() => { c.settle("desktop.takeover.begin", { ok: true, held: true }); });
    await waitFor(() => { expect(c.seen("desktop.takeover.end")).toEqual([{ bot_id: "forge" }]); });
  });

  it("a computer busy handing over is tried again by the app", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = stageCore();
    let tries = 0;
    c.handle("desktop.takeover.begin", () => (++tries === 1 ? { error: { code: "in_progress", message: "x" } } : { ok: true, held: true }));
    c.handle("desktop.takeover.status", () => takeoverStatus({ held_by_you: tries > 1, user_control: tries > 1, controller_connected: tries > 1 }));
    openStage(undefined, c);
    const s = await stage();
    fireEvent.click(await within(s).findByRole("button", { name: "Take the controls" }));
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    await within(s).findByRole("button", { name: "Hand back" });
    expect(tries).toBe(2);
    expect(within(s).queryByText("The computer is busy. Try again in a moment.")).toBeNull();
  });

  it("after a reconnect while you hold them, the controls are attached to this window again", async () => {
    const c = stageCore();
    const { link } = openStage(undefined, c);
    const s = await takeControls();
    expect(c.seen("desktop.takeover.begin")).toHaveLength(1);
    act(() => { c.drop(); });
    await act(() => link.retryNow());
    await waitFor(() => { expect(c.seen("desktop.takeover.begin")).toHaveLength(2); });
    expect(within(s).getByRole("button", { name: "Hand back" })).toBeInTheDocument();
  });

  it("leaving while offline with the controls hands them back once connected again", async () => {
    const c = stageCore();
    const { link } = openStage(undefined, c);
    const s = await takeControls();
    act(() => { c.drop(); });
    fireEvent.click(within(s).getByRole("button", { name: "Close" }));
    await waitFor(() => { expect(screen.queryByRole("region", { name: "Forge's computer" })).toBeNull(); });
    expect(c.seen("desktop.takeover.end")).toEqual([]);
    await act(() => link.retryNow());
    await waitFor(() => { expect(c.seen("desktop.takeover.end")).toEqual([{ bot_id: "forge" }]); });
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
    await tick();
    await tick();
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
    await tick();
    await tick();
    expect(inputs(c)).toHaveLength(1);
  });

  it("every input goes as a secure call (typed text can be a password), never queued", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { link, canvas, s } = await drive();
    const call = vi.spyOn(link, "call");
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    fireEvent.keyDown(within(s).getByRole("application"), { key: "p" });
    await act(() => vi.advanceTimersByTimeAsync(60));
    const sent = call.mock.calls.filter(([m]) => m === "desktop.input");
    expect(sent).toHaveLength(2);
    for (const [, , opts] of sent) expect(opts).toMatchObject({ secure: true });
  });

  it("input while offline is dropped and the view says Not connected", async () => {
    const { c, canvas, s } = await drive();
    act(() => { c.drop(); });
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    expect(await within(s).findByText("Not connected.")).toBeInTheDocument();
    await tick();
    expect(inputs(c)).toEqual([]);
  });

  it("typing then clicking keeps the order: the text goes before the click", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c, canvas, s } = await drive();
    fireEvent.keyDown(within(s).getByRole("application"), { key: "a" });
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    await act(() => vi.advanceTimersByTimeAsync(60));
    expect(inputs(c).map((p) => p.event)).toEqual([
      { kind: "type", text: "a" },
      { kind: "click", nx: 0.5, ny: 0.5, button: "left" },
    ]);
  });

  it("scrolling then pressing a key keeps the order: the scroll goes first", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c, canvas, s } = await drive();
    fireEvent.wheel(canvas, { clientX: 400, clientY: 300, deltaY: 100 });
    fireEvent.keyDown(within(s).getByRole("application"), { key: "Enter" });
    await act(() => vi.advanceTimersByTimeAsync(60));
    expect(inputs(c).map((p) => p.event)).toEqual([
      { kind: "scroll", nx: 0.5, ny: 0.5, dx: 0, dy: 100 },
      { kind: "key", key: "enter" },
    ]);
  });

  it("nothing is sent while the picture isn't showing", async () => {
    const { c } = openStage();
    const s = await takeControls();
    const canvas = s.querySelector("canvas") as HTMLCanvasElement;
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    await tick();
    await tick();
    expect(inputs(c)).toEqual([]);
  });

  it("the mouse's back and forward buttons are not clicks", async () => {
    const { c, canvas } = await drive();
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300, button: 3, pointerType: "mouse" });
    fireEvent.pointerUp(canvas, { clientX: 400, clientY: 300, button: 3, pointerType: "mouse" });
    await tick();
    await tick();
    expect(inputs(c)).toEqual([]);
  });

  it("pressing on the picture gives it the keys", async () => {
    const { canvas, s } = await drive();
    within(s).getByRole("button", { name: "Hand back" }).focus();
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300, button: 0, pointerType: "mouse" });
    expect(within(s).getByRole("application")).toHaveFocus();
  });

  it("Ctrl+Alt+Shift leaves the picture for Hand back, and nothing goes to the computer (no keyboard trap)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c, s } = await drive();
    const view = within(s).getByRole("application");
    expect(view).toHaveAccessibleDescription("Press Ctrl, Alt and Shift together to leave the screen.");
    fireEvent.keyDown(view, { key: "Control", ctrlKey: true });
    fireEvent.keyDown(view, { key: "Alt", ctrlKey: true, altKey: true });
    fireEvent.keyDown(view, { key: "Shift", ctrlKey: true, altKey: true, shiftKey: true });
    await act(() => vi.advanceTimersByTimeAsync(60));
    expect(within(s).getByRole("button", { name: "Hand back" })).toHaveFocus();
    expect(inputs(c)).toEqual([]);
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

  it("AltGr types its character, and a key Core has no name for is not sent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c, s } = await drive();
    const view = within(s).getByRole("application");
    fireEvent.keyDown(view, { key: "@", code: "KeyQ", ctrlKey: true, altKey: true, modifierAltGraph: true });
    fireEvent.keyDown(view, { key: "Dead", code: "BracketLeft" });
    await act(() => vi.advanceTimersByTimeAsync(60));
    expect(inputs(c).map((p) => p.event)).toEqual([{ kind: "type", text: "@" }]);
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

  it("touch: one finger moved is a drag", async () => {
    const { c, canvas } = await drive();
    fireEvent.pointerDown(canvas, { clientX: 200, clientY: 187.5, button: 0, pointerType: "touch", pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 300, clientY: 250, pointerType: "touch", pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 600, clientY: 412.5, button: 0, pointerType: "touch", pointerId: 1 });
    await waitFor(() => { expect(inputs(c).map((p) => p.event)).toEqual([{ kind: "drag", nx: 0.25, ny: 0.25, nx2: 0.75, ny2: 0.75, button: "left" }]); });
  });

  it("touch: two fingers pinch-zoom the picture here and send nothing to the computer", async () => {
    const { c, canvas } = await drive();
    const zoomed = () => {
      let el: HTMLElement | null = canvas.parentElement;
      while (el && !el.style.transform.includes("scale(")) el = el.parentElement;
      return el?.style.transform ?? "";
    };
    expect(zoomed()).toContain("scale(1)");
    fireEvent.pointerDown(canvas, { clientX: 350, clientY: 300, button: 0, pointerType: "touch", pointerId: 1 });
    fireEvent.pointerDown(canvas, { clientX: 450, clientY: 300, button: 0, pointerType: "touch", pointerId: 2 });
    fireEvent.pointerMove(canvas, { clientX: 300, clientY: 300, pointerType: "touch", pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 500, clientY: 300, pointerType: "touch", pointerId: 2 });
    fireEvent.pointerUp(canvas, { clientX: 300, clientY: 300, button: 0, pointerType: "touch", pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 500, clientY: 300, button: 0, pointerType: "touch", pointerId: 2 });
    await waitFor(() => { expect(zoomed()).toContain("scale(2)"); });
    await tick();
    await tick();
    expect(inputs(c)).toEqual([]);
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

describe("apps, after", () => {
  it("Esc closes the drawer and the keys go back to the picture", async () => {
    openStage();
    const s = await takeControls();
    fireEvent.click(within(s).getByRole("button", { name: "Apps" }));
    const drawer = await within(s).findByRole("dialog", { name: "Apps" });
    fireEvent.keyDown(drawer, { key: "Escape" });
    await waitFor(() => { expect(within(s).queryByRole("dialog", { name: "Apps" })).toBeNull(); });
    expect(within(s).getByRole("application")).toHaveFocus();
  });

  it("Opening {app} is not said again after you hand back and take the controls again", async () => {
    openStage();
    const s = await takeControls();
    fireEvent.click(within(s).getByRole("button", { name: "Apps" }));
    fireEvent.click(await within(await within(s).findByRole("dialog", { name: "Apps" })).findByRole("button", { name: /Firefox/ }));
    expect(await within(s).findByText("Opening Firefox…")).toBeInTheDocument();
    fireEvent.click(within(s).getByRole("button", { name: "Hand back" }));
    fireEvent.click(await within(s).findByRole("button", { name: "Take the controls" }));
    await within(s).findByRole("button", { name: "Hand back" });
    expect(within(s).queryByText("Opening Firefox…")).toBeNull();
    expect(s).toHaveTextContent("Forge waits while you drive");
  });

  it("an app that won't open is said as a problem", async () => {
    const c = stageCore();
    openStage(undefined, c);
    const s = await takeControls();
    c.handle("desktop.apps", (p) => (p.operation === "launch" ? { error: { code: "desktop_unavailable", message: "SECRET" } } : { apps: APPS }));
    fireEvent.click(within(s).getByRole("button", { name: "Apps" }));
    fireEvent.click(await within(await within(s).findByRole("dialog", { name: "Apps" })).findByRole("button", { name: /Firefox/ }));
    const said = await within(s).findByText("The computer didn't answer.");
    expect(said.closest("[data-tone]")?.getAttribute("data-tone")).toBe("error");
  });

  it("an apps list that can't be read says so and offers Try again", async () => {
    const c = stageCore();
    let fail = true;
    c.handle("desktop.apps", () => (fail ? { error: { code: "desktop_unavailable", message: "x" } } : { apps: APPS }));
    openStage(undefined, c);
    const s = await takeControls();
    fireEvent.click(within(s).getByRole("button", { name: "Apps" }));
    const drawer = await within(s).findByRole("dialog", { name: "Apps" });
    expect(await within(drawer).findByText("Can't read the apps right now.", {}, { timeout: 4000 })).toBeInTheDocument();
    fail = false;
    fireEvent.click(within(drawer).getByRole("button", { name: "Try again" }));
    expect(await within(drawer).findByRole("button", { name: /Firefox/ })).toBeInTheDocument();
  });
});

describe("limits under More", () => {
  it("shows the computer limits and changes one (desktop.budget.set), then reads them again", async () => {
    const { c } = openStage();
    const s = await stage();
    fireEvent.click(within(s).getByRole("button", { name: "More" }));
    const limits = await within(s).findByRole("group", { name: "Computer limits" });
    const cpu = await within(limits).findByRole("radiogroup", { name: "Processor" });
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
    expect(await within(limits).findByText("Limits work when Cindro Core runs as a server.")).toBeInTheDocument();
    expect(within(limits).queryAllByRole("radio")).toEqual([]);
    expect(within(limits).getByText("100% processor · 2 GB · not capped")).toBeInTheDocument();
  });

  it("on a phone a change asks for the fingerprint in the app's words", async () => {
    const c = stageCore();
    c.handle("mirror.start", (p) => ({ ok: true, session_id: p.session_id, width: 1600, height: 900 }));
    c.handle("mirror.stop", () => ({ ok: true }));
    const { link, confirm } = deviceLink(c, "phone", CORE_TIERS);
    openStage(undefined, c, link, 390);
    const s = await stage();
    fireEvent.click(within(s).getByRole("button", { name: "More" }));
    const limits = await within(s).findByRole("group", { name: "Computer limits" });
    fireEvent.click(within(await within(limits).findByRole("radiogroup", { name: "Memory" })).getByRole("radio", { name: "1 GB" }));
    await waitFor(() => { expect(confirm).toHaveBeenCalledWith("Change the computer limits"); });
  });

  it("a change held for your OK says it is waiting", async () => {
    const c = stageCore();
    c.handle("desktop.budget.set", () => ({ needs_approval: true, pending_approval: true, approval_id: "ap1", state: "awaiting_authorization" }));
    openStage(undefined, c);
    const s = await stage();
    fireEvent.click(within(s).getByRole("button", { name: "More" }));
    const limits = await within(s).findByRole("group", { name: "Computer limits" });
    fireEvent.click(within(await within(limits).findByRole("radiogroup", { name: "Memory" })).getByRole("radio", { name: "1 GB" }));
    expect(await within(limits).findByText(/Waiting for your OK/)).toBeInTheDocument();
  });
});

describe("on a phone", () => {
  const mirrorCore = () => {
    const c = stageCore();
    c.handle("mirror.start", (p) => ({ ok: true, session_id: p.session_id, width: 1600, height: 900, frame_format: "jpeg", transport: "binary" }));
    c.handle("mirror.stop", () => ({ ok: true }));
    return c;
  };

  it("the live view is the biometric mirror by session, asked for once in the app's words, and its frames show", async () => {
    const c = mirrorCore();
    const { link, confirm } = deviceLink(c, "phone", CORE_TIERS);
    openStage(undefined, c, link, 390);
    const s = await stage();
    await waitFor(() => { expect(c.seen("mirror.start")).toEqual([expect.objectContaining({ session_id: "s_forge_desk", fps: 4 })]); });
    expect(confirm.mock.calls).toEqual([["Watch Forge's computer"]]);
    expect(c.seen("desktop.watch").filter((p) => p.mode === "live")).toEqual([]);
    act(() => { mirrorFrame(c); });
    await waitFor(() => { expect(s.querySelector("[data-picture]")?.getAttribute("data-picture")).toBe("live"); });
  });

  it("a declined fingerprint is not asked again on a timer; Try again asks once more", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = mirrorCore();
    const confirm = vi.fn(() => Promise.resolve(false));
    const { link } = deviceLink(c, "phone", CORE_TIERS, confirm);
    openStage(undefined, c, link, 390);
    const s = await stage();
    expect(await within(s).findByText("Watching needs your fingerprint")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(c.seen("mirror.start")).toEqual([]);
    expect(c.seen("mirror.stop")).toEqual([]);
    confirm.mockResolvedValue(true);
    fireEvent.click(within(s).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("mirror.start")).toHaveLength(1); });
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("the 6 s check starts only once Core has answered the start", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = mirrorCore();
    let ok: (v: boolean) => void = () => undefined;
    const confirm = vi.fn(() => new Promise<boolean>((r) => { ok = r; }));
    const { link } = deviceLink(c, "phone", CORE_TIERS, confirm);
    openStage(undefined, c, link, 390);
    await stage();
    await waitFor(() => { expect(confirm).toHaveBeenCalledTimes(1); });
    await act(() => vi.advanceTimersByTimeAsync(8_000));
    expect(confirm).toHaveBeenCalledTimes(1);
    act(() => { ok(true); });
    await waitFor(() => { expect(c.seen("mirror.start")).toHaveLength(1); });
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("a start Core refuses (no computer) is not tried again on a timer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = mirrorCore();
    c.handle("mirror.start", () => ({ error: { code: "no_agent_desktop", message: "SECRET" } }));
    const { link } = deviceLink(c, "phone", CORE_TIERS);
    openStage(undefined, c, link, 390);
    const s = await stage();
    expect(await within(s).findByText("Forge has no computer yet")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(c.seen("mirror.start")).toHaveLength(1);
    expect(c.seen("mirror.stop")).toEqual([]);
  });

  it("a mirror that stops says so and offers Try again, which stops it and starts it again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = mirrorCore();
    const { link, confirm } = deviceLink(c, "phone", CORE_TIERS);
    openStage(undefined, c, link, 390);
    const s = await stage();
    await waitFor(() => { expect(c.seen("mirror.start")).toHaveLength(1); });
    act(() => { mirrorFrame(c); });
    await waitFor(() => { expect(s.querySelector("[data-picture]")?.getAttribute("data-picture")).toBe("live"); });
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(await within(s).findByText("The picture stopped")).toBeInTheDocument();
    expect(c.seen("mirror.stop")).toEqual([]);
    expect(c.seen("mirror.start")).toHaveLength(1);
    expect(confirm).toHaveBeenCalledTimes(1);
    fireEvent.click(within(s).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("mirror.start")).toHaveLength(2); });
    expect(c.seen("mirror.stop")).toEqual([{ session_id: "s_forge_desk" }]);
    expect(confirm.mock.calls.slice(1)).toEqual([["Stop watching Forge's computer"], ["Watch Forge's computer"]]);
  });

  it("leaving stops the mirror, in the app's words", async () => {
    const c = mirrorCore();
    const { link, confirm } = deviceLink(c, "phone", CORE_TIERS);
    openStage(undefined, c, link, 390);
    const s = await stage();
    await waitFor(() => { expect(c.seen("mirror.start")).toHaveLength(1); });
    fireEvent.click(within(s).getByRole("button", { name: "Close" }));
    await waitFor(() => { expect(c.seen("mirror.stop")).toEqual([{ session_id: "s_forge_desk" }]); });
    expect(confirm.mock.calls.at(-1)).toEqual(["Stop watching Forge's computer"]);
  });

  it("a bot with no computer (no session yet) says so, asks for nothing and offers nothing to take", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = mirrorCore();
    c.handle("agent_desktop.info", () => deskInfo({ session_id: "", up: false, state: "asleep" }));
    c.handle("desktop.takeover.status", () => ({ error: { code: "no_agent_desktop", message: "x" } }));
    const { link, confirm } = deviceLink(c, "phone", CORE_TIERS);
    openStage(undefined, c, link, 390);
    const s = await stage();
    expect(await within(s).findByText("Forge has no computer yet")).toBeInTheDocument();
    expect(within(s).queryByText("Waking Forge's computer…")).toBeNull();
    expect(within(s).queryByRole("button", { name: "Take the controls" })).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
    expect(c.seen("mirror.start")).toEqual([]);
  });

  it("reads who holds the controls and where the computer is every 5 s (phones get no desktop.changed)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = mirrorCore();
    const { link } = deviceLink(c, "phone", CORE_TIERS);
    openStage(undefined, c, link, 390);
    await stage();
    await waitFor(() => { expect(c.seen("desktop.takeover.status")).toHaveLength(1); });
    const infos = c.seen("agent_desktop.info").length;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() => { expect(c.seen("desktop.takeover.status")).toHaveLength(2); });
    expect(c.seen("agent_desktop.info").length).toBeGreaterThan(infos);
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
