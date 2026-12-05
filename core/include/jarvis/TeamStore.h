#pragma once

// TeamStore (E13) — bot identities, standing sessions, durable agent inboxes,
// agent links (messaging ACL), priority holds, and the daemon's held
// turns/subagent wakes. One SQLite file (team.db). See docs/redesign/TEAM_DESIGN.md.
//
//   bots              id (stable), slug alias, kind executive|specialist|worker,
//                     parent, identity {name, body, colour, personality},
//                     memory_scope, workspace_root, profile_ref, trust_domain,
//                     stage observe|supervised|trusted, archived
//   session_bots      session -> bot + role standing|worker|chat
//   agent_messages    durable inbox: queued -> delivered -> acked, dedupe_key UNIQUE
//   agent_links       who may message whom (besides parent/child/executive)
//   priority_holds    requester holds priority on a target scope until a time
//   held              daemon in-memory queues that must survive a restart

#include <QJsonArray>
#include <QJsonObject>
#include <QSqlDatabase>
#include <QString>
#include <QStringList>
#include <QVector>
#include <optional>

namespace jarvis {

struct BotRow {
    QString id;
    QString slug;          // AGENT.md alias (system prompt), may be empty
    QString kind = QStringLiteral("specialist"); // executive | specialist | worker
    QString parentId;      // workers (and specialists: the executive)
    QString name;
    QString body = QStringLiteral("blob");       // face spec body (blob star flower drop circle cloud clover)
    QString colour = QStringLiteral("#9AA0A6");
    QString personality;
    QString memoryScope;   // bot:<id>
    QString workspaceRoot;
    QString profileRef;    // E14 model profile
    QString trustDomain = QStringLiteral("personal");
    QString stage = QStringLiteral("inherit"); // inherit | observe | supervised | trusted (legacy)
    QString stageSource = QStringLiteral("global"); // global | user | legacy (unknown provenance)
    bool archived = false;
    qint64 created = 0;
    qint64 updated = 0;
    QString voiceId;      // empty inherits the server voice

    QJsonObject toJson() const;
    static BotRow fromJson(const QJsonObject &o);
};

struct InboxMessage {
    qint64 id = 0;
    QString toAgent;
    QString toSession;
    QString from;          // bot id | "user" | "system"
    QString thread;
    QString kind = QStringLiteral("msg");
    QString body;
    QString dedupeKey;
    QString state = QStringLiteral("queued"); // queued | dispatching | delivered | acked | held
    qint64 created = 0;
    qint64 deliveredAt = 0;
    qint64 ackedAt = 0;
    QString taskId;
    QString wake = QStringLiteral("normal"); // quiet | normal | urgent
    int deliveryAttempts = 0;
    QJsonObject toJson() const;
};

struct PriorityHold {
    qint64 id = 0;
    QString requester;
    QString target;   // bot id
    QString scope;    // free-form scope, e.g. "repo:cindro" or "*"
    qint64 until = 0;
    QString reason;
    QJsonObject toJson() const;
};

class TeamStore {
public:
    TeamStore() = default;
    ~TeamStore();
    TeamStore(const TeamStore &) = delete;
    TeamStore &operator=(const TeamStore &) = delete;

    bool open(const QString &dbPath = QString(), const QString &connectionName = QStringLiteral("jarvis-team"));
    bool isOpen() const;
    void close();
    QString lastError() const { return m_lastError; }

    static QString newBotId();

    // ---- bots ---------------------------------------------------------------------
    // The one executive ("exec"). Created on first call.
    BotRow ensureExecutive();
    bool upsertBot(const BotRow &b);
    std::optional<BotRow> bot(const QString &idOrSlug);
    QVector<BotRow> bots(bool includeArchived = false, bool includeWorkers = true);
    bool setArchived(const QString &id, bool archived);
    int activeWorkers(const QString &parentId);
    std::optional<int> activeWorkersChecked(const QString &parentId);

    // Per-standing-bot communication settings. A patch changes only the
    // supplied keys; invalid values or unknown bots are rejected.
    QJsonObject companionPreferences(const QString &botId);
    std::optional<QJsonObject> companionPreferencesChecked(const QString &botId);
    bool setCompanionPreferences(const QString &botId, const QJsonObject &patch);
    QString companionCommunicationGuidance(const QString &botId);

    // ---- sessions -----------------------------------------------------------------------
    bool bindSession(const QString &sessionId, const QString &botId, const QString &role);
    QString botForSession(const QString &sessionId);
    QString roleForSession(const QString &sessionId);
    QString standingSession(const QString &botId);
    QStringList legacyStandingSessions(const QString &botId);
    QStringList sessionsForBot(const QString &botId);

    // ---- inbox -----------------------------------------------------------------------
    // Returns the new id, or 0 (and *duplicate = true when dedupe_key was seen).
    qint64 send(const InboxMessage &m, bool *duplicate = nullptr);
    std::optional<InboxMessage> message(qint64 id);
    std::optional<InboxMessage> messageWithKey(const QString &key);
    QVector<InboxMessage> messages(const QString &toAgent, const QString &state = QString(), int limit = 200);
    QVector<InboxMessage> messagesForSession(const QString &sessionId, const QString &state);
    QVector<InboxMessage> queued(int limit = 500, qint64 afterId = 0);
    QVector<InboxMessage> thread(const QString &thread);
    bool threadBetween(const QString &thread, const QString &a, const QString &b);
    int messageCountSince(const QString &sender, qint64 since);
    int threadMessageCount(const QString &thread);
    QJsonArray threads(const QString &agent);
    // queued -> delivered, atomically: false if someone else already did.
    bool markDelivered(qint64 id);
    bool ack(qint64 id, const QString &byAgent);
    bool claimDelivery(qint64 id, const QString &botId);
    QString finishDelivery(qint64 id, const QString &botId, bool succeeded);
    void holdDelivery(qint64 id);
    bool recoverDeliveries();

    // ---- links (messaging ACL) -------------------------------------------------------
    bool link(const QString &a, const QString &b);
    bool unlink(const QString &a, const QString &b);
    bool linked(const QString &a, const QString &b);
    QJsonArray links();

    // ---- priority --------------------------------------------------------------------
    qint64 hold(const PriorityHold &h);
    bool release(qint64 id);
    QVector<PriorityHold> holds(const QString &target = QString(), qint64 nowMs = 0);

    // ---- held daemon queues --------------------------------------------------------
    bool putHeld(const QString &kind, const QString &key, const QJsonObject &value);
    bool dropHeld(const QString &kind, const QString &key);
    // Atomically retire every queued user turn without discarding its evidence.
    bool quarantinePendingTurns();
    std::optional<QVector<QPair<qint64, QString>>> unreportedStoppedTurns();
    bool markStoppedTurnReported(qint64 id);
    std::optional<bool> heldExists(const QString &kind, const QString &key);
    bool heldEquals(const QString &kind, const QString &key, const QJsonObject &expected);
    bool readHeldRaw(const QString &kind, const QString &key, QString *value, bool *found);
    bool dropHeldIfRawEquals(const QString &kind, const QString &key, const QString &expected);
    bool dropHeldIfEquals(const QString &kind, const QString &key, const QJsonObject &expected);
    QVector<QPair<QString, QJsonObject>> held(const QString &kind);

private:
    bool migrate();
    QSqlDatabase m_db;
    QString m_connectionName;
    QString m_lastError;
};

} // namespace jarvis
