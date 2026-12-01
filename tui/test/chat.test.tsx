// Chat core regression tests — REAL key-driven end-to-end coverage of the
// exact scenarios the legacy Textual TUI structurally failed (verified via
// scripted Pilot runs in the 2026-07-04 audit):
//   A. "/" while the composer should be focused did nothing (focus was on
//      the tab bar) — here typing "/" immediately opens the popup.
//   B. Up/Down could NEVER reach the palette list (ancestor-only binding
//      chain) — here the arrows move the highlight and Enter runs it.
//   plus: Escape closes the popup (there was NO way to cancel before), the
//   send flow, and approval y-key handling.

import { render } from "./render"
import { afterEach, expect, spyOn, test } from "bun:test"

import { App } from "../src/app"
import { SessionController } from "../src/chat/session"
import { Transcript } from "../src/chat/Transcript"
import { CommandRegistry } from "../src/commands/registry"
import { ControlClient } from "../src/control/client"
import { MockDaemon } from "./mock-daemon"

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

let daemon: MockDaemon | undefined
let client: ControlClient | undefined

afterEach(async () => {
  await client?.close()
  client = undefined
  daemon?.stop()
  daemon = undefined
})

async function bootChat() {
  daemon = new MockDaemon()
  daemon.handlers["status.get"] = () => ({
    version: "1", default_brain: "claude", mcp: { total: 1, enabled: 1 }, agents_running: 0,
  })
  daemon.handlers["settings.get"] = () => ({ settings: { agent_mode: "coworker", setup_complete: true } })
  daemon.handlers["session.create"] = () => ({ session_id: "sess_test" })
  daemon.handlers["session.send"] = () => ({ ok: true })
  daemon.handlers["session.cancel"] = () => ({ ok: true })
  daemon.handlers["approval.respond"] = () => ({ ok: true })
  daemon.handlers["ui.manifest.get"] = () => ({
    v: 1,
    pages: [],
    commands: [
      { name: "sessions", description: "browse sessions", kind: "page", target: "sessions" },
      { name: "settings", description: "jump to Settings", kind: "navigate", target: "settings" },
    ],
  })

  client = new ControlClient(() => daemon!.url, 1000)
  const registry = new CommandRegistry()
  const m = await client.call("ui.manifest.get")
  registry.mergeManifest((m.commands ?? []) as Array<Record<string, unknown>>)

  const setup = await render(
    () => <App client={client!} registry={registry} onQuit={() => {}} />,
    { width: 100, height: 32 },
  )
  // Switch to the Chat tab (Alt+2) and let the composer mount + focus.
  await sleep(150)
  await setup.renderOnce()
  return setup
}

test("root cause A fixed: '/' typed cold opens the popup immediately", async () => {
  const setup = await bootChat()
  await setup.mockInput.pressKey("/")
  const frame = await setup.waitForFrame((f) => f.includes("↑↓ pick"))
  // Both manifest commands + the chat-local ones are in the popup pool.
  expect(frame).toContain("/sessions")
  expect(frame).toContain("browse sessions")
}, 15000)

test("root cause B fixed: arrows move the highlight, Enter runs the pick", async () => {
  const setup = await bootChat()
  // "/s" narrows to s-commands: locals (stop, stage, settings…) + manifest
  // sessions/settings. The top fuzzy hit for "se" is "sessions".
  await setup.mockInput.pressKeys(["/", "s", "e"])
  await setup.waitForFrame((f) => f.includes("↑↓ pick"))
  // Highlight starts on "sessions" (best match) — move down once to the
  // next entry, then back up, then Enter: still "sessions" → navigates.
  await setup.mockInput.pressKey("ARROW_DOWN")
  await setup.mockInput.pressKey("ARROW_UP")
  await setup.mockInput.pressKey("RETURN")
  // navigate("sessions") — this MockDaemon publishes an empty manifest, so
  // the shell reports the unknown page in the footer (proof the command
  // EXECUTED via keyboard; the overlay path is covered in pages.test).
  const frame = await setup.waitForFrame((f) => f.includes("no such page: sessions"))
  expect(frame.toLowerCase()).toContain("sessions")
}, 15000)

test("Escape closes the popup (impossible in the legacy TUI)", async () => {
  const setup = await bootChat()
  await setup.mockInput.pressKey("/")
  await setup.waitForFrame((f) => f.includes("↑↓ pick"))
  await setup.mockInput.pressKey("ESCAPE")
  await sleep(150)
  await setup.waitForFrame((f) => !f.includes("↑↓ pick"))
  // The typed "/" is still in the input — Escape closed the menu, not the text.
  expect(setup.captureCharFrame()).toContain("❯ /")
}, 15000)

test("typed-name fallback: full /new + Enter creates a session", async () => {
  const setup = await bootChat()
  await setup.mockInput.pressKeys(["/", "n", "e", "w"])
  await setup.mockInput.pressKey("RETURN")
  await setup.waitForFrame((f) => f.includes("new session"))
  expect(daemon!.callsFor("session.create").length).toBeGreaterThanOrEqual(1)
}, 15000)

test("send flow + streaming assistant reply renders", async () => {
  const setup = await bootChat()
  await setup.mockInput.pressKeys([..."hey jarvis"])
  await setup.mockInput.pressKey("RETURN")
  await setup.waitForFrame((f) => f.includes("❯ hey jarvis"))
  expect(daemon!.callsFor("session.send")[0]).toMatchObject({
    session_id: "sess_test",
    text: "hey jarvis",
  })

  await sleep(120)
  daemon!.sessionEvent("sess_test", {
    kind: "message",
    role: "assistant",
    text: "All systems nominal.",
  })
  await sleep(200)
  const frame = await setup.waitForFrame((f) => f.includes("All systems nominal."))
  expect(frame).toContain("CINDRO")
}, 15000)

test("Core widget events render controls as a read-only preview", async () => {
  daemon = new MockDaemon()
  client = new ControlClient(() => daemon!.url, 1000)
  const session = new SessionController(client)
  try {
    await session.openSession("sess_test", "Test chat")
    const setup = await render(() => <Transcript session={session} />, { width: 100, height: 20 })
    daemon.sessionEvent("sess_test", {
      kind: "chat_card", card_type: "widget", card_id: "widget_checklist", title: "Morning checklist",
      spec: {
        type: "column", state: { packed: true },
        children: [
          { type: "markdown", text: "## Prepare your **bag**" },
          { type: "checkbox", label: "Pack folders", bind: "packed" },
          { type: "pager", pages: [
            { type: "button", text: "Next", action: { send: "Do not send" } },
            { type: "text", text: "Only shown after a response" },
          ] },
        ],
      },
    })
    await sleep(100)
    const frame = await setup.waitForFrame((f) => f.includes("Morning checklist"))
    expect(frame).toContain("Prepare your bag")
    expect(frame).toContain("☑ Pack folders")
    expect(frame).toContain("Page 1 of 2")
    expect(frame).toContain("Read-only preview")
    expect(frame).not.toContain("Do not send")
    expect(frame).not.toContain("Only shown after a response")
    expect(daemon.callsFor("session.send")).toHaveLength(0)
  } finally {
    session.dispose()
  }
}, 15000)

test("Core widget replay resumes after history, keeps its place and updates measured data", async () => {
  daemon = new MockDaemon()
  client = new ControlClient(() => daemon!.url, 1000)
  const session = new SessionController(client)
  const spec = {
    type: "column", state: { usage: null, history: null },
    bindings: { usage: "core.cpu_percent", history: "core.cpu_samples" },
    children: [
      { type: "gauge", label: "Processor use", unit: "%", value: { get: "usage" } },
      { type: "chart", title: "Recent readings", series: [{ label: "Processor", values: { get: "history" } }] },
    ],
  }
  const published = (title: string) => ({
    kind: "chat_card", card_type: "widget", card_id: "widget_usage", title, spec,
  })
  daemon.handlers["session.history"] = () => ({
    compact: true, last_seq: 10, events: [
      { seq: 8, ev: published("Usage overview") },
      { seq: 10, ev: { kind: "message", role: "assistant", text: "Below the widget." } },
    ],
  })
  try {
    await session.openSession("sess_core", "Core")
    expect(daemon.callsFor("session.history")).toEqual([
      { session_id: "sess_core", limit: 40, compact: true, max_field_chars: 16000 },
    ])
    expect(daemon.callsFor("session.subscribe")).toContainEqual({
      session_ids: ["sess_core"], since_seq: { sess_core: 10 },
    })
    const current = () => session.items.find((item) => item.kind === "widget")!
    const originalId = current().id
    expect(JSON.stringify(current().spec)).toContain("No reading yet")

    daemon.broadcast("session.event", { session_id: "foreign", seq: 11, ev: published("Foreign") })
    daemon.broadcast("session.event", { session_id: "sess_core", seq: 9, ev: published("Stale") })
    await sleep(80)
    expect(current().title).toBe("Usage overview")

    daemon.broadcast("session.event", { session_id: "sess_core", seq: 11, ev: published("Updated overview") })
    daemon.sessionEvent("sess_core", {
      kind: "widget_state", card_id: "widget_usage", values: { usage: 16.4, history: [12.8, 16.4] },
    })
    await sleep(100)
    expect(session.items.map((item) => item.kind)).toEqual(["notice", "widget", "assistant"])
    expect(current().id).toBe(originalId)
    expect(current().title).toBe("Updated overview")
    expect(JSON.stringify(current().spec)).toContain("Processor use: 16.4 %")
    expect(JSON.stringify(current().spec)).toContain("12.8 · 16.4")
  } finally {
    session.dispose()
  }
}, 15000)

test("Core widget viewing renews only the visible chat and releases its scope", async () => {
  daemon = new MockDaemon()
  client = new ControlClient(() => daemon!.url, 1000)
  const session = new SessionController(client)
  daemon.handlers["session.history"] = () => ({
    last_seq: 1,
    events: [{ seq: 1, ev: {
      kind: "chat_card", card_type: "widget", card_id: "widget_gauge", title: "Core usage",
      spec: {
        type: "gauge", state: { metric: null }, bindings: { metric: "core.cpu_percent" },
        label: "Processor use", value: { get: "metric" },
      },
    } }],
  })

  // Drive only the lease's clock by hand. The websocket and queue keep
  // running on real timers so the test also checks the actual RPC order.
  const actualSetInterval = globalThis.setInterval
  const actualClearInterval = globalThis.clearInterval
  const ticks = new Map<ReturnType<typeof setInterval>, () => void>()
  const replaceInterval = (fn: TimerHandler, ms?: number, ...args: unknown[]) => {
    if (ms !== 15_000) return Reflect.apply(actualSetInterval, globalThis, [fn, ms, ...args])
    const handle = Reflect.apply(actualSetInterval, globalThis, [() => {}, 60_000])
    ticks.set(handle, () => {
      if (typeof fn === "function") fn(...args)
    })
    return handle
  }
  const start = spyOn(globalThis, "setInterval").mockImplementation(replaceInterval as typeof setInterval)
  const stop = spyOn(globalThis, "clearInterval").mockImplementation((handle) => {
    ticks.delete(handle as ReturnType<typeof setInterval>)
    Reflect.apply(actualClearInterval, globalThis, [handle])
  })
  const viewing = (scope: string, active: boolean) => ({ scope, kind: "chat", active })
  const leases = () => daemon!.callsFor("widget.viewing")
  try {
    await session.openSession("sess_first", "First")
    expect(leases()).toEqual([])
    expect(ticks.size).toBe(0)

    session.setWidgetViewing(true)
    await client.call("ping")
    expect(leases()).toEqual([viewing("sess_first", true)])
    expect(ticks.size).toBe(1)
    ticks.values().next().value!()
    await client.call("ping")
    expect(leases()).toEqual([viewing("sess_first", true), viewing("sess_first", true)])

    await session.openSession("sess_second", "Second")
    await client.call("ping")
    expect(leases().slice(-2)).toEqual([viewing("sess_first", false), viewing("sess_second", true)])
    expect(ticks.size).toBe(1)

    session.setWidgetViewing(false)
    await client.call("ping")
    expect(leases().at(-1)).toEqual(viewing("sess_second", false))
    expect(ticks.size).toBe(0)

    session.setWidgetViewing(true)
    await client.call("ping")
    session.dispose()
    await client.call("ping")
    expect(leases().slice(-2)).toEqual([viewing("sess_second", true), viewing("sess_second", false)])
    expect(ticks.size).toBe(0)
  } finally {
    session.dispose()
    start.mockRestore()
    stop.mockRestore()
    for (const handle of ticks.keys()) actualClearInterval(handle)
  }
}, 15000)

test("approval event docks + y approves with decision allow", async () => {
  const setup = await bootChat()
  // Bind the chat to a session first.
  await setup.mockInput.pressKeys([..."go"])
  await setup.mockInput.pressKey("RETURN")
  await setup.waitForFrame((f) => f.includes("❯ go"))

  await sleep(120)
  daemon!.sessionEvent("sess_test", {
    kind: "approval",
    approval_id: "app_1",
    summary: "run rm -rf ./build",
    risk: "high",
  })
  await sleep(200)
  await setup.waitForFrame((f) => f.includes("AUTHORIZE"))

  await setup.mockInput.pressKey("y")
  await sleep(200)
  await setup.waitForFrame((f) => f.includes("✓ allow"))
  expect(daemon!.callsFor("approval.respond")[0]).toMatchObject({
    session_id: "sess_test",
    approval_id: "app_1",
    decision: "allow",
  })
}, 15000)

test("tool call folds its result into one card; failures auto-expand", async () => {
  const setup = await bootChat()
  await setup.mockInput.pressKeys([..."do it"])
  await setup.mockInput.pressKey("RETURN")
  await setup.waitForFrame((f) => f.includes("❯ do it"))

  await sleep(120)
  daemon!.sessionEvent("sess_test", { kind: "tool_call", name: "shell", args: "ls /nope" })
  await sleep(200)
  await setup.waitForFrame((f) => f.includes("shell"))
  await sleep(120)
  daemon!.sessionEvent("sess_test", {
    kind: "tool_result",
    ok: false,
    output: "ls: cannot access '/nope'",
  })
  await sleep(200)
  const frame = await setup.waitForFrame((f) => f.includes("cannot access"))
  expect(frame).toContain("✕") // failed glyph
}, 15000)
