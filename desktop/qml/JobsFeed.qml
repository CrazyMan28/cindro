import QtQuick
import CindroSidebar

// Talker/worker jobs for the app shell (docs/TALKER_WORKER.md), held once by
// AppShell so every page reads the same lists:
//   active    — every active job (jobs.list without a session), kept live by
//               job.changed
//   finished  — jobs that ended (done / failed / cancelled) in the last ~2 h,
//               from job.changed since launch (jobs.list without a session
//               only returns active jobs)
// Plus the shared presentation helpers: state chip kind / label and the m:ss
// timer. --demo (offline) seeds sample jobs so the pages render.
Item {
    id: feed
    visible: false
    readonly property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected
    property var active: []
    property var finished: []
    property bool loaded: false
    // ticks once a second while anything shows a running timer
    property double now: Date.now()
    readonly property int keepMs: 2 * 3600 * 1000

    function refresh() {
        if (bridge.connected)
            bridge.jobsCall("jobs.list", { "_tag": "feed" })
    }

    // ---- helpers ---------------------------------------------------------------
    // kindOf / labelOf take a job (preferred) or a bare state string. A job
    // whose worker waits on an approval card (waiting_for_approval) says so.
    function waitingOf(job) {
        return !!job && typeof job === "object" && job.active !== false && !!job.waiting_for_approval
    }
    function waitingText(job) {
        var label = waitingOf(job) ? ("" + (job.waiting_for_approval.label || "")) : ""
        return label.length ? qsTr("Waiting for your OK: %1").arg(label) : qsTr("Waiting for your OK")
    }
    function kindOf(job) {
        var state = typeof job === "object" && job ? job.state : job
        return waitingOf(job) ? "warn"
             : state === "running" || state === "queued" ? "info"
             : state === "needs_input" ? "warn"
             : state === "done" ? "ok"
             : state === "failed" ? "bad" : "faint"
    }
    function labelOf(job) {
        var state = typeof job === "object" && job ? job.state : job
        // The same words as the chat's job cards and Android.
        return waitingOf(job) ? qsTr("Waiting for your OK")
             : state === "running" ? "Working" : state === "queued" ? "Waiting to start"
             : state === "needs_input" ? "Needs you" : state === "done" ? "Done"
             : state === "failed" ? "Failed" : state === "cancelled" ? "Cancelled" : (state || "")
    }
    function mss(ms) {
        var s = Math.max(0, Math.floor(ms / 1000))
        var m = Math.floor(s / 60)
        s = s % 60
        return m + ":" + (s < 10 ? "0" : "") + s
    }
    // running time: since `started` (or `created` while queued) until `ended`
    function elapsed(job) {
        var from = job.started || job.created || 0
        if (!from) return ""
        var to = job.ended > 0 ? job.ended : feed.now
        return mss(to - from)
    }
    function ago(ms) {
        var m = Math.round((feed.now - ms) / 60000)
        if (m < 1) return "just now"
        if (m < 60) return m + " min ago"
        var h = Math.floor(m / 60)
        return h + " h " + (m % 60) + " min ago"
    }
    function forSession(sid) {
        return active.filter(function (j) { return j.session_id === sid })
            .concat(finished.filter(function (j) { return j.session_id === sid }))
    }
    function prune() {
        var cut = Date.now() - keepMs
        var kept = finished.filter(function (j) { return (j.ended || j.status_at || 0) >= cut })
        if (kept.length !== finished.length) finished = kept
    }
    function upsert(job) {
        if (!job || !job.id) return
        var rest = active.filter(function (j) { return j.id !== job.id })
        if (job.active) {
            active = rest.concat([job])
            return
        }
        if (rest.length !== active.length) active = rest
        if (["done", "failed", "cancelled"].indexOf(job.state) < 0) return
        finished = [job].concat(finished.filter(function (j) { return j.id !== job.id })).slice(0, 40)
    }

    Component.onCompleted: {
        if (demo) {
            var t = Date.now()
            active = [
                { id: "demo-j1", session_id: "demo-exec", title: "Fix the CI failure on #212", state: "running", active: true,
                  status: "Running the test suite again", started: t - 154000, created: t - 160000 },
                { id: "demo-j2", session_id: "demo-exec", title: "Draft the spring invoices", state: "needs_input", active: true,
                  status: "Waiting: send to all six customers?", question: "Send to all six customers?", started: t - 412000, created: t - 420000 },
                { id: "demo-j3", session_id: "demo-forge", title: "Check voidcraft's disk", state: "queued", active: true,
                  status: "Queued", created: t - 20000 },
                { id: "demo-j7", session_id: "demo-exec", title: "List the files on the PC", state: "running", active: true,
                  status: "Running a command on the PC", started: t - 64000, created: t - 66000, device_hint: "Windows PC",
                  waiting_for_approval: { action_id: "demo-act", approval_id: "demo-appr", label: "Run Get-ChildItem in PowerShell on Windows PC" } },
                // CLI coding jobs on the laptop (docs/CODING_WORKERS.md)
                { id: "demo-cc1", session_id: "demo-exec", title: "Fix the flaky checkout test", state: "running", active: true,
                  status: "Bash: npm test", started: t - 300000, created: t - 305000,
                  agent: "claude_code", agent_label: "Claude Code", device_id: "d1", device_name: "Victus laptop", device_online: true,
                  external_session: "cs_7f3a", mode: "edit", repo: "family-shop", worktree: "cindro/flaky-checkout",
                  tail: ["$ npm test", "✓ cart totals (38 ms)", "✓ applies the coupon (41 ms)"] },
                { id: "demo-cc2", session_id: "demo-exec", title: "Bump the Android target SDK", state: "needs_input", active: true,
                  status: "Waiting for an OK", question: "Allow?", options: ["Allow", "Deny"], started: t - 120000, created: t - 125000,
                  agent: "codex", agent_label: "Codex", device_id: "d1", device_name: "Victus laptop", device_online: true,
                  external_session: "cs_91c2", mode: "ask", repo: "cindro", worktree: "cindro/target-sdk",
                  tail: ["$ ./gradlew assembleDebug", "BUILD SUCCESSFUL in 41s"],
                  permission: { summary: "run git push origin cindro/target-sdk", tool: "shell" } }]
            finished = [
                { id: "demo-j4", session_id: "demo-exec", title: "Summarised the overnight PR reviews", state: "done", active: false,
                  status: "", started: t - 26 * 60000, ended: t - 23 * 60000 },
                { id: "demo-j5", session_id: "demo-exec", title: "Restart the backup timer", state: "failed", active: false,
                  status: "", error: "The service is masked.", started: t - 58 * 60000, ended: t - 57 * 60000 },
                { id: "demo-j6", session_id: "demo-forge", title: "Rebase the docs branch", state: "cancelled", active: false,
                  status: "", started: t - 95 * 60000, ended: t - 92 * 60000 }]
            loaded = true
        }
        refresh()
    }
    Timer {
        interval: 1000
        repeat: true
        running: feed.active.length > 0
        onTriggered: feed.now = Date.now()
    }
    Timer {
        interval: 60000
        repeat: true
        running: true
        onTriggered: { feed.now = Date.now(); if (!feed.demo) feed.prune() }
    }
    Connections {
        target: bridge
        function onConnectedChanged() { if (bridge.connected) feed.refresh() }
        function onJobsResult(method, result, error) {
            if (method !== "jobs.list" || !result || result._tag !== "feed") return
            feed.loaded = true
            if (error) return
            feed.active = (result.jobs || []).filter(function (j) { return j.active })
        }
        function onJobChanged(job) { feed.upsert(job) }
    }
}
