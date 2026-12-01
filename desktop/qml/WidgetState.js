.pragma library

function own(object, key) {
    return object !== null && object !== undefined && Object.prototype.hasOwnProperty.call(object, key)
}

function scalar(value) {
    if (typeof value === "string")
        return value.slice(0, 4096)
    if (typeof value === "boolean" || (typeof value === "number" && isFinite(value)))
        return value
    return null
}

function sample(value) {
    if (value && typeof value === "object" && typeof value.length === "number") {
        const samples = Array.from(value).slice(-60)
        return samples.every(x => typeof x === "number" && isFinite(x)) ? samples : null
    }
    return scalar(value)
}

function templateText(value) {
    return typeof value === "string" && /\$\{[^{}\n]+\}|\{\{[^{}\n]+\}\}|\{\s*["']?(?:get|op)["']?\s*:/.test(value)
}

function referencesBinding(value, bindings, depth = 0) {
    if (!value || typeof value !== "object" || depth > 12) return false
    if (typeof value.get === "string") return own(bindings, value.get)
    if (!value.args || typeof value.args.length !== "number" || value.args.length > 16) return false
    return Array.from(value.args).some(arg => referencesBinding(arg, bindings, depth + 1))
}

function display(value, state, bindings, fallback, pending, invalid) {
    if (Object.keys(bindings).length && templateText(value)) return invalid
    const result = scalar(evaluate(value, state, 0))
    if (result !== null) return String(result)
    return referencesBinding(value, bindings) ? pending : fallback
}

function keepUnchangedBindings(previous, next, live) {
    const oldBindings = previous && previous.bindings ? previous.bindings : ({})
    const newBindings = next && next.bindings ? next.bindings : ({})
    const result = Object.create(null)
    for (const key of Object.keys(live || {})) {
        if (own(newBindings, key) && oldBindings[key] === newBindings[key])
            result[key] = live[key]
    }
    return result
}

function snapshot(spec, draft, live) {
    const copy = JSON.parse(JSON.stringify(spec))
    if (copy.state)
        copy.state = stateFor(copy.state, draft, {})
    const bindings = copy.bindings || {}
    if (!Object.keys(bindings).length)
        return copy

    function freeze(value, displayed = false) {
        if (Array.isArray(value))
            return value.map(element => freeze(element, displayed))
        if (displayed && templateText(value)) return ""
        if (!value || typeof value !== "object")
            return value
        if (typeof value.get === "string" && own(bindings, value.get))
            return sample(own(live, value.get) ? live[value.get] : null)
        for (const key of Object.keys(value)) {
            if (key !== "state")
                value[key] = freeze(value[key], displayed || ["text", "title", "label", "rows"].includes(key))
        }
        return value
    }
    for (const key of Object.keys(bindings))
        if (copy.state) delete copy.state[key]
    delete copy.bindings
    copy.snapshot = true
    return freeze(copy)
}

function stateFor(initial, seed, edits) {
    const result = Object.create(null)
    if (!initial || typeof initial !== "object")
        return result
    for (const key of Object.keys(initial).slice(0, 64)) {
        if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) || key === "constructor" || key === "prototype")
            continue
        const initialValue = scalar(initial[key])
        const draft = own(edits, key) ? edits[key] : own(seed, key) ? seed[key] : undefined
        const saved = scalar(draft)
        result[key] = draft === null || (saved !== null && (initialValue === null || typeof saved === typeof initialValue))
            ? saved : initialValue
    }
    return result
}

function evaluate(value, state, depth) {
    if (value === null || typeof value !== "object" || depth > 12)
        return scalar(value)
    if (typeof value.get === "string")
        return own(state, value.get) ? state[value.get] : null
    if (!value.op || !value.args || typeof value.args.length !== "number" || value.args.length > 16)
        return null
    const args = Array.from(value.args, arg => evaluate(arg, state, depth + 1))
    const a = args[0]
    const b = args[1]
    const number = n => typeof n === "number" && isFinite(n)
    switch (value.op) {
    case "eq": return a === b
    case "lt": return number(a) && number(b) && a < b
    case "gt": return number(a) && number(b) && a > b
    case "and": return args.length > 0 && args.every(x => !!x)
    case "or": return args.some(x => !!x)
    case "not": return !a
    case "concat": return scalar(args.map(x => x === null ? "" : String(x)).join(""))
    case "if": return a ? b : args[2]
    default:
        if (!args.length || !args.every(number))
            return null
    }
    switch (value.op) {
    case "add": return scalar(args.reduce((total, n) => total + n, 0))
    case "subtract": return scalar(a - b)
    case "multiply": return scalar(args.reduce((total, n) => total * n, 1))
    case "divide": return b === 0 ? null : scalar(a / b)
    case "min": return Math.min(...args)
    case "max": return Math.max(...args)
    case "round": {
        const factor = Math.pow(10, Math.max(0, Math.min(6, b || 0)))
        return scalar(Math.round(a * factor) / factor)
    }
    case "format_duration": {
        if (a < 0 || a > 1e9) return null
        const minutes = Math.floor(a * 60 + 1e-7)
        const days = Math.floor(minutes / (24 * 60))
        const hours = Math.floor(minutes / 60) % 24
        return (days ? `${days}d ` : "") + (days || hours ? `${hours}h ` : "") + `${minutes % 60}m`
    }
    default: return null
    }
}

function validator(node, state, limit) {
    if (!node || typeof node !== "object" || limit < 0)
        return ({})
    if (node.visibleWhen !== undefined && !evaluate(node.visibleWhen, state, 0))
        return ({})
    const errors = Object.create(null)
    if (node.bind && own(state, node.bind)) {
        const value = state[node.bind]
        const text = typeof value === "string" ? value.trim() : ""
        if (node.required && (value === null || value === false || (typeof value === "string" && text === "")))
            errors[node.bind] = "required"
        else if (node.minLength > 0 && text.length > 0 && text.length < node.minLength)
            errors[node.bind] = "short"
        else if (typeof value === "string" && node.maxLength > 0 && value.length > node.maxLength)
            errors[node.bind] = "long"
        else if (typeof value === "number"
                 && ((typeof node.min === "number" && value < node.min)
                     || (typeof node.max === "number" && value > node.max)))
            errors[node.bind] = "range"
    }
    const children = node.children || node.pages || []
    for (let i = 0; i < Math.min(128, children.length); ++i)
        Object.assign(errors, validator(children[i], state, limit - 1))
    return errors
}
