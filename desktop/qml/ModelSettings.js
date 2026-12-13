.pragma library

var providers = {
    chatgpt: ["ChatGPT", "App server", "spark", "#7cd9ba"],
    codex: ["Codex", "Command line", "term", "#a8aaff"],
    server_claude: ["Claude Code", "Server", "spark", "#e6a787"],
    claude: ["Claude Code", "Laptop", "laptop", "#e6a787"],
    "api:openai": ["OpenAI API", "", "spark", "#7cd9ba"],
    "api:anthropic": ["Anthropic API", "", "spark", "#e6a787"],
    "api:gemini": ["Gemini API", "", "spark", "#9fb8ff"],
    "api:mistral": ["Mistral API", "", "layers", "#f7ac72"],
    "api:xai": ["xAI API", "", "spark", "#c1c5cc"],
    "api:deepseek": ["DeepSeek API", "", "spark", "#9fb8ff"],
    "api:ollama": ["Ollama", "Local", "laptop", "#a8aaff"]
}

var order = ["chatgpt", "codex", "server_claude", "claude", "api:openai", "api:anthropic", "api:gemini", "api:mistral", "api:xai", "api:deepseek", "api:ollama"]

var groups = [
    { title: "Default model profiles", description: "Set the models for the executive, general workers, memory and voice.", roles: ["executive", "worker.default", "memory", "stt", "tts"] },
    { title: "Conversation roles", description: "Each role can use its own provider and model. Talker: the chat you talk to. Phone agent: answers calls, fast and short. Workers: do the jobs.", roles: ["talker", "phone", "worker.default"] },
    { title: "Coding and review", description: "Choose profiles for coding and for reviewing completed work.", roles: ["coding", "review"] },
    { title: "Fallback behavior", description: "A fallback must be explicitly added to a profile. Security decisions never use fallback models.", roles: ["fallback.default"] }
]

var roles = {
    executive: "Executive default", talker: "Talker", phone: "Phone agent", "worker.default": "General workers", coding: "Coding", review: "Review",
    classifier: "Classifier", escalation: "Escalation", memory: "Memory", stt: "Speech to text",
    tts: "Text to speech", "fallback.default": "Dedicated fallback", default: "App defaults"
}

var botStates = {
    idle: "Ready", working: "Working", using_tool: "Using a tool", approval: "Waiting for approval", thinking: "Thinking", talking: "Talking", blocked: "Needs you",
    happy: "Done", sleeping: "Paused", alert: "Urgent", listening: "Listening", offline: "Offline", surprised: "Active"
}

function name(id) {
    if ((id || "").indexOf("reviewer:") === 0) return "Saved custom connection"
    var p = providers[id]
    return p ? p[0] + (id === "claude" || id === "server_claude" ? " · " + p[1] : "") : (id || "Not configured")
}

function roleTitle(role, bots) {
    if (role.indexOf("agent:") === 0) {
        var bot = (bots || []).find(b => "agent:" + b.id === role)
        return bot ? bot.name : role.substring(6)
    }
    return roles[role] || role
}

function own(snapshot, key) {
    return (snapshot.profiles || []).find(p => p.role_key === key)
}

function selectableProviders(snapshot, selected) {
    var available = (snapshot.providers || []).filter(p =>
        snapshot.reviewer === true || (!(p === "claude" && snapshot.host === "cindro-core")
        && !(p === "server_claude" && snapshot.host !== "cindro-core")))
    if (selected && !available.includes(selected))
        available.push(selected)
    return available
}

function models(snapshot, provider) {
    return (snapshot.models || []).filter(m => m.provider === provider && m.id && m.status !== "failed")
}

function efforts(snapshot, provider, model) {
    var capability = models(snapshot, provider).find(m => m.id === model)
    if (snapshot.reviewer === true && (!capability || capability.efforts_verified === false)) return []
    return capability ? (capability.efforts || []) : ((snapshot.efforts || {})[provider] || [])
}

function defaultModel(snapshot, provider) {
    var catalog = models(snapshot, provider)
    var selected = snapshot.selected || ({})
    if (selected.provider === provider && catalog.some(m => m.id === selected.model)) return selected.model
    var recommended = catalog.find(m => m.recommended === true || m.is_default === true)
    return recommended ? recommended.id : catalog.length ? catalog[0].id : ""
}

function modelLabel(value) { return value || "Provider default" }

function sourceLabel(bot) {
    if (bot.source === bot.key)
        return "Bot override"
    return "Inherits " + roleTitle(bot.source || "default")
}

function status(id, snapshot, account, accountError) {
    account = account || ({})
    if (id === "chatgpt" && (account.signed_in !== undefined || accountError || !(snapshot.auth || {})[id])) {
        if (accountError)
            return { label: "Unavailable", tone: "muted", detail: accountError }
        if (account.signed_in === true)
            return { label: "Connected", tone: "good", detail: [account.email, account.plan].filter(Boolean).join(" · ") }
        if (account.signed_in === false)
            return { label: "Sign-in required", tone: "warn", detail: "Sign in with your ChatGPT account." }
        return { label: "Checking sign-in", tone: "muted", detail: "" }
    }
    var health = (snapshot.auth || {})[id]
    if (!health || health.unknown)
        return { label: "Unverified", tone: "muted", detail: health ? health.detail : "Health information unavailable" }
    if (health.ok && id === "api:ollama")
        return { label: "Connected", tone: "good", detail: health.detail || "Local Ollama service is reachable." }
    if (health.ok && id.indexOf("api:") === 0)
        return { label: "Key configured", tone: "good", detail: "Account access is checked when a request runs." }
    if (health.ok)
        return { label: "Credentials detected", tone: "good", detail: health.detail || "" }
    var unavailable = (health.detail || "").match(/not installed|cannot dispatch|Requires|guard_/)
    return { label: unavailable ? "Unavailable" : "Sign-in required", tone: unavailable ? "muted" : "warn",
        detail: health.detail || "", device: health.device_detail || "" }
}

function location(provider, host) {
    if (provider === "claude") return "Laptop"
    if (provider === "server_claude") return "cindro-core"
    if (provider === "api:ollama") return "Local service on " + (host || "inference host")
    if (provider.indexOf("api:") === 0) return "Provider cloud"
    return host || "Inference host"
}

function count(running) {
    return Object.values(running || {}).reduce((sum, n) => sum + Number(n || 0), 0)
}

function available(caps, running, usable) {
    return Object.keys(caps).filter(usable).reduce((sum, key) => sum + Math.max(0, caps[key] - (running[key] || 0)), 0)
}

function number(n) {
    return Number(n || 0).toLocaleString(Qt.locale(), "f", 0)
}

function resetTime(ms) {
    return ms > 0 ? new Date(ms).toLocaleString(Qt.locale(), Locale.ShortFormat) : ""
}

function windowName(minutes) {
    if (minutes === 300) return "5-hour window"
    if (minutes === 10080) return "Weekly window"
    return minutes > 0 ? number(minutes) + "-minute window" : "Usage window"
}

// F1: the ChatGPT device code to show after an auth.chatgpt.login reply or
// event. A reply with a userCode is the code Codex is polling for. Anything
// else ends the sign-in it names (signed in, cancelled, timed out, Codex
// exited) or never started one: that code can no longer sign anyone in, so it
// is not shown. An event about an older sign-in leaves the live code alone.
function chatgptLogin(current, result, error) {
    current = current || {}
    result = result || {}
    if (!error && result.userCode)
        return result
    if (!result.loginId || result.loginId === current.loginId)
        return {}
    return current
}

// A code whose poll window has passed (the daemon's expiresAt, ms) is dead even
// when its end event was missed.
function chatgptLoginExpired(login, nowMs) {
    const at = (login || {}).expiresAt || 0
    return at > 0 && nowMs >= at
}

// Only an https verification page may be opened.
function chatgptSignInUrl(login) {
    const url = (login || {}).verificationUrl || ""
    return /^https:\/\//.test(url) ? url : ""
}
