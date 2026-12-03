package com.cindro.app.protocol

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ActionRecordTest {
    @Test
    fun signedApprovalCanBeQueuedWithoutHavingCompleted() {
        val row = ActionRecord.parseEvent(json("""
            {"event":"action.updated","data":{
              "action_id":"a1","approval_id":"approval-1","status":"queued",
              "continuation":"wait","approval_required":true,"can_cancel":true,
              "target":"Work archive","changes":{"text":"Create a managed workspace"}
            }}
        """))!!
        assertEquals("Approved · queued for execution", row.stateLabel)
        assertEquals("approval-1", row.approvalId)
        assertEquals("Create a managed workspace", row.changes)
        assertTrue(row.canCancel)
        assertNull(row.result)
    }

    @Test
    fun distinctOutcomesHaveAccurateLabels() {
        val actions = ActionRecord.parseSnapshot(json("""
            {"actions":[
              {"action_id":"a1","status":"completed","result_summary":"Reminder scheduled",
               "result":{"scheduled_at":1796145120000},"can_cancel":false},
              {"action_id":"a2","status":"uncertain","error":{"message":"Confirmation is unavailable."}},
              {"action_id":"a3","status":"denied"},
              {"action_id":"a4","status":"expired"}
            ]}
        """))
        assertEquals(listOf("Completed", "Execution outcome uncertain", "Denied", "Expired"),
            actions.map { it.stateLabel })
        assertEquals("Reminder scheduled", actions[0].resultSummary)
        assertFalse(actions[0].canCancel)
        assertEquals("Confirmation is unavailable.", actions[1].error)
        assertTrue(actions[1].problem)
    }

    @Test
    fun malformedOptionalFieldsDoNotCrashTheSocketListener() {
        val row = ActionRecord.parse(json("""
            {"action_id":"a1","status":"awaiting_approval","continuation":"silent",
             "created_at":"not a timestamp","expires_at":{},"can_cancel":1,"changes":[]}
        """))!!
        assertEquals("Waiting for your approval", row.stateLabel)
        assertNull(row.createdAt)
        assertNull(row.expiresAt)
        assertFalse(row.canCancel)
        assertEquals("", row.changes)
        assertNull(ActionRecord.parse(json("""{"status":"completed","action_id":{}}""")))
    }

    @Test
    fun reviewedUnknownActionDoesNotClaimSuccessOrContinuation() {
        val row = ActionRecord.parse(json("""{"action_id":"a1","status":"reviewed_uncertain","continuation":"wait"}"""))!!
        assertEquals("Reviewed · outcome remains unknown", row.stateLabel)
        assertEquals("Reviewed · no automatic continuation", row.continuationLabel)
        assertTrue(row.problem)
    }

    private fun json(text: String) = JsonParser.parseString(text).asJsonObject
}
