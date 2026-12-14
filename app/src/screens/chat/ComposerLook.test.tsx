/**
 * S05 UI review fixes the DOM can show (layout and motion are pinned by tests/e2e/composer.spec.ts):
 * - The highlighted `/` option is scrolled into view as the arrows move it.
 * - Several messages waiting offline say "Waiting to send" once, under the last one.
 * - Where the webview can't size a field to its content (WebKitGTK), the field grows from script.
 * - An image chip shows the picture, not just its name.
 * - The Commands button is an icon, like the image button beside it.
 * - The plan-mode note sits above the field, not inside the row of controls.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as images from "../../services/images";
import { core, enter, field, log, open, paste, png, running, type } from "../../../tests/setup/chatCore";

beforeEach(() => {
  vi.spyOn(images, "prepareImage").mockImplementation((file: File) =>
    Promise.resolve({ name: file.name, mime: "image/jpeg", b64: "SU1BR0U=" }));
});
afterEach(() => { vi.restoreAllMocks(); });

describe("The / menu keeps its highlight in view (S05 fixes)", () => {
  it("scrolls the highlighted option into view as the arrows move it", async () => {
    const seen: string[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) { seen.push(this.id); });
    open("/team/forge");
    const f = await field();
    type(f, "/");
    const menu = await screen.findByRole("listbox", { name: "Commands" });
    await waitFor(() => { expect(within(menu).getAllByRole("option").length).toBeGreaterThan(3); });
    fireEvent.keyDown(f, { key: "ArrowDown" });
    fireEvent.keyDown(f, { key: "ArrowDown" });
    fireEvent.keyDown(f, { key: "ArrowDown" });
    const active = f.getAttribute("aria-activedescendant");
    expect(active).toBeTruthy();
    await waitFor(() => { expect(seen.at(-1)).toBe(active); });
  });
});

describe("Waiting bubbles (S05 fixes)", () => {
  it("several messages waiting offline say so once, under the last", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    act(() => { c.refuseKeys(); c.drop(); });
    type(f, "first later");
    enter(f);
    type(f, "second later");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(thread).toHaveTextContent("second later"); });
    expect(thread).toHaveTextContent("first later");
    expect(within(thread).getAllByText("Waiting to send · will send when cindro-core is back")).toHaveLength(1);
    const articles = within(thread).getAllByRole("article", { name: "You" });
    expect(articles.at(-1)).toHaveTextContent("Waiting to send");
  });

  it("several messages sent mid-turn say Will send after this step once, under the last", async () => {
    open("/team/forge", core({ events: running, state: "running" }));
    const f = await field();
    await screen.findByRole("button", { name: "Queue" });
    type(f, "first after");
    enter(f);
    type(f, "second after");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(thread).toHaveTextContent("second after"); });
    expect(within(thread).getAllByText("Will send after this step")).toHaveLength(1);
    const articles = within(thread).getAllByRole("article", { name: "You" });
    expect(articles.at(-1)).toHaveTextContent("Will send after this step");
  });
});

describe("The field grows without CSS field-sizing (S05 fixes)", () => {
  it("sets its height from its content where the webview lacks field-sizing", async () => {
    // happy-dom hands out a new CSS object on each read, so the method is replaced on its class.
    const proto = Object.getPrototypeOf(CSS) as { supports: (a: string, b?: string) => boolean };
    vi.spyOn(proto, "supports").mockImplementation((a: string) => a !== "field-sizing");
    vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLTextAreaElement) {
      return 24 * Math.max(1, this.value.split("\n").length);
    });
    open("/team/forge");
    const f = await field();
    type(f, "one\ntwo\nthree\nfour");
    await waitFor(() => { expect(f.style.height).toBe("96px"); });
    type(f, "");
    await waitFor(() => { expect(f.style.height).toBe("24px"); });
  });
});

describe("Image chips (S05 fixes)", () => {
  it("show the picture beside its name", async () => {
    open("/team/forge");
    const f = await field();
    paste(f, png("diagram.png"));
    const name = await screen.findByText("diagram.png");
    const chip = name.closest("li");
    expect(chip).not.toBeNull();
    const img = chip?.querySelector("img");
    expect(img?.getAttribute("src")).toBe("data:image/jpeg;base64,SU1BR0U=");
    expect(img?.getAttribute("alt")).toBe("");
  });
});

describe("Composer controls (S05 fixes)", () => {
  it("the Commands button is an icon, not a bare slash", async () => {
    open("/team/forge");
    await field();
    const btn = screen.getByRole("button", { name: "Commands" });
    expect(btn.querySelector("svg")).not.toBeNull();
    expect(btn).not.toHaveTextContent("/");
  });

  it("the plan-mode note sits above the field, outside the row of controls", async () => {
    open("/team/forge", core({ plan: { restricted: true, source: "settings" } }));
    const f = await field();
    const note = await screen.findByText("Plan mode is on for every chat");
    const pill = screen.getByRole("group", { name: "Chat mode" });
    expect(pill.parentElement?.contains(note)).toBe(false);
    expect(note.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
