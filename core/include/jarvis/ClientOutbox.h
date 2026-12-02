#pragma once

// ClientOutbox — the client half of E05.05 (server unreachable).
//
// While the server cannot be reached, a client keeps showing its cached view
// and HOLDS user actions on the device instead of dropping them. Each held
// request gets a request_id when it is first queued; after reconnecting the
// outbox is flushed in order with those SAME ids, so the server's E05.02
// idempotency runs each exactly once even if the flush itself is interrupted
// and repeated. A request leaves the outbox only when the server answered it
// (success, or a definite refusal).
//
// The outbox also tracks the last per-session seq the client has rendered, so a
// reconnect subscribes with since_seq and receives exactly the missed events.
//
// Persisted as one JSON file (atomic rename) so a crash or app restart while
// offline does not lose a typed message.

#include <QHash>
#include <QJsonObject>
#include <QString>
#include <QVector>

namespace jarvis {

struct OutboxItem {
    QString requestId;
    QString method;
    QJsonObject params; // already includes "request_id"
    qint64 queuedAt = 0;
};

class ClientOutbox {
public:
    // path empty => in-memory only.
    explicit ClientOutbox(QString path = QString());

    // Queue a request; params gains a fresh request_id unless it has one.
    // Returns the request_id.
    QString enqueue(const QString &method, QJsonObject params);
    // Tag params with a fresh request_id without queueing (online sends, so a
    // retry after a drop mid-flight is still deduplicated).
    static QString newRequestId();

    QVector<OutboxItem> items() const { return m_items; }
    int size() const { return int(m_items.size()); }
    bool contains(const QString &requestId) const;
    // The server answered (any definite answer): drop it.
    bool ack(const QString &requestId);
    void clear();

    // Seq cursor per session (highest seq rendered). -1 when unknown.
    void noteSeq(const QString &sessionId, int seq);
    int lastSeq(const QString &sessionId) const { return m_lastSeq.value(sessionId, -1); }
    void forgetSession(const QString &sessionId) { m_lastSeq.remove(sessionId); save(); }
    // since_seq object for session.subscribe, restricted to ids we have a cursor for.
    QJsonObject sinceSeqFor(const QStringList &sessionIds) const;

    bool load();
    bool save() const;

private:
    QString m_path;
    QVector<OutboxItem> m_items;
    QHash<QString, int> m_lastSeq;
};

} // namespace jarvis
