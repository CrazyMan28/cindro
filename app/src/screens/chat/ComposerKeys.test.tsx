/**
 * S05 review fixes: the field, its draft and the `/` menu.
 * - Drafts are kept per chat across restarts and never leak between chats; Up recalls your last
 *   message into an empty field (MOTION §4).
 * - A menu pick never throws a draft away; a menu opened from Commands follows what you type;
 *   Enter sends text that isn't a `/word`.
 * - A `/word` that runs something keeps the text until it worked.
 * - Nothing sends before the chat's session is known, or while a picture is still being read.
 * - No paste chord is bound, Esc never stops a turn, an IME owns the arrows and Esc.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as images from "../../services/images";
import { core, enter, field, open, paste, png, running, settle, type } from "../../../tests/setup/chatCore";

beforeEach(() => {
  vi.spyOn(images, "prepareImage").mockImplementation((file: File) =>
    Promise.resolve({ name: file.name, mime: "image/jpeg", b64: "SU1BR0U=" }));
});
afterEach(() => { vi.restoreAllMocks(); });

const menu = () => screen.findByRole("listbox", { name: "Commands" });

describe("Drafts (S05 fixes)", () => {
  it("a draft survives a restart of the app", async () => {
    open("/team/forge");
    type(await field(), "half a thought");
    cleanup();
    open("/team/forge");
    await waitFor(async () => { expect(await field()).toHaveValue("half a thought"); });
  });

  it("text typed before the chat's session is known never shows up in another chat", async () => {
    const c = core();
    c.handle("bots.standing", (p) => (p.id === "forge" ? c.defer() : { bot_id: p.id, session_id: `s_${String(p.id)}` }));
    const { history } = open("/team/forge", c);
    type(await field(), "early words");
    act(() => { history.push("/team/exec"); });
    const exec = await field("Cindro");
    await act(async () => { await settle(); });
    expect(exec).toHaveValue("");
  });

  it("Enter before the chat's session is known sends nothing and keeps the text", async () => {
    const c = core();
    c.handle("bots.standing", () => c.defer());
    open("/team/forge", c);
    const f = await field();
    type(f, "too soon");
    enter(f);
    await act(async () => { await settle(); });
    expect(c.seen("session.send")).toHaveLength(0);
    expect(f).toHaveValue("too soon");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("Up in an empty field brings back your last message to edit", async () => {
    open("/team/forge", core({ events: [{ seq: 0, ts: 1, ev: { kind: "message", role: "user", text: "do the thing" } }, { seq: 1, ts: 2, ev: { kind: "final" } }] }));
    const f = await field();
    await screen.findByText("do the thing");
    fireEvent.keyDown(f, { key: "ArrowUp" });
    expect(f).toHaveValue("do the thing");
    type(f, "something else");
    fireEvent.keyDown(f, { key: "ArrowUp" });
    expect(f).toHaveValue("something else");
  });
});

describe("Menu picks keep your draft (S05 fixes)", () => {
  it("Switch from the can't-see-images hint keeps the typed text, and puts focus in the field", async () => {
    open("/team/forge", core({ vision: false }));
    const f = await field();
    type(f, "what is in this picture");
    paste(f, png());
    await screen.findByText("Forge's brain can't see images");
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    expect(f).toHaveFocus();
    fireEvent.click(within(await menu()).getByRole("option", { name: /deep-model/ }));
    await act(async () => { await settle(); });
    expect(f).toHaveValue("what is in this picture");
  });

  it("a place picked from Commands keeps the draft for when you come back", async () => {
    const { history } = open("/team/forge");
    const f = await field();
    type(f, "half a thought");
    fireEvent.click(screen.getByRole("button", { name: "Commands" }));
    fireEvent.click(within(await menu()).getByRole("option", { name: /\/home/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
    act(() => { history.push("/team/forge"); });
    expect(await field()).toHaveValue("half a thought");
  });

  it("a command picked from Commands goes in front of the draft", async () => {
    open("/team/forge");
    const f = await field();
    type(f, "find prices");
    fireEvent.click(screen.getByRole("button", { name: "Commands" }));
    fireEvent.click(within(await menu()).getByRole("option", { name: /\/researcher/ }));
    expect(f).toHaveValue("/researcher find prices");
  });

  it("a menu from Commands follows what you type", async () => {
    open("/team/forge");
    const f = await field();
    fireEvent.click(screen.getByRole("button", { name: "Commands" }));
    await menu();
    type(f, "/wat");
    await waitFor(async () => { expect(within(await menu()).getAllByRole("option")).toHaveLength(1); });
  });

  it("with a menu from Commands open, Enter on plain words sends them", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    fireEvent.click(screen.getByRole("button", { name: "Commands" }));
    await menu();
    type(f, "hello");
    enter(f);
    await waitFor(() => { expect(c.seen("session.send")[0]).toMatchObject({ text: "hello" }); });
  });

  it("a skill and a command with one name: the pick decides which runs", async () => {
    const c = core();
    c.handle("skills.list", () => ({ skills: [{ name: "watch-video", description: "The skill" }] }));
    open("/team/forge", c);
    const f = await field();
    type(f, "/watch");
    const list = await menu();
    const skills = await within(list).findByRole("group", { name: "Skills" });
    fireEvent.click(within(skills).getByRole("option", { name: /watch-video/ }));
    type(f, "/watch-video the talk");
    enter(f);
    await waitFor(() => { expect(c.seen("skills.invoke")).toHaveLength(1); });
    expect(c.seen("command.invoke")).toHaveLength(0);
  });

  it("/stop typed in full stops the turn on the first Enter", async () => {
    const { c } = open("/team/forge", core({ events: running, state: "running" }));
    const f = await field();
    type(f, "/stop");
    await menu();
    enter(f);
    await waitFor(() => { expect(c.seen("session.cancel")).toHaveLength(1); });
    expect(f).toHaveValue("");
  });
});

describe("A /word that runs keeps the text until it worked (S05 fixes)", () => {
  it("a skill typed offline keeps the draft and says it needs Core", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    await act(async () => { await settle(100); });
    act(() => { c.refuseKeys(); c.drop(); });
    type(f, "/internal_docs what can you do");
    fireEvent.keyDown(f, { key: "Escape" });
    enter(f);
    await act(async () => { await settle(100); });
    expect(f).toHaveValue("/internal_docs what can you do");
    expect(await screen.findByText("Connect to cindro-core to run /internal_docs.")).toBeInTheDocument();
  });

  it("a command Core refuses keeps the text", async () => {
    const c = core();
    c.handle("command.invoke", () => ({ error: { code: "bad_request", message: "no" } }));
    open("/team/forge", c);
    const f = await field();
    type(f, "/watch-video https://example.invalid/v");
    fireEvent.keyDown(f, { key: "Escape" });
    enter(f);
    await waitFor(() => { expect(c.seen("command.invoke")).toHaveLength(1); });
    await act(async () => { await settle(); });
    expect(f).toHaveValue("/watch-video https://example.invalid/v");
  });

  it("an agent with no task is not dispatched; the app asks for the task", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "/researcher");
    fireEvent.keyDown(f, { key: "Escape" });
    enter(f);
    expect(await screen.findByText("Say what /researcher should do after its name.")).toBeInTheDocument();
    expect(c.seen("agents.dispatch")).toHaveLength(0);
    expect(f).toHaveValue("/researcher");
  });
});

describe("Pictures still being read (S05 fixes)", () => {
  it("Enter while a picture is being read waits for it, then sends both", async () => {
    let done: (v: images.PreparedImage) => void = () => undefined;
    vi.spyOn(images, "prepareImage").mockImplementation(() => new Promise((r) => { done = r; }));
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "look at this");
    paste(f, png());
    enter(f);
    expect(await screen.findByText("Adding image…")).toBeInTheDocument();
    await act(async () => { await settle(); });
    expect(c.seen("session.send")).toHaveLength(0);
    act(() => { done({ name: "shot.png", mime: "image/jpeg", b64: "AA==" }); });
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
    expect(c.seen("session.send")[0]).toMatchObject({ text: "look at this", images: [{ mime: "image/jpeg", b64: "AA==" }] });
  });

  it("counts pictures still being read against the four", async () => {
    vi.spyOn(images, "prepareImage").mockImplementation(() => new Promise(() => undefined));
    open("/team/forge");
    const f = await field();
    const three = [png("a.png"), png("b.png"), png("c.png")];
    const input = screen.getByLabelText("Attach images");
    fireEvent.change(input, { target: { files: three } });
    fireEvent.change(input, { target: { files: three } });
    expect(await screen.findByText("Up to 4 images a message.")).toBeInTheDocument();
    expect(f).toBeInTheDocument();
  });

  it("a picture dropped on the composer becomes a chip", async () => {
    open("/team/forge");
    const f = await field();
    const file = png("dropped.png");
    fireEvent.drop(f, { dataTransfer: { files: [file], items: [{ kind: "file", type: file.type, getAsFile: () => file }], types: ["Files"] } });
    expect(await screen.findByText("dropped.png")).toBeInTheDocument();
  });
});

describe("Keys the composer leaves alone (S05 fixes)", () => {
  it("binds no paste chord: Ctrl+V, Ctrl+Shift+V, Ctrl+Insert and Shift+Insert do nothing of the app's", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "kept as is");
    const chords = [{ key: "v", ctrlKey: true }, { key: "V", ctrlKey: true, shiftKey: true }, { key: "Insert", ctrlKey: true }, { key: "Insert", shiftKey: true }];
    for (const chord of chords) {
      expect(fireEvent.keyDown(f, chord)).toBe(true);
      expect(fireEvent.keyDown(document.body, chord)).toBe(true);
    }
    await act(async () => { await settle(); });
    expect(c.seen("session.send")).toHaveLength(0);
    expect(screen.queryByRole("listbox", { name: "Commands" })).toBeNull();
    expect(f).toHaveValue("kept as is");
  });

  it("Esc in the field never stops a running turn", async () => {
    const { c } = open("/team/forge", core({ events: running, state: "running" }));
    const f = await field();
    await screen.findByRole("button", { name: "Stop", exact: true } as never);
    fireEvent.keyDown(f, { key: "Escape" });
    type(f, "words");
    fireEvent.keyDown(f, { key: "Escape" });
    await act(async () => { await settle(); });
    expect(c.seen("session.cancel")).toHaveLength(0);
  });

  it("while an IME composes, the arrows and Esc are its own, not the menu's", async () => {
    open("/team/forge");
    const f = await field();
    type(f, "/");
    await menu();
    expect(fireEvent.keyDown(f, { key: "ArrowDown", isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(f, { key: "Escape", isComposing: true })).toBe(true);
    expect(screen.getByRole("listbox", { name: "Commands" })).toBeInTheDocument();
  });

  it("Queue shows a different icon from Send", async () => {
    const { c } = open("/team/forge", core({ events: running, state: "running" }));
    await field();
    const queueIcon = (await screen.findByRole("button", { name: "Queue" })).querySelector("svg")?.innerHTML;
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 2, ts: 2_000, ev: { kind: "final" } }); });
    const sendIcon = (await screen.findByRole("button", { name: "Send" })).querySelector("svg")?.innerHTML;
    expect(queueIcon).toBeTruthy();
    expect(sendIcon).not.toBe(queueIcon);
  });
});

describe("The menu's semantics (S05 fixes)", () => {
  it("the field points at the list only while it is open", async () => {
    open("/team/forge");
    const f = await field();
    expect(f).not.toHaveAttribute("aria-controls");
    type(f, "/");
    const list = await menu();
    expect(f).toHaveAttribute("aria-controls", list.id);
  });

  it("no match is said outside the list, in words that fit a substring filter", async () => {
    open("/team/forge");
    const f = await field();
    type(f, "/zzzq");
    const list = await menu();
    expect(within(list).queryByText(/zzzq/)).toBeNull();
    expect(screen.getByText("No command matches /zzzq. Press Enter to send it as a message.")).toHaveAttribute("role", "status");
  });
});

describe("Co-worker (S05 fixes)", () => {
  it("is an action, not a toggle, and a double click starts one co-worker", async () => {
    const c = core();
    c.handle("session.create", () => c.defer());
    open("/team/forge", c);
    await field();
    const button = within(await screen.findByRole("group", { name: "Chat mode" })).getByRole("button", { name: "Co-worker" });
    expect(button).not.toHaveAttribute("aria-pressed");
    fireEvent.click(button);
    fireEvent.click(button);
    await act(async () => { await settle(); });
    expect(c.seen("session.create")).toHaveLength(1);
    expect(button).toBeDisabled();
  });
});
