#pragma once

// JobStore: the records behind the talker/worker split (docs/TALKER_WORKER.md).
//
//  - jobs:         one row per job the talker started; the worker session writes
//                  its status line, latest output and result here.
//  - job_steps:    every tool call the worker made (redacted args, truncated output).
//  - job_inbox:    messages from the talker to a running worker.
//  - chat_events:  the single per-chat event queue the talker drains: user
//                  messages, job results/questions, timers, device changes.
//  - shared_notes: short notes every agent reads at session start.
//
// Lives in the shared jarvis.db on its own connection (WAL), like KanbanStore.

#include <QJsonObject>
#include <QSqlDatabase>
#include <QString>
#include <QVector>
#include <optional>

namespace jarvis {

struct JobRow {
    QString id;               // "job_" + hex
    QString chatSessionId;    // the talker session that owns the job
    QString workerSessionId;  // the worker session, once started
    QString title;
    QString instructions;
    QString state;            // queued | running | needs_input | done | failed | cancelled
    QString statusLine;       // latest "what I'm doing" phrase
    qint64 statusAt = 0;
    QString latestOutput;     // truncated output of the last finished step
    QString result;           // worker's final answer
    QString error;
    QString question;         // open ask_user question while needs_input
    QJsonObject questionOptions; // {"options": [..]} for that question
    QString deviceHint;
    qint64 created = 0;
    qint64 started = 0;
    qint64 ended = 0;
    int stepCount = 0;
    qint64 waitingSince = 0;  // when the open needs_input wait began (0 = not waiting)
    qint64 waitedMs = 0;      // needs_input time already finished
    // CLI coding worker (docs/CODING_WORKERS.md): empty agent = an in-daemon worker.
    QString agent;            // claude_code | codex | cursor
    QString deviceId;         // the laptop's device-provider id
    QString externalSession;  // the CLI session id on that laptop
    QString mode;             // plan | ask | edit | full
    QString repo;
    QString worktree;

    bool isCli() const { return !agent.isEmpty(); }
    QString origin = QStringLiteral("user"); // user | schedule | event | standing_order (E46)
    QString originRef;        // e.g. the standing order id

    bool active() const;      // queued | running | needs_input
    // Running time since `started`, excluding every needs_input wait (the
    // job budget counts only time the worker could actually work).
    qint64 runningMs(qint64 nowMs) const;
    QJsonObject toJson() const;
};

struct JobStep {
    QString jobId;
    int seq = 0;
    QString callId;
    QString tool;
    QString status;           // the status phrase shown for this step
    QJsonObject args;         // redacted
    QString output;           // truncated
    int ok = -1;              // -1 running, 0 failed, 1 ok
    qint64 started = 0;
    qint64 ended = 0;

    QJsonObject toJson() const;
};

struct JobInboxItem {
    QString jobId;
    int seq = 0;
    QString text;
    qint64 created = 0;
    qint64 deliveredAt = 0;   // 0 = not yet seen by the worker
};

struct ChatEvent {
    qint64 id = 0;
    QString chatSessionId;
    QString kind;             // user_message | job_result | job_needs_input | timer | device_change
    QJsonObject payload;
    qint64 created = 0;
    qint64 consumedAt = 0;

    QJsonObject toJson() const;
};

struct SharedNote {
    QString id;               // "note_" + hex
    QString title;
    QString body;
    qint64 updated = 0;
    QString updatedBy;

    QJsonObject toJson() const;
};

class JobStore {
public:
    // Caps on what one row may hold; larger values are truncated with a marker.
    static constexpr int kMaxOutputChars = 4096;
    static constexpr int kMaxArgsChars = 4096;
    static constexpr int kMaxStatusChars = 120;
    // Total size of all shared notes together (about 4k tokens).
    static constexpr int kMaxNotesChars = 16000;

    JobStore() = default;
    ~JobStore();
    JobStore(const JobStore &) = delete;
    JobStore &operator=(const JobStore &) = delete;

    bool open(const QString &dbPath = QString(),
              const QString &connectionName = QStringLiteral("jarvis_jobs"));
    bool isOpen() const;
    void close();
    QString lastError() const { return m_lastError; }

    // --- jobs ----------------------------------------------------------------
    QString createJob(const QString &chatSessionId, const QString &title,
                      const QString &instructions, const QString &deviceHint = QString(),
                      const QString &origin = QStringLiteral("user"), const QString &originRef = QString());
    // E46: jobs Cindro started on its own.
    static bool isAutoOrigin(const QString &origin);
    int activeAutoJobs();
    int autoJobsSince(qint64 sinceMs);
    std::optional<JobRow> job(const QString &id);
    std::optional<JobRow> jobForWorker(const QString &workerSessionId);
    QVector<JobRow> jobsForChat(const QString &chatSessionId, bool activeOnly = false, int limit = 50);
    QVector<JobRow> activeJobs();
    bool markStarted(const QString &id, const QString &workerSessionId);
    // A CLI coding worker: which laptop, which agent, which CLI session.
    bool setCliWorker(const QString &id, const QString &agent, const QString &deviceId,
                      const QString &mode, const QString &repo);
    bool setCliSession(const QString &id, const QString &externalSession,
                       const QString &worktree, const QString &repo = QString());
    std::optional<JobRow> jobForExternal(const QString &deviceId, const QString &externalSession);
    // Active CLI jobs on one laptop (to mark them when it goes offline).
    QVector<JobRow> activeCliJobs(const QString &deviceId = QString());
    bool setStatusLine(const QString &id, const QString &status);
    // needs_input with an open question; clearNeedsInput() returns the job to running.
    bool setNeedsInput(const QString &id, const QString &question, const QStringList &options);
    bool clearNeedsInput(const QString &id);
    // Terminal transitions. finish() is ignored for a job that already ended, so
    // a late worker result cannot overwrite a cancellation.
    bool finish(const QString &id, const QString &state, const QString &result,
                const QString &error = QString());

    // --- steps ---------------------------------------------------------------
    int addStep(const QString &jobId, const QString &callId, const QString &tool,
                const QString &status, const QJsonObject &args);
    bool finishStep(const QString &jobId, const QString &callId, bool ok, const QString &output);
    QVector<JobStep> steps(const QString &jobId, int lastN = 0);

    // --- inbox (talker -> worker) -------------------------------------------
    int addInbox(const QString &jobId, const QString &text);
    QVector<JobInboxItem> pendingInbox(const QString &jobId);
    bool markInboxDelivered(const QString &jobId, int uptoSeq);
    QVector<JobInboxItem> inbox(const QString &jobId);

    // --- chat event queue ----------------------------------------------------
    qint64 enqueueEvent(const QString &chatSessionId, const QString &kind,
                        const QJsonObject &payload = QJsonObject());
    // Unconsumed events for a chat, oldest first.
    QVector<ChatEvent> pendingEvents(const QString &chatSessionId, int limit = 50);
    bool markConsumed(const QVector<qint64> &ids);
    // Chats that have at least one unconsumed event (restart recovery).
    QStringList chatsWithPendingEvents();

    // --- shared notes --------------------------------------------------------
    QVector<SharedNote> notes();
    // Create (empty id) or update a note. Fails when the total would exceed
    // kMaxNotesChars. Returns the note id or "" on failure.
    QString putNote(const QString &id, const QString &title, const QString &body,
                    const QString &updatedBy);
    QString appendNote(const QString &title, const QString &text, const QString &updatedBy);
    bool removeNote(const QString &id);
    int notesSize();
    // All notes rendered as one block for a system prompt ("" when none).
    QString notesBlock();
    // Changes whenever any note changes; lets sessions re-inject stale notes.
    QString notesVersion();

    static QString truncate(const QString &s, int max);
    // A job title as every app may show it: control and format characters (C0/C1,
    // zero-width, bidi overrides/isolates, BOM, line/paragraph separators) removed,
    // whitespace collapsed. U+009C is Qt's alternative-string separator.
    static QString cleanTitle(const QString &s);

private:
    bool exec(const QString &sql);
    bool migrate();
    static QString genId(const char *prefix);
    JobRow rowFrom(class QSqlQuery &q);

    QSqlDatabase m_db;
    QString m_connectionName;
    QString m_lastError;
};

} // namespace jarvis
