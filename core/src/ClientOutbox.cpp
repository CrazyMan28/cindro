#include "jarvis/ClientOutbox.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QSaveFile>
#include <QUuid>

namespace jarvis {

ClientOutbox::ClientOutbox(QString path) : m_path(std::move(path)) {}

QString ClientOutbox::newRequestId()
{
    return QStringLiteral("rq-") + QUuid::createUuid().toString(QUuid::WithoutBraces);
}

QString ClientOutbox::enqueue(const QString &method, QJsonObject params)
{
    QString rid = params.value(QStringLiteral("request_id")).toString();
    if (rid.isEmpty()) {
        rid = newRequestId();
        params.insert(QStringLiteral("request_id"), rid);
    }
    if (!contains(rid))
        m_items.push_back(OutboxItem{rid, method, params, QDateTime::currentMSecsSinceEpoch()});
    save();
    return rid;
}

bool ClientOutbox::contains(const QString &requestId) const
{
    for (const OutboxItem &it : m_items)
        if (it.requestId == requestId)
            return true;
    return false;
}

bool ClientOutbox::ack(const QString &requestId)
{
    for (int i = 0; i < m_items.size(); ++i) {
        if (m_items[i].requestId == requestId) {
            m_items.removeAt(i);
            save();
            return true;
        }
    }
    return false;
}

void ClientOutbox::clear()
{
    m_items.clear();
    save();
}

void ClientOutbox::noteSeq(const QString &sessionId, int seq)
{
    if (sessionId.isEmpty() || seq < 0)
        return;
    if (seq > m_lastSeq.value(sessionId, -1))
        m_lastSeq.insert(sessionId, seq); // persisted lazily with the next outbox change
}

QJsonObject ClientOutbox::sinceSeqFor(const QStringList &sessionIds) const
{
    QJsonObject o;
    for (const QString &sid : sessionIds)
        if (m_lastSeq.contains(sid))
            o.insert(sid, m_lastSeq.value(sid));
    return o;
}

bool ClientOutbox::load()
{
    if (m_path.isEmpty())
        return true;
    QFile f(m_path);
    if (!f.exists())
        return true;
    if (!f.open(QIODevice::ReadOnly))
        return false;
    const QJsonObject root = QJsonDocument::fromJson(f.readAll()).object();
    m_items.clear();
    for (const QJsonValue &v : root.value(QStringLiteral("items")).toArray()) {
        const QJsonObject o = v.toObject();
        OutboxItem it;
        it.requestId = o.value(QStringLiteral("request_id")).toString();
        it.method = o.value(QStringLiteral("method")).toString();
        it.params = o.value(QStringLiteral("params")).toObject();
        it.queuedAt = qint64(o.value(QStringLiteral("queued_at")).toDouble());
        if (!it.requestId.isEmpty() && !it.method.isEmpty())
            m_items.push_back(it);
    }
    const QJsonObject seqs = root.value(QStringLiteral("last_seq")).toObject();
    for (auto it = seqs.constBegin(); it != seqs.constEnd(); ++it)
        m_lastSeq.insert(it.key(), it.value().toInt(-1));
    return true;
}

bool ClientOutbox::save() const
{
    if (m_path.isEmpty())
        return true;
    QDir().mkpath(QFileInfo(m_path).absolutePath());
    QJsonArray arr;
    for (const OutboxItem &it : m_items) {
        QJsonObject o;
        o.insert(QStringLiteral("request_id"), it.requestId);
        o.insert(QStringLiteral("method"), it.method);
        o.insert(QStringLiteral("params"), it.params);
        o.insert(QStringLiteral("queued_at"), double(it.queuedAt));
        arr.append(o);
    }
    QJsonObject seqs;
    for (auto it = m_lastSeq.constBegin(); it != m_lastSeq.constEnd(); ++it)
        seqs.insert(it.key(), it.value());
    QJsonObject root;
    root.insert(QStringLiteral("items"), arr);
    root.insert(QStringLiteral("last_seq"), seqs);
    QSaveFile f(m_path);
    if (!f.open(QIODevice::WriteOnly))
        return false;
    f.write(QJsonDocument(root).toJson(QJsonDocument::Compact));
    return f.commit();
}

} // namespace jarvis
