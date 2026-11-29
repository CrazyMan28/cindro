package com.cindro.app.ui.face

/**
 * Real agent signals → a face state, in the spec's `truthfulStates` order (first match
 * wins). A face never invents a state: every surface computes its state here from what
 * it actually knows, and a signal it doesn't have stays false.
 */
data class FaceSignals(
    val available: Boolean = true,
    val urgent: Boolean = false,
    val awaitingUser: Boolean = false,
    val paused: Boolean = false,
    val listening: Boolean = false,
    val speaking: Boolean = false,
    val toolRunning: Boolean = false,
    val modelTurn: Boolean = false,
    val verifiedRecently: Boolean = false,
    val newEventRecently: Boolean = false,
)

object FaceStates {
    const val IDLE = "idle"
    const val LISTENING = "listening"
    const val THINKING = "thinking"
    const val TALKING = "talking"
    const val WORKING = "working"
    const val HAPPY = "happy"
    const val SURPRISED = "surprised"
    const val BLOCKED = "blocked"
    const val ALERT = "alert"
    const val SLEEPING = "sleeping"
    const val OFFLINE = "offline"

    fun from(s: FaceSignals): String = when {
        !s.available -> OFFLINE
        s.urgent -> ALERT
        s.awaitingUser -> BLOCKED
        s.paused -> SLEEPING
        s.listening -> LISTENING
        s.speaking -> TALKING
        s.toolRunning -> WORKING
        s.modelTurn -> THINKING
        s.verifiedRecently -> HAPPY
        s.newEventRecently -> SURPRISED
        else -> IDLE
    }

    /** The only signal a connection-aware screen has: is the daemon reachable. */
    fun forConnection(connected: Boolean): String = from(FaceSignals(available = connected))

    /**
     * The state a notification's large icon snapshots, from the push kind alone (the
     * notification is posted the moment the event arrives):
     *  - approval_needed / auth → an approval waiting on the user → blocked
     *  - task_done → task just verified → happy
     *  - anything else (session_opened, file_offer, file_ready…) → a new event → surprised
     */
    fun forNotificationKind(kind: String): String = from(
        FaceSignals(
            awaitingUser = kind == "approval_needed" || kind == "auth",
            verifiedRecently = kind == "task_done",
            newEventRecently = true,
        ),
    )
}
