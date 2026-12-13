package com.cindro.app.ui.chat

import com.google.gson.JsonElement
import com.google.gson.JsonObject

// Pure logic for the talker/worker chat (docs/TALKER_WORKER.md › UI): the status line
// above the composer, the suggested-reply chips under the latest talker message, and
// the Simple projection. No Compose or Android types here so the JVM unit tests can
// cover it (ChatStatusTest). Mirrors desktop StatusLine.qml / SuggestedReplies.qml /
// JarvisPanel.qml (chatJobs, turnStatus, suggestions) and ChatDelegate.hiddenInSimple.

/** A talker job as `jobs.list` / `job.changed` carry it. Times are epoch ms (0 = unset). */
data class ChatJob(
    val id: String,
    val sessionId: String,
    val title: String = "",
    val state: String = "queued",
    val status: String = "",
    val statusAt: Long = 0,
    val started: Long = 0,
    val created: Long = 0,
    val question: String = "",
    val active: Boolean = true,
    /** Set on CLI coding jobs (docs/CODING_WORKERS.md): claude_code | codex | cursor. */
    val agent: String = "",
    /** The job's worker waits on an approval card (`waiting_for_approval`). */
    val waitingForApproval: Boolean = false,
    /** What it wants to do, in plain words (`waiting_for_approval.label`); may be blank. */
    val waitingFor: String = "",
    /** The worker's own child session (in-daemon workers), once started. */
    val workerSessionId: String = "",
) {
    val needsInput: Boolean get() = state == "needs_input"
    /** Waiting on the user: a question or an approval. */
    val needsYou: Boolean get() = needsInput || (active && waitingForApproval)
    /** A Claude Code / Codex / Cursor session on a laptop: tapping it opens its big view. */
    val isCoding: Boolean get() = agent.isNotBlank()

    companion object {
        private val ACTIVE_STATES = setOf("queued", "running", "needs_input")

        /** Parses one job object; null when it has no id. A missing `active` is derived from [state]. */
        fun from(o: JsonObject?): ChatJob? {
            if (o == null) return null
            val id = o.text("id") ?: return null
            if (id.isBlank()) return null
            val state = o.text("state") ?: "queued"
            val wait = o.get("waiting_for_approval")?.takeIf { it.isJsonObject }?.asJsonObject
            return ChatJob(
                id = id,
                sessionId = o.text("session_id").orEmpty(),
                title = o.text("title").orEmpty(),
                state = state,
                status = o.text("status").orEmpty(),
                statusAt = o.long("status_at"),
                started = o.long("started"),
                created = o.long("created"),
                question = o.text("question").orEmpty(),
                active = o.get("active")?.takeIf { it.isJsonPrimitive }?.let { runCatching { it.asBoolean }.getOrNull() }
                    ?: (state in ACTIVE_STATES),
                agent = o.text("agent").orEmpty(),
                waitingForApproval = wait != null,
                waitingFor = wait?.text("label").orEmpty(),
                workerSessionId = o.text("worker_session_id").orEmpty(),
            )
        }

        /** The `jobs` array of a `jobs.list` result, kept to [sessionId]'s active jobs. */
        fun listFrom(result: JsonObject?, sessionId: String): List<ChatJob> =
            result?.get("jobs")?.takeIf { it.isJsonArray }?.asJsonArray
                ?.mapNotNull { it.takeIf(JsonElement::isJsonObject)?.asJsonObject?.let(::from) }
                ?.filter { it.sessionId == sessionId && it.active }
                .orEmpty()

        private fun JsonObject.text(key: String): String? =
            get(key)?.takeIf { it.isJsonPrimitive }?.let { runCatching { it.asString }.getOrNull() }

        private fun JsonObject.long(key: String): Long =
            get(key)?.takeIf { it.isJsonPrimitive }?.let { runCatching { it.asLong }.getOrNull() } ?: 0L
    }
}

/** Folds one `job.changed` into this chat's active jobs: other chats are ignored, an
 *  inactive job leaves the list, an active one replaces its old row (appended last). */
fun applyJobChange(jobs: List<ChatJob>, job: ChatJob, sessionId: String): List<ChatJob> {
    if (job.sessionId != sessionId) return jobs
    val rest = jobs.filterNot { it.id == job.id }
    return if (job.active) rest + job else rest
}

/** A `jobs.list` snapshot with the `job.changed` rows that arrived during the fetch
 *  folded on top, in arrival order, so a slow list never undoes a live update. */
fun mergeJobSnapshot(snapshot: List<ChatJob>, changes: List<ChatJob>, sessionId: String): List<ChatJob> =
    changes.fold(snapshot) { jobs, job -> applyJobChange(jobs, job, sessionId) }

/** What the status line shows. [startedMs] is the timer origin (0 = no timer). */
data class StatusLineState(
    val shown: Boolean,
    val text: String,
    val needsYou: Boolean,
    val startedMs: Long,
    val focusJobId: String?,
    /** The focused job is a CLI coding job (tap opens its terminal instead of Detailed). */
    val focusIsCoding: Boolean = false,
)

/** The job the line is about: the first one waiting on the user, else the latest status. */
private fun focusJob(running: List<ChatJob>): ChatJob? =
    running.firstOrNull { it.needsYou } ?: running.maxByOrNull { it.statusAt }

/**
 * A job's state in plain words, the same on the status line, the Detailed job card and
 * desktop (StatusLine.qml, JobCard.qml): "Needs you · <question>", "Waiting for your OK ·
 * <what>" while its worker waits on an approval card, its status, "Waiting to start" or
 * "Working". [fallback] stands in for a blank question, approval label or status (the
 * status line passes the title; a card already shows it above).
 */
fun jobPhrase(job: ChatJob, fallback: String = ""): String {
    if (job.needsInput) return job.question.ifBlank { fallback }.let { if (it.isBlank()) "Needs you" else "Needs you · $it" }
    if (job.active && job.waitingForApproval)
        return job.waitingFor.ifBlank { fallback }.let { if (it.isBlank()) "Waiting for your OK" else "Waiting for your OK · $it" }
    val status = job.status.ifBlank { fallback }
    return when {
        status.isNotBlank() -> status
        job.state == "queued" -> "Waiting to start"
        else -> "Working"
    }
}

/**
 * A helper: a child session of this chat (a classic bot's subagent) from `session.list`.
 * Simple mode lists helpers nowhere, so the status line counts the running ones.
 */
data class ChatHelper(
    val id: String,
    val parentId: String,
    val state: String,
    val title: String = "",
    val updated: Long = 0,
)

private val HELPER_RUNNING = setOf("running", "starting", "waiting_action")

/** [chatId]'s running helpers, minus talker job workers (their job already counts). */
fun runningHelpers(sessions: List<ChatHelper>, chatId: String, jobs: List<ChatJob>): List<ChatHelper> {
    if (chatId.isBlank()) return emptyList()
    val jobWorkers = jobs.mapNotNull { it.workerSessionId.ifBlank { null } }.toSet()
    return sessions.filter { it.parentId == chatId && it.state in HELPER_RUNNING && it.id !in jobWorkers }
}

/**
 * The status text: with jobs, the focused job's [jobPhrase] (falling back to its title),
 * prefixed "N tasks · " when 2+ run; else "N helper(s) working · <latest>" while helpers
 * run; else the running turn's latest tool status, else "Thinking".
 */
fun statusLineText(jobs: List<ChatJob>, turnLabel: String, helpers: List<ChatHelper> = emptyList()): String {
    val running = jobs.filter { it.active }
    val focus = focusJob(running)
    if (focus != null) {
        val what = jobPhrase(focus, fallback = focus.title)
        return if (running.size > 1) "${running.size} tasks · $what" else what
    }
    if (helpers.isNotEmpty()) {
        val count = if (helpers.size == 1) "1 helper working" else "${helpers.size} helpers working"
        val what = turnLabel.trim().ifEmpty { helpers.maxByOrNull { it.updated }?.title.orEmpty().trim() }
        return if (what.isEmpty()) count else "$count · $what"
    }
    return turnLabel.trim().ifEmpty { "Thinking" }
}

/** The whole line: shown while any job or helper runs or a turn is busy; [since] is the turn's start. */
fun statusLine(
    jobs: List<ChatJob>,
    busy: Boolean,
    turnLabel: String,
    since: Long,
    helpers: List<ChatHelper> = emptyList(),
): StatusLineState {
    val running = jobs.filter { it.active }
    val focus = focusJob(running)
    return StatusLineState(
        shown = running.isNotEmpty() || busy || helpers.isNotEmpty(),
        // An idle bot's last tool status is stale: helpers then show their own title.
        text = statusLineText(running, if (busy || helpers.isEmpty()) turnLabel else "", helpers),
        needsYou = running.any { it.needsYou },
        startedMs = if (focus != null) focus.started.takeIf { it > 0 } ?: focus.created else if (busy) since else 0L,
        focusJobId = focus?.id,
        focusIsCoding = focus?.isCoding == true,
    )
}

/** A Detailed-mode job card's "Worker for <bot>" label ("One chat per bot": a worker is
 *  part of its bot's chat). Its own label, never elided; "" without a bot. */
fun workerFor(botName: String): String = botName.trim().let { if (it.isEmpty()) "" else "Worker for $it" }

/** At most this many job cards, so the messages and composer keep their room. */
const val MAX_JOB_CARDS = 3

/** The Detailed job cards: [cards] to show and how many [more] run beyond them. */
data class JobCardList(val cards: List<ChatJob>, val more: Int) {
    val moreText: String get() = if (more > 0) "+$more more" else ""
}

/** The jobs Detailed mode lists as cards: active ones, those waiting on the user first, capped at [max]. */
fun jobsForCards(jobs: List<ChatJob>, max: Int = MAX_JOB_CARDS): JobCardList {
    val active = jobs.filter { it.active }.sortedByDescending { it.needsYou }
    return JobCardList(active.take(max), maxOf(0, active.size - max))
}

/** What a failed Stop says, in plain words; null when there is nothing to report
 *  (`not_found`: the job or turn had already ended, which is what Stop wanted). */
fun stopFailedText(code: String?): String? =
    if (code == "not_found") null else "Couldn\u2019t stop it. Check the connection and try again."

/** m:ss, or h:mm:ss past an hour. Negative durations read 0:00. */
fun clock(ms: Long): String {
    val s = maxOf(0L, ms / 1000)
    val h = s / 3600
    val m = (s % 3600) / 60
    val r = s % 60
    fun pad(n: Long) = if (n < 10) "0$n" else "$n"
    return if (h > 0) "$h:${pad(m)}:${pad(r)}" else "$m:${pad(r)}"
}

// ---------------------------------------------------------------- suggested replies

/** The chips on screen: [replies] under the message row [messageId]. */
data class SuggestionSlot(val messageId: String? = null, val replies: List<String> = emptyList()) {
    val isEmpty: Boolean get() = messageId == null || replies.isEmpty()

    companion object {
        val NONE = SuggestionSlot()
        const val MAX = 4
    }
}

/**
 * E46: where a proactive message came from, for the who-line ("Cindro · Email ·
 * Dana"). Blank for an ordinary reply. Same rule as the desktop chat.
 */
fun proactiveSourceLabel(fields: JsonObject): String {
    fun JsonObject.s(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
    fields.get("briefing")?.takeIf { it.isJsonObject }?.asJsonObject?.let {
        return if (it.s("kind") == "morning") "Morning brief" else "Brief"
    }
    val items = fields.get("proactive")?.takeIf { it.isJsonObject }?.asJsonObject
        ?.get("items")?.takeIf { it.isJsonArray }?.asJsonArray
        ?.mapNotNull { e -> e.takeIf { it.isJsonObject }?.asJsonObject }
        .orEmpty()
    val first = items.firstOrNull() ?: return ""
    val source = when (first.s("source")) {
        "gmail" -> "Email"
        "calendar" -> "Calendar"
        "github" -> "GitHub"
        "job" -> "Job"
        else -> "Heads-up"
    }
    if (items.size > 1) return "$source and ${items.size - 1} more"
    val who = if (first.s("source") == "gmail")
        first.s("sender").replace(Regex("<.*>"), "").replace("\"", "").trim() else ""
    return if (who.isEmpty()) source else "$source · $who"
}

/** "For <job>" on a job worker's or helper's question or approval card; null without a job. */
fun forJobLabel(title: String): String? = title.trim().takeIf { it.isNotEmpty() }?.let { "For $it" }

/**
 * An ask_user question card (talker or job worker) as `question.asked` / `question.list`
 * carry it. [jobId] is empty when the talker itself asked. Answered with `question.answer`.
 */
data class ChatQuestion(
    val id: String,
    val sessionId: String,
    val question: String,
    val options: List<String> = emptyList(),
    val jobId: String = "",
    val title: String = "",
    val createdAt: Long = 0,
) {
    companion object {
        fun from(o: JsonObject?): ChatQuestion? {
            if (o == null) return null
            val id = o.str("question_id")?.takeIf { it.isNotBlank() } ?: return null
            val question = o.str("question")?.takeIf { it.isNotBlank() } ?: return null
            return ChatQuestion(
                id = id,
                sessionId = o.str("session_id").orEmpty(),
                question = question,
                options = o.get("options")?.takeIf { it.isJsonArray }?.asJsonArray
                    ?.mapNotNull { e -> e.takeIf { it.isJsonPrimitive }?.asString?.takeIf(String::isNotBlank) }
                    ?.take(SuggestionSlot.MAX).orEmpty(),
                jobId = o.str("job_id").orEmpty(),
                title = o.str("title").orEmpty(),
                createdAt = o.get("created_at")?.takeIf { it.isJsonPrimitive }
                    ?.let { runCatching { it.asDouble.toLong() }.getOrNull() } ?: 0L,
            )
        }

        /** The `questions` array of a `question.list` result, kept to [sessionId]. */
        fun listFrom(result: JsonObject?, sessionId: String): List<ChatQuestion> =
            result?.get("questions")?.takeIf { it.isJsonArray }?.asJsonArray
                ?.mapNotNull { it.takeIf(JsonElement::isJsonObject)?.asJsonObject?.let(::from) }
                ?.filter { it.sessionId == sessionId }
                ?.sortedBy { it.createdAt }
                .orEmpty()

        private fun JsonObject.str(key: String): String? =
            get(key)?.takeIf { it.isJsonPrimitive }?.let { runCatching { it.asString }.getOrNull() }
    }
}

/** A pushed question joins [open] (same id: replaced in place); other chats' questions are ignored. */
fun questionsAfterAsked(open: List<ChatQuestion>, asked: ChatQuestion, sessionId: String): List<ChatQuestion> =
    if (asked.sessionId != sessionId) open
    else (open.filterNot { it.id == asked.id } + asked).sortedBy { it.createdAt }

/**
 * A `question.list` snapshot taken while pushes kept arriving: questions pushed meanwhile
 * ([asked]) stay, and ones resolved meanwhile ([resolvedIds]) do not come back from an older snapshot.
 */
fun mergeQuestionSnapshot(
    snapshot: List<ChatQuestion>,
    asked: List<ChatQuestion>,
    resolvedIds: Set<String>,
): List<ChatQuestion> =
    (snapshot.filterNot { s -> asked.any { it.id == s.id } } + asked)
        .filterNot { it.id in resolvedIds }
        .sortedBy { it.createdAt }

/** `question.resolved` (answered here or elsewhere, or its asker ended): the card goes away. */
fun questionsAfterResolved(open: List<ChatQuestion>, id: String): List<ChatQuestion> =
    open.filterNot { it.id == id }

/** `suggested_replies` from a message event: strings only, blank ones dropped, at most 4. */
fun parseSuggestedReplies(fields: JsonObject): List<String> =
    fields.get("suggested_replies")?.takeIf { it.isJsonArray }?.asJsonArray
        ?.mapNotNull { e -> e.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString }
        ?.filter { it.isNotBlank() }
        ?.take(SuggestionSlot.MAX)
        .orEmpty()

/**
 * The chips after a `message` row is folded (live or history, same rule):
 * a user message clears them; an assistant message with replies shows its own; a
 * turn reply without replies (not an aside) clears them; asides and standalone
 * messages (teammates, reminders) leave them alone.
 */
fun suggestionsAfterMessage(
    current: SuggestionSlot,
    role: String,
    aside: Boolean,
    standalone: Boolean,
    messageId: String,
    replies: List<String>,
): SuggestionSlot = when {
    role == "user" -> SuggestionSlot.NONE
    role == "assistant" && replies.isNotEmpty() -> SuggestionSlot(messageId, replies.take(SuggestionSlot.MAX))
    role == "assistant" && !standalone && !aside -> SuggestionSlot.NONE
    else -> current
}

// ---------------------------------------------------------------- simple projection

/**
 * Whether a row shows in Simple mode: user and assistant messages (not asides),
 * teammate messages, approvals, cards, widgets, files and errors. Tool rows,
 * reasoning, diffs and asides are Detailed-only. History is never dropped; this is
 * only a view over it.
 */
fun visibleInSimple(item: ChatItem): Boolean = when (item) {
    is ChatItem.Message -> !item.aside
    is ChatItem.ToolCall, is ChatItem.Thinking, is ChatItem.Diff -> false
    else -> true
}

/** The rows to render for the current mode. */
fun projectChat(items: List<ChatItem>, detailed: Boolean): List<ChatItem> =
    if (detailed) items else items.filter(::visibleInSimple)
