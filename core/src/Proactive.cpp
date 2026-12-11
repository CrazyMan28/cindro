#include "jarvis/Proactive.h"
#include "jarvis/SchemaMigrator.h"

#include <QDateTime>
#include <QDir>
#include <QFileInfo>
#include <QJsonDocument>
#include <QSqlError>
#include <QSqlQuery>
#include <QTimeZone>
#include <QVariant>

namespace jarvis {

namespace {
QString js(const QJsonObject &o) { return QString::fromUtf8(QJsonDocument(o).toJson(QJsonDocument::Compact)); }
QJsonObject jo(const QString &s) { return QJsonDocument::fromJson(s.toUtf8()).object(); }
int urgencyRank(const QString &u)
{
    return u == QStringLiteral("critical") ? 3 : u == QStringLiteral("high") ? 2 : u == QStringLiteral("low") ? 0 : 1;
}
constexpr const char *kNCols = "id,agent,kind,urgency,dedupe_key,title,body,payload,state,created,deliver_after,sent_at";
constexpr qint64 kReminderReplayMs = 48LL * 60 * 60 * 1000;
Notification nFrom(const QSqlQuery &q)
{
    Notification n;
    n.id = q.value(0).toLongLong();
    n.agent = q.value(1).toString();
    n.kind = q.value(2).toString();
    n.urgency = q.value(3).toString();
    n.dedupeKey = q.value(4).toString();
    n.title = q.value(5).toString();
    n.body = q.value(6).toString();
    n.payload = jo(q.value(7).toString());
    n.state = q.value(8).toString();
    n.created = q.value(9).toLongLong();
    n.deliverAfter = q.value(10).toLongLong();
    n.sentAt = q.value(11).toLongLong();
    return n;
}
BusEvent eFrom(const QSqlQuery &q)
{
    BusEvent e;
    e.seq = q.value(0).toLongLong();
    e.source = q.value(1).toString();
    e.kind = q.value(2).toString();
    e.key = q.value(3).toString();
    e.subject = q.value(4).toString();
    e.payload = jo(q.value(5).toString());
    e.ts = q.value(6).toLongLong();
    return e;
}
} // namespace

QJsonObject BusEvent::toJson() const
{
    return QJsonObject{{QStringLiteral("seq"), seq},       {QStringLiteral("source"), source},
                       {QStringLiteral("kind"), kind},     {QStringLiteral("key"), key},
                       {QStringLiteral("subject"), subject}, {QStringLiteral("payload"), payload},
                       {QStringLiteral("ts"), ts}};
}

QJsonObject Notification::toJson() const
{
    return QJsonObject{{QStringLiteral("id"), id},           {QStringLiteral("agent"), agent},
                       {QStringLiteral("kind"), kind},       {QStringLiteral("urgency"), urgency},
                       {QStringLiteral("title"), title},     {QStringLiteral("body"), body},
                       {QStringLiteral("payload"), payload}, {QStringLiteral("state"), state},
                       {QStringLiteral("created"), created}, {QStringLiteral("deliver_after"), deliverAfter},
                       {QStringLiteral("sent_at"), sentAt}};
}

QJsonObject Proposal::toJson() const
{
    return QJsonObject{{QStringLiteral("id"), id},     {QStringLiteral("kind"), kind},
                       {QStringLiteral("by"), by},     {QStringLiteral("session_id"), session},
                       {QStringLiteral("payload"), payload}, {QStringLiteral("state"), state},
                       {QStringLiteral("created"), created}};
}

ProactiveStore::~ProactiveStore()
{
    if (m_db.isOpen())
        m_db.close();
    m_db = QSqlDatabase();
    if (!m_conn.isEmpty() && QSqlDatabase::contains(m_conn))
        QSqlDatabase::removeDatabase(m_conn);
}

bool ProactiveStore::open(const QString &dbPath, const QString &conn)
{
    QDir().mkpath(QFileInfo(dbPath).absolutePath());
    m_conn = conn;
    if (QSqlDatabase::contains(conn))
        QSqlDatabase::removeDatabase(conn);
    m_db = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"), conn);
    m_db.setDatabaseName(dbPath);
    if (!m_db.open())
        return false;
    QSqlQuery(m_db).exec(QStringLiteral("PRAGMA journal_mode=WAL"));
    QSqlQuery(m_db).exec(QStringLiteral("PRAGMA busy_timeout=3000"));
    SchemaMigrator mig(m_db, QStringLiteral("proactive"));
    mig.setBaselineProbeTable(QStringLiteral("bus_events"));
    mig.addStep(1, QStringLiteral("baseline: bus, cursors, notifications, briefings, proposals"), QStringList{
        QStringLiteral("CREATE TABLE IF NOT EXISTS bus_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT,"
                       " kind TEXT, key TEXT UNIQUE NOT NULL, subject TEXT, payload TEXT, ts INTEGER)"),
        QStringLiteral("CREATE TABLE IF NOT EXISTS bus_cursors (consumer TEXT PRIMARY KEY, seq INTEGER NOT NULL)"),
        QStringLiteral("CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT,"
                       " kind TEXT, urgency TEXT, dedupe_key TEXT UNIQUE, title TEXT, body TEXT, payload TEXT,"
                       " state TEXT NOT NULL DEFAULT 'queued', created INTEGER, deliver_after INTEGER DEFAULT 0,"
                       " sent_at INTEGER DEFAULT 0)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_notif_state ON notifications(state, deliver_after)"),
        QStringLiteral("CREATE TABLE IF NOT EXISTS briefings (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT,"
                       " body TEXT, created INTEGER)"),
        QStringLiteral("CREATE TABLE IF NOT EXISTS proposals (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, by TEXT,"
                       " session TEXT, payload TEXT, state TEXT DEFAULT 'pending', created INTEGER)"),
    });
    mig.addStep(2, QStringLiteral("Per-device reminder receipts"), QStringList{
        QStringLiteral("CREATE TABLE IF NOT EXISTS notification_receipts (notification_id INTEGER NOT NULL,"
                       " device_id TEXT NOT NULL, acknowledged_at INTEGER NOT NULL, PRIMARY KEY(notification_id,device_id))"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS notification_receipts_age ON notification_receipts(acknowledged_at)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS reminders_replay ON notifications(sent_at)"
                       " WHERE kind='reminder' AND state IN ('sent','acked')"),
    });
    mig.addStep(3, QStringLiteral("Durable per-bot investigation claims"), QStringList{
        QStringLiteral("CREATE TABLE IF NOT EXISTS companion_investigations ("
                       "bot_id TEXT NOT NULL, event_seq INTEGER NOT NULL, state TEXT NOT NULL,"
                       "reserved_at INTEGER NOT NULL, claimed_at INTEGER NOT NULL DEFAULT 0,"
                       "reported INTEGER NOT NULL DEFAULT 0,"
                       "PRIMARY KEY(bot_id,event_seq))"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS investigation_budget ON companion_investigations(bot_id,claimed_at)"),
    });
    mig.addStep(4, QStringLiteral("Recover interrupted investigation notices"), [](QSqlDatabase &db, QString *err) {
        return SchemaMigrator::addColumnIfMissing(db, QStringLiteral("companion_investigations"),
                   QStringLiteral("reported"), QStringLiteral("INTEGER NOT NULL DEFAULT 0"), err);
    });
    return mig.run().ok;
}

// ---- EventBus ----------------------------------------------------------------------
qint64 ProactiveStore::publish(const BusEvent &e)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO bus_events (source, kind, key, subject, payload, ts) VALUES (?,?,?,?,?,?)"));
    q.addBindValue(e.source);
    q.addBindValue(e.kind);
    q.addBindValue(e.key.isEmpty() ? e.source + QLatin1Char(':') + QString::number(QDateTime::currentMSecsSinceEpoch()) : e.key);
    q.addBindValue(e.subject.left(300));
    q.addBindValue(js(e.payload));
    q.addBindValue(e.ts > 0 ? e.ts : QDateTime::currentMSecsSinceEpoch());
    return q.exec() ? q.lastInsertId().toLongLong() : 0; // UNIQUE(key): a redelivery is a no-op
}

QVector<BusEvent> ProactiveStore::since(qint64 afterSeq, int limit, const QString &source)
{
    QVector<BusEvent> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT seq, source, kind, key, subject, payload, ts FROM bus_events WHERE seq>?%1"
                             " ORDER BY seq ASC LIMIT ?").arg(source.isEmpty() ? QString() : QStringLiteral(" AND source=?")));
    q.addBindValue(afterSeq);
    if (!source.isEmpty())
        q.addBindValue(source);
    q.addBindValue(limit);
    if (q.exec())
        while (q.next())
            out << eFrom(q);
    return out;
}

qint64 ProactiveStore::cursor(const QString &consumer)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT seq FROM bus_cursors WHERE consumer=?"));
    q.addBindValue(consumer);
    return q.exec() && q.next() ? q.value(0).toLongLong() : 0;
}

QVector<BusEvent> ProactiveStore::read(const QString &consumer, int limit) { return since(cursor(consumer), limit); }

bool ProactiveStore::initializeInvestigationCursor(const QString &botId)
{
    if (!isOpen() || botId.trimmed().isEmpty() || botId.size() > 128)
        return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT OR IGNORE INTO bus_cursors(consumer,seq) "
                             "SELECT ?,COALESCE(MAX(seq),0) FROM bus_events"));
    q.addBindValue(QStringLiteral("companion:") + botId);
    return q.exec();
}

QVector<qint64> ProactiveStore::pendingInvestigations(const QString &botId, int limit)
{
    QVector<qint64> result;
    if (!isOpen() || botId.trimmed().isEmpty())
        return result;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT event_seq FROM companion_investigations "
                             "WHERE bot_id=? AND state='pending' ORDER BY event_seq LIMIT ?"));
    q.addBindValue(botId);
    q.addBindValue(qBound(1, limit, 20));
    if (q.exec())
        while (q.next()) result.append(q.value(0).toLongLong());
    return result;
}

std::optional<BusEvent> ProactiveStore::event(qint64 eventSeq)
{
    if (!isOpen() || eventSeq <= 0)
        return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT seq,source,kind,key,subject,payload,ts FROM bus_events WHERE seq=?"));
    q.addBindValue(eventSeq);
    if (!q.exec() || !q.next())
        return std::nullopt;
    return eFrom(q);
}

bool ProactiveStore::dismissInvestigation(const QString &botId, qint64 eventSeq)
{
    if (!isOpen()) return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE companion_investigations SET state='dismissed' "
                             "WHERE bot_id=? AND event_seq=? AND state='pending'"));
    q.addBindValue(botId);
    q.addBindValue(eventSeq);
    return q.exec() && q.numRowsAffected() == 1;
}

bool ProactiveStore::finishInvestigation(const QString &botId, qint64 eventSeq, bool completed)
{
    if (!isOpen()) return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE companion_investigations SET state=? "
                             "WHERE bot_id=? AND event_seq=? AND state='claimed'"));
    q.addBindValue(completed ? QStringLiteral("done") : QStringLiteral("unconfirmed"));
    q.addBindValue(botId);
    q.addBindValue(eventSeq);
    return q.exec() && q.numRowsAffected() == 1;
}

bool ProactiveStore::abandonInvestigationClaim(const QString &botId, qint64 eventSeq)
{
    if (!isOpen()) return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE companion_investigations SET state='dismissed' "
                             "WHERE bot_id=? AND event_seq=? AND state='claimed'"));
    q.addBindValue(botId);
    q.addBindValue(eventSeq);
    return q.exec() && q.numRowsAffected() == 1;
}

QVector<QPair<QString, qint64>> ProactiveStore::recoverInvestigations()
{
    QVector<QPair<QString, qint64>> result;
    if (!isOpen() || !QSqlQuery(m_db).exec(QStringLiteral("BEGIN IMMEDIATE"))) return result;
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral("SELECT bot_id,event_seq FROM companion_investigations WHERE state='claimed'"))) {
        m_db.rollback();
        return result;
    }
    while (q.next()) result.append(qMakePair(q.value(0).toString(), q.value(1).toLongLong()));
    if (!QSqlQuery(m_db).exec(QStringLiteral("UPDATE companion_investigations SET state='unconfirmed' WHERE state='claimed'")) ||
        !m_db.commit()) {
        m_db.rollback();
        result.clear();
    }
    return result;
}

QVector<QPair<QString, qint64>> ProactiveStore::unreportedInvestigations(int limit)
{
    QVector<QPair<QString, qint64>> result;
    if (!isOpen()) return result;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT bot_id,event_seq FROM companion_investigations "
                             "WHERE state='unconfirmed' AND reported=0 ORDER BY reserved_at,event_seq LIMIT ?"));
    q.addBindValue(qBound(1, limit, 500));
    if (q.exec())
        while (q.next()) result.append(qMakePair(q.value(0).toString(), q.value(1).toLongLong()));
    return result;
}

bool ProactiveStore::markInvestigationReported(const QString &botId, qint64 eventSeq)
{
    if (!isOpen()) return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE companion_investigations SET reported=1 "
                             "WHERE bot_id=? AND event_seq=? AND state='unconfirmed' AND reported=0"));
    q.addBindValue(botId);
    q.addBindValue(eventSeq);
    return q.exec() && q.numRowsAffected() == 1;
}

bool ProactiveStore::reserveInvestigation(const QString &botId, qint64 eventSeq, qint64 nowMs)
{
    if (!isOpen() || botId.trimmed().isEmpty() || botId.size() > 128 || eventSeq <= 0 || nowMs <= 0 ||
        !QSqlQuery(m_db).exec(QStringLiteral("BEGIN IMMEDIATE")))
        return false;
    QSqlQuery existing(m_db);
    existing.prepare(QStringLiteral("SELECT 1 FROM companion_investigations WHERE bot_id=? AND event_seq=?"));
    existing.addBindValue(botId);
    existing.addBindValue(eventSeq);
    if (!existing.exec()) { m_db.rollback(); return false; }
    if (existing.next()) {
        const bool committed = m_db.commit();
        if (!committed) m_db.rollback();
        return committed;
    }
    QSqlQuery insert(m_db);
    insert.prepare(QStringLiteral("INSERT INTO companion_investigations(bot_id,event_seq,state,reserved_at) "
        "SELECT ?,?,'pending',? WHERE EXISTS(SELECT 1 FROM bus_events WHERE seq=?) AND "
        "(SELECT COUNT(*) FROM companion_investigations WHERE bot_id=? AND state='pending')<20"));
    insert.addBindValue(botId);
    insert.addBindValue(eventSeq);
    insert.addBindValue(nowMs);
    insert.addBindValue(eventSeq);
    insert.addBindValue(botId);
    if (!insert.exec() || insert.numRowsAffected() != 1 || !m_db.commit()) {
        m_db.rollback();
        return false;
    }
    return true;
}

ProactiveStore::WakeClaim ProactiveStore::claimInvestigation(const QString &botId, qint64 eventSeq,
    qint64 nowMs, int maxPerDay, qint64 cooldownMs)
{
    constexpr qint64 day = 24LL * 60 * 60 * 1000;
    if (!isOpen() || botId.trimmed().isEmpty() || botId.size() > 128 || eventSeq <= 0 || nowMs <= 0 ||
        maxPerDay < 0 || maxPerDay > 100 || cooldownMs < 0 || cooldownMs > day ||
        !QSqlQuery(m_db).exec(QStringLiteral("BEGIN IMMEDIATE")))
        return WakeClaim::Unavailable;
    const auto rollback = [this](WakeClaim result) { m_db.rollback(); return result; };
    QSqlQuery pending(m_db);
    pending.prepare(QStringLiteral("SELECT state FROM companion_investigations WHERE bot_id=? AND event_seq=?"));
    pending.addBindValue(botId);
    pending.addBindValue(eventSeq);
    if (!pending.exec() || !pending.next()) return rollback(WakeClaim::Unavailable);
    if (pending.value(0).toString() != QStringLiteral("pending")) return rollback(WakeClaim::AlreadyClaimed);
    QSqlQuery budget(m_db);
    budget.prepare(QStringLiteral("SELECT COUNT(*),COALESCE(MAX(claimed_at),0) FROM companion_investigations "
                                  "WHERE bot_id=? AND claimed_at>0 AND claimed_at>?"));
    budget.addBindValue(botId);
    budget.addBindValue(nowMs - day);
    if (!budget.exec() || !budget.next()) return rollback(WakeClaim::Unavailable);
    if (budget.value(0).toInt() >= maxPerDay) return rollback(WakeClaim::BudgetExceeded);
    const qint64 latest = budget.value(1).toLongLong();
    if (latest > 0 && (latest > nowMs || nowMs - latest < cooldownMs)) return rollback(WakeClaim::Cooldown);
    QSqlQuery claim(m_db);
    claim.prepare(QStringLiteral("UPDATE companion_investigations SET state='claimed',claimed_at=? "
                                 "WHERE bot_id=? AND event_seq=? AND state='pending'"));
    claim.addBindValue(nowMs);
    claim.addBindValue(botId);
    claim.addBindValue(eventSeq);
    if (!claim.exec() || claim.numRowsAffected() != 1 || !m_db.commit()) return rollback(WakeClaim::Unavailable);
    return WakeClaim::Claimed;
}

bool ProactiveStore::ack(const QString &consumer, qint64 seq)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO bus_cursors (consumer, seq) VALUES (?, ?)"
                             " ON CONFLICT(consumer) DO UPDATE SET seq=MAX(seq, excluded.seq)"));
    q.addBindValue(consumer);
    q.addBindValue(seq);
    return q.exec();
}

// ---- notifications ---------------------------------------------------------------
qint64 ProactiveStore::quietUntil(const DeliveryPolicy &p, qint64 nowMs)
{
    if (p.quietStartMin < 0 || p.quietEndMin < 0 || p.quietStartMin == p.quietEndMin)
        return 0;
    const QTimeZone zone = p.tz.isEmpty() ? QTimeZone::systemTimeZone() : QTimeZone(p.tz.toUtf8());
    const QDateTime now = QDateTime::fromMSecsSinceEpoch(nowMs).toTimeZone(zone.isValid() ? zone : QTimeZone::systemTimeZone());
    const int m = now.time().hour() * 60 + now.time().minute();
    const bool overnight = p.quietStartMin > p.quietEndMin; // e.g. 22:00 -> 07:00
    const bool quiet = overnight ? (m >= p.quietStartMin || m < p.quietEndMin) : (m >= p.quietStartMin && m < p.quietEndMin);
    if (!quiet)
        return 0;
    QDateTime end(now.date(), QTime(p.quietEndMin / 60, p.quietEndMin % 60), now.timeZone());
    if (end <= now)
        end = end.addDays(1);
    return end.toMSecsSinceEpoch();
}

qint64 ProactiveStore::route(Notification n, const DeliveryPolicy &policy, qint64 nowMs)
{
    if (!n.dedupeKey.isEmpty()) {
        QSqlQuery q(m_db);
        q.prepare(QStringLiteral("SELECT id FROM notifications WHERE dedupe_key=?"));
        q.addBindValue(n.dedupeKey);
        if (q.exec() && q.next())
            return q.value(0).toLongLong();
    }
    n.created = nowMs;
    qint64 after = nowMs;
    // critical always interrupts; high waits only for an explicit mode hold;
    // normal respects quiet hours; low goes to the digest.
    if (urgencyRank(n.urgency) < 3) {
        if (urgencyRank(n.urgency) < 2)
            after = qMax(after, quietUntil(policy, nowMs));
        if (policy.modeHold)
            after = qMax(after, policy.modeHold(n, nowMs));
    }
    n.deliverAfter = after;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO notifications (agent, kind, urgency, dedupe_key, title, body, payload, state, created,"
                             " deliver_after) VALUES (?,?,?,?,?,?,?,'queued',?,?)"));
    q.addBindValue(n.agent);
    q.addBindValue(n.kind);
    q.addBindValue(n.urgency);
    q.addBindValue(n.dedupeKey.isEmpty() ? QVariant() : QVariant(n.dedupeKey));
    q.addBindValue(n.title.left(200));
    q.addBindValue(n.body.left(4000));
    q.addBindValue(js(n.payload));
    q.addBindValue(n.created);
    q.addBindValue(n.deliverAfter);
    return q.exec() ? q.lastInsertId().toLongLong() : 0;
}

QVector<Notification> ProactiveStore::due(qint64 nowMs, int limit)
{
    QVector<Notification> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM notifications WHERE state='queued' AND urgency<>'low' AND deliver_after<=?"
                             " ORDER BY id ASC LIMIT ?").arg(QLatin1String(kNCols)));
    q.addBindValue(nowMs);
    q.addBindValue(limit);
    if (q.exec())
        while (q.next())
            out << nFrom(q);
    return out;
}

QVector<Notification> ProactiveStore::unacked(int limit, const QString &deviceId, qint64 includeRemindersSince)
{
    QVector<Notification> out;
    QSqlQuery q(m_db);
    // The NEWEST `limit` unacked (shown oldest-first): a backlog past the cap
    // drops the stalest, never what just happened.
    QString scope = QStringLiteral("state='sent'");
    if (!deviceId.isEmpty()) {
        scope = QStringLiteral(
            "(state='sent' AND kind IS NOT 'reminder') OR (kind='reminder'"
            " AND (state='sent' OR (state='acked' AND sent_at>=?))"
            " AND NOT EXISTS (SELECT 1 FROM notification_receipts AS r"
            " WHERE r.notification_id=notifications.id AND r.device_id=?))");
    } else if (includeRemindersSince > 0) {
        scope += QStringLiteral(" OR (state='acked' AND kind='reminder' AND sent_at>=?)");
    }
    q.prepare(QStringLiteral("SELECT * FROM (SELECT %1 FROM notifications WHERE %2 ORDER BY id DESC LIMIT ?) ORDER BY id ASC")
                  .arg(QLatin1String(kNCols), scope));
    if (!deviceId.isEmpty()) {
        q.addBindValue(QDateTime::currentMSecsSinceEpoch() - kReminderReplayMs);
        q.addBindValue(deviceId);
    } else if (includeRemindersSince > 0) {
        q.addBindValue(includeRemindersSince);
    }
    q.addBindValue(limit);
    if (q.exec())
        while (q.next())
            out << nFrom(q);
    return out;
}

QVector<Notification> ProactiveStore::list(int limit)
{
    QVector<Notification> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM notifications ORDER BY id DESC LIMIT ?").arg(QLatin1String(kNCols)));
    q.addBindValue(limit);
    if (q.exec())
        while (q.next())
            out << nFrom(q);
    return out;
}

bool ProactiveStore::markSent(qint64 id, qint64 nowMs)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE notifications SET state='sent', sent_at=? WHERE id=? AND state='queued'"));
    q.addBindValue(nowMs);
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

bool ProactiveStore::ackNotification(qint64 id, const QString &deviceId)
{
    QSqlQuery q(m_db);
    if (!deviceId.isEmpty()) {
        q.prepare(QStringLiteral("SELECT 1 FROM notifications WHERE id=? AND kind='reminder' AND state IN ('sent','acked')"));
        q.addBindValue(id);
        if (!q.exec())
            return false;
        if (q.next()) {
            q.finish();
            const qint64 now = QDateTime::currentMSecsSinceEpoch();
            q.prepare(QStringLiteral("INSERT INTO notification_receipts (notification_id, device_id, acknowledged_at)"
                                     " VALUES (?,?,?) ON CONFLICT(notification_id,device_id) DO NOTHING"));
            q.addBindValue(id);
            q.addBindValue(deviceId);
            q.addBindValue(now);
            if (!q.exec())
                return false;
            q.prepare(QStringLiteral("UPDATE notifications SET state='acked' WHERE id=? AND state='sent'"));
            q.addBindValue(id);
            q.exec();
            q.prepare(QStringLiteral("DELETE FROM notification_receipts WHERE acknowledged_at<?"));
            q.addBindValue(now - kReminderReplayMs);
            q.exec();
            return true;
        }
        q.finish();
    }
    q.prepare(QStringLiteral("UPDATE notifications SET state='acked' WHERE id=? AND state IN ('sent','queued')"));
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

Notification ProactiveStore::buildDigest(qint64 nowMs)
{
    Notification d;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM notifications WHERE state='queued' AND urgency='low' AND deliver_after<=?"
                             " ORDER BY id ASC").arg(QLatin1String(kNCols)));
    q.addBindValue(nowMs);
    QStringList lines;
    QList<qint64> ids;
    if (q.exec())
        while (q.next()) {
            const Notification n = nFrom(q);
            ids << n.id;
            lines << QStringLiteral("• ") + (n.title.isEmpty() ? n.body.left(120) : n.title);
        }
    if (ids.isEmpty())
        return d;
    for (qint64 id : ids) {
        QSqlQuery u(m_db);
        u.prepare(QStringLiteral("UPDATE notifications SET state='digested' WHERE id=?"));
        u.addBindValue(id);
        u.exec();
    }
    d.agent = QStringLiteral("exec");
    d.kind = QStringLiteral("digest");
    d.urgency = QStringLiteral("normal");
    d.title = QStringLiteral("%1 updates").arg(ids.size());
    d.body = lines.join(QLatin1Char('\n'));
    d.dedupeKey = QStringLiteral("digest:%1").arg(nowMs);
    return d;
}

Notification ProactiveStore::foldBacklog(qint64 nowMs, const QString &modeLabel)
{
    Notification d;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM notifications WHERE state='queued' AND urgency IN ('low','normal')"
                             " ORDER BY id ASC").arg(QLatin1String(kNCols)));
    QStringList lines;
    QList<qint64> ids;
    if (q.exec())
        while (q.next()) {
            const Notification n = nFrom(q);
            ids << n.id;
            lines << QStringLiteral("• ") + (n.title.isEmpty() ? n.body.left(120) : n.title);
        }
    if (ids.isEmpty())
        return d;
    for (qint64 id : ids) {
        QSqlQuery u(m_db);
        u.prepare(QStringLiteral("UPDATE notifications SET state='digested' WHERE id=?"));
        u.addBindValue(id);
        u.exec();
    }
    d.agent = QStringLiteral("exec");
    d.kind = QStringLiteral("backlog");
    d.urgency = QStringLiteral("normal");
    d.title = QStringLiteral("While you were in %1: %2 updates").arg(modeLabel).arg(ids.size());
    d.body = lines.join(QLatin1Char('\n'));
    d.dedupeKey = QStringLiteral("backlog:%1").arg(nowMs);
    return d;
}

// ---- briefings ---------------------------------------------------------------
qint64 ProactiveStore::saveBriefing(const QString &kind, const QJsonObject &b)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO briefings (kind, body, created) VALUES (?,?,?)"));
    q.addBindValue(kind);
    q.addBindValue(js(b));
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    return q.exec() ? q.lastInsertId().toLongLong() : 0;
}

QJsonArray ProactiveStore::briefings(int limit)
{
    QJsonArray out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT id, kind, body, created FROM briefings ORDER BY id DESC LIMIT ?"));
    q.addBindValue(limit);
    if (q.exec())
        while (q.next()) {
            const QJsonObject b = jo(q.value(2).toString());
            out.append(QJsonObject{{QStringLiteral("id"), q.value(0).toLongLong()},
                                   {QStringLiteral("kind"), q.value(1).toString()},
                                   {QStringLiteral("title"), b.value(QStringLiteral("title"))},
                                   {QStringLiteral("created"), q.value(3).toLongLong()}});
        }
    return out;
}

std::optional<QJsonObject> ProactiveStore::briefing(qint64 id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT body, created FROM briefings WHERE id=?"));
    q.addBindValue(id);
    if (!q.exec() || !q.next())
        return std::nullopt;
    QJsonObject b = jo(q.value(0).toString());
    b.insert(QStringLiteral("id"), id);
    b.insert(QStringLiteral("created"), q.value(1).toLongLong());
    return b;
}

qint64 ProactiveStore::lastBriefingAt(const QString &kind)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT MAX(created) FROM briefings WHERE kind=?"));
    q.addBindValue(kind);
    return q.exec() && q.next() ? q.value(0).toLongLong() : 0;
}

// ---- proposals -------------------------------------------------------------
qint64 ProactiveStore::propose(const Proposal &p)
{
    const QString payload = js(p.payload);
    QSqlQuery pending(m_db);
    pending.prepare(QStringLiteral("SELECT id FROM proposals WHERE kind=? AND by IS ? AND session IS ?"
                                   " AND payload=? AND state='pending' ORDER BY id LIMIT 1"));
    pending.addBindValue(p.kind);
    pending.addBindValue(p.by);
    pending.addBindValue(p.session);
    pending.addBindValue(payload);
    if (!pending.exec())
        return 0;
    if (pending.next())
        return pending.value(0).toLongLong();
    pending.finish();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO proposals (kind, by, session, payload, state, created) VALUES (?,?,?,?,'pending',?)"));
    q.addBindValue(p.kind);
    q.addBindValue(p.by);
    q.addBindValue(p.session);
    q.addBindValue(payload);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    return q.exec() ? q.lastInsertId().toLongLong() : 0;
}

QVector<Proposal> ProactiveStore::proposals(const QString &state)
{
    QVector<Proposal> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT id, kind, by, session, payload, state, created FROM proposals%1 ORDER BY id DESC LIMIT 200")
                  .arg(state.isEmpty() ? QString() : QStringLiteral(" WHERE state=?")));
    if (!state.isEmpty())
        q.addBindValue(state);
    if (q.exec())
        while (q.next())
            out << Proposal{q.value(0).toLongLong(), q.value(1).toString(), q.value(2).toString(), q.value(3).toString(),
                            jo(q.value(4).toString()), q.value(5).toString(), q.value(6).toLongLong()};
    return out;
}

std::optional<Proposal> ProactiveStore::proposal(qint64 id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT id, kind, by, session, payload, state, created FROM proposals WHERE id=?"));
    q.addBindValue(id);
    if (!q.exec() || !q.next())
        return std::nullopt;
    return Proposal{q.value(0).toLongLong(), q.value(1).toString(), q.value(2).toString(), q.value(3).toString(),
                    jo(q.value(4).toString()), q.value(5).toString(), q.value(6).toLongLong()};
}

bool ProactiveStore::resolveProposal(qint64 id, const QString &state)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE proposals SET state=? WHERE id=? AND state='pending'"));
    q.addBindValue(state);
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

bool ProactiveStore::retireSessionlessProposals(const QString &kind, const QJsonObject &payload)
{
    if (!m_db.transaction())
        return false;
    const QString match = QStringLiteral("kind=? AND COALESCE(session,'')='' AND payload=? AND state='pending'");
    QSqlQuery notifications(m_db);
    notifications.prepare(QStringLiteral("UPDATE notifications SET state='acked' WHERE kind='review' AND state IN ('sent','queued')"
                                         " AND dedupe_key IN (SELECT 'proposal:' || id FROM proposals WHERE ")
                          + match + QLatin1Char(')'));
    notifications.addBindValue(kind);
    notifications.addBindValue(js(payload));
    QSqlQuery proposals(m_db);
    proposals.prepare(QStringLiteral("UPDATE proposals SET state='superseded' WHERE ") + match);
    proposals.addBindValue(kind);
    proposals.addBindValue(js(payload));
    if (notifications.exec() && proposals.exec() && m_db.commit())
        return true;
    m_db.rollback();
    return false;
}

// ---- briefing builder ----------------------------------------------------------
QJsonObject BriefingBuilder::build(const BriefingInputs &in)
{
    const QTimeZone zone = in.tz.isEmpty() ? QTimeZone::systemTimeZone() : QTimeZone(in.tz.toUtf8());
    const QDateTime now = QDateTime::fromMSecsSinceEpoch(in.nowMs > 0 ? in.nowMs : QDateTime::currentMSecsSinceEpoch())
                              .toTimeZone(zone.isValid() ? zone : QTimeZone::systemTimeZone());
    auto hhmm = [&](qint64 ms) {
        return QDateTime::fromMSecsSinceEpoch(ms).toTimeZone(now.timeZone()).toString(QStringLiteral("HH:mm"));
    };
    QJsonArray sections;
    auto section = [&](const QString &title, const QStringList &items) {
        if (!items.isEmpty())
            sections.append(QJsonObject{{QStringLiteral("title"), title}, {QStringLiteral("items"), QJsonArray::fromStringList(items)}});
    };
    QStringList cal;
    for (const QJsonValue &v : in.calendar) {
        const QJsonObject e = v.toObject();
        const qint64 st = qint64(e.value(QStringLiteral("start")).toDouble());
        cal << QStringLiteral("%1 %2%3").arg(st > 0 ? hhmm(st) : QStringLiteral("all day"), e.value(QStringLiteral("title")).toString(),
                                             e.value(QStringLiteral("location")).toString().isEmpty()
                                                 ? QString()
                                                 : QStringLiteral(" · ") + e.value(QStringLiteral("location")).toString());
    }
    QStringList ci;
    for (const QJsonValue &v : in.ci) {
        const QJsonObject e = v.toObject();
        ci << QStringLiteral("%1: %2 — %3").arg(e.value(QStringLiteral("repo")).toString(), e.value(QStringLiteral("title")).toString(),
                                                 e.value(QStringLiteral("conclusion")).toString());
    }
    QStringList done, failed;
    for (const QJsonValue &v : in.outcomes) {
        const QJsonObject e = v.toObject();
        const QString st = e.value(QStringLiteral("status")).toString();
        const QString line = e.value(QStringLiteral("title")).toString()
                             + (e.value(QStringLiteral("by")).toString().isEmpty() ? QString() : QStringLiteral(" (") + e.value(QStringLiteral("by")).toString() + QLatin1Char(')'));
        (st == QStringLiteral("done") ? done : failed) << line;
    }
    QStringList appr;
    for (const QJsonValue &v : in.approvals)
        appr << v.toObject().value(QStringLiteral("question")).toString().left(160);
    QStringList obj;
    for (const QJsonValue &v : in.objectives) {
        const QJsonObject e = v.toObject();
        obj << QStringLiteral("%1 — %2").arg(e.value(QStringLiteral("title")).toString(), e.value(QStringLiteral("status")).toString());
    }
    QStringList cap;
    for (const QJsonValue &v : in.capacity)
        cap << QStringLiteral("%1: %2").arg(v.toObject().value(QStringLiteral("provider")).toString(),
                                             v.toObject().value(QStringLiteral("note")).toString());
    QStringList iss;
    for (const QJsonValue &v : in.issues)
        iss << QStringLiteral("%1: %2").arg(v.toObject().value(QStringLiteral("repo")).toString(),
                                             v.toObject().value(QStringLiteral("title")).toString());

    const bool evening = in.kind == QStringLiteral("recap") || in.kind == QStringLiteral("prep");
    section(evening ? QStringLiteral("Tomorrow") : QStringLiteral("Today"), cal);
    section(QStringLiteral("Needs you"), appr);
    section(evening ? QStringLiteral("Done today") : QStringLiteral("Done overnight"), done);
    section(QStringLiteral("Didn't work"), failed);
    section(QStringLiteral("CI"), ci);
    section(QStringLiteral("New for you"), iss);
    section(QStringLiteral("Goals"), obj);
    section(QStringLiteral("Capacity"), cap);

    const int h = now.time().hour();
    const QString hello = in.kind == QStringLiteral("recap")  ? QStringLiteral("Evening recap")
                          : in.kind == QStringLiteral("prep") ? QStringLiteral("Tomorrow, prepared")
                          : in.kind == QStringLiteral("checkin") ? QStringLiteral("Check-in")
                          : h < 12 ? QStringLiteral("Good morning") : h < 18 ? QStringLiteral("Good afternoon")
                                                                    : QStringLiteral("Good evening");
    const QString title = hello + (in.userName.isEmpty() ? QString() : QStringLiteral(", ") + in.userName);
    QStringList text{title + QStringLiteral(" — ") + now.toString(QStringLiteral("dddd d MMMM"))};
    for (const QJsonValue &v : sections) {
        const QJsonObject s = v.toObject();
        text << QString() << s.value(QStringLiteral("title")).toString();
        for (const QJsonValue &it : s.value(QStringLiteral("items")).toArray())
            text << QStringLiteral("• ") + it.toString();
    }
    if (sections.isEmpty())
        text << QString() << QStringLiteral("Nothing needs you right now.");
    return QJsonObject{{QStringLiteral("kind"), in.kind}, {QStringLiteral("title"), title},
                       {QStringLiteral("sections"), sections}, {QStringLiteral("text"), text.join(QLatin1Char('\n'))},
                       {QStringLiteral("at"), now.toMSecsSinceEpoch()}};
}

} // namespace jarvis
