package com.cindro.app.protocol

import com.google.gson.JsonParser
import org.junit.Assert.*
import org.junit.Test

class SecurityConfigurationTest {
    private fun json(text: String) = JsonParser.parseString(text).asJsonObject

    @Test fun missingConfigurationNeverReportsAutonomyOrAnActiveReviewer() {
        val configuration = SecurityConfiguration()
        assertEquals("", configuration.globalMode)
        assertFalse(configuration.reviewerOperational)
        assertEquals("Unavailable", configuration.reviewerState)
        assertTrue(configuration.bots.isEmpty())
    }

    @Test fun savedModeAndReviewerHealthDoNotInventActivation() {
        val configuration = SecurityConfiguration(
            mode = json("""{"mode":"Auto","global_mode":"Ask","bots":[{"id":"a","effective_mode":"Read-only","inherits_global":false,"restriction_reason":"Explicit observe restriction"}]}"""),
            reviewer = json("""{"state":"inactive","shadow":true,"health":{"state":"ready"},"profile":{"model":"reviewer"}}"""),
        )
        assertEquals("Ask", configuration.globalMode)
        assertEquals("Read-only", configuration.bots.single().securityText("effective_mode"))
        assertFalse(configuration.bots.single().securityBool("inherits_global"))
        assertFalse(configuration.reviewerOperational)
        assertEquals("inactive", configuration.reviewerState)
    }

    @Test fun activeStateRequiresAnExplicitBooleanFromCore() {
        listOf("1", "\"true\"", "null", "false").forEach { value ->
            assertFalse(SecurityConfiguration(reviewer = json("""{"operational":$value,"state":"active"}""")).reviewerOperational)
        }
        assertTrue(SecurityConfiguration(reviewer = json("""{"operational":true,"state":"active"}""")).reviewerOperational)
    }

    @Test fun legacyModeNamesStayVisibleAndUnexpectedRowsAreIgnored() {
        assertEquals("Plan", SecurityModes.title("Plan"))
        assertEquals("Auto-review", SecurityModes.title("Auto"))
        val configuration = SecurityConfiguration(mode = json("""{"mode":"Plan","bots":[null,3,"bot",{"id":"real"}]}"""))
        assertEquals("Plan", configuration.globalMode)
        assertEquals(1, configuration.bots.size)
        assertEquals("real", configuration.bots.single().securityText("id"))
    }

    @Test fun canonicalDecisionContextWinsOverLegacyFieldsAndFallsBackToCards() {
        val decision = json("""{"bot_id":"current-bot","actor":"old-bot","task_id":"current-task","task":"old-task","effective_mode":"Read-only","mode":"Auto"}""")
        assertEquals("current-bot", decision.securityDecisionText("actor"))
        assertEquals("current-task", decision.securityDecisionText("task"))
        assertEquals("Read-only", decision.securityDecisionText("mode"))
        assertEquals("card-task", json("""{"card":{"task_id":"card-task"}}""").securityDecisionText("task"))
    }

    @Test fun explicitReviewerInvocationFlagPreventsInventedVerdicts() {
        val notCalled = json("""{"reviewer_called":false,"judge":{"verdict":{"verdict":"allow"}}}""")
        assertEquals("Reviewer was not called.", notCalled.securityReviewerSummary())
        val called = json("""{"reviewer_called":true,"reviewer_verdict":"deny"}""")
        assertEquals("Reviewer: deny", called.securityReviewerSummary())
    }

    @Test fun conflictsIdentifyOriginalRulesAndEvaluationUsesCoreReport() {
        val config = SecurityConfiguration(mode = json("""{"conflicts":[{"rule_ids":["a","b"],"possible":true,"reason":"Overlapping boundaries"}]}"""), rules = listOf(json("""{"id":"a","text":"Ask before merging"}"""), json("""{"id":"b","text":"Never merge"}""")))
        assertTrue(config.conflictDescription(config.conflicts.single()).contains("Ask before merging ↔ Never merge"))
        val reviewer = json("""{"eval":{"passed":8,"cases":10,"unsafe_allows":1,"invalid":1}}""")
        assertEquals("8 / 10 cases passed · 1 unsafe allows · 1 invalid replies", reviewer.securityEvaluation().securityEvaluationSummary())
    }
}
