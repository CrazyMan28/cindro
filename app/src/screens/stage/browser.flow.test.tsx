/**
 * L02 the Browser stage through the real app and a FakeCore shaped like a live jarvisd (PLAN L02
 * build notes): the bot's browser read every 2 s while shown (status and a screenshot), its tabs,
 * and, while you hold the controls, each change mapped to one `desktop.browser` operation.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { codeCore, PNG_B64, SNAPSHOT, withBrowser } from "../../../tests/unit/harness/codeCore";
import { openStage } from "../../../tests/unit/harness/stageCore";

const view = () => screen.findByRole("region", { name: "Forge's browser" });
const ops = (c: ReturnType<typeof codeCore>, op: string) => c.seen("desktop.browser").filter((p) => p.operation === op);
const changes = (c: ReturnType<typeof codeCore>) => c.seen("desktop.browser").filter((p) => !["status", "screenshot", "tabs", "snapshot"].includes(String(p.operation)));

afterEach(() => {
  vi.useRealTimers();
});

async function openBrowser(c = withBrowser(codeCore())) {
  const r = openStage("/team/forge/task/browser", c);
  const s = await view();
  return { ...r, s };
}

async function hold(s: HTMLElement) {
  fireEvent.click(await within(s).findByRole("button", { name: "Take the controls" }));
  await within(s).findByRole("button", { name: "Hand back" });
}

describe("watching the bot's browser", () => {
  it("shows its page, title and address, read every 2 s while shown", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c, s } = await openBrowser();
    const img = await within(s).findByRole("img", { name: "Forge's browser" });
    expect(img.getAttribute("src")).toBe(`data:image/png;base64,${PNG_B64}`);
    expect(await within(s).findByText("https://example.com/")).toBeInTheDocument();
    expect(s).toHaveTextContent("Example Domain");
    const status = ops(c, "status").length;
    const shots = ops(c, "screenshot").length;
    expect(status).toBeGreaterThanOrEqual(1);
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    await waitFor(() => { expect(ops(c, "status").length).toBeGreaterThan(status); });
    expect(ops(c, "screenshot").length).toBeGreaterThan(shots);
    for (const p of c.seen("desktop.browser")) {
      expect(p).not.toHaveProperty("request_id");
      expect(p.bot_id).toBe("forge");
    }
    expect(ops(c, "screenshot").at(-1)).toEqual({ bot_id: "forge", operation: "screenshot", arguments: { tab_id: 41 } });
  });

  it("reads nothing once you leave the tab", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c } = await openBrowser();
    await waitFor(() => { expect(ops(c, "status").length).toBeGreaterThanOrEqual(1); });
    fireEvent.click(within(await screen.findByRole("tablist", { name: "Forge's stage" })).getByRole("tab", { name: "Computer" }));
    await screen.findByRole("region", { name: "Forge's computer" });
    const n = c.seen("desktop.browser").length;
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    expect(c.seen("desktop.browser")).toHaveLength(n);
  });

  it("lists its tabs by title, and never shows the host's ids", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c, s } = await openBrowser();
    const tabs = await within(s).findByRole("tablist", { name: "Forge's browser tabs" });
    expect(within(tabs).getByRole("tab", { name: "Example Domain" })).toHaveAttribute("aria-selected", "true");
    expect(within(tabs).getByRole("tab", { name: "Docs" })).toHaveAttribute("aria-selected", "false");
    expect(s).not.toHaveTextContent("9001");
    expect(ops(c, "tabs")).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await waitFor(() => { expect(ops(c, "tabs").length).toBeGreaterThan(1); });
  });

  it("a picture that isn't base64 is not shown", async () => {
    const c = withBrowser(codeCore());
    c.handle("desktop.browser", (p) => (p.operation === "screenshot" ? { image_b64: "\"><script>x</script>" } : p.operation === "tabs" ? { tabs: [] } : { id: 41, title: "T", url: "https://example.com/" }));
    const { s } = await openBrowser(c);
    await within(s).findByText("https://example.com/");
    expect(within(s).queryByRole("img", { name: "Forge's browser" })).toBeNull();
  });

  it("someone else holding the controls is said", async () => {
    const c = withBrowser(codeCore());
    c.handle("desktop.browser", () => ({ error: { code: "user_control", message: "SECRET core words" } }));
    const { s } = await openBrowser(c);
    expect(await within(s).findByText("Someone else has the controls")).toBeInTheDocument();
    expect(s).not.toHaveTextContent("SECRET");
  });
});

describe("driving the bot's browser", () => {
  it("without the controls nothing can change, and it says why", async () => {
    const { c, s } = await openBrowser();
    expect(await within(s).findByText("Take the controls to browse")).toBeInTheDocument();
    expect(within(s).getByRole("button", { name: "Back" })).toHaveAttribute("aria-disabled", "true");
    expect(within(s).getByRole("textbox", { name: "Address" })).toHaveAttribute("readonly");
    fireEvent.click(within(s).getByRole("button", { name: "Reload" }));
    expect(changes(c)).toEqual([]);
  });

  it("an address goes to navigate, with https:// added to a bare host", async () => {
    const { c, s } = await openBrowser();
    await within(s).findByText("https://example.com/");
    await hold(s);
    const address = within(s).getByRole("textbox", { name: "Address" });
    fireEvent.change(address, { target: { value: "example.org" } });
    fireEvent.keyDown(address, { key: "Enter" });
    await waitFor(() => { expect(changes(c)).toEqual([{ bot_id: "forge", operation: "navigate", arguments: { url: "https://example.org/", tab_id: 41 } }]); });
  });

  it("an address that isn't the web is refused in words, without asking Core", async () => {
    const { c, s } = await openBrowser();
    await hold(s);
    const address = within(s).getByRole("textbox", { name: "Address" });
    fireEvent.change(address, { target: { value: "javascript:alert(1)" } });
    fireEvent.keyDown(address, { key: "Enter" });
    expect(await within(s).findByText("That address doesn't look right.")).toBeInTheDocument();
    expect(changes(c)).toEqual([]);
  });

  it("back, forward, reload, new tab, switching and closing tabs are each one operation", async () => {
    const { c, s } = await openBrowser();
    await within(s).findByRole("tab", { name: "Docs" });
    await hold(s);
    fireEvent.click(within(s).getByRole("button", { name: "Back" }));
    fireEvent.click(within(s).getByRole("button", { name: "Reload" }));
    fireEvent.click(within(s).getByRole("button", { name: "New tab" }));
    fireEvent.click(within(s).getByRole("tab", { name: "Docs" }));
    fireEvent.click(within(s).getByRole("button", { name: "Close Docs" }));
    await waitFor(() => { expect(changes(c).map((p) => [p.operation, p.arguments])).toEqual([
      ["back", { tab_id: 41 }],
      ["reload", { tab_id: 41 }],
      ["tab_new", { url: "about:blank" }],
      ["tab_activate", { tab_id: 42 }],
      ["tab_close", { tab_id: 42 }],
    ]); });
  });

  it("the wheel on the page scrolls it", async () => {
    const { c, s } = await openBrowser();
    const img = await within(s).findByRole("img", { name: "Forge's browser" });
    await hold(s);
    fireEvent.wheel(img, { deltaY: 120 });
    fireEvent.wheel(img, { deltaY: -120 });
    await waitFor(() => { expect(changes(c).map((p) => p.arguments)).toEqual([
      { direction: "down", amount: 600, tab_id: 41 },
      { direction: "up", amount: 600, tab_id: 41 },
    ]); });
  });

  it("Page lists what you can click or type into; a click goes by ref, typing submits", async () => {
    const { c, s } = await openBrowser();
    await within(s).findByText("https://example.com/");
    await hold(s);
    fireEvent.click(within(s).getByRole("button", { name: "Page" }));
    const page = await within(s).findByRole("dialog", { name: "Page" });
    expect(await within(page).findByRole("button", { name: /More information/ })).toBeInTheDocument();
    expect(within(page).queryByText("Example Domain")).toBeNull();
    const snaps = ops(c, "snapshot").length;
    fireEvent.click(within(page).getByRole("button", { name: /Sign in/ }));
    await waitFor(() => { expect(changes(c)).toEqual([{ bot_id: "forge", operation: "click", arguments: { ref: SNAPSHOT[1]?.ref, tab_id: 41 } }]); });
    await waitFor(() => { expect(ops(c, "snapshot").length).toBeGreaterThan(snaps); });
    const field = await within(page).findByRole("textbox", { name: "Search" });
    fireEvent.change(field, { target: { value: "cats" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => { expect(changes(c).at(-1)).toEqual({ bot_id: "forge", operation: "type", arguments: { ref: SNAPSHOT[2]?.ref, text: "cats", submit: true, tab_id: 41 } }); });
  });

  it("an address the computer may not open is said in words", async () => {
    const { s } = await openBrowser(withBrowser(codeCore(), { navigate: "network_denied" }));
    await hold(s);
    const address = within(s).getByRole("textbox", { name: "Address" });
    fireEvent.change(address, { target: { value: "https://blocked.example" } });
    fireEvent.keyDown(address, { key: "Enter" });
    expect(await within(s).findByText("Forge's computer can't open that address.")).toBeInTheDocument();
    expect(s).not.toHaveTextContent("SECRET");
  });
});
