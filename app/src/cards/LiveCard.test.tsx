/**
 * L03: a live card drawn as the app's own elements from Core's widget DSL (PLAN L03 build notes):
 * every component, local state, actions, readings from Core, and no HTML from the spec.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LiveBody } from "./live/LiveBody";
import { readSpec } from "./live/spec";

function draw(raw: unknown, values: Record<string, unknown> = {}) {
  const spec = readSpec(raw);
  if (!spec) throw new Error("spec did not read");
  const r = render(<LiveBody spec={spec} values={values} label="Card" />);
  return { ...r, body: screen.getByRole("group", { name: "Card" }) };
}

describe("LiveBody: what it shows", () => {
  it("text, headings, badges, dividers and rows", () => {
    const { body } = draw({ type: "card", title: "Trip", children: [
      { type: "heading", text: "Packing", level: 2 },
      { type: "text", text: "Three things left", bold: true },
      { type: "badge", text: "Soon" },
      { type: "divider" },
      { type: "list", rows: [{ text: "Charger", sub: "In the drawer", badge: "!" }] },
      { type: "table", headers: ["Item", "Qty"], rows: [["Socks", 3], ["Hat", 1]] },
    ] });
    expect(within(body).getByRole("heading", { name: "Trip" })).toBeInTheDocument();
    expect(within(body).getByRole("heading", { name: "Packing" })).toBeInTheDocument();
    expect(body).toHaveTextContent("Three things left");
    expect(body).toHaveTextContent("Soon");
    expect(within(body).getByRole("separator")).toBeInTheDocument();
    expect(within(body).getByRole("listitem")).toHaveTextContent("ChargerIn the drawer");
    const table = within(body).getByRole("table");
    expect(within(table).getByRole("columnheader", { name: "Qty" })).toBeInTheDocument();
    expect(within(table).getAllByRole("row")).toHaveLength(3);
  });

  it("markdown through the app's own renderer: no HTML gets in", () => {
    const { body, container } = draw({ type: "markdown", text: "# Hi\n\n- one\n- two" });
    expect(within(body).getAllByRole("listitem")).toHaveLength(2);
    expect(container.querySelector("script,iframe,img")).toBeNull();
  });

  it("progress and gauge are meters with their value", () => {
    const { body } = draw({ type: "column", children: [{ type: "progress", value: 40, label: "Upload" }, { type: "gauge", value: 72, min: 0, max: 100, unit: "%", label: "CPU" }] });
    expect(within(body).getByRole("progressbar", { name: "Upload" })).toHaveAttribute("aria-valuenow", "40");
    const g = within(body).getByRole("meter", { name: "CPU" });
    expect(g).toHaveAttribute("aria-valuenow", "72");
    expect(g).toHaveTextContent("72%");
  });

  it("an https link opens outside the app; anything else is plain text", () => {
    const { body } = draw({ type: "column", children: [{ type: "link", text: "Docs", url: "https://example.com/a" }, { type: "link", text: "Bad", url: "javascript:alert(1)" }] });
    const a = within(body).getByRole("link", { name: "Docs" });
    expect(a).toHaveAttribute("href", "https://example.com/a");
    expect(a).toHaveAttribute("target", "_blank");
    expect(a).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(body).queryByRole("link", { name: "Bad" })).toBeNull();
    expect(body).toHaveTextContent("Bad");
  });

  it("an image only from a small inline PNG", () => {
    const png = "data:image/png;base64,iVBORw0KGgo=";
    const { body } = draw({ type: "column", children: [{ type: "image", url: png, alt: "Dot" }, { type: "image", url: "https://evil/x.png", alt: "Remote" }] });
    expect(within(body).getByRole("img", { name: "Dot" })).toHaveAttribute("src", png);
    expect(within(body).queryByRole("img", { name: "Remote" })).toBeNull();
  });

  it("charts and canvases are SVG pictures with a name", () => {
    const { body } = draw({ type: "column", children: [
      { type: "chart", kind: "line", title: "Load", labels: ["a", "b"], series: [{ label: "CPU", values: [1, 2] }] },
      { type: "canvas", ops: [{ op: "circle", x: 5, y: 5, r: 3 }] },
    ] });
    const chart = within(body).getByRole("img", { name: /Load/ });
    expect(chart.tagName.toLowerCase()).toBe("svg");
    expect(chart.querySelector("path")).not.toBeNull();
    expect(body.querySelectorAll("svg circle").length).toBeGreaterThan(0);
  });

  it("an svg is rebuilt, its script gone", () => {
    const { container } = draw({ type: "svg", svg: '<svg viewBox="0 0 4 4"><script>alert(1)</script><rect width="2" height="2"/></svg>' });
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("rect")).not.toBeNull();
  });

  it("visibleWhen hides a node while false", () => {
    const { body } = draw({ type: "column", state: { show: false }, children: [{ type: "text", text: "Secret part", visibleWhen: { get: "show" } }, { type: "switch", label: "Show", bind: "show" }] });
    expect(body).not.toHaveTextContent("Secret part");
    fireEvent.click(within(body).getByRole("switch", { name: "Show" }));
    expect(body).toHaveTextContent("Secret part");
  });
});

describe("LiveBody: local controls and actions", () => {
  it("controls bind to the card's state and expressions follow", () => {
    const { body } = draw({ type: "form", state: { name: "", qty: 2, size: "M", ok: false }, children: [
      { type: "input", label: "Name", bind: "name" },
      { type: "slider", label: "Qty", bind: "qty", min: 0, max: 10, step: 1 },
      { type: "select", label: "Size", bind: "size", options: ["S", "M", "L"] },
      { type: "checkbox", label: "OK", bind: "ok" },
      { type: "text", text: { op: "concat", args: ["Hi ", { get: "name" }, " x", { get: "qty" }, " ", { get: "size" }] } },
    ] });
    fireEvent.change(within(body).getByRole("textbox", { name: "Name" }), { target: { value: "Ada" } });
    fireEvent.change(within(body).getByRole("slider", { name: "Qty" }), { target: { value: "5" } });
    fireEvent.change(within(body).getByRole("combobox", { name: "Size" }), { target: { value: "L" } });
    fireEvent.click(within(body).getByRole("checkbox", { name: "OK" }));
    expect(body).toHaveTextContent("Hi Ada x5 L");
    expect(within(body).getByRole("checkbox", { name: "OK" })).toBeChecked();
  });

  it("radio and segmented pick one option", () => {
    const { body } = draw({ type: "column", state: { pick: "a", mode: 1 }, children: [
      { type: "radio", label: "Pick", bind: "pick", options: [{ label: "A", value: "a" }, { label: "B", value: "b" }] },
      { type: "segmented", label: "Mode", bind: "mode", options: [{ label: "One", value: 1 }, { label: "Two", value: 2 }] },
      { type: "text", text: { op: "concat", args: [{ get: "pick" }, "/", { get: "mode" }] } },
    ] });
    fireEvent.click(within(body).getByRole("radio", { name: "B" }));
    fireEvent.click(within(body).getByRole("radio", { name: "Two" }));
    expect(body).toHaveTextContent("b/2");
  });

  it("a set button changes state", () => {
    const { body } = draw({ type: "column", state: { n: 0 }, children: [
      { type: "text", text: { op: "concat", args: ["Count ", { get: "n" }] } },
      { type: "button", text: "Add", action: { set: { n: { op: "add", args: [{ get: "n" }, 1] } } } },
    ] });
    fireEvent.click(within(body).getByRole("button", { name: "Add" }));
    fireEvent.click(within(body).getByRole("button", { name: "Add" }));
    expect(body).toHaveTextContent("Count 2");
  });

  it("validate names the first empty required field", () => {
    const { body } = draw({ type: "form", state: { name: "", sent: false }, children: [
      { type: "input", label: "Name", bind: "name", required: true },
      { type: "button", text: "Save", action: { validate: true, set: { sent: true } } },
      { type: "text", text: "Saved", visibleWhen: { get: "sent" } },
    ] });
    fireEvent.click(within(body).getByRole("button", { name: "Save" }));
    expect(within(body).getByRole("alert")).toHaveTextContent("Fill in Name");
    expect(body).not.toHaveTextContent("Saved");
    fireEvent.change(within(body).getByRole("textbox", { name: "Name" }), { target: { value: "Ada" } });
    fireEvent.click(within(body).getByRole("button", { name: "Save" }));
    expect(body).toHaveTextContent("Saved");
  });

  it("a quiz: correct says Right, wrong says Not quite, next moves the pager", () => {
    const { body } = draw({ type: "pager", pages: [
      { type: "column", children: [{ type: "heading", text: "Which encrypts?" }, { type: "button", text: "HTTPS", action: { correct: true, next: true } }, { type: "button", text: "HTTP", action: { correct: false } }] },
      { type: "text", text: "Correct! HTTPS adds TLS." },
    ] });
    fireEvent.click(within(body).getByRole("button", { name: "HTTP" }));
    expect(body).toHaveTextContent("Not quite");
    fireEvent.click(within(body).getByRole("button", { name: "HTTPS" }));
    expect(body).toHaveTextContent("Correct! HTTPS adds TLS.");
    expect(within(body).getByRole("group", { name: "Page 2 of 2" })).toBeInTheDocument();
  });

  it("tabs are a real tablist", () => {
    const { body } = draw({ type: "tabs", labels: ["One", "Two"], pages: [{ type: "text", text: "First" }, { type: "text", text: "Second" }] });
    const tabs = within(body).getByRole("tablist");
    expect(within(tabs).getByRole("tab", { name: "One" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(within(tabs).getByRole("tab", { name: "Two" }));
    expect(within(body).getByRole("tabpanel")).toHaveTextContent("Second");
  });

  it("accordion sections open and close", () => {
    const { body } = draw({ type: "accordion", labels: ["A", "B"], pages: [{ type: "text", text: "Alpha" }, { type: "text", text: "Beta" }] });
    const b = within(body).getByRole("button", { name: "B" });
    expect(b).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(b);
    expect(b).toHaveAttribute("aria-expanded", "true");
    expect(body).toHaveTextContent("Beta");
  });

  it("a new spec starts over", () => {
    const a = readSpec({ type: "column", state: { n: 0 }, children: [{ type: "text", text: { get: "n" } }, { type: "button", text: "Add", action: { set: { n: 1 } } }] });
    const b = readSpec({ type: "column", state: { n: 5 }, children: [{ type: "text", text: { get: "n" } }] });
    if (!a || !b) throw new Error("spec");
    const r = render(<LiveBody spec={a} values={{}} label="Card" />);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("group", { name: "Card" })).toHaveTextContent("1");
    act(() => { r.rerender(<LiveBody spec={b} values={{}} label="Card" />); });
    expect(screen.getByRole("group", { name: "Card" })).toHaveTextContent("5");
  });
});

describe("LiveBody: readings from Core", () => {
  const live = { type: "column", state: { cpu: null, up: null }, bindings: { cpu: "core.cpu_percent", up: "core.uptime_hours" }, children: [
    { type: "gauge", label: "CPU", value: { get: "cpu" }, min: 0, max: 100, unit: "%" },
    { type: "text", text: { op: "format_duration", args: [{ get: "up" }] } },
  ] };

  it("waits for a reading, then shows it", () => {
    const spec = readSpec(live);
    if (!spec) throw new Error("spec");
    const r = render(<LiveBody spec={spec} values={{}} label="Card" />);
    expect(screen.getByRole("group", { name: "Card" })).toHaveTextContent("Waiting for a reading…");
    r.rerender(<LiveBody spec={spec} values={{ cpu: 37, up: 2.5 }} label="Card" />);
    const body = screen.getByRole("group", { name: "Card" });
    expect(within(body).getByRole("meter", { name: "CPU" })).toHaveAttribute("aria-valuenow", "37");
    expect(body).toHaveTextContent("2h 30m");
    expect(body).not.toHaveTextContent("Waiting for a reading…");
  });

  it("a reading for a key the card didn't bind is ignored", () => {
    const spec = readSpec({ type: "text", state: { name: "Ada" }, text: { get: "name" } });
    if (!spec) throw new Error("spec");
    render(<LiveBody spec={spec} values={{ name: "Mallory" }} label="Card" />);
    expect(screen.getByRole("group", { name: "Card" })).toHaveTextContent("Ada");
  });

  it("a chart series bound to samples draws them", () => {
    const spec = readSpec({ type: "chart", kind: "line", title: "Memory", state: { mem: null }, bindings: { mem: "core.memory_samples" }, series: [{ label: "Memory", values: { get: "mem" } }] });
    if (!spec) throw new Error("spec");
    render(<LiveBody spec={spec} values={{ mem: [10, 20, 30] }} label="Card" />);
    const chart = screen.getByRole("img", { name: /Memory/ });
    expect(chart.querySelector("path")?.getAttribute("d")).toMatch(/^M/);
  });
});
