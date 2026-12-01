import { expect, test } from "bun:test"
import { coreWidgetCard, coreWidgetPreview, widgetLiveValues } from "../src/core/chat-widgets"

const cardId = "widget_" + "a".repeat(64)
const gauge = {
  type: "gauge", label: "Memory", state: { ram: null },
  bindings: { ram: "core.memory_percent" }, value: { get: "ram" },
}

test("only canonical conversation widgets are accepted", () => {
  const event = { kind: "chat_card", card_type: "widget", card_id: cardId, spec: gauge, title: "  Current readings  " }
  expect(coreWidgetCard(event)?.title).toBe("Current readings")
  expect(coreWidgetCard({ ...event, card_type: "specialist_review" })).toBeUndefined()
  expect(coreWidgetCard({ ...event, card_id: "legacy-chart" })).toBeUndefined()
  expect(coreWidgetCard({ ...event, spec: JSON.stringify(gauge) })).toBeUndefined()
})

test("only typed patches for declared Core bindings populate a read-only preview", () => {
  const spec = { ...gauge, bindings: { ...gauge.bindings, samples: "core.memory_samples", fake: "core.private_data" } }
  expect(widgetLiveValues(spec, { ram: 62.5, samples: [61, 62.5], fake: 1, extra: 42 })).toEqual({
    ram: 62.5, samples: [61, 62.5],
  })
  expect(widgetLiveValues(spec, { ram: "64", samples: [Infinity] })).toEqual({})
  expect(coreWidgetPreview({ ...gauge, state: { ram: 99 } }, {})).toMatchObject({
    text: "Memory · Waiting for a reading…",
  })
  expect(coreWidgetPreview(gauge, { ram: 62.5 })).toMatchObject({
    type: "column",
    children: [{ text: "Memory · 62.5%" }, { type: "progress", value: 0.625 }],
  })
})

test("the projection strips action, network and CSS capability from every leaf", () => {
  const spec = {
    type: "card", state: { quantity: 2 }, children: [
      { type: "button", text: "Show the answer", action: { send: "run" }, color: "url(https://example.invalid/c)" },
      { type: "link", text: "Guide", url: "https://example.invalid/t", action: { skill: "run" } },
      { type: "image", url: "https://example.invalid/i" },
      { type: "svg", svg: "<svg onload='alert(1)'/>" },
      { type: "text", text: { op: "multiply", args: [{ get: "quantity" }, 12] }, color: "url(https://example.invalid/c)" },
    ],
  }
  expect(coreWidgetPreview(spec, {})).toMatchObject({
    children: [
      { type: "badge", text: "Show the answer" },
      { type: "badge", text: "Guide" },
      { type: "text", text: "Image available in Cindro." },
      { type: "text", text: "Illustration available in Cindro." },
      { type: "text", text: "24" },
    ],
  })
  expect(JSON.stringify(coreWidgetPreview(spec, {}))).not.toMatch(/https:|onload|skill|action/)
})
