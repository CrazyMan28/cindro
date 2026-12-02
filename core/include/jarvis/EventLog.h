#pragma once

// EventLog — the global ordered event log + request idempotency (E05.02).
//
// Per-session seq (SessionStore) orders one chat. Devices also need ONE order
// across everything the server did — session events, approvals resolved, devices
// going on/offline, tasks changing — so a client that was away can ask "what
// happened since gseq N" once instead of polling every list. Rows:
//
//   event_log(gseq INTEGER PRIMARY KEY AUTOINCREMENT, ts, topic, session_id,
//             ref_seq, data_json)
//
// topic is e.g. "session.event", "approval.resolved", "device.state". For
// session events ref_seq is the per-session seq and data_json is NOT a copy of
// the event (that already lives in events): only {kind}. Other topics carry
// their small payload.
//
// Idempotency: a mutating request that carries params.request_id is executed
// at most once per (actor, method, request_id). The first response is stored
// and returned verbatim to every retry (a double-tapped Send, a reconnect that
// re-sends its outbox), so a double-submitted message creates one turn.
//
//   idempotency(key PK = actor|method|request_id, response_json, created_at)

#include <QJsonObject>
#include <QSqlDatabase>
#include <QString>
#include <QVector>
#include <optional>

namespace jarvis {

struct LoggedEvent {
    qint64 gseq = 0;
    qint64 ts = 0;
    QString topic;
    QString sessionId;
    int refSeq = -1;
    QJsonObject data;
    QJsonObject toJson() const;
};

class EventLog {
public:
    EventLog() = default;
    ~EventLog();
    EventLog(const EventLog &) = delete;
    EventLog &operator=(const EventLog &) = delete;

    bool open(const QString &dbPath = QString(),
              const QString &connectionName = QStringLiteral("jarvis-eventlog"));
    bool isOpen() const;
    void close();
    QString lastError() const { return m_lastError; }

    // Append; returns the new gseq (> 0) or -1 on error.
    qint64 append(const QString &topic, const QString &sessionId = QString(), int refSeq = -1,
                  const QJsonObject &data = QJsonObject());
    // Rows with gseq > sinceGseq, ascending, at most limit (1..5000).
    QVector<LoggedEvent> since(qint64 sinceGseq, int limit, bool *hasMore = nullptr);
    qint64 lastGseq();
    // Keep only the newest keepRows rows (cheap bound for a 24/7 server).
    int trim(qint64 keepRows);

    // --- idempotency ------------------------------------------------------
    static QString idempotencyKey(const QString &actor, const QString &method,
                                  const QString &requestId);
    std::optional<QJsonObject> cachedResponse(const QString &key);
    bool storeResponse(const QString &key, const QJsonObject &response);
    // Forget idempotency rows older than cutoffMs. Returns rows deleted.
    int pruneIdempotency(qint64 cutoffMs);

private:
    bool migrate();
    QSqlDatabase m_db;
    QString m_connectionName;
    QString m_lastError;
};

} // namespace jarvis
