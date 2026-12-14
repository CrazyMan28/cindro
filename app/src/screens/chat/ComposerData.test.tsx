/**
 * S05 review fixes: what the composer reads from Core stays true.
 * - A brain switch shows at once: the chip and the "can't see images" hint follow it.
 * - The mode pill follows plan mode the brain or another place changed, and says where it comes from.
 * - The `/` menu refetches custom commands on `ui.manifest.changed`, and skills/agents on open.
 * - Stop freezes the turn ("Stopping…") until Core's `final`.
 * - The intent chip shows the Tab key, the key that opens it.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as images from "../../services/images";
import { core, enter, field, finalRow, log, open, paste, png, running, settle, type, type Obj } from "../../../tests/setup/chatCore";

beforeEach(() => {
  vi.spyOn(images, "prepareImage").mockImplementation((file: File) =>
    Promise.resolve({ name: file.name, mime: "image/jpeg", b64: "SU1BR0U=" }));
});
afterEach(() => { vi.restoreAllMocks(); });

const menu = () => screen.findByRole("listbox", { name: "Commands" });

describe("Brains (S05 fixes)", () => {
  it("after a switch to a model that sees images, the chip shows it and the hint goes", async () => {
    let model = "big-model";
    const rows = [
      { seq: 0, ts: 1, ev: { kind: "message", role: "user", text: "hi" } },
      { seq: 1, ts: 2, ev: { kind: "usage", model: "big-model", input_tokens: 1 } },
      { seq: 2, ts: 3, ev: { kind: "final" } },
    ];
    const c = core();
    c.handle("session.history", (p) => ({ events: String(p.session_id) === "s_forge" ? rows : [], session: { id: String(p.session_id), model, brain: "api", state: "idle" }, last_seq: 2 }));
    c.handle("session.switch_brain", (p) => { model = String(p.model); return { ok: true }; });
    c.handle("models.capabilities", () => ({ models: [{ id: "big-model", vision: false }, { id: "deep-model", vision: true }] }));
    open("/team/forge", c);
    const f = await field();
    paste(f, png());
    await screen.findByText("Forge's brain can't see images");
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    fireEvent.click(within(await menu()).getByRole("option", { name: /deep-model/ }));
    await waitFor(() => { expect(screen.queryByText(/can't see images/)).toBeNull(); });
    const chip = screen.getByRole("group", { name: "Model" });
    expect(chip).toHaveTextContent("deep-model");
    expect(chip).not.toHaveTextContent("instead");
  });

  it("a switch Core refuses mid-turn says to switch after this step", async () => {
    const c = core({ events: running, state: "running" });
    c.handle("session.switch_brain", () => ({ error: { code: "busy", message: "wait for the current turn to finish (or stop it)" } }));
    open("/team/forge", c);
    const f = await field();
    type(f, "/deep");
    fireEvent.click(within(await menu()).getByRole("option", { name: /deep-model/ }));
    expect(await screen.findByText("Switch the brain after this step, or stop it first.")).toBeInTheDocument();
  });

  it("the Brains list marks the running model and which see images; from the hint, those that do come first", async () => {
    const c = core({ model: "fast-model" });
    c.handle("models.capabilities", () => ({ models: [{ id: "fast-model", vision: false }, { id: "deep-model", vision: true }] }));
    open("/team/forge", c);
    const f = await field();
    paste(f, png());
    await screen.findByText("Forge's brain can't see images");
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    const options = within(await menu()).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["deep-modelSees images", "fast-modelNow · No images"]);
  });
});

describe("Plan mode stays true (S05 fixes)", () => {
  it("the pill follows plan mode the brain changed during the turn", async () => {
    let plan: Obj = { restricted: false, source: "" };
    const c = core({ events: running, state: "running" });
    c.handle("plan.status", () => plan);
    open("/team/forge", c);
    await field();
    const pill = await screen.findByRole("group", { name: "Chat mode" });
    await waitFor(() => { expect(within(pill).getByRole("button", { name: "Chat" })).toHaveAttribute("aria-pressed", "true"); });
    plan = { restricted: true, source: "self" };
    act(() => { finalRow(c, 2); });
    await waitFor(() => { expect(within(pill).getByRole("button", { name: "Plan" })).toHaveAttribute("aria-pressed", "true"); });
  });

  it("plan mode from the chat that started this one says so", async () => {
    open("/team/forge", core({ plan: { restricted: true, source: "parent" } }));
    await field();
    expect(await screen.findByText("Plan mode comes from the chat that started this one")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Chat mode" })).getByRole("button", { name: "Chat" })).toBeDisabled();
  });
});

describe("The / menu stays fresh (S05 fixes)", () => {
  it("refetches custom commands when Core says the manifest changed", async () => {
    const c = core();
    open("/team/forge", c);
    const f = await field();
    type(f, "/");
    await menu();
    await waitFor(() => { expect(c.seen("command.list").length).toBeGreaterThan(0); });
    c.handle("command.list", () => ({ commands: [{ name: "standup", description: "Write my standup" }] }));
    act(() => { c.emit("ui.manifest.changed", {}); });
    await waitFor(async () => { expect(within(await menu()).getByRole("option", { name: /\/standup/ })).toBeInTheDocument(); });
  });

  it("refetches skills and agents each time it opens", async () => {
    const c = core();
    open("/team/forge", c);
    const f = await field();
    type(f, "/");
    await within(await menu()).findByRole("option", { name: /internal_docs/ });
    fireEvent.keyDown(f, { key: "Escape" });
    type(f, "");
    c.handle("skills.list", () => ({ skills: [{ name: "fresh_skill", description: "New" }] }));
    type(f, "/");
    await waitFor(async () => { expect(within(await menu()).getByRole("option", { name: /fresh_skill/ })).toBeInTheDocument(); });
  });
});

describe("Stopping… (S05 fixes, DESIGN §8.2)", () => {
  it("Stop freezes the turn until Core's final: Stopping…, no caret, no second cancel", async () => {
    const c = core({ events: [...running, { seq: 2, ts: 1_200, ev: { kind: "message_delta", text: "Working on" } }], state: "running" });
    open("/team/forge", c);
    await field();
    const thread = await log();
    await waitFor(() => { expect(thread).toHaveTextContent("Working on"); });
    fireEvent.click(await screen.findByRole("button", { name: "Stop", exact: true } as never));
    const stopping = await screen.findByRole("button", { name: "Stopping…" });
    expect(stopping).toBeDisabled();
    expect(thread.querySelector("[aria-busy='true'][data-stopping='true']")).not.toBeNull();
    fireEvent.keyDown(document.body, { key: ".", ctrlKey: true });
    await act(async () => { await settle(); });
    expect(c.seen("session.cancel")).toHaveLength(1);
    act(() => { finalRow(c, 3, { cancelled: true }); });
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Stopping…" })).toBeNull(); });
    expect(thread).toHaveTextContent("Stopped");
  });
});

describe("The intent chip (S05 fixes)", () => {
  it("shows the Tab key that opens it, not ↵", async () => {
    open("/team/forge");
    const f = await field();
    type(f, "open my inbox");
    const chip = await screen.findByRole("button", { name: "Open Inbox" });
    expect(chip).not.toHaveTextContent("↵");
    expect(within(chip).getByText("Tab")).toBeInTheDocument();
    enter(f, { shiftKey: true });
  });
});
