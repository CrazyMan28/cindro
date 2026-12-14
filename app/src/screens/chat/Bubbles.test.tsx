/**
 * S05 review fixes: your message's bubble from the outbox to Core's echo, and talking while a
 * turn runs (FEATURES P.talk-while-working) under Core's queue rules:
 * - Core holds one message per chat while a turn runs. A non-talker standing chat refuses a
 *   second; any other chat keeps only the newest. So the app holds the next one itself and
 *   sends it once the one before has landed: nothing is refused or silently replaced.
 * - Stop drops what Core held: the bubble says so, with Retry and Delete.
 * - A picture-only send is echoed as "Attached N image(s)".
 * - Only a send Core accepted can match an echo; a refused or waiting one never does.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as haptics from "../../services/haptics";
import * as images from "../../services/images";
import { bubbleLayoutId } from "../../services/bubbles";
import { core, echo, enter, field, finalRow, log, open, paste, png, running, settle, type } from "../../../tests/setup/chatCore";

beforeEach(() => {
  vi.spyOn(images, "prepareImage").mockImplementation((file: File) =>
    Promise.resolve({ name: file.name, mime: "image/jpeg", b64: "SU1BR0U=" }));
});
afterEach(() => { vi.restoreAllMocks(); });

const statuses = (thread: HTMLElement) => Array.from(thread.querySelectorAll("[data-status]")).map((e) => e.getAttribute("data-status"));

describe("Bubbles: from the outbox to Core's echo (S05 fixes)", () => {
  it("a picture-only send clears when Core echoes Attached 1 image(s)", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    paste(f, png());
    await screen.findByText("shot.png");
    enter(f);
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
    const thread = await log();
    act(() => { echo(c, 0, "Attached 1 image(s)"); });
    await act(async () => { await settle(); });
    expect(statuses(thread)).toEqual([]);
  });

  it("a picture-only bubble shows its picture while it waits", async () => {
    const c = core();
    c.handle("session.send", () => c.defer());
    open("/team/forge", c);
    const f = await field();
    paste(f, png());
    await screen.findByText("shot.png");
    enter(f);
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
    const thread = await log();
    expect(within(thread).getByRole("img", { name: "shot.png" })).toBeInTheDocument();
  });

  it("says Sending… until Core answers, then Sent until the echo", async () => {
    const c = core();
    c.handle("session.send", () => c.defer());
    open("/team/forge", c);
    const f = await field();
    type(f, "hello");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(thread).toHaveTextContent("Sending…"); });
    act(() => { c.settle("session.send", { accepted: true }); });
    await waitFor(() => { expect(statuses(thread)).toEqual(["sent"]); });
    expect(thread).toHaveTextContent("Sent");
    act(() => { echo(c, 0, "hello"); });
    await waitFor(() => { expect(statuses(thread)).toEqual([]); });
  });

  it("a refused 'ok' keeps its bubble when a later 'ok' is echoed", async () => {
    let n = 0;
    const { c } = open("/team/forge", core({ send: () => (n++ === 0 ? { error: { code: "bad_request", message: "nope" } } : { accepted: true }) }));
    const f = await field();
    type(f, "ok");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(thread).toHaveTextContent("Didn't send · nope"); });
    type(f, "ok");
    enter(f);
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(2); });
    act(() => { echo(c, 0, "ok"); });
    await act(async () => { await settle(); });
    expect(statuses(thread)).toEqual(["failed"]);
  });

  it("a message still in the outbox is never matched by someone else's same words", async () => {
    const c = core({ send: () => ({ error: { code: "desktop_busy", message: "busy" } }) });
    open("/team/forge", c);
    const f = await field();
    type(f, "thanks");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
    act(() => { echo(c, 0, "thanks"); });
    await act(async () => { await settle(); });
    expect(statuses(thread)).toEqual(["sending"]);
  });

  it("Retry sends a refused message again with the same request_id", async () => {
    let n = 0;
    const { c } = open("/team/forge", core({ send: () => (n++ === 0 ? { error: { code: "bad_request", message: "nope" } } : { accepted: true }) }));
    const f = await field();
    type(f, "again");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(thread).toHaveTextContent("Didn't send · nope"); });
    fireEvent.click(within(thread).getByRole("button", { name: "Retry" }));
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(2); });
    expect(c.seen("session.send")[1]?.request_id).toBe(c.seen("session.send")[0]?.request_id);
    await waitFor(() => { expect(statuses(thread)).toEqual(["sent"]); });
  });

  it("a refused send buzzes the error haptic", async () => {
    const buzz = vi.spyOn(haptics, "haptic");
    open("/team/forge", core({ send: () => ({ error: { code: "bad_request", message: "nope" } }) }));
    const f = await field();
    type(f, "x");
    enter(f);
    await waitFor(() => { expect(buzz).toHaveBeenCalledWith("error"); });
  });

  it("Core's one-queued-message refusal is said in plain words", async () => {
    open("/team/forge", core({ send: () => ({ error: { code: "no_session", message: "This conversation already has a queued message." } }) }));
    const f = await field();
    type(f, "x");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(thread).toHaveTextContent("Didn't send · Only one message can wait while a turn runs. Retry after it."); });
  });

  it("shows what a restart found in the outbox: a refused message with Retry and Delete", async () => {
    const outbox = {
      version: 1,
      items: [{ request_id: "0b3c4d5e-0000-4000-8000-000000000001", client_message_id: "0b3c4d5e-0000-4000-8000-000000000001", session_id: "s_forge", text: "from before", time_zone: "UTC", queued_at: 1, failed: { code: "bad_request", message: "too long" } }],
      last_seq: {},
    };
    open("/team/forge", core(), { outbox });
    const thread = await log();
    await waitFor(() => { expect(thread).toHaveTextContent("from before"); });
    expect(thread).toHaveTextContent("Didn't send · too long");
    expect(within(thread).getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(within(thread).getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("a sent bubble never says Waiting to send", async () => {
    const c = core();
    open("/team/forge", c);
    const f = await field();
    type(f, "landed");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(statuses(thread)).toEqual(["sent"]); });
    act(() => { c.refuseKeys(); c.drop(); });
    await act(async () => { await settle(); });
    expect(thread).not.toHaveTextContent("Waiting to send");
  });

  it("two bubbles with the same words get their own layout ids; only a reply chip's shares its text", () => {
    expect(bubbleLayoutId({ key: "a", text: "ok", fromChip: false })).not.toBe(bubbleLayoutId({ key: "b", text: "ok", fromChip: false }));
    expect(bubbleLayoutId({ key: "a", text: "ok", fromChip: true })).toBe("reply:ok");
  });
});

describe("Talking while a turn runs (S05 fixes, P.talk-while-working)", () => {
  it("the second message waits in the app until the first has landed, then goes", async () => {
    const { c } = open("/team/forge", core({ events: running, state: "running" }));
    const f = await field();
    type(f, "first extra");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
    type(f, "second extra");
    enter(f);
    await waitFor(() => { expect(statuses(thread)).toEqual(["queued", "queued"]); });
    await act(async () => { await settle(); });
    expect(c.seen("session.send")).toHaveLength(1);
    // The turn ends; Core starts the held one, which echoes it.
    act(() => { finalRow(c, 2); echo(c, 3, "first extra"); });
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(2); });
    expect(c.seen("session.send")[1]).toMatchObject({ text: "second extra" });
  });

  it("Stop drops the held message: its bubble says so, with Retry and Delete", async () => {
    const { c } = open("/team/forge", core({ events: running, state: "running" }));
    const f = await field();
    type(f, "and also this");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(thread).toHaveTextContent("Will send after this step"); });
    type(f, "and this too");
    enter(f);
    fireEvent.click(await screen.findByRole("button", { name: "Stop", exact: true } as never));
    act(() => { finalRow(c, 2, { cancelled: true }); });
    await waitFor(() => { expect(thread).not.toHaveTextContent("Will send after this step"); });
    expect(statuses(thread)).toEqual(["stopped", "stopped"]);
    expect(thread).toHaveTextContent("Not sent · you stopped this turn");
    expect(c.seen("session.send")).toHaveLength(1);
    fireEvent.click(within(thread).getAllByRole("button", { name: "Retry" })[0] as HTMLElement);
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(2); });
    expect(c.seen("session.send")[1]).toMatchObject({ text: "and also this" });
    fireEvent.click(within(thread).getByRole("button", { name: "Delete" }));
    await waitFor(() => { expect(thread).not.toHaveTextContent("and this too"); });
  });

  it("the queued note turns to Sent when the turn ends before the echo", async () => {
    const { c } = open("/team/forge", core({ events: running, state: "running" }));
    const f = await field();
    type(f, "after");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(statuses(thread)).toEqual(["queued"]); });
    act(() => { finalRow(c, 2); });
    await waitFor(() => { expect(statuses(thread)).toEqual(["sent"]); });
  });

  it("a chat Stop buzzes nothing (the heavy tick is STOP everything's)", async () => {
    const buzz = vi.spyOn(haptics, "haptic");
    const { c } = open("/team/forge", core({ events: running, state: "running" }));
    await field();
    fireEvent.click(await screen.findByRole("button", { name: "Stop", exact: true } as never));
    await waitFor(() => { expect(c.seen("session.cancel")).toHaveLength(1); });
    expect(buzz).not.toHaveBeenCalled();
  });
});
