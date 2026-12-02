// Core conversation widgets use a server-validated DSL. The web preview uses
// a smaller display-only projection: no model-authored link, CSS URL, remote
// image, legacy action, or trusted-settings control reaches WidgetTree.
type WireObject = Record<string, unknown>

function object(value: unknown): WireObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as WireObject
    : undefined
}

export function coreWidgetId(value: unknown): string | undefined {
  return typeof value === "string" && /^widget_[a-f0-9]{64}$/.test(value) ? value : undefined
}

export function coreWidgetCard(event: WireObject) {
  if (event.kind !== "chat_card" || event.card_type !== "widget") return undefined
  const cardId = coreWidgetId(event.card_id)
  const spec = object(event.spec)
  if (!cardId || !spec || typeof spec.type !== "string") return undefined
  const title = typeof event.title === "string" ? event.title.slice(0, 100).trim() : ""
  return { cardId, title: title || "Widget", spec }
}

export function widgetBindings(spec: WireObject): WireObject {
  return Object.fromEntries(Object.entries(object(spec.bindings) ?? {}).filter(([, source]) =>
    source === "bot.status" || source === "core.cpu_percent" || source === "core.memory_percent" ||
    source === "core.storage_percent" || source === "core.uptime_hours" ||
    source === "core.cpu_samples" || source === "core.memory_samples"))
}

type Value = string | number | boolean | null | number[]
export type LiveWidgetState = Record<string, Value>

export function widgetLiveValues(spec: WireObject, patch: unknown): LiveWidgetState {
  const bindings = widgetBindings(spec)
  const values = object(patch)
  if (!values) return {}
  return Object.fromEntries(Object.entries(values).flatMap<[string, Value]>(([key, value]) => {
    const source = bindings[key]
    if (!Object.hasOwn(bindings, key) || typeof source !== "string") return []
    if (value === null) return [[key, value]]
    if (source === "bot.status" && typeof value === "string") return [[key, value.slice(0, 80)]]
    if (source.endsWith("_samples") && Array.isArray(value) && value.length <= 60 &&
        value.every((v) => typeof v === "number" && Number.isFinite(v))) return [[key, value]]
    if (source.startsWith("core.") && !source.endsWith("_samples") &&
        typeof value === "number" && Number.isFinite(value)) return [[key, value]]
    return []
  }))
}

function evaluate(raw: unknown, state: WireObject, budget: { remaining: number }, depth = 0): unknown {
  if (depth > 6 || budget.remaining-- <= 0) return null
  const expr = object(raw)
  if (!expr) return raw
  if (typeof expr.get === "string") return Object.hasOwn(state, expr.get) ? state[expr.get] : null
  if (!Array.isArray(expr.args) || expr.args.length > 8) return null
  const args = expr.args.map((arg) => evaluate(arg, state, budget, depth + 1))
  const [first, second, third] = args
  switch (expr.op) {
    case "if": return first ? second : third
    case "eq": return first === second
    case "not": return !first
    case "and": return args.every(Boolean)
    case "or": return args.some(Boolean)
    case "concat": return args.map(display).join("").slice(0, 2500)
  }
  if (!args.length || !args.every((value) => typeof value === "number" && Number.isFinite(value))) return null
  const numbers = args as number[]
  const [a, b] = numbers
  switch (expr.op) {
    case "add": return numbers.reduce((sum, n) => sum + n, 0)
    case "subtract": return a - b
    case "multiply": return numbers.reduce((product, n) => product * n, 1)
    case "divide": return b ? a / b : null
    case "min": return Math.min(...numbers)
    case "max": return Math.max(...numbers)
    case "lt": return a < b
    case "gt": return a > b
    case "round": {
      const scale = 10 ** Math.max(0, Math.min(8, Math.trunc(b ?? 0)))
      return Math.round(a * scale) / scale
    }
    default: return null
  }
}

function display(value: unknown): string {
  if (typeof value === "string") return value.slice(0, 2500)
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  if (typeof value === "boolean") return value ? "Yes" : "No"
  return ""
}

function text(value: string, bold = false): WireObject {
  return { type: "text", text: value, bold }
}

export function coreWidgetPreview(spec: WireObject, live: LiveWidgetState): WireObject {
  const bindings = widgetBindings(spec)
  const liveDefaults = Object.fromEntries(Object.keys(bindings).map((key) => [key, null]))
  const state = { ...object(spec.state), ...liveDefaults, ...widgetLiveValues(spec, live) }
  const budget = { remaining: 256 }
  const read = (value: unknown) => evaluate(value, state, budget)
  const label = (value: unknown) => display(read(value))
  const containsBindings = Object.keys(bindings).length > 0
  let remaining = 96

  const project = (raw: unknown, depth: number): WireObject | undefined => {
    const node = object(raw)
    if (!node || depth > 10 || remaining-- <= 0) return undefined
    if (Object.hasOwn(node, "visibleWhen") && !read(node.visibleWhen)) return undefined
    const children = (value: unknown) => Array.isArray(value)
      ? value.slice(0, 24).flatMap((child) => project(child, depth + 1) ?? [])
      : []
    const content = () => display(read(node.text))
    switch (node.type) {
      case "card":
      case "section":
      case "form":
      case "column":
      case "row":
      case "grid": {
        const title = label(node.title)
        const type = node.type === "row" || node.type === "grid" ? node.type : "column"
        const columns = typeof node.cols === "number" ? Math.max(1, Math.min(4, Math.trunc(node.cols))) : 2
        return { type, columns, wrap: true, children: [...(title ? [text(title, true)] : []), ...children(node.children)] }
      }
      case "pager":
      case "tabs":
      case "accordion":
      case "carousel": {
        const pages = children(node.pages)
        return pages.length ? { type: "pager", pages } : undefined
      }
      case "heading": return text(content(), true)
      case "text":
      case "markdown":
      case "icon": return text(content())
      case "badge":
      case "button":
      case "link": return { type: "badge", text: content() }
      case "divider": return { type: "divider" }
      case "spacer": return { type: "spacer" }
      case "progress":
      case "gauge": {
        const value = read(node.value)
        const title = label(node.label)
        if (typeof value !== "number" || !Number.isFinite(value))
          return text([title, containsBindings ? "Waiting for a reading…" : "Reading unavailable"].filter(Boolean).join(" · "))
        const min = typeof node.min === "number" ? node.min : 0
        const max = typeof node.max === "number" ? node.max : node.type === "progress" && value <= 1 ? 1 : 100
        const fraction = max > min ? (value - min) / (max - min) : 0
        const bindingKey = object(node.value)?.get
        const measuredPercent = typeof bindingKey === "string" && String(bindings[bindingKey]).endsWith("_percent")
        const unit = label(node.unit) || (measuredPercent ? "%" : "")
        const valueLabel = node.type === "progress" ? `${Math.round(fraction * 100)}%` : display(value) + unit
        return { type: "column", children: [text([title, valueLabel].filter(Boolean).join(" · ")),
          { type: "progress", value: Math.max(0, Math.min(1, fraction)) }] }
      }
      case "list":
      case "timeline":
      case "table": {
        const items: WireObject[] = []
        if (Array.isArray(node.headers)) items.push(text(node.headers.slice(0, 8).map(display).join(" · "), true))
        if (Array.isArray(node.rows)) {
          for (const entry of node.rows.slice(0, 40)) {
            const row = object(entry)
            const content = Array.isArray(entry) ? entry.slice(0, 8) : row ? [row.text, row.sub, row.badge] : []
            const line = content.map(display).filter(Boolean).join(" · ")
            if (line) items.push(text(line))
          }
        }
        return { type: "list", items }
      }
      case "chart": {
        const items = (Array.isArray(node.series) ? node.series : []).slice(0, 6).flatMap((entry) => {
          const series = object(entry)
          if (!series) return []
          const data = read(series.values)
          const values = Array.isArray(data) ? data.slice(-8).map((point) => {
            const xy = object(point)
            return xy ? [display(xy.x), display(xy.y)].join(", ") : display(point)
          }).filter(Boolean).join(" · ") : ""
          return [text([label(series.label), values || "Waiting for readings…"].filter(Boolean).join(" · "))]
        })
        return { type: "list", items: [text(label(node.title) || "Chart readings", true), ...items] }
      }
      case "checkbox":
      case "switch":
      case "slider":
      case "input":
      case "textarea":
      case "select":
      case "radio":
      case "segmented":
      case "date":
      case "time": {
        const value = typeof node.bind === "string" && Object.hasOwn(state, node.bind)
          ? state[node.bind] : read(node.value)
        const shown = display(value)
        return text([label(node.label), shown && shown + label(node.unit)].filter(Boolean).join(" · "))
      }
      case "image":
        if (typeof node.url === "string" && node.url.length <= 24000 &&
            /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(node.url))
          return { type: "image", url: node.url, alt: label(node.alt), w: 220 }
        return text("Image available in Cindro.")
      case "canvas":
      case "svg":
      case "rect":
        return text("Illustration available in Cindro.")
      default:
        return undefined
    }
  }

  return project(spec, 0) ?? text("Open this widget in Cindro.")
}
