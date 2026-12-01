type Spec = Record<string, unknown>
type Scalar = string | number | boolean | null
type Value = Scalar | number[]

const object = (value: unknown): Spec | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Spec) : undefined
const list = (value: unknown, limit = 24): unknown[] =>
  Array.isArray(value) ? value.slice(0, limit) : []
const own = (record: Spec, key: string) => Object.prototype.hasOwnProperty.call(record, key)

function scalar(value: unknown): Scalar {
  if (typeof value === "string") return safeText(value)
  if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)))
    return value
  return null
}

// The preview strips terminal escapes and bidi controls and installs no link
// or action handlers.
export function safeText(value: unknown, limit = 4096): string {
  return typeof value === "string"
    ? value.slice(0, limit).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "")
    : ""
}

const labelOf = (value: Value, fallback = ""): string =>
  value === null || Array.isArray(value) ? fallback : String(value)

function reading(value: unknown): Value {
  if (Array.isArray(value)) {
    const points = value.slice(-60)
    if (points.every((point) => typeof point === "number" && Number.isFinite(point)))
      return points
  }
  return scalar(value)
}

function expression(value: unknown, state: Record<string, Value>, depth = 0): Value {
  const expr = object(value)
  if (!expr || depth >= 12) return scalar(value)
  if (typeof expr.get === "string") return own(state, expr.get) ? state[expr.get] : null

  const args = list(expr.args, 16).map((arg) => expression(arg, state, depth + 1))
  const [a, b, c] = args
  switch (expr.op) {
    case "eq": return a === b
    case "lt": return typeof a === "number" && typeof b === "number" && a < b
    case "gt": return typeof a === "number" && typeof b === "number" && a > b
    case "and": return args.length > 0 && args.every(Boolean)
    case "or": return args.some(Boolean)
    case "not": return !a
    case "concat": return safeText(args.map((arg) => labelOf(arg)).join(""))
    case "if": return (a ? b : c) ?? null
  }
  if (!args.length || !args.every((arg): arg is number => typeof arg === "number")) return null
  switch (expr.op) {
    case "add": return scalar(args.reduce((sum, arg) => sum + arg, 0))
    case "subtract": return scalar(args[0] - args[1])
    case "multiply": return scalar(args.reduce((product, arg) => product * arg, 1))
    case "divide": return scalar(args[0] / args[1])
    case "min": return Math.min(...args)
    case "max": return Math.max(...args)
    case "round": {
      const factor = 10 ** Math.max(0, Math.min(6, args[1] ?? 0))
      return scalar(Math.round(args[0] * factor) / factor)
    }
    default: return null
  }
}

const text = (body: string, bold = false): Spec => ({ type: "text", text: body, bold })
const column = (children: Spec[]): Spec => ({ type: "column", children })
const named = (label: string, value: string): string => label ? `${label}: ${value}` : value
const markdownPreview = (body: string): string => body
  .replace(/^\s{0,3}#{1,6}\s+/gm, "")
  .replace(/^\s{0,3}>\s?/gm, "")
  .replace(/!?\[([^\]\n]*)\]\([^\n)]*\)/g, "$1")
  .replace(/(\*\*|__|\x60)(\S[^\n]*?)\1/g, "$2")

/** Map the server DSL to the terminal's existing visual nodes. This projection
 * has no controls, links, animation, URL loading or model action dispatch. */
export function readOnlyWidget(spec: Spec, live: Spec = {}): Spec {
  const bindings = object(spec.bindings) ?? {}
  const initial = object(spec.state) ?? {}
  const state: Record<string, Value> = Object.create(null)
  for (const key of Object.keys(initial).slice(0, 64))
    state[key] = own(bindings, key) ? reading(own(live, key) ? live[key] : null) : scalar(initial[key])

  let nodes = 0
  let clearlyReadOnly = false
  const render = (raw: unknown, depth: number): Spec[] => {
    const item = object(raw)
    if (!item || depth > 16 || ++nodes > 220) return []
    const value = (property: string) => expression(item[property], state)
    if (own(item, "visibleWhen") && !value("visibleWhen")) return []
    const label = labelOf(value("label"))
    const title = labelOf(value("title"))
    const bound = typeof item.bind === "string" && own(state, item.bind) ? state[item.bind] : value("value")
    switch (item.type) {
      case "column":
      case "row":
      case "grid":
      case "card":
      case "section":
      case "form": {
        const children = list(item.children).flatMap((child) => render(child, depth + 1))
        // Stacked terminal lines remain readable in a narrow SSH session.
        return [column(title ? [text(title, true), ...children] : children)]
      }
      case "tabs":
      case "accordion": {
        const names = list(item.labels)
        return list(item.pages).flatMap((page, index) => [
          text(safeText(names[index], 100) || `Section ${index + 1}`, true),
          ...render(page, depth + 1),
        ])
      }
      case "pager":
      case "carousel": {
        const pages = list(item.pages)
        if (!pages.length) return []
        const page = typeof item.page === "number" && Number.isInteger(item.page)
          ? Math.min(pages.length - 1, Math.max(0, item.page)) : 0
        clearlyReadOnly = pages.length > 1 || clearlyReadOnly
        // Preserve the active page. Later quiz pages may be answer feedback
        // and should appear only after an answer in the interactive client.
        return [
          ...(pages.length > 1 ? [text(`Page ${page + 1} of ${pages.length}`, true)] : []),
          ...render(pages[page], depth + 1),
        ]
      }
      case "button":
        clearlyReadOnly = true
        return [text(`[ ${labelOf(value("text"), "Continue")} ]`)]
      case "checkbox":
      case "switch":
        clearlyReadOnly = true
        return [text(`${bound === true ? "☑" : "☐"} ${label}`)]
      case "input":
      case "textarea":
      case "slider":
      case "date":
      case "time":
        clearlyReadOnly = true
        return [text(named(label, labelOf(bound, "—") + (bound !== null && item.unit ? ` ${safeText(item.unit, 25)}` : "")))]
      case "select":
      case "radio":
      case "segmented": {
        clearlyReadOnly = true
        const option = list(item.options).find((choice) => (object(choice)?.value ?? choice) === bound)
        return [text(named(label, safeText(object(option)?.label ?? option, 100) || "No selection"))]
      }
      case "progress":
      case "gauge": {
        const measured = value("value")
        if (typeof measured !== "number") return [text(named(label, "No reading yet"))]
        // The legacy progress renderer treats <= 1 as a ratio. A gauge
        // reports its measured value directly so it keeps its units and range.
        if (item.type === "progress")
          return [...(label ? [text(label)] : []), { type: "progress", value: measured }]
        return [text(named(label, `${measured}${item.unit ? ` ${safeText(item.unit, 25)}` : ""}`))]
      }
      case "chart": {
        const labels = list(item.labels, 96)
        const rows = list(item.series, 8).flatMap((rawSeries, index) => {
          const series = object(rawSeries)
          if (!series) return []
          const data = object(series.values) ? expression(series.values, state) : series.values
          const points = Array.isArray(data) ? data.slice(-12).flatMap((rawPoint, i) => {
            if (item.kind === "scatter") {
              const point = object(rawPoint)
              const x = expression(point?.x, state)
              const y = expression(point?.y, state)
              return typeof x === "number" && typeof y === "number" ? [`(${x}, ${y})`] : []
            }
            const point = expression(rawPoint, state)
            const category = safeText(labels[Math.max(0, data.length - 12) + i], 100)
            return typeof point === "number" ? [named(category, String(point))] : []
          }) : []
          return [text(named(safeText(series.label, 100) || `Series ${index + 1}`,
            points.length ? points.join(" · ") : "No readings yet"))]
        })
        return [column([text(title || "Chart", true), ...(rows.length ? rows : [text("No readings yet")])])]
      }
      case "table": {
        const rows = [list(item.headers, 8), ...list(item.rows, 96).map((row) => list(row, 8))]
        return rows.filter((row) => row.length).map((row, index) =>
          text(row.map((cell) => labelOf(expression(cell, state), "—")).join(" │ "), index === 0))
      }
      case "list":
      case "timeline":
        return list(item.rows, 96).flatMap((rawRow) => {
          const row = object(rawRow)
          return row ? [text([row.text, row.sub, row.badge].map((field) => safeText(field)).filter(Boolean).join(" · "))] : []
        })
      case "image":
      case "svg":
        clearlyReadOnly = true
        return [text(safeText(item.alt, 180) || "Illustration available in the app")]
      case "link":
        clearlyReadOnly = true
        return [text(labelOf(value("text"), "Link available in the app"))]
      case "canvas":
        return [{ type: "canvas", w: scalar(item.w), h: scalar(item.h), ops: list(item.ops, 128) }]
      case "divider":
        return [{ type: "divider" }]
      case "rect":
      case "spacer":
        return []
      case "heading":
      case "badge":
      case "text":
      case "icon":
        return [text(labelOf(value("text")), item.type === "heading" || item.bold === true)]
      case "markdown":
        return [text(markdownPreview(labelOf(value("text"))))]
      default:
        return [text("Open this widget in Cindro to view this component.")]
    }
  }
  const rendered = render(spec, 0)
  return column([
    ...(rendered.length ? rendered : [text("No content to preview.")]),
    ...(clearlyReadOnly ? [text("Read-only preview · Use the desktop or Android app to interact.")] : []),
  ])
}
