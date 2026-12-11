#pragma once

// E15 — the proactive executive's plumbing (one SQLite file, proactive.db):
//
//   EventBus            normalized events (GitHub, calendar, webhooks, sessions)
//                       with a UNIQUE dedupe key, per-consumer cursors and
//                       replay: reading from a cursor and acking is idempotent.
//   NotificationRouter  every push goes through here: urgency x mode x quiet
//                       hours, an aggregation window (low urgency -> digest),
//                       deliver_after, per-notification state so an offline
//                       phone gets what it missed on reconnect (notify.event).
//   BriefingBuilder     pure: collected inputs -> a briefing (sections + text);
//                       history is kept in the same db.
//   ProposalQueue       skill / memory proposals from unattended executive work
//                       wait for the user's review (no direct writes).

#include <QJsonArray>
#include <QJsonObject>
#include <QPair>
#include <QSqlDatabase>
#include <QString>
#include <QStringList>
#include <QVector>
#include <functional>
#include <optional>

namespace jarvis {

struct BusEvent {
    qint64 seq = 0;
    QString source;   // github | calendar | webhook | session | system
    QString kind;     // e.g. github.issue.assigned, calendar.event.changed
    QString key;      // dedupe key (UNIQUE)
    QString subject;  // short human line
    QJsonObject payload;
    qint64 ts = 0;
    QJsonObject toJson() const;
};

struct Notification {
    qint64 id = 0;
    QString agent;     // bot id ("exec", ...)
    QString kind;      // briefing | checkin | task_done | escalation | approval | event | digest
    QString urgency = QStringLiteral("normal"); // low | normal | high | critical
    QString dedupeKey;
    QString title;
    QString body;
    QJsonObject payload;
    QString state = QStringLiteral("queued"); // queued | sent | acked | digested | suppressed
    qint64 created = 0;
    qint64 deliverAfter = 0;
    qint64 sentAt = 0;
    QJsonObject toJson() const;
};

// When notifications may interrupt (settings + E17 personal modes).
struct DeliveryPolicy {
    int quietStartMin = -1;  // minutes after local midnight; -1 = no quiet hours
    int quietEndMin = -1;
    QString tz;              // IANA ("" = local)
    int digestEveryMin = 120; // low urgency is aggregated into one digest
    // E17: the active mode may hold more (returns the hold-until ms or 0).
    std::function<qint64(const Notification &, qint64 nowMs)> modeHold;
};

struct Proposal {
    qint64 id = 0;
    QString kind;     // memory | skill
    QString by;       // bot id
    QString session;
    QJsonObject payload;
    QString state = QStringLiteral("pending"); // pending | approved | rejected | superseded
    qint64 created = 0;
    QJsonObject toJson() const;
};

class ProactiveStore {
public:
    enum class WakeClaim { Claimed, AlreadyClaimed, Cooldown, BudgetExceeded, Unavailable };
    ~ProactiveStore();
    bool open(const QString &dbPath, const QString &conn = QStringLiteral("jarvis-proactive"));
    bool isOpen() const { return m_db.isValid() && m_db.isOpen(); }

    // ---- EventBus ----------------------------------------------------------------
    // Returns the new seq, or 0 when the key was already published (dedupe).
    qint64 publish(const BusEvent &e);
    QVector<BusEvent> since(qint64 afterSeq, int limit = 200, const QString &source = QString());
    QVector<BusEvent> read(const QString &consumer, int limit = 200);
    bool ack(const QString &consumer, qint64 seq); // monotonic; never moves backwards
    qint64 cursor(const QString &consumer);

    // Reserve a bus event once per bot, then claim it at most once after the
    // caller checks current preferences, grants and quiet hours. Claim budgets
    // count actual claims over the preceding 24 hours and survive restart.
    bool reserveInvestigation(const QString &botId, qint64 eventSeq, qint64 nowMs);
    WakeClaim claimInvestigation(const QString &botId, qint64 eventSeq, qint64 nowMs,
                                 int maxPerDay, qint64 cooldownMs);
    bool initializeInvestigationCursor(const QString &botId);
    QVector<qint64> pendingInvestigations(const QString &botId, int limit = 20);
    std::optional<BusEvent> event(qint64 eventSeq);
    bool dismissInvestigation(const QString &botId, qint64 eventSeq);
    bool abandonInvestigationClaim(const QString &botId, qint64 eventSeq);
    bool finishInvestigation(const QString &botId, qint64 eventSeq, bool completed);
    QVector<QPair<QString, qint64>> recoverInvestigations();
    QVector<QPair<QString, qint64>> unreportedInvestigations(int limit = 100);
    bool markInvestigationReported(const QString &botId, qint64 eventSeq);

    // ---- notifications ---------------------------------------------------------------
    // Routes a new notification: computes deliver_after from the policy; a dup
    // dedupe_key returns the existing id. Low urgency is queued for the digest.
    qint64 route(Notification n, const DeliveryPolicy &policy, qint64 nowMs);
    QVector<Notification> due(qint64 nowMs, int limit = 100); // queued, deliver_after <= now, not low
    // Reminders replay independently to each paired device, even if another
    // device already received and acknowledged the notification.
    QVector<Notification> unacked(int limit = 200, const QString &deviceId = {}, qint64 includeRemindersSince = 0);
    QVector<Notification> list(int limit = 100);
    bool markSent(qint64 id, qint64 nowMs);
    bool ackNotification(qint64 id, const QString &deviceId = {});
    // Folds pending low-urgency rows into ONE digest notification (returns it, id 0 if none).
    Notification buildDigest(qint64 nowMs);
    // E17.03: leaving a mode — every held (queued, not yet due) normal/low row
    // folds into ONE consolidated backlog notification.
    Notification foldBacklog(qint64 nowMs, const QString &modeLabel);
    static qint64 quietUntil(const DeliveryPolicy &p, qint64 nowMs); // 0 = not quiet now

    // ---- briefings ---------------------------------------------------------------
    qint64 saveBriefing(const QString &kind, const QJsonObject &briefing);
    QJsonArray briefings(int limit = 30);
    std::optional<QJsonObject> briefing(qint64 id);
    qint64 lastBriefingAt(const QString &kind);

    // ---- proposals -------------------------------------------------------------
    qint64 propose(const Proposal &p);
    QVector<Proposal> proposals(const QString &state = QStringLiteral("pending"));
    std::optional<Proposal> proposal(qint64 id);
    bool resolveProposal(qint64 id, const QString &state);
    bool retireSessionlessProposals(const QString &kind, const QJsonObject &payload);

private:
    QSqlDatabase m_db;
    QString m_conn;
};

// Pure: turns what the daemon collected into a briefing.
struct BriefingInputs {
    QString kind = QStringLiteral("morning"); // morning | recap | prep | checkin
    QString userName;
    qint64 nowMs = 0;
    QString tz;
    QJsonArray calendar;    // [{title, start, end, location}]
    QJsonArray ci;          // [{repo, title, conclusion, url}]
    QJsonArray outcomes;    // [{title, status, by}]  (since the last briefing)
    QJsonArray approvals;   // [{question, risk}]
    QJsonArray objectives;  // [{title, status, due}]
    QJsonArray capacity;    // [{provider, note}]
    QJsonArray issues;      // [{repo, title, url}] newly assigned
};

class BriefingBuilder {
public:
    static QJsonObject build(const BriefingInputs &in); // {kind, title, sections:[{title, items}], text}
};

} // namespace jarvis
