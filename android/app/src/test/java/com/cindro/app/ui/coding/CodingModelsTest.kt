package com.cindro.app.ui.coding

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CodingModelsTest {

    private fun obj(json: String): JsonObject = JsonParser.parseString(json).asJsonObject

    private val fullJob = """
        {"id":"j1","session_id":"s1","title":"Fix the checkout test","state":"needs_input",
         "status":"Bash: npm test","active":true,"created":100,"started":200,
         "agent":"claude_code","agent_label":"Claude Code","device_id":"d1","device_name":"Victus",
         "device_online":true,"external_session":"cs_42","mode":"edit",
         "repo":"/home/me/src/family-shop/","worktree":"cindro/j1",
         "tail":["$ npm test","1 failing","> fix it","extra"],
         "permission":{"summary":"run npm install","tool":"Bash"},
         "question":"Allow Bash?","options":["Allow","Deny"]}
    """.trimIndent()

    // ------------------------------------------------------------ job parsing

    @Test
    fun parsesEveryContractField() {
        val j = CodingJob.from(obj(fullJob))!!
        assertEquals("j1", j.id)
        assertEquals("s1", j.sessionId)
        assertEquals("claude_code", j.agent)
        assertEquals("Claude Code", j.agentLabel)
        assertEquals("Victus", j.deviceName)
        assertTrue(j.deviceOnline)
        assertEquals("cs_42", j.externalSession)
        assertEquals("edit", j.mode)
        assertEquals("cindro/j1", j.worktree)
        // at most 3 tail lines, the latest ones
        assertEquals(listOf("1 failing", "> fix it", "extra"), j.tail)
        assertEquals(CodingPermission("run npm install", "Bash"), j.permission)
        assertEquals("Claude Code wants to: run npm install", j.permissionText)
        assertEquals("cs_42 · family-shop · Victus", j.subtitle)
        assertTrue(j.needsInput)
        assertTrue(j.active)
    }

    @Test
    fun plainTalkerJobsAndJunkAreNotCodingJobs() {
        assertNull(CodingJob.from(obj("""{"id":"j1","state":"running"}""")))
        assertNull(CodingJob.from(obj("""{"id":"j1","agent":""}""")))
        assertNull(CodingJob.from(obj("""{"agent":"codex"}""")))
        assertNull(CodingJob.from(null))
    }

    @Test
    fun missingFieldsGetSafeDefaults() {
        val j = CodingJob.from(obj("""{"id":"j2","agent":"codex","tail":"not an array","permission":"x","device_online":null}"""))!!
        assertEquals("Codex", j.agentLabel)
        assertEquals("queued", j.state)
        assertTrue(j.active)
        assertTrue(j.deviceOnline)
        assertTrue(j.tail.isEmpty())
        assertNull(j.permission)
        assertEquals("your laptop", j.laptop)
        assertEquals("", j.subtitle)
        assertEquals("Codex", j.displayTitle)
    }

    @Test
    fun permissionOnlyCountsWhileWaiting() {
        val j = CodingJob.from(obj("""{"id":"j","agent":"cursor","state":"running","permission":{"summary":"edit a file"}}"""))!!
        assertNull(j.permission)
        assertNull(j.permissionText)
        val w = CodingJob.from(obj("""{"id":"j","agent":"cursor","state":"needs_input","permission":{"tool":"Edit"}}"""))!!
        assertEquals("Cursor wants to: Edit", w.permissionText)
    }

    @Test
    fun agentLabelsAndRepoNames() {
        assertEquals("Claude Code", agentLabelFor("claude_code"))
        assertEquals("Codex", agentLabelFor("codex"))
        assertEquals("Cursor", agentLabelFor("cursor"))
        assertEquals("Aider", agentLabelFor("aider"))
        assertEquals("family-shop", repoName("/home/me/family-shop/"))
        assertEquals("shop", repoName("C:\\src\\shop"))
        assertEquals("", repoName(""))
    }

    @Test
    fun listKeepsOnlyCliJobsActiveFirst() {
        val r = obj("""{"jobs":[
            {"id":"a","agent":"codex","state":"done","active":false,"created":5},
            {"id":"b","state":"running","created":9},
            {"id":"c","agent":"claude_code","state":"running","created":1},
            {"id":"d","agent":"cursor","state":"running","created":3}]}""")
        assertEquals(listOf("d", "c", "a"), CodingJob.listFrom(r).map { it.id })
        assertTrue(CodingJob.listFrom(obj("{}")).isEmpty())
        assertNotNull(CodingJob.fromGet(obj("""{"job":{"id":"x","agent":"codex"}}""")))
    }

    @Test
    fun jobChangesReplaceRowsAndIgnoreOtherChats() {
        val a = CodingJob(id = "a", sessionId = "s1", agent = "codex", created = 1)
        val b = CodingJob(id = "b", sessionId = "s1", agent = "codex", created = 2)
        var jobs = listOf(b, a)
        jobs = applyCodingJobChange(jobs, a.copy(state = "done", active = false), "s1")
        assertEquals(listOf("b", "a"), jobs.map { it.id })
        assertFalse(jobs.last().active)
        val other = CodingJob(id = "z", sessionId = "s2", agent = "codex")
        assertEquals(jobs, applyCodingJobChange(jobs, other, "s1"))
        val finished = (1..6).map { CodingJob(id = "f$it", agent = "codex", active = false, state = "done", created = it.toLong()) }
        assertEquals(listOf("b", "f6", "f5", "f4"), visibleCodingJobs(finished + b).map { it.id })
    }

    @Test
    fun chipFollowsLaptopAndState() {
        val base = CodingJob(id = "a", agent = "codex", state = "running")
        assertEquals(CodingChip("live", CodingTone.Ok), codingChip(base))
        assertEquals(CodingChip("laptop off", CodingTone.Warn), codingChip(base.copy(deviceOnline = false)))
        assertEquals(CodingChip("needs you", CodingTone.Warn), codingChip(base.copy(state = "needs_input")))
        assertEquals("done", codingChip(base.copy(state = "done", active = false)).text)
        assertEquals(CodingChip("failed", CodingTone.Bad), codingChip(base.copy(state = "failed", active = false)))
        assertEquals("stopped", codingChip(base.copy(state = "cancelled", active = false)).text)
        assertEquals(1, runningCount(listOf(base, base.copy(id = "b", active = false))))
    }

    // ------------------------------------------------------------ terminal

    private val steps = listOf(
        obj("""{"seq":2,"tool":"Bash","status":"Bash: npm test","args":{"command":"npm test"},"output":"1 failing","ok":false}"""),
        obj("""{"seq":1,"tool":"message","status":"","output":"I'll run the tests first."}"""),
        obj("""{"seq":3,"tool":"user","output":"try again"}"""),
        obj("""{"seq":4,"tool":"message","output":"   "}"""),
    )

    @Test
    fun simpleShowsProseAndStatusLinesInOrder() {
        val lines = terminalLines(null, steps, detailed = false)
        assertEquals(listOf(TermKind.Prose, TermKind.Tool, TermKind.You), lines.map { it.kind })
        assertEquals("I'll run the tests first.", lines[0].text)
        assertEquals("Bash: npm test", lines[1].text)
        assertEquals("", lines[1].args)
        assertEquals("", lines[1].output)
        assertEquals(false, lines[1].ok)
        assertEquals("> try again", lines[2].text)
    }

    @Test
    fun detailedAddsArgsAndOutput() {
        val tool = terminalLines(null, steps, detailed = true)[1]
        assertEquals("""{"command":"npm test"}""", tool.args)
        assertEquals("1 failing", tool.output)
    }

    @Test
    fun tailStandsInAndEndingIsAppended() {
        val job = CodingJob(id = "a", agent = "codex", tail = listOf("$ ls", "> hi"), state = "failed", active = false, error = "boom\nmore")
        val lines = terminalLines(job, emptyList(), detailed = false)
        assertEquals(listOf("$ ls", "> hi", "■ Failed · boom"), lines.map { it.text })
        assertEquals(TermKind.You, lines[1].kind)
        assertEquals(TermKind.Stop, lines[2].kind)
        val done = terminalLines(job.copy(state = "done", error = "", result = "All green"), steps, false)
        assertEquals("✓ Done · All green", done.last().text)
    }

    // ------------------------------------------------------------ coding.agents

    @Test
    fun parsesCodingAgentsTolerantly() {
        val r = obj("""{"devices":[
            {"device_id":"d1","name":"Victus","online":true,"agents":[
                {"agent":"claude_code","label":"Claude Code","installed":true,"version":"2.1.0","signed_in":true},
                {"agent":"codex","installed":true,"signed_in":false},
                {"agent":"cursor","installed":false},
                {"label":"no id"}]},
            {"device_id":"d2"},
            {"online":true}]}""")
        val devices = parseCodingAgents(r)
        assertEquals(2, devices.size)
        val v = devices[0]
        assertEquals("Victus", v.name)
        assertTrue(v.online)
        assertEquals(3, v.agents.size)
        assertEquals("Installed · 2.1.0 · Signed in", v.agents[0].summary)
        assertEquals("Codex", v.agents[1].label)
        assertEquals("Installed · Not signed in", v.agents[1].summary)
        assertEquals("Not installed", v.agents[2].summary)
        assertEquals("d2", devices[1].name)
        assertFalse(devices[1].online)
        assertTrue(devices[1].agents.isEmpty())
        assertTrue(parseCodingAgents(null).isEmpty())
        assertTrue(parseCodingAgents(obj("""{"devices":{}}""")).isEmpty())
    }

    @Test
    fun installEventText() {
        val i = CodingInstall.from(obj("""{"device_id":"d1","agent":"codex","state":"failed","message":"npm missing"}"""))!!
        assertEquals("Install failed · npm missing", i.text)
        assertEquals("Installing…", CodingInstall("d", "codex", "running").text)
        assertNull(CodingInstall.from(obj("""{"device_id":"d1"}""")))
    }
    // ------------------------------------------------------------ Install / Sign in on the phone

    private val laptop = CodingDevice("d1", "Victus", online = true, agents = emptyList())
    private val missing = CodingAgentInfo("codex", "Codex", installed = false, version = "", signedIn = false)
    private val signedOut = missing.copy(installed = true)
    private val ready = signedOut.copy(signedIn = true)

    @Test
    fun parsesSharedAndTheInstallAction() {
        val r = obj("""{"devices":[{"device_id":"d1","name":"Victus","online":true,"shared":false,"agents":[]},
            {"device_id":"d2","online":true,"agents":[]}]}""")
        val devices = parseCodingAgents(r)
        assertEquals(false, devices[0].shared)
        // An older Core doesn't say: don't hide the buttons on a guess.
        assertNull(devices[1].shared)
        val i = CodingInstall.from(obj("""{"device_id":"d1","agent":"codex","state":"running","action":"login","approval_id":"ask-1"}"""))!!
        assertEquals("login", i.action)
        assertEquals("ask-1", i.approvalId)
        assertEquals("install", CodingInstall.from(obj("""{"agent":"codex","state":"running"}"""))!!.action)
    }

    @Test
    fun anOnlineSharedLaptopOffersInstallThenSignIn() {
        val a = codingRowState(laptop, missing, null)
        assertTrue(a.canInstall)
        assertFalse(a.canSignIn)
        assertEquals("Not installed", a.line)
        val b = codingRowState(laptop, signedOut, null)
        assertFalse(b.canInstall)
        assertTrue(b.canSignIn)
        val c = codingRowState(laptop, ready, null)
        assertFalse(c.canInstall || c.canSignIn)
        assertEquals("Installed · Signed in", c.line)
    }

    @Test
    fun offlineOrUnsharedLaptopsOfferNoButtons() {
        assertFalse(codingRowState(laptop.copy(online = false), missing, null).canInstall)
        val unshared = codingRowState(laptop.copy(shared = false), missing, null)
        assertFalse(unshared.canInstall || unshared.canSignIn)
        assertTrue(codingRowState(laptop.copy(shared = true), signedOut, null).canSignIn)
    }

    @Test
    fun aRunningInstallShowsProgressAndItsApproval() {
        val s = codingRowState(laptop, missing, CodingInstall("d1", "codex", "running", "Waiting for your OK.", approvalId = "ask-7"))
        assertTrue(s.busy)
        assertFalse(s.canInstall)
        assertEquals("Waiting for your OK.", s.line)
        assertEquals("ask-7", s.approvalId)
        assertEquals("Opening sign-in…", codingRowState(laptop, signedOut, CodingInstall("d1", "codex", "running", action = "login")).line)
        assertEquals("Installing…", codingRowState(laptop, missing, CodingInstall("d1", "codex", "running")).line)
    }

    @Test
    fun aFailureIsPlainWithTryAgainAndTheRawTextBehindDetails() {
        val f = codingRowState(laptop, missing, CodingInstall("d1", "codex", "failed", "npm ERR! code EACCES /usr/lib"))
        assertTrue(f.failed)
        assertEquals("Couldn't install Codex on Victus. Try again.", f.line)
        assertEquals("install", f.retry)
        assertEquals("npm ERR! code EACCES /usr/lib", f.details)
        assertFalse(f.line.contains("npm"))
        val g = codingRowState(laptop, signedOut, CodingInstall("d1", "codex", "failed", "boom", action = "login"))
        assertEquals("Couldn't open Codex's sign-in on Victus. Try again.", g.line)
        assertEquals("login", g.retry)
    }

    @Test
    fun finishSigningInClearsOnceSignedIn() {
        val done = CodingInstall("d1", "codex", "done", action = "login")
        assertEquals("Finish signing in on Victus.", codingRowState(laptop, signedOut, done).line)
        assertEquals("Installed · Signed in", codingRowState(laptop, ready, done).line)
    }

    @Test
    fun noRowSendsTheUserToTheLaptopsSettings() {
        val rows = listOf(missing, signedOut, ready).flatMap { a ->
            listOf(null, CodingInstall("d1", a.agent, "failed", "x"), CodingInstall("d1", a.agent, "done", action = "login"))
                .flatMap { i -> listOf(laptop, laptop.copy(online = false), laptop.copy(shared = false)).map { codingRowState(it, a, i).line } }
        } + listOf(codingDeviceNote(laptop.copy(shared = false)), codingDeviceNote(laptop.copy(online = false)))
        rows.forEach { assertFalse(it, it.contains("Settings") || it.contains("terminal")) }
        assertEquals("Bots can't code on Victus yet. Open Cindro on Victus and choose which bots may.",
            codingDeviceNote(laptop.copy(shared = false)))
        assertEquals("Offline. Turn Victus on and open Cindro there.", codingDeviceNote(laptop.copy(online = false)))
        assertEquals("", codingDeviceNote(laptop))
    }
    @Test
    fun aLaterRunningPushKeepsTheApprovalItWaitsOn() {
        val waiting = CodingInstall("d1", "codex", "running", "Waiting for your OK.", approvalId = "ask-1")
        val kept = mergeCodingInstall(waiting, CodingInstall("d1", "codex", "running", "Installing…"))
        assertEquals("ask-1", kept.approvalId)
        assertEquals("Installing…", kept.message)
        // A finished install starts clean, and a new approval replaces the old one.
        assertEquals("", mergeCodingInstall(waiting, CodingInstall("d1", "codex", "done")).approvalId)
        assertEquals("ask-2", mergeCodingInstall(waiting, waiting.copy(approvalId = "ask-2")).approvalId)
        assertEquals("login", mergeCodingInstall(null, CodingInstall("d1", "codex", "running", action = "login")).action)
    }
}
