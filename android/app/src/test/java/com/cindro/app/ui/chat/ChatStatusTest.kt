package com.cindro.app.ui.chat

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatStatusTest {

    private fun job(
        id: String,
        state: String = "running",
        status: String = "",
        statusAt: Long = 0,
        started: Long = 0,
        question: String = "",
        title: String = "",
        session: String = "s1",
        active: Boolean = true,
    ) = ChatJob(id, session, title, state, status, statusAt, started, 0, question, active)

    // ------------------------------------------------------------ clock

    @Test
    fun clockFormatsMinutesAndHours() {
        assertEquals("0:00", clock(0))
        assertEquals("0:00", clock(-5_000))
        assertEquals("0:09", clock(9_999))
        assertEquals("1:05", clock(65_000))
        assertEquals("59:59", clock(3_599_000))
        assertEquals("1:00:00", clock(3_600_000))
        assertEquals("2:03:04", clock((2 * 3600 + 3 * 60 + 4) * 1000L))
    }

    // ------------------------------------------------------------ status text

    @Test
    fun noJobsUsesTurnLabelElseThinking() {
        assertEquals("Reading your calendar", statusLineText(emptyList(), "  Reading your calendar "))
        assertEquals("Thinking", statusLineText(emptyList(), ""))
    }

    @Test
    fun oneJobShowsItsStatusThenTitleThenWorking() {
        assertEquals("Searching flights", statusLineText(listOf(job("a", status = "Searching flights")), "ignored"))
        assertEquals("Book a trip", statusLineText(listOf(job("a", title = "Book a trip")), ""))
        assertEquals("Working", statusLineText(listOf(job("a")), ""))
    }

    @Test
    fun severalJobsCountAndShowTheLatestStatus() {
        val jobs = listOf(
            job("a", status = "Older", statusAt = 10),
            job("b", status = "Newest", statusAt = 30),
            job("c", status = "Middle", statusAt = 20),
        )
        assertEquals("3 tasks · Newest", statusLineText(jobs, ""))
    }

    @Test
    fun inactiveJobsAreIgnored() {
        val jobs = listOf(job("a", status = "Running", statusAt = 1), job("b", status = "Gone", statusAt = 9, active = false))
        assertEquals("Running", statusLineText(jobs, ""))
    }

    @Test
    fun needsInputWinsAndReadsNeedsYou() {
        val jobs = listOf(
            job("a", status = "Newest", statusAt = 50),
            job("b", state = "needs_input", question = "Which date?", statusAt = 1),
        )
        assertEquals("2 tasks · Needs you · Which date?", statusLineText(jobs, ""))
        val line = statusLine(jobs, busy = false, turnLabel = "", since = 0)
        assertTrue(line.needsYou)
        assertEquals("b", line.focusJobId)
        // No question: fall back to the title.
        assertEquals("Needs you · Pick", statusLineText(listOf(job("x", state = "needs_input", title = "Pick")), ""))
    }

    @Test
    fun aJobWaitingForAnApprovalSaysWaitingForYourOk() {
        // The daemon adds waiting_for_approval {action_id, approval_id, label}
        // while the job's worker waits on an approval card.
        val o = JsonParser.parseString(
            """{"id":"w1","session_id":"s1","title":"List the files","state":"running","active":true,
               "status":"Running a command on the PC","status_at":3,
               "waiting_for_approval":{"action_id":"a","approval_id":"p","label":"Run Get-ChildItem on Windows PC"}}""",
        ).asJsonObject
        val waiting = ChatJob.from(o)!!
        assertTrue(waiting.waitingForApproval)
        assertEquals("Run Get-ChildItem on Windows PC", waiting.waitingFor)
        assertEquals("Waiting for your OK · Run Get-ChildItem on Windows PC", statusLineText(listOf(waiting), ""))
        val line = statusLine(listOf(job("a", status = "Newest", statusAt = 50), waiting), busy = false, turnLabel = "", since = 0)
        assertTrue(line.needsYou)
        assertEquals("w1", line.focusJobId)
        assertEquals("2 tasks · Waiting for your OK · Run Get-ChildItem on Windows PC", line.text)
        // No label: the job's title.
        val bare = ChatJob.from(JsonParser.parseString(
            """{"id":"w2","session_id":"s1","title":"Tidy up","state":"running","waiting_for_approval":{}}""").asJsonObject)!!
        assertEquals("Waiting for your OK · Tidy up", statusLineText(listOf(bare), ""))
        // Without one the job reads as before.
        val plain = ChatJob.from(JsonParser.parseString(
            """{"id":"w3","session_id":"s1","state":"running","status":"Working"}""").asJsonObject)!!
        assertFalse(plain.waitingForApproval)
        assertEquals("Working", statusLineText(listOf(plain), ""))
    }

    @Test
    fun lineShowsForJobsOrBusyTurnAndPicksTheTimerOrigin() {
        val idle = statusLine(emptyList(), busy = false, turnLabel = "x", since = 5)
        assertFalse(idle.shown)

        val turn = statusLine(emptyList(), busy = true, turnLabel = "Opening the page", since = 1234)
        assertTrue(turn.shown)
        assertEquals("Opening the page", turn.text)
        assertEquals(1234L, turn.startedMs)
        assertNull(turn.focusJobId)
        assertFalse(turn.needsYou)

        val withJob = statusLine(listOf(job("a", status = "Working on it", started = 777)), busy = false, turnLabel = "", since = 0)
        assertTrue(withJob.shown)
        assertEquals(777L, withJob.startedMs)
        // A job that has not started yet times from its creation.
        val queued = ChatJob("q", "s1", state = "queued", created = 555)
        assertEquals(555L, statusLine(listOf(queued), busy = true, turnLabel = "", since = 1).startedMs)
    }

    // ------------------------------------------------------------ jobs

    @Test
    fun parsesJobsAndDerivesActive() {
        val o = JsonParser.parseString(
            """{"id":"j1","session_id":"s1","worker_session_id":"w","title":"Plan",
               "state":"needs_input","status":"Waiting","status_at":42,"started":40,
               "created":39,"question":"OK?","options":["yes","no"]}""",
        ).asJsonObject
        val j = ChatJob.from(o)!!
        assertEquals("j1", j.id)
        assertEquals("s1", j.sessionId)
        assertEquals(42L, j.statusAt)
        assertEquals(40L, j.started)
        assertTrue(j.needsInput)
        assertTrue(j.active) // derived from state
        val done = ChatJob.from(JsonParser.parseString("""{"id":"j2","state":"done"}""").asJsonObject)!!
        assertFalse(done.active)
        val explicit = ChatJob.from(JsonParser.parseString("""{"id":"j3","state":"running","active":false}""").asJsonObject)!!
        assertFalse(explicit.active)
        assertNull(ChatJob.from(JsonParser.parseString("""{"state":"running"}""").asJsonObject))
        assertNull(ChatJob.from(null))
    }

    @Test
    fun listKeepsThisChatsActiveJobs() {
        val result = JsonParser.parseString(
            """{"jobs":[{"id":"a","session_id":"s1","state":"running","active":true},
                        {"id":"b","session_id":"s2","state":"running","active":true},
                        {"id":"c","session_id":"s1","state":"done","active":false},
                        "junk"]}""",
        ).asJsonObject
        assertEquals(listOf("a"), ChatJob.listFrom(result, "s1").map { it.id })
        assertTrue(ChatJob.listFrom(null, "s1").isEmpty())
    }

    @Test
    fun jobChangesUpsertAndRemove() {
        var jobs = emptyList<ChatJob>()
        jobs = applyJobChange(jobs, job("a", status = "one"), "s1")
        jobs = applyJobChange(jobs, job("b", status = "two"), "s1")
        jobs = applyJobChange(jobs, job("other", session = "s2"), "s1")
        assertEquals(listOf("a", "b"), jobs.map { it.id })
        jobs = applyJobChange(jobs, job("a", status = "one again"), "s1")
        assertEquals(listOf("b", "a"), jobs.map { it.id })
        assertEquals("one again", jobs.last().status)
        jobs = applyJobChange(jobs, job("b", state = "done", active = false), "s1")
        assertEquals(listOf("a"), jobs.map { it.id })
    }

    @Test
    fun snapshotKeepsChangesThatArrivedDuringTheFetch() {
        // The list was read before "a" finished and "c" started.
        val snapshot = listOf(job("a", status = "old"), job("b", status = "b"))
        val changes = listOf(job("a", state = "done", active = false), job("c", status = "new"))
        val merged = mergeJobSnapshot(snapshot, changes, "s1")
        assertEquals(listOf("b", "c"), merged.map { it.id })
        assertEquals(snapshot, mergeJobSnapshot(snapshot, emptyList(), "s1"))
    }

    // ------------------------------------------------------------ suggested replies

    @Test
    fun parsesAtMostFourNonBlankStrings() {
        val f = JsonParser.parseString(
            """{"suggested_replies":["Yes"," ",3,"No","Later",{"x":1},"Maybe","Too many"]}""",
        ).asJsonObject
        assertEquals(listOf("Yes", "No", "Later", "Maybe"), parseSuggestedReplies(f))
        assertTrue(parseSuggestedReplies(JsonParser.parseString("""{"suggested_replies":"Yes"}""").asJsonObject).isEmpty())
        assertTrue(parseSuggestedReplies(JsonParser.parseString("{}").asJsonObject).isEmpty())
    }

    /** One message row as the ViewModel folds it. */
    private data class Msg(
        val id: String,
        val role: String,
        val replies: List<String> = emptyList(),
        val aside: Boolean = false,
        val standalone: Boolean = false,
    )

    private fun fold(rows: List<Msg>): SuggestionSlot = rows.fold(SuggestionSlot.NONE) { slot, m ->
        suggestionsAfterMessage(slot, m.role, m.aside, m.standalone, m.id, m.replies)
    }

    @Test
    fun talkerMessageWithRepliesShowsThem() {
        val slot = fold(listOf(Msg("u1", "user"), Msg("a1", "assistant", listOf("Yes", "No"))))
        assertEquals("a1", slot.messageId)
        assertEquals(listOf("Yes", "No"), slot.replies)
        assertFalse(slot.isEmpty)
    }

    @Test
    fun userMessageAfterClearsThemOnReload() {
        val slot = fold(listOf(Msg("a1", "assistant", listOf("Yes")), Msg("u2", "user")))
        assertTrue(slot.isEmpty)
    }

    @Test
    fun onlyTheLastMessagesChipsSurviveAReload() {
        val slot = fold(
            listOf(
                Msg("a1", "assistant", listOf("Old")),
                Msg("u1", "user"),
                Msg("a2", "assistant", listOf("New one", "New two")),
            ),
        )
        assertEquals("a2", slot.messageId)
        assertEquals(listOf("New one", "New two"), slot.replies)
    }

    @Test
    fun newerAssistantReplyWithoutChipsClearsThem() {
        val slot = fold(listOf(Msg("a1", "assistant", listOf("Yes")), Msg("a2", "assistant")))
        assertTrue(slot.isEmpty)
    }

    @Test
    fun asidesAndStandaloneMessagesKeepThem() {
        val slot = fold(
            listOf(
                Msg("a1", "assistant", listOf("Yes")),
                Msg("x1", "assistant", aside = true),
                Msg("t1", "teammate", standalone = true),
                Msg("r1", "assistant", standalone = true),
            ),
        )
        assertEquals("a1", slot.messageId)
        assertEquals(listOf("Yes"), slot.replies)
    }

    @Test
    fun repliesAreCappedAtFour() {
        val slot = fold(listOf(Msg("a1", "assistant", listOf("1", "2", "3", "4", "5"))))
        assertEquals(4, slot.replies.size)
    }

    // ------------------------------------------------------------ simple projection

    @Test
    fun simpleHidesToolRowsReasoningDiffsAndAsides() {
        val items = listOf(
            ChatItem.Message("u", "user", "hi"),
            ChatItem.Thinking("t", "hmm", startedAtMs = 0),
            ChatItem.ToolCall("c", "search", null),
            ChatItem.Message("x", "assistant", "note to self", aside = true),
            ChatItem.Diff("d", "a.txt", "+x"),
            ChatItem.Message("a", "assistant", "Done", via = "send_message"),
            ChatItem.Approval("p", "ap1", "Send it?", "medium"),
            ChatItem.Error("e", "boom"),
            ChatItem.Message("m", "teammate", "fyi"),
        )
        assertEquals(listOf("u", "a", "p", "e", "m"), projectChat(items, detailed = false).map { it.id })
        // Detailed shows everything; switching back and forth never drops rows.
        assertEquals(items, projectChat(items, detailed = true))
        assertEquals(items.size, projectChat(projectChat(items, true), true).size)
    }
    // ------------------------------------------------------------ ask_user question cards

    private fun questionJson(
        id: String = "q-1", session: String = "s1", question: String = "Red or blue?",
        options: String = "[\"Red\",\"Blue\"]", job: String? = "j1", at: Long = 10,
    ) = JsonParser.parseString(
        """{"question_id":"$id","session_id":"$session","question":"$question","options":$options,""" +
            (if (job != null) """"job_id":"$job","title":"Pick a colour",""" else "") +
            """"created_at":$at}"""
    ).asJsonObject

    @Test
    fun questionParsesAWorkersCard() {
        val q = ChatQuestion.from(questionJson())!!
        assertEquals("q-1", q.id)
        assertEquals("s1", q.sessionId)
        assertEquals("Red or blue?", q.question)
        assertEquals(listOf("Red", "Blue"), q.options)
        assertEquals("j1", q.jobId)
        assertEquals("Pick a colour", q.title)
        assertEquals(10L, q.createdAt)
    }

    @Test
    fun aTalkersQuestionHasNoJob() {
        val q = ChatQuestion.from(questionJson(job = null))!!
        assertEquals("", q.jobId)
        assertEquals("", q.title)
    }

    @Test
    fun questionWithoutIdOrTextIsDropped() {
        assertNull(ChatQuestion.from(null))
        assertNull(ChatQuestion.from(JsonParser.parseString("""{"question":"?"}""").asJsonObject))
        assertNull(ChatQuestion.from(JsonParser.parseString("""{"question_id":"q"}""").asJsonObject))
        assertNull(ChatQuestion.from(JsonParser.parseString("""{"question_id":"q","question":" "}""").asJsonObject))
    }

    @Test
    fun questionOptionsAreCappedAndBlanksDropped() {
        val q = ChatQuestion.from(questionJson(options = "[\"a\",\"\",\"b\",\"c\",\"d\",\"e\"]"))!!
        assertEquals(listOf("a", "b", "c", "d"), q.options)
        assertEquals(emptyList<String>(), ChatQuestion.from(questionJson(options = "[]"))!!.options)
    }

    @Test
    fun questionListKeepsThisChatOldestFirst() {
        val result = JsonParser.parseString(
            """{"questions":[
                {"question_id":"b","session_id":"s1","question":"Second","created_at":20},
                {"question_id":"x","session_id":"other","question":"Elsewhere","created_at":5},
                {"question_id":"a","session_id":"s1","question":"First","created_at":10}]}"""
        ).asJsonObject
        assertEquals(listOf("a", "b"), ChatQuestion.listFrom(result, "s1").map { it.id })
        assertEquals(emptyList<ChatQuestion>(), ChatQuestion.listFrom(null, "s1"))
    }

    @Test
    fun askedQuestionJoinsThisChatOnly() {
        val mine = ChatQuestion.from(questionJson(id = "q1"))!!
        val other = ChatQuestion.from(questionJson(id = "q2", session = "s2"))!!
        assertEquals(listOf("q1"), questionsAfterAsked(emptyList(), mine, "s1").map { it.id })
        assertEquals(emptyList<ChatQuestion>(), questionsAfterAsked(emptyList(), other, "s1"))
    }

    @Test
    fun aRepeatedQuestionReplacesItsCardInPlace() {
        val first = ChatQuestion.from(questionJson(id = "q1", question = "Old?"))!!
        val again = ChatQuestion.from(questionJson(id = "q1", question = "New?"))!!
        val open = questionsAfterAsked(listOf(first), again, "s1")
        assertEquals(1, open.size)
        assertEquals("New?", open[0].question)
    }

    @Test
    fun resolvedQuestionLeavesOthersOpen() {
        val a = ChatQuestion.from(questionJson(id = "a", at = 1))!!
        val b = ChatQuestion.from(questionJson(id = "b", at = 2))!!
        assertEquals(listOf("b"), questionsAfterResolved(listOf(a, b), "a").map { it.id })
        assertEquals(listOf("a", "b"), questionsAfterResolved(listOf(a, b), "missing").map { it.id })
    }

    @Test
    fun snapshotKeepsPushesThatArrivedInFlight() {
        val old = ChatQuestion.from(questionJson(id = "old", at = 1))!!
        val closed = ChatQuestion.from(questionJson(id = "closed", at = 2))!!
        val fresh = ChatQuestion.from(questionJson(id = "fresh", at = 3))!!
        // The snapshot still lists "closed", which was resolved after it was taken; "fresh" was pushed after.
        val merged = mergeQuestionSnapshot(listOf(old, closed), asked = listOf(fresh), resolvedIds = setOf("closed"))
        assertEquals(listOf("old", "fresh"), merged.map { it.id })
        // A question both in the snapshot and pushed shows once, with the pushed version.
        val newer = ChatQuestion.from(questionJson(id = "old", question = "Newer?", at = 1))!!
        val again = mergeQuestionSnapshot(listOf(old), asked = listOf(newer), resolvedIds = emptySet())
        assertEquals(listOf("Newer?"), again.map { it.question })
    }

    // ------------------------------------------------------------ E46 source line

    @Test
    fun proactiveSourceNamesWhereAMessageCameFrom() {
        fun label(json: String) = proactiveSourceLabel(JsonParser.parseString(json).asJsonObject)
        assertEquals("", label("""{"text":"hi"}"""))
        assertEquals("Morning brief", label("""{"briefing":{"kind":"morning"}}"""))
        assertEquals("Brief", label("""{"briefing":{"kind":"recap"}}"""))
        assertEquals("Email · Dana Lee",
            label("""{"proactive":{"items":[{"source":"gmail","sender":"\"Dana Lee\" <dana@example.com>"}]}}"""))
        assertEquals("Calendar", label("""{"proactive":{"items":[{"source":"calendar","sender":"x"}]}}"""))
        assertEquals("GitHub and 2 more",
            label("""{"proactive":{"items":[{"source":"github"},{"source":"gmail"},{"source":"job"}]}}"""))
        assertEquals("Heads-up", label("""{"proactive":{"items":[{"source":"other"}]}}"""))
        assertEquals("", label("""{"proactive":{"items":[]}}"""))
    }

    // ------------------------------------------------------------ CLI coding jobs

    @Test
    fun codingJobsCarryTheirAgentAndTheLineKnows() {
        val coding = ChatJob.from(JsonParser.parseString(
            """{"id":"c1","session_id":"s1","state":"needs_input","question":"Allow?","agent":"claude_code"}""",
        ).asJsonObject)!!
        assertTrue(coding.isCoding)
        assertEquals("claude_code", coding.agent)
        val plain = job("p1")
        assertFalse(plain.isCoding)
        val line = statusLine(listOf(plain, coding), busy = false, turnLabel = "", since = 0)
        assertEquals("c1", line.focusJobId)
        assertTrue(line.focusIsCoding)
        assertFalse(statusLine(listOf(plain), busy = false, turnLabel = "", since = 0).focusIsCoding)
    }

    // ------------------------------------------------------------ Detailed job cards

    @Test
    fun workerForSaysWhoseWorkerItIsInItsOwnLabel() {
        // The card shows the title (which may elide) and this label (which never does).
        assertEquals("Worker for Ada", workerFor("Ada"))
        assertEquals("Worker for Ada", workerFor("  Ada "))
        assertEquals("", workerFor(" "))
    }

    @Test
    fun jobPhraseIsPlainWordsSharedWithTheStatusLine() {
        assertEquals("Needs you · Which branch?", jobPhrase(job("a", state = "needs_input", question = "Which branch?")))
        assertEquals("Needs you", jobPhrase(job("a", state = "needs_input")))
        assertEquals("Reading README.md", jobPhrase(job("a", status = "Reading README.md")))
        assertEquals("Waiting to start", jobPhrase(job("a", state = "queued")))
        assertEquals("Working", jobPhrase(job("a")))
        // The status line falls back to the title; the card (with the title above) does not.
        assertEquals("Book a trip", statusLineText(listOf(job("a", title = "Book a trip")), ""))
        assertEquals("Needs you · Pick", statusLineText(listOf(job("x", state = "needs_input", title = "Pick")), ""))
        assertEquals("Waiting to start", statusLineText(listOf(job("q", state = "queued")), ""))
    }

    @Test
    fun jobsForCardsListsActiveJobsWaitingOnesFirst() {
        val cards = jobsForCards(listOf(
            job("run", title = "Run"),
            job("old", state = "done", active = false),
            job("ask", state = "needs_input", title = "Ask"),
        ))
        assertEquals(listOf("ask", "run"), cards.cards.map { it.id })
        assertEquals(0, cards.more)
        assertEquals("", cards.moreText)
    }

    @Test
    fun jobsForCardsCapsAtThreeSoTheChatKeepsItsRoom() {
        val jobs = (1..5).map { job("j$it", title = "Job $it") } + job("ask", state = "needs_input")
        val cards = jobsForCards(jobs)
        assertEquals(3, cards.cards.size)
        assertEquals("ask", cards.cards.first().id)          // waiting on you is never hidden
        assertEquals(3, cards.more)
        assertEquals("+3 more", cards.moreText)
    }

    @Test
    fun stopFailureIsPlainWordsAndAnEndedJobIsNoFailure() {
        assertNull(stopFailedText("not_found"))              // it already ended: that is what Stop wanted
        assertEquals("Couldn\u2019t stop it. Check the connection and try again.", stopFailedText("timeout"))
        assertEquals("Couldn\u2019t stop it. Check the connection and try again.", stopFailedText(null))
    }

    // ------------------------------------------------------------ helpers (Simple mode)

    private fun helper(id: String, parent: String = "s1", state: String = "running", title: String = "", updated: Long = 0) =
        ChatHelper(id = id, parentId = parent, state = state, title = title, updated = updated)

    @Test
    fun runningHelpersAreThisChatsRunningChildrenThatAreNotJobWorkers() {
        val sessions = listOf(
            helper("kid", title = "Find flights"),
            helper("starting", state = "starting"),
            helper("waiting", state = "waiting_action"),
            helper("done", state = "idle"),
            helper("other", parent = "s2"),
            helper("worker"),
            helper("s1", parent = ""),
        )
        val jobs = listOf(ChatJob("j", "s1", workerSessionId = "worker"))
        assertEquals(listOf("kid", "starting", "waiting"), runningHelpers(sessions, "s1", jobs).map { it.id })
        assertEquals(emptyList<ChatHelper>(), runningHelpers(sessions, "", jobs))
    }

    @Test
    fun workerSessionIdIsParsed() {
        val o = JsonParser.parseString("""{"id":"j","session_id":"s1","worker_session_id":"w1","state":"running"}""").asJsonObject
        assertEquals("w1", ChatJob.from(o)!!.workerSessionId)
    }

    @Test
    fun statusLineCountsRunningHelpersWhenNoJobRuns() {
        val one = statusLine(emptyList(), busy = false, turnLabel = "", since = 0,
            helpers = listOf(helper("kid", title = "Find flights")))
        assertTrue(one.shown)
        assertEquals("1 helper working · Find flights", one.text)
        assertNull(one.focusJobId)
        assertEquals(0L, one.startedMs)
        val two = statusLine(emptyList(), busy = true, turnLabel = "Reading mail", since = 9,
            helpers = listOf(helper("a", title = "Old", updated = 1), helper("b", title = "New", updated = 2)))
        assertEquals("2 helpers working · Reading mail", two.text)
        val untitled = statusLine(emptyList(), busy = false, turnLabel = "stale", since = 0, helpers = listOf(helper("a")))
        assertEquals("1 helper working", untitled.text)
        val newest = statusLine(emptyList(), busy = false, turnLabel = "", since = 0,
            helpers = listOf(helper("a", title = "Old", updated = 1), helper("b", title = "New", updated = 2)))
        assertEquals("2 helpers working · New", newest.text)
        // A job still leads the line.
        val withJob = statusLine(listOf(job("j", status = "Running tests")), busy = false, turnLabel = "", since = 0,
            helpers = listOf(helper("kid", title = "Find flights")))
        assertEquals("Running tests", withJob.text)
    }

    // ------------------------------------------------------------ worker cards

    @Test
    fun workerCardsSayWhichJobTheyAreFor() {
        assertEquals("For Pick a colour", forJobLabel("Pick a colour"))
        assertEquals("For Post the update", forJobLabel("  Post the update "))
        assertNull(forJobLabel(""))
        assertNull(forJobLabel("   "))
    }
}
