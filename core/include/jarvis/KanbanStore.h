#pragma once

// KanbanStore — durable multi-agent work queue (jarvis#76 item 7).
//
// A claimable backlog that SURVIVES daemon restarts, unlike the fire-and-wait
// subagent dispatch: work items are enqueued (by the user, the model via the
// queue_* MCP tools, or the phone), a dispatcher loop in the daemon claims the
// highest-priority pending item when a worker slot is free, runs it as a
// session, and heartbeats while it runs. Items whose worker died (stale
// heartbeat) are RECLAIMED back to pending so a crash never loses work.
//
// Lives in the shared jarvis.db (own connection name, WAL) beside the other
// stores. States: pending -> running -> done | error | cancelled.

#include <QJsonObject>
#include <QJsonArray>
#include <QSqlDatabase>
#include <QString>
#include <QVector>
#include <optional>

namespace jarvis {

struct WorkItem {
    QString id;          // "work_" + hex
    QString title;
    QString prompt;      // the turn text the worker session runs
    QString status;      // pending | running | done | error | cancelled
    int priority = 0;    // higher first
    QString brain;       // optional brain/model/profile pin (else defaults)
    QString model;
    QString profile;
    QString sessionId;   // worker session once started
    QString parentItemId; // optional decomposition link
    QString result;      // worker's summary once finished
    qint64 heartbeatAt = 0; // unix ms of the last liveness proof while running
    qint64 created = 0;
    qint64 updated = 0;
    qint64 started = 0;
    qint64 ended = 0;
    QString tags;        // space-separated labels

    // --- E06.02 TaskStore fields (migration step 2) -------------------------
    // type: user (the user asked for it) | agent (a bot decided to do it) |
    //       side_effect (an external action: send, buy, deploy) — E06.09
    QString type = QStringLiteral("agent");
    QJsonObject spec;          // typed task spec (needs, placement, os, criteria, ...)
    QString deviceAffinity;    // "" / server | laptop | phone | device:<id>
    QString leaseOwner;        // who holds the lease (dispatcher instance)
    qint64 leaseUntil = 0;     // unix ms; past it the work is reclaimable
    int attempt = 0;           // claims so far
    QJsonObject checkpoint;    // last progress the worker recorded
    QString idempotencyKey;    // unique when set: enqueue twice => one task
    qint64 deadline = 0;
    QJsonObject budget;
    QString objectiveId;
    QString worktree;
    QString threadId;          // brain thread the worker ran on (resume target)
    QString location;          // where it runs: server_desktop | laptop | ... (E06.11 label)
    QJsonObject route;         // TaskRouter result that chose the location
    QString ownerAgent;        // the permanent bot that owns it (worker parent)
    qint64 contextRevision = 0; // durable user-authored task-context version
    QStringList deps;          // task ids that must be done first (filled by get())

    QJsonObject toJson() const;
};

// E06.02: what create() takes. Defaults reproduce a legacy queue.add item.
struct TaskSpec {
    QString title;
    QString prompt;
    QString type = QStringLiteral("agent");
    int priority = 0;
    QString brain, model, profile, tags, parentItemId;
    QJsonObject spec;
    QString deviceAffinity;
    QString idempotencyKey;
    qint64 deadline = 0;
    QJsonObject budget;
    QString objectiveId;
    QString ownerAgent;
    QStringList deps;
};

struct TaskEvent {
    qint64 ts = 0;
    QString actor;
    QString action;
    QString detail;
    QJsonObject toJson() const;
};

class KanbanStore {
public:
    KanbanStore() = default;
    ~KanbanStore();

    KanbanStore(const KanbanStore &) = delete;
    KanbanStore &operator=(const KanbanStore &) = delete;

    // Default path: the shared ~/.local/share/jarvis/jarvis.db.
    bool open(const QString &dbPath = QString(),
              const QString &connectionName = QStringLiteral("jarvis-kanban"));
    bool isOpen() const;
    void close();
    QString lastError() const { return m_lastError; }

    // Enqueue a new pending item; returns its id (empty on error).
    QString enqueue(const QString &title, const QString &prompt, int priority = 0,
                    const QString &brain = QString(), const QString &model = QString(),
                    const QString &profile = QString(), const QString &tags = QString(),
                    const QString &parentItemId = QString());

    // Claim the next pending item (highest priority, then oldest): atomically
    // flips it to running with a fresh heartbeat. nullopt when the backlog is
    // empty.
    std::optional<WorkItem> claimNext(const QString &sessionId = QString());

    std::optional<WorkItem> get(const QString &id);
    // Exact, owner-scoped lookup; two results are enough to detect ambiguity.
    std::optional<QVector<WorkItem>> matchingOwnedTasks(const QString &ownerAgent, const QString &nameOrId);
    // status filter empty = all; newest first.
    QVector<WorkItem> list(const QString &status = QString(), int limit = 200);
    // A bounded, text-free snapshot of one bot's task states for conversation.
    QJsonArray companionTaskStates(const QString &ownerAgent, int limit = 12);
    std::optional<bool> hasOpenTaskForOwner(const QString &ownerAgent);
    int pendingCount();

    bool updateStatus(const QString &id, const QString &status,
                      const QString &sessionId = QString(),
                      const QString &result = QString());
    bool finishStopping(const QString &id, const QString &expectedStatus);
    bool markInterruptedStops();
    // Preserve the outcome of dispatched work when its provider is lost.
    bool markInterruptedExecutions(qint64 expiredBefore = 0);
    bool reconcileInterrupted(const QString &id, const QString &expectedStatus, const QString &actor);
    bool setPriority(const QString &id, int priority);
    // Refresh the heartbeat of a running item (worker liveness).
    bool heartbeat(const QString &id);
    // Cancel a pending/running item (running workers are stopped by the daemon).
    bool cancel(const QString &id);
    bool remove(const QString &id); // done/error/cancelled housekeeping

    // Reclaim running items whose heartbeat is older than staleMs back to
    // pending (worker died / daemon restarted mid-run). Returns count.
    int reclaimStale(qint64 staleMs);
    // Release a single claimed item back to pending, CLEARING session_id
    // (unlike updateStatus(), which leaves session_id untouched when passed
    // empty). Use this to un-claim a work item whose session is being torn
    // down, so it never points at a deleted session.
    bool releaseClaim(const QString &id);

    // --- E06.02 TaskStore API ------------------------------------------------
    // Idempotent create: a second create with the same idempotencyKey returns the
    // FIRST task's id (*existed=true) instead of a duplicate. Deps must exist.
    QString create(const TaskSpec &spec, bool *existed = nullptr);
    // Atomically creates already-running, session-bound proactive work. It is
    // never visible as a pending item to the ordinary queue dispatcher.
    QString createRunningInvestigation(const TaskSpec &spec, const QString &sessionId, bool *existed = nullptr);
    // Completes only the still-running matching execution; an unconfirmed
    // result cannot be silently retried or reported as completed.
    bool finishRunningInvestigation(const QString &id, const QString &sessionId, const QString &result, bool confirmed);
    // Claim the next READY task: pending, not held, every dep done, affinity in
    // `affinities` ("" always matches). Takes a lease and bumps attempt. A task
    // reclaimed after a crash keeps session_id/thread_id/checkpoint, so the
    // caller resumes it in the same session (E06.03).
    std::optional<WorkItem> claimReady(const QString &leaseOwner, qint64 leaseMs,
                                       const QStringList &affinities = {QString()});
    bool renewLease(const QString &id, qint64 leaseMs);
    // Running tasks whose lease expired go back to pending WITHOUT clearing the
    // session/thread/checkpoint. Returns the ids reclaimed.
    QStringList reclaimExpiredLeases(qint64 nowMs = 0);
    bool setCheckpoint(const QString &id, const QJsonObject &checkpoint);
    // Compare-and-swap revision and its audit entry in one transaction.
    bool appendContextRevision(const QString &id, qint64 expectedRevision,
                               const QString &text, const QString &actor, const QString &proof = {});
    bool stageRunningRevision(const QString &id, qint64 expectedRevision, const QString &sessionId,
                              const QString &threadId, const QString &turnId, const QString &text, const QString &actor,
                              const QString &proof = {}, bool queuedBoundary = false);
    bool acknowledgeRunningRevision(const QString &id, qint64 revision, const QString &sessionId,
                                    const QString &threadId, const QString &turnId);
    bool markRevisionDeliveryUnconfirmed(const QString &id, qint64 revision, const QString &sessionId,
                                         const QString &threadId, const QString &turnId);
    // Caller must first validate and durably persist the new signed intent and
    // settle all work under the old authority; this is only the final CAS.
    bool applyRunningRevision(const QString &id, qint64 revision, const QString &sessionId,
                              const QString &threadId, const QString &turnId, const QString &signedIntentId);
    bool recoverRevisionDeliveries();
    std::optional<QJsonObject> revisionDelivery(const QString &id, qint64 revision);
    std::optional<bool> hasRevisionHold(const QString &sessionId);
    bool markRevisionExecutionUnconfirmed(const QString &id, const QString &sessionId);
    std::optional<QVector<QJsonObject>> contextRevisions(const QString &id);
    bool setThread(const QString &id, const QString &threadId);
    bool setSession(const QString &id, const QString &sessionId);
    bool setLocation(const QString &id, const QString &location, const QJsonObject &route);
    bool setWorktree(const QString &id, const QString &worktree);
    // Router said "wait for the laptop": the task leaves the ready set.
    bool queueUntilOnline(const QString &id, const QString &needs);
    // A device came online: waiting tasks are re-routed by the caller. Returns
    // every waiting task (status 'waiting').
    QVector<WorkItem> waiting();
    bool releaseWaiting(const QString &id); // waiting -> pending
    // Hold / resume / retry / reassign (E06.10 controls).
    bool hold(const QString &id);
    bool resume(const QString &id);
    bool retry(const QString &id);           // error|cancelled|blocked -> pending, fresh session
    bool reassign(const QString &id, const QString &deviceAffinity);
    QStringList depsOf(const QString &id);
    bool addDep(const QString &id, const QString &depId, QString *err = nullptr);
    // Audit trail per task.
    void logEvent(const QString &id, const QString &actor, const QString &action,
                  const QString &detail = QString());
    QVector<TaskEvent> events(const QString &id, int limit = 200);
    std::optional<WorkItem> findByIdempotencyKey(const QString &key);
    std::optional<WorkItem> findBySession(const QString &sessionId);
    // nullopt means the stop state could not be checked; callers must fail closed.
    std::optional<bool> hasUnconfirmedStop(const QString &sessionId);

private:
    bool exec(const QString &sql);
    bool migrate();
    static QString genId();
    bool depsSatisfied(const QString &id);
    bool wouldCycle(const QString &id, const QString &depId);

    QSqlDatabase m_db;
    QString m_connectionName;
    QString m_lastError;
};

// E06.02: the durable task fabric IS the evolved work queue (same table,
// versioned migrations); queue.* RPCs remain as aliases of task.*.
using TaskStore = KanbanStore;

} // namespace jarvis
