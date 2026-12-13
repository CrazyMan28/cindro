package com.cindro.app.ui.coding

import com.google.gson.JsonElement
import com.google.gson.JsonObject

// Pure logic for CLI coding workers (docs/CODING_WORKERS.md › Contract for the apps):
// Claude Code, Codex and Cursor sessions that run on the user's laptop as talker jobs.
// No Compose or Android types here so the JVM unit tests can cover it (CodingModelsTest).
// Every field is optional on the wire: older daemons send plain talker jobs, and a
// missing field must never drop a row.

/** The open permission prompt of a CLI job: "<agent> wants to: <summary>". */
data class CodingPermission(val summary: String, val tool: String = "")

/** A CLI coding job as `jobs.list` / `jobs.get` / `job.changed` carry it. Times are epoch ms. */
data class CodingJob(
    val id: String,
    val sessionId: String = "",
    val title: String = "",
    val state: String = "queued",
    val status: String = "",
    val active: Boolean = true,
    val created: Long = 0,
    val started: Long = 0,
    val ended: Long = 0,
    val agent: String,
    val agentLabel: String = agentLabelFor(agent),
    val deviceId: String = "",
    val deviceName: String = "",
    val deviceOnline: Boolean = true,
    val externalSession: String = "",
    val mode: String = "",
    val repo: String = "",
    val worktree: String = "",
    val tail: List<String> = emptyList(),
    val permission: CodingPermission? = null,
    val question: String = "",
    val error: String = "",
    val result: String = "",
) {
    val needsInput: Boolean get() = state == "needs_input"

    /** The laptop's name for "on <laptop>" and the card line; falls back to "your laptop". */
    val laptop: String get() = deviceName.ifBlank { "your laptop" }

    /** The card's second line: `cs_… · repo · laptop`, blanks skipped. */
    val subtitle: String get() = listOf(externalSession, repoName(repo), deviceName.ifBlank { deviceId })
        .filter { it.isNotBlank() }
        .joinToString(" · ")

    /** The card title: the job title, else the repo, else the agent. */
    val displayTitle: String get() = title.ifBlank { repoName(repo).ifBlank { agentLabel } }

    /** "Claude Code wants to: <summary>"; null when no prompt is open. */
    val permissionText: String? get() = permission?.let { p ->
        val what = p.summary.ifBlank { p.tool.ifBlank { question } }.ifBlank { "continue" }
        "$agentLabel wants to: $what"
    }

    companion object {
        private val ACTIVE_STATES = setOf("queued", "running", "needs_input")

        /** Parses one job object; null without an id or without `agent` (not a CLI job). */
        fun from(o: JsonObject?): CodingJob? {
            if (o == null) return null
            val id = o.text("id")?.takeIf { it.isNotBlank() } ?: return null
            val agent = o.text("agent")?.takeIf { it.isNotBlank() } ?: return null
            val state = o.text("state")?.ifBlank { null } ?: "queued"
            val question = o.text("question").orEmpty()
            val perm = o.get("permission")?.takeIf { it.isJsonObject }?.asJsonObject?.let {
                CodingPermission(summary = it.text("summary").orEmpty(), tool = it.text("tool").orEmpty())
            }
            return CodingJob(
                id = id,
                sessionId = o.text("session_id").orEmpty(),
                title = o.text("title").orEmpty(),
                state = state,
                status = o.text("status").orEmpty(),
                active = o.bool("active") ?: (state in ACTIVE_STATES),
                created = o.long("created"),
                started = o.long("started"),
                ended = o.long("ended"),
                agent = agent,
                agentLabel = o.text("agent_label")?.ifBlank { null } ?: agentLabelFor(agent),
                deviceId = o.text("device_id").orEmpty(),
                deviceName = o.text("device_name").orEmpty(),
                deviceOnline = o.bool("device_online") ?: true,
                externalSession = o.text("external_session").orEmpty(),
                mode = o.text("mode").orEmpty(),
                repo = o.text("repo").orEmpty(),
                worktree = o.text("worktree").orEmpty(),
                tail = o.get("tail")?.takeIf { it.isJsonArray }?.asJsonArray
                    ?.mapNotNull { e -> e.takeIf { it.isJsonPrimitive }?.let { runCatching { it.asString }.getOrNull() } }
                    ?.takeLast(TAIL_LINES)
                    .orEmpty(),
                // A prompt only counts while the job is waiting on the user.
                permission = perm?.takeIf { state == "needs_input" },
                question = question,
                error = o.text("error").orEmpty(),
                result = o.text("result").orEmpty(),
            )
        }

        /** The CLI jobs of a `jobs.list` result (other jobs dropped), active first, newest first. */
        fun listFrom(result: JsonObject?): List<CodingJob> =
            sortCodingJobs(
                result?.get("jobs")?.takeIf { it.isJsonArray }?.asJsonArray
                    ?.mapNotNull { it.takeIf(JsonElement::isJsonObject)?.asJsonObject?.let(::from) }
                    .orEmpty(),
            )

        /** The `job` of a `jobs.get` result. */
        fun fromGet(result: JsonObject?): CodingJob? =
            from(result?.get("job")?.takeIf { it.isJsonObject }?.asJsonObject)
    }
}

const val TAIL_LINES = 3

/** "Claude Code" / "Codex" / "Cursor" for an `agent` id when `agent_label` is missing. */
fun agentLabelFor(agent: String): String = when (agent.trim().lowercase()) {
    "claude_code", "claude-code", "claude" -> "Claude Code"
    "codex" -> "Codex"
    "cursor", "cursor_agent", "cursor-agent" -> "Cursor"
    "" -> "Coding agent"
    else -> agent.replace('_', ' ').replaceFirstChar { it.uppercase() }
}

/** The last folder name of a repo path ("/home/me/src/family-shop/" → "family-shop"). */
fun repoName(repo: String): String =
    repo.trim().trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\')

/** Active jobs first, then the rest; each group newest first. */
fun sortCodingJobs(jobs: List<CodingJob>): List<CodingJob> =
    jobs.sortedWith(compareByDescending<CodingJob> { it.active }.thenByDescending { maxOf(it.created, it.started) })

/** Folds one `job.changed` row into a bot's CLI jobs: other chats are ignored; the row
 *  replaces its old copy (finished jobs stay so the card can show how it ended). */
fun applyCodingJobChange(jobs: List<CodingJob>, job: CodingJob, sessionId: String): List<CodingJob> {
    if (sessionId.isNotEmpty() && job.sessionId.isNotEmpty() && job.sessionId != sessionId) return jobs
    return sortCodingJobs(jobs.filterNot { it.id == job.id } + job)
}

/** What the panel lists: every active job plus the [recent] latest finished ones. */
fun visibleCodingJobs(jobs: List<CodingJob>, recent: Int = 3): List<CodingJob> {
    val sorted = sortCodingJobs(jobs)
    return sorted.filter { it.active } + sorted.filterNot { it.active }.take(recent)
}

// ---------------------------------------------------------------- the chip

enum class CodingTone { Ok, Warn, Bad, Neutral }

data class CodingChip(val text: String, val tone: CodingTone)

/** live / laptop off while it runs (amber "needs you" on a prompt), else how it ended. */
fun codingChip(job: CodingJob): CodingChip = when {
    job.active && !job.deviceOnline -> CodingChip("laptop off", CodingTone.Warn)
    job.needsInput -> CodingChip("needs you", CodingTone.Warn)
    job.state == "queued" -> CodingChip("queued", CodingTone.Neutral)
    job.active -> CodingChip("live", CodingTone.Ok)
    job.state == "done" -> CodingChip("done", CodingTone.Neutral)
    job.state == "failed" -> CodingChip("failed", CodingTone.Bad)
    job.state == "cancelled" -> CodingChip("stopped", CodingTone.Neutral)
    else -> CodingChip(job.state.replace('_', ' '), CodingTone.Neutral)
}

/** "N running" over the section: jobs still active. */
fun runningCount(jobs: List<CodingJob>): Int = jobs.count { it.active }

// ---------------------------------------------------------------- the terminal

enum class TermKind { Prose, Tool, You, Done, Stop }

/**
 * One terminal row of the big view. [text] is the line itself; in Detailed mode a tool
 * row also carries its [args] and [output] (empty in Simple). [ok] is null while unknown.
 */
data class TermLine(
    val key: String,
    val kind: TermKind,
    val text: String,
    val args: String = "",
    val output: String = "",
    val ok: Boolean? = null,
)

/** Detailed args/output are capped so one huge tool result can't stall the list. */
const val TERM_DETAIL_MAX = 4000

/**
 * The big view's log from `jobs.get` [steps]: `tool == "message"` is the agent's prose
 * (`output`); a `user`/`you` step is what you typed; any other step is a tool use shown
 * by its `status` (Detailed adds `args` and `output`). With no steps yet the card [tail]
 * stands in. A finished job ends with how it ended.
 */
fun terminalLines(job: CodingJob?, steps: List<JsonObject>, detailed: Boolean): List<TermLine> {
    val out = ArrayList<TermLine>()
    steps.sortedBy { it.long("seq") }.forEachIndexed { i, s ->
        val key = s.text("seq")?.let { "s$it" } ?: "i$i"
        val tool = s.text("tool").orEmpty()
        val status = s.text("status").orEmpty()
        val output = s.loose("output")
        when (tool) {
            "message" -> output.ifBlank { status }.trim().takeIf { it.isNotEmpty() }
                ?.let { out += TermLine(key, TermKind.Prose, it) }
            "user", "you" -> output.ifBlank { s.loose("args").ifBlank { status } }.trim().takeIf { it.isNotEmpty() }
                ?.let { out += TermLine(key, TermKind.You, "> $it") }
            else -> {
                val line = status.ifBlank { tool }.trim()
                if (line.isNotEmpty() || detailed) {
                    out += TermLine(
                        key = key,
                        kind = TermKind.Tool,
                        text = line.ifEmpty { "tool" },
                        args = if (detailed) s.loose("args").take(TERM_DETAIL_MAX) else "",
                        output = if (detailed) output.take(TERM_DETAIL_MAX) else "",
                        ok = s.bool("ok"),
                    )
                }
            }
        }
    }
    if (out.isEmpty() && job != null) {
        job.tail.forEachIndexed { i, t -> out += TermLine("t$i", tailKind(t), t) }
    }
    if (job != null && !job.active) {
        when (job.state) {
            "done" -> out += TermLine("end", TermKind.Done, "✓ Done" + job.result.firstLine().let { if (it.isBlank()) "" else " · $it" })
            "cancelled" -> out += TermLine("end", TermKind.Stop, "■ Stopped")
            "failed" -> out += TermLine("end", TermKind.Stop, "■ Failed" + job.error.firstLine().let { if (it.isBlank()) "" else " · $it" })
        }
    }
    return out
}

/** A tail line's colour class, as the prototype's .ccl: `>` you, `$` a command (tool colour), `■` a stop. */
fun tailKind(line: String): TermKind {
    val t = line.trimStart()
    return when {
        t.startsWith(">") -> TermKind.You
        t.startsWith("$") -> TermKind.Tool
        t.startsWith("■") -> TermKind.Stop
        else -> TermKind.Prose
    }
}

private fun String.firstLine(): String = trim().lineSequence().firstOrNull()?.trim()?.take(140).orEmpty()

// ---------------------------------------------------------------- coding.agents

data class CodingAgentInfo(
    val agent: String,
    val label: String,
    val installed: Boolean,
    val version: String,
    val signedIn: Boolean,
) {
    /** "Installed · 1.2.3 · Signed in", "Installed · Not signed in", "Not installed". */
    val summary: String get() = if (!installed) "Not installed" else listOfNotNull(
        "Installed",
        version.trim().ifBlank { null },
        if (signedIn) "Signed in" else "Not signed in",
    ).joinToString(" · ")
}

data class CodingDevice(
    val deviceId: String,
    val name: String,
    val online: Boolean,
    val agents: List<CodingAgentInfo>,
    /** Whether any bot may code on it; null from an older Core that doesn't say. */
    val shared: Boolean? = null,
)

/** `coding.agents` → one entry per laptop; rows without an agent id are dropped. */
fun parseCodingAgents(result: JsonObject?): List<CodingDevice> =
    result?.get("devices")?.takeIf { it.isJsonArray }?.asJsonArray
        ?.mapNotNull { it.takeIf(JsonElement::isJsonObject)?.asJsonObject }
        ?.mapNotNull { d ->
            val id = d.text("device_id").orEmpty()
            val name = d.text("name").orEmpty()
            if (id.isBlank() && name.isBlank()) return@mapNotNull null
            CodingDevice(
                deviceId = id,
                name = name.ifBlank { id },
                online = d.bool("online") ?: false,
                shared = d.bool("shared"),
                agents = d.get("agents")?.takeIf { it.isJsonArray }?.asJsonArray
                    ?.mapNotNull { it.takeIf(JsonElement::isJsonObject)?.asJsonObject }
                    ?.mapNotNull { a ->
                        val agent = a.text("agent")?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                        CodingAgentInfo(
                            agent = agent,
                            label = a.text("label")?.ifBlank { null } ?: agentLabelFor(agent),
                            installed = a.bool("installed") ?: false,
                            version = a.text("version").orEmpty(),
                            signedIn = a.bool("signed_in") ?: false,
                        )
                    }
                    .orEmpty(),
            )
        }
        .orEmpty()

/**
 * A `coding.install` push: [state] is running | done | failed, [action] install | login,
 * and [approvalId] the approval card it waits on (so the row can show Allow inline).
 */
data class CodingInstall(
    val deviceId: String,
    val agent: String,
    val state: String,
    val message: String = "",
    val action: String = "install",
    val approvalId: String = "",
) {
    /** The agent row's line while/after an install that the laptop started through Core. */
    val text: String get() = when (state) {
        "running" -> message.ifBlank { "Installing…" }
        "done" -> "Installed"
        "failed" -> "Install failed" + if (message.isBlank()) "" else " · $message"
        else -> message
    }

    companion object {
        fun from(o: JsonObject?): CodingInstall? {
            if (o == null) return null
            val agent = o.text("agent")?.takeIf { it.isNotBlank() } ?: return null
            return CodingInstall(
                o.text("device_id").orEmpty(), agent, o.text("state").orEmpty(), o.text("message").orEmpty(),
                action = o.text("action")?.ifBlank { null } ?: "install",
                approvalId = o.text("approval_id").orEmpty(),
            )
        }
    }
}

/** Folds a coding.install push into the row's last one: the laptop's own "running" lines
 *  don't carry the approval id, so a running row keeps the approval it waits on. */
fun mergeCodingInstall(old: CodingInstall?, new: CodingInstall): CodingInstall =
    if (old?.state == "running" && new.state == "running" && new.approvalId.isEmpty())
        new.copy(approvalId = old.approvalId) else new

/**
 * What one agent row shows and offers. [line] is plain words; a failure keeps the
 * laptop's raw text in [details] (behind a Details button) and names what [retry] redoes.
 */
data class CodingRowState(
    val line: String,
    val canInstall: Boolean = false,
    val canSignIn: Boolean = false,
    val busy: Boolean = false,
    val failed: Boolean = false,
    val retry: String = "",
    val details: String = "",
    val approvalId: String = "",
)

/**
 * The phone's agent row: Install / Sign in only on an online laptop that bots may use
 * (Core runs them there after your OK); progress and the waiting approval while one
 * runs; a plain failure with Try again. Never points at another app's settings.
 */
fun codingRowState(d: CodingDevice, a: CodingAgentInfo, install: CodingInstall?): CodingRowState {
    val login = install?.action == "login"
    when (install?.state) {
        "running" -> return CodingRowState(
            line = install.message.ifBlank { if (login) "Opening sign-in…" else "Installing…" },
            busy = true,
            approvalId = install.approvalId,
        )
        "failed" -> return CodingRowState(
            line = if (login) "Couldn't open ${a.label}'s sign-in on ${d.name}. Try again."
            else "Couldn't install ${a.label} on ${d.name}. Try again.",
            failed = true,
            retry = install.action,
            details = install.message,
        )
    }
    val usable = d.online && d.shared != false
    // The sign-in opened on the laptop; the hint goes once coding.agents says signed in.
    val line = if (install?.state == "done" && login && a.installed && !a.signedIn)
        "Finish signing in on ${d.name}." else a.summary
    return CodingRowState(
        line = line,
        canInstall = usable && !a.installed,
        canSignIn = usable && a.installed && !a.signedIn,
    )
}

/** The one line under a laptop's name when bots can't use it right now; "" when they can. */
fun codingDeviceNote(d: CodingDevice): String = when {
    !d.online -> "Offline. Turn ${d.name} on and open Cindro there."
    d.shared == false -> "Bots can't code on ${d.name} yet. Open Cindro on ${d.name} and choose which bots may."
    else -> ""
}

// ---------------------------------------------------------------- tolerant JSON

private fun JsonObject.text(key: String): String? =
    get(key)?.takeIf { it.isJsonPrimitive }?.let { runCatching { it.asString }.getOrNull() }

private fun JsonObject.long(key: String): Long =
    get(key)?.takeIf { it.isJsonPrimitive }?.let { runCatching { it.asLong }.getOrNull() } ?: 0L

private fun JsonObject.bool(key: String): Boolean? =
    get(key)?.takeIf { it.isJsonPrimitive }?.asJsonPrimitive?.let { p ->
        when {
            p.isBoolean -> p.asBoolean
            p.isNumber -> runCatching { p.asInt != 0 }.getOrNull()
            p.isString -> when (p.asString.trim().lowercase()) {
                "true", "1", "yes" -> true
                "false", "0", "no" -> false
                else -> null
            }
            else -> null
        }
    }

/** A string field, or compact JSON for an object/array value (tool args are often objects). */
private fun JsonObject.loose(key: String): String {
    val e = get(key) ?: return ""
    return when {
        e.isJsonNull -> ""
        e.isJsonPrimitive -> runCatching { e.asString }.getOrDefault("")
        else -> e.toString()
    }
}
