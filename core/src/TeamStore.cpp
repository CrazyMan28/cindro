#include "jarvis/TeamStore.h"
#include "jarvis/DataPaths.h"
#include "jarvis/SchemaMigrator.h"

#include <QDateTime>
#include <QDir>
#include <QFileInfo>
#include <QJsonDocument>
#include <QRandomGenerator>
#include <QSqlError>
#include <QSqlQuery>
#include <QVariant>

namespace jarvis {

namespace {
qint64 now() { return QDateTime::currentMSecsSinceEpoch(); }

constexpr const char *kBotCols =
    "id,slug,kind,parent_id,name,body,colour,personality,memory_scope,workspace_root,"
    "profile_ref,trust_domain,stage,archived,created,updated,voice_id,stage_source";
constexpr const char *kMsgCols =
    "id,to_agent,to_session,from_agent,thread,kind,body,dedupe_key,state,created,delivered_at,acked_at,"
    "task_id,wake,delivery_attempts";

BotRow botFrom(const QSqlQuery &q)
{
    BotRow b;
    b.id = q.value(0).toString();
    b.slug = q.value(1).toString();
    b.kind = q.value(2).toString();
    b.parentId = q.value(3).toString();
    b.name = q.value(4).toString();
    b.body = q.value(5).toString();
    b.colour = q.value(6).toString();
    b.personality = q.value(7).toString();
    b.memoryScope = q.value(8).toString();
    b.workspaceRoot = q.value(9).toString();
    b.profileRef = q.value(10).toString();
    b.trustDomain = q.value(11).toString();
    b.stage = q.value(12).toString();
    b.archived = q.value(13).toInt() != 0;
    b.created = q.value(14).toLongLong();
    b.updated = q.value(15).toLongLong();
    b.voiceId = q.value(16).toString();
    b.stageSource = q.value(17).toString();
    return b;
}

InboxMessage msgFrom(const QSqlQuery &q)
{
    InboxMessage m;
    m.id = q.value(0).toLongLong();
    m.toAgent = q.value(1).toString();
    m.toSession = q.value(2).toString();
    m.from = q.value(3).toString();
    m.thread = q.value(4).toString();
    m.kind = q.value(5).toString();
    m.body = q.value(6).toString();
    m.dedupeKey = q.value(7).toString();
    m.state = q.value(8).toString();
    m.created = q.value(9).toLongLong();
    m.deliveredAt = q.value(10).toLongLong();
    m.ackedAt = q.value(11).toLongLong();
    m.taskId = q.value(12).toString();
    m.wake = q.value(13).toString();
    m.deliveryAttempts = q.value(14).toInt();
    return m;
}
} // namespace

QJsonObject BotRow::toJson() const
{
    return QJsonObject{{QStringLiteral("id"), id},
                       {QStringLiteral("slug"), slug},
                       {QStringLiteral("kind"), kind},
                       {QStringLiteral("parent_id"), parentId},
                       {QStringLiteral("name"), name},
                       {QStringLiteral("identity"), QJsonObject{{QStringLiteral("name"), name},
                                                                {QStringLiteral("body"), body},
                                                                {QStringLiteral("colour"), colour},
                                                                {QStringLiteral("personality"), personality}}},
                       {QStringLiteral("memory_scope"), memoryScope},
                       {QStringLiteral("workspace_root"), workspaceRoot},
                       {QStringLiteral("profile_ref"), profileRef},
                       {QStringLiteral("voice_id"), voiceId},
                       {QStringLiteral("trust_domain"), trustDomain},
                       {QStringLiteral("stage"), stage},
                       {QStringLiteral("stage_source"), stageSource},
                       {QStringLiteral("archived"), archived},
                       {QStringLiteral("created"), created},
                       {QStringLiteral("updated"), updated}};
}

BotRow BotRow::fromJson(const QJsonObject &o)
{
    BotRow b;
    const QJsonObject id = o.value(QStringLiteral("identity")).toObject();
    auto s = [&](const char *k, const QString &def = QString()) {
        const QString key = QString::fromLatin1(k);
        if (id.contains(key))
            return id.value(key).toString(def);
        return o.value(key).toString(def);
    };
    b.id = o.value(QStringLiteral("id")).toString();
    b.slug = o.value(QStringLiteral("slug")).toString();
    b.kind = o.value(QStringLiteral("kind")).toString(QStringLiteral("specialist"));
    b.parentId = o.value(QStringLiteral("parent_id")).toString();
    b.name = s("name");
    b.body = s("body", QStringLiteral("blob"));
    b.colour = s("colour", QStringLiteral("#9AA0A6"));
    b.personality = s("personality");
    b.memoryScope = o.value(QStringLiteral("memory_scope")).toString();
    b.workspaceRoot = o.value(QStringLiteral("workspace_root")).toString();
    b.profileRef = o.value(QStringLiteral("profile_ref")).toString();
    b.voiceId = o.value(QStringLiteral("voice_id")).toString();
    b.trustDomain = o.value(QStringLiteral("trust_domain")).toString(QStringLiteral("personal"));
    b.stage = o.value(QStringLiteral("stage")).toString(QStringLiteral("inherit"));
    b.stageSource = o.value(QStringLiteral("stage_source")).toString(
        b.stage == QStringLiteral("inherit") ? QStringLiteral("global") : QStringLiteral("user"));
    b.archived = o.value(QStringLiteral("archived")).toBool();
    return b;
}

QJsonObject InboxMessage::toJson() const
{
    QJsonObject o{{QStringLiteral("id"), id},
                  {QStringLiteral("to_agent"), toAgent},
                  {QStringLiteral("to_session"), toSession},
                  {QStringLiteral("from"), from},
                  {QStringLiteral("thread"), thread},
                  {QStringLiteral("kind"), kind},
                  {QStringLiteral("body"), body},
                  {QStringLiteral("state"), state},
                  {QStringLiteral("wake"), wake},
                  {QStringLiteral("created"), created}};
    if (!taskId.isEmpty())
        o.insert(QStringLiteral("task_id"), taskId);
    if (deliveredAt)
        o.insert(QStringLiteral("delivered_at"), deliveredAt);
    if (ackedAt)
        o.insert(QStringLiteral("acked_at"), ackedAt);
    return o;
}

QJsonObject PriorityHold::toJson() const
{
    return QJsonObject{{QStringLiteral("id"), id},           {QStringLiteral("requester"), requester},
                       {QStringLiteral("target"), target},   {QStringLiteral("scope"), scope},
                       {QStringLiteral("until"), until},     {QStringLiteral("reason"), reason}};
}

TeamStore::~TeamStore() { close(); }

bool TeamStore::open(const QString &dbPath, const QString &connectionName)
{
    const QString path = dbPath.isEmpty() ? dataDir() + QStringLiteral("/team.db") : dbPath;
    QDir dir = QFileInfo(path).absoluteDir();
    if (!dir.exists() && !dir.mkpath(QStringLiteral("."))) {
        m_lastError = QStringLiteral("failed to create db directory: ") + dir.absolutePath();
        return false;
    }
    m_connectionName = connectionName;
    if (QSqlDatabase::contains(m_connectionName))
        QSqlDatabase::removeDatabase(m_connectionName);
    m_db = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"), m_connectionName);
    m_db.setDatabaseName(path);
    if (!m_db.open()) {
        m_lastError = m_db.lastError().text();
        return false;
    }
    QSqlQuery(m_db).exec(QStringLiteral("PRAGMA journal_mode=WAL"));
    QSqlQuery(m_db).exec(QStringLiteral("PRAGMA busy_timeout=3000"));
    return migrate();
}

bool TeamStore::isOpen() const { return m_db.isValid() && m_db.isOpen(); }

void TeamStore::close()
{
    if (m_db.isOpen())
        m_db.close();
    m_db = QSqlDatabase();
    if (!m_connectionName.isEmpty() && QSqlDatabase::contains(m_connectionName)) {
        QSqlDatabase::removeDatabase(m_connectionName);
        m_connectionName.clear();
    }
}

bool TeamStore::migrate()
{
    SchemaMigrator mig(m_db, QStringLiteral("team"));
    mig.setBaselineProbeTable(QStringLiteral("bots"));
    mig.addStep(1, QStringLiteral("baseline: bots, session_bots, agent_messages, agent_links, priority_holds, held"), QStringList{
        QStringLiteral("CREATE TABLE IF NOT EXISTS bots ("
                       " id TEXT PRIMARY KEY, slug TEXT DEFAULT '', kind TEXT NOT NULL, parent_id TEXT DEFAULT '',"
                       " name TEXT NOT NULL, body TEXT DEFAULT 'blob', colour TEXT DEFAULT '', personality TEXT DEFAULT '',"
                       " memory_scope TEXT DEFAULT '', workspace_root TEXT DEFAULT '', profile_ref TEXT DEFAULT '',"
                       " trust_domain TEXT DEFAULT 'personal', stage TEXT DEFAULT 'supervised',"
                       " archived INTEGER DEFAULT 0, created INTEGER, updated INTEGER)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_bots_slug ON bots(slug)"),
        QStringLiteral("CREATE TABLE IF NOT EXISTS session_bots ("
                       " session_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, role TEXT NOT NULL, created INTEGER)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_session_bots_agent ON session_bots(agent_id, role)"),
        QStringLiteral("CREATE TABLE IF NOT EXISTS agent_messages ("
                       " id INTEGER PRIMARY KEY AUTOINCREMENT, to_agent TEXT DEFAULT '', to_session TEXT DEFAULT '',"
                       " from_agent TEXT NOT NULL, thread TEXT DEFAULT '', kind TEXT NOT NULL, body TEXT NOT NULL,"
                       " dedupe_key TEXT UNIQUE, state TEXT NOT NULL DEFAULT 'queued',"
                       " created INTEGER, delivered_at INTEGER DEFAULT 0, acked_at INTEGER DEFAULT 0)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_msgs_to ON agent_messages(to_agent, state)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_msgs_state ON agent_messages(state, id)"),
        QStringLiteral("CREATE TABLE IF NOT EXISTS agent_links (a TEXT NOT NULL, b TEXT NOT NULL, created INTEGER,"
                       " PRIMARY KEY(a, b))"),
        QStringLiteral("CREATE TABLE IF NOT EXISTS priority_holds ("
                       " id INTEGER PRIMARY KEY AUTOINCREMENT, requester TEXT NOT NULL, target TEXT NOT NULL,"
                       " scope TEXT DEFAULT '*', until INTEGER NOT NULL, reason TEXT DEFAULT '', created INTEGER)"),
        QStringLiteral("CREATE TABLE IF NOT EXISTS held (kind TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,"
                       " PRIMARY KEY(kind, key))"),
    });
    mig.addStep(2, QStringLiteral("per-bot speech voice"), QStringList{
        QStringLiteral("ALTER TABLE bots ADD COLUMN voice_id TEXT DEFAULT ''"),
    });
    mig.addStep(3, QStringLiteral("durable inbox dispatch"), QStringList{
        QStringLiteral("ALTER TABLE agent_messages ADD COLUMN task_id TEXT NOT NULL DEFAULT ''"),
        QStringLiteral("ALTER TABLE agent_messages ADD COLUMN wake TEXT NOT NULL DEFAULT 'normal'"),
        QStringLiteral("ALTER TABLE agent_messages ADD COLUMN delivery_attempts INTEGER NOT NULL DEFAULT 0"),
        QStringLiteral("ALTER TABLE agent_messages ADD COLUMN next_attempt INTEGER NOT NULL DEFAULT 0"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_msgs_thread ON agent_messages(thread, id)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_msgs_sender ON agent_messages(from_agent, created)"),
    });
    mig.addStep(4, QStringLiteral("explicit security stage provenance and global inheritance"), QStringList{
        // Older rows did not distinguish a default supervised stage from a
        // deliberate restriction. Preserve both until the user reviews them.
        QStringLiteral("ALTER TABLE bots ADD COLUMN stage_source TEXT NOT NULL DEFAULT 'legacy'"),
    });
    // Both features shipped independently as version 4. Version 5 repairs
    // either prior database shape as well as fresh installations.
    mig.addStep(5, QStringLiteral("reconcile companion preferences and security stage"), [](QSqlDatabase &db, QString *err) {
        return SchemaMigrator::addColumnIfMissing(db, QStringLiteral("bots"), QStringLiteral("stage_source"),
                   QStringLiteral("TEXT NOT NULL DEFAULT 'legacy'"), err)
            && SchemaMigrator::exec(db, QStringLiteral("CREATE TABLE IF NOT EXISTS companion_preferences (bot_id TEXT PRIMARY KEY, preferences TEXT NOT NULL)"), err);
    });
    mig.addStep(6, QStringLiteral("retain emergency-stopped queued turns"), QStringList{
        QStringLiteral("CREATE TABLE IF NOT EXISTS stopped_pending_turns (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, value TEXT NOT NULL, reported INTEGER NOT NULL DEFAULT 0)")
    });
    const SchemaMigrator::Result r = mig.run();
    if (!r.ok)
        m_lastError = r.error;
    return r.ok;
}

QString TeamStore::newBotId()
{
    QByteArray rnd(8, Qt::Uninitialized);
    for (char &c : rnd)
        c = char(QRandomGenerator::system()->bounded(256));
    return QStringLiteral("b_") + QString::fromLatin1(rnd.toHex());
}

QJsonObject TeamStore::companionPreferences(const QString &botId)
{
    return companionPreferencesChecked(botId).value_or(QJsonObject{});
}

std::optional<QJsonObject> TeamStore::companionPreferencesChecked(const QString &botId)
{
    const auto owner = bot(botId);
    if (!owner || owner->kind == QStringLiteral("worker"))
        return std::nullopt;
    QJsonObject result{{QStringLiteral("proactivity"), QStringLiteral("proactive")},
                       {QStringLiteral("progress"), QStringLiteral("milestones")},
                       {QStringLiteral("style"), QStringLiteral("natural")},
                       {QStringLiteral("conversation_while_working"), QStringLiteral("on")},
                       {QStringLiteral("investigation_budget"), QStringLiteral("standard")},
                       {QStringLiteral("github_events"), owner->kind == QStringLiteral("executive")
                           ? QStringLiteral("on") : QStringLiteral("off")}};
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT preferences FROM companion_preferences WHERE bot_id=?"));
    q.addBindValue(owner->id);
    if (!q.exec()) return std::nullopt;
    if (q.next()) {
        QJsonParseError error;
        const auto document = QJsonDocument::fromJson(q.value(0).toByteArray(), &error);
        if (error.error != QJsonParseError::NoError || !document.isObject()) return std::nullopt;
        const auto stored = document.object();
        for (auto it = stored.begin(); it != stored.end(); ++it)
            result.insert(it.key(), it.value());
    }
    return result;
}

bool TeamStore::setCompanionPreferences(const QString &botId, const QJsonObject &patch)
{
    for (auto it = patch.begin(); it != patch.end(); ++it) {
        if (!it.value().isString())
            return false;
        const QString value = it.value().toString();
        const QStringList allowed = it.key() == QStringLiteral("proactivity")
            ? QStringList{QStringLiteral("reactive"), QStringLiteral("proactive"), QStringLiteral("highly_proactive")}
            : it.key() == QStringLiteral("progress")
            ? QStringList{QStringLiteral("minimal"), QStringLiteral("milestones"), QStringLiteral("frequent")}
            : it.key() == QStringLiteral("style")
            ? QStringList{QStringLiteral("natural"), QStringLiteral("concise"), QStringLiteral("technical"), QStringLiteral("casual")}
            : (it.key() == QStringLiteral("github_events") || it.key() == QStringLiteral("conversation_while_working"))
            ? QStringList{QStringLiteral("on"), QStringLiteral("off")}
            : it.key() == QStringLiteral("investigation_budget")
            ? QStringList{QStringLiteral("low"), QStringLiteral("standard")}
            : QStringList{};
        if (!allowed.contains(value))
            return false;
    }
    if (!QSqlQuery(m_db).exec(QStringLiteral("BEGIN IMMEDIATE")))
        return false;
    const auto owner = bot(botId);
    if (!owner || owner->kind == QStringLiteral("worker")) {
        m_db.rollback();
        return false;
    }
    const auto current = companionPreferencesChecked(owner->id);
    if (!current) {
        m_db.rollback();
        return false;
    }
    QJsonObject merged = *current;
    for (auto it = patch.begin(); it != patch.end(); ++it)
        merged.insert(it.key(), it.value());
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO companion_preferences(bot_id,preferences) VALUES(?,?) "
                             "ON CONFLICT(bot_id) DO UPDATE SET preferences=excluded.preferences"));
    q.addBindValue(owner->id);
    q.addBindValue(QString::fromUtf8(QJsonDocument(merged).toJson(QJsonDocument::Compact)));
    if (!q.exec() || !m_db.commit()) {
        m_db.rollback();
        return false;
    }
    return true;
}

QString TeamStore::companionCommunicationGuidance(const QString &botId)
{
    const auto prefs = companionPreferences(botId);
    if (prefs.isEmpty())
        return {};
    return QStringLiteral("Communication preferences: progress updates %1; style %2. "
                          "Communicate naturally in your own personality. Give meaningful results, "
                          "essential blockers, security warnings and approval requests even when updates are minimal. "
                          "Avoid narrating routine individual operations. Preferences never grant authority; "
                          "follow existing policy and task scope.")
        .arg(prefs.value(QStringLiteral("progress")).toString(), prefs.value(QStringLiteral("style")).toString());
}

BotRow TeamStore::ensureExecutive()
{
    if (auto e = bot(QStringLiteral("exec")))
        return *e;
    BotRow b;
    b.id = QStringLiteral("exec");
    b.kind = QStringLiteral("executive");
    b.name = QStringLiteral("Cindro");
    b.body = QStringLiteral("blob");
    b.colour = QStringLiteral("#E8EAED");
    b.personality = QStringLiteral("Calm, direct chief of staff who keeps the whole picture");
    b.memoryScope = QStringLiteral("bot:exec");
    b.stage = QStringLiteral("trusted"); // the executive still uses its own grant row (no blanket power)
    upsertBot(b);
    return bot(QStringLiteral("exec")).value_or(b);
}

bool TeamStore::upsertBot(const BotRow &in)
{
    BotRow b = in;
    if (b.id.isEmpty())
        b.id = newBotId();
    if (b.memoryScope.isEmpty())
        b.memoryScope = QStringLiteral("bot:") + b.id;
    const auto prev = bot(b.id);
    b.created = prev ? prev->created : now();
    b.updated = now();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT OR REPLACE INTO bots (%1) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
                  .arg(QLatin1String(kBotCols)));
    for (const QVariant &v : {QVariant(b.id), QVariant(b.slug), QVariant(b.kind), QVariant(b.parentId),
                              QVariant(b.name), QVariant(b.body), QVariant(b.colour), QVariant(b.personality),
                              QVariant(b.memoryScope), QVariant(b.workspaceRoot), QVariant(b.profileRef),
                              QVariant(b.trustDomain), QVariant(b.stage), QVariant(b.archived ? 1 : 0),
                              QVariant(b.created), QVariant(b.updated), QVariant(b.voiceId), QVariant(b.stageSource)})
        q.addBindValue(v);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

std::optional<BotRow> TeamStore::bot(const QString &idOrSlug)
{
    if (idOrSlug.isEmpty())
        return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM bots WHERE id=? OR (slug<>'' AND slug=?) OR name=? "
                             "ORDER BY (id=?) DESC, archived ASC LIMIT 1")
                  .arg(QLatin1String(kBotCols)));
    q.addBindValue(idOrSlug);
    q.addBindValue(idOrSlug);
    q.addBindValue(idOrSlug);
    q.addBindValue(idOrSlug);
    if (q.exec() && q.next())
        return botFrom(q);
    return std::nullopt;
}

QVector<BotRow> TeamStore::bots(bool includeArchived, bool includeWorkers)
{
    QVector<BotRow> out;
    QSqlQuery q(m_db);
    q.exec(QStringLiteral("SELECT %1 FROM bots ORDER BY (kind='executive') DESC, created ASC")
               .arg(QLatin1String(kBotCols)));
    while (q.next()) {
        BotRow b = botFrom(q);
        if ((!includeArchived && b.archived) || (!includeWorkers && b.kind == QStringLiteral("worker")))
            continue;
        out << b;
    }
    return out;
}

bool TeamStore::setArchived(const QString &id, bool archived)
{
    auto b = bot(id);
    if (!b || b->kind == QStringLiteral("executive"))
        return false;
    b->archived = archived;
    return upsertBot(*b);
}

int TeamStore::activeWorkers(const QString &parentId)
{
    return activeWorkersChecked(parentId).value_or(0);
}

std::optional<int> TeamStore::activeWorkersChecked(const QString &parentId)
{
    if (!isOpen() || parentId.isEmpty()) return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT COUNT(*) FROM bots WHERE kind='worker' AND parent_id=? AND archived=0"));
    q.addBindValue(parentId);
    if (!q.exec() || !q.next()) return std::nullopt;
    return q.value(0).toInt();
}

bool TeamStore::bindSession(const QString &sessionId, const QString &botId, const QString &role)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT OR REPLACE INTO session_bots (session_id, agent_id, role, created) VALUES (?,?,?,?)"));
    q.addBindValue(sessionId);
    q.addBindValue(botId);
    q.addBindValue(role);
    q.addBindValue(now());
    return q.exec();
}

QString TeamStore::botForSession(const QString &sessionId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT agent_id FROM session_bots WHERE session_id=?"));
    q.addBindValue(sessionId);
    return q.exec() && q.next() ? q.value(0).toString() : QString();
}

QString TeamStore::roleForSession(const QString &sessionId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT role FROM session_bots WHERE session_id=?"));
    q.addBindValue(sessionId);
    return q.exec() && q.next() ? q.value(0).toString() : QString();
}

QString TeamStore::standingSession(const QString &botId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT session_id FROM session_bots WHERE agent_id=? AND role='standing' ORDER BY created DESC LIMIT 1"));
    q.addBindValue(botId);
    return q.exec() && q.next() ? q.value(0).toString() : QString();
}

QStringList TeamStore::legacyStandingSessions(const QString &botId)
{
    QStringList out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT session_id FROM session_bots WHERE agent_id=? AND role='standing'"
                             " ORDER BY created DESC, session_id DESC"));
    q.addBindValue(botId);
    if (q.exec())
        while (q.next())
            out << q.value(0).toString();
    return out;
}

QStringList TeamStore::sessionsForBot(const QString &botId)
{
    QStringList out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT session_id FROM session_bots WHERE agent_id=? ORDER BY created DESC"));
    q.addBindValue(botId);
    if (q.exec())
        while (q.next())
            out << q.value(0).toString();
    return out;
}

qint64 TeamStore::send(const InboxMessage &m, bool *duplicate)
{
    if (duplicate)
        *duplicate = false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO agent_messages (to_agent,to_session,from_agent,thread,kind,body,dedupe_key,state,created,task_id,wake)"
                             " VALUES (?,?,?,?,?,?,?,'queued',?,COALESCE(?, ''),?)"));
    q.addBindValue(m.toAgent);
    q.addBindValue(m.toSession);
    q.addBindValue(m.from);
    q.addBindValue(m.thread);
    q.addBindValue(m.kind);
    q.addBindValue(m.body);
    q.addBindValue(m.dedupeKey.isEmpty() ? QVariant() : QVariant(m.dedupeKey)); // NULLs never collide
    q.addBindValue(now());
    q.addBindValue(m.taskId);
    q.addBindValue(m.wake);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        if (duplicate && m_lastError.contains(QStringLiteral("UNIQUE"), Qt::CaseInsensitive))
            *duplicate = true;
        return 0;
    }
    return q.lastInsertId().toLongLong();
}

std::optional<InboxMessage> TeamStore::message(qint64 id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM agent_messages WHERE id=?").arg(QLatin1String(kMsgCols)));
    q.addBindValue(id);
    if (!q.exec() || !q.next())
        return std::nullopt;
    return msgFrom(q);
}

std::optional<InboxMessage> TeamStore::messageWithKey(const QString &key)
{
    if (key.isEmpty())
        return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM agent_messages WHERE dedupe_key=?").arg(QLatin1String(kMsgCols)));
    q.addBindValue(key);
    return q.exec() && q.next() ? std::optional<InboxMessage>{msgFrom(q)} : std::nullopt;
}

QVector<InboxMessage> TeamStore::messages(const QString &toAgent, const QString &state, int limit)
{
    QVector<InboxMessage> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM agent_messages WHERE to_agent=?%2 ORDER BY id DESC LIMIT ?")
                  .arg(QLatin1String(kMsgCols), state.isEmpty() ? QString() : QStringLiteral(" AND state=?")));
    q.addBindValue(toAgent);
    if (!state.isEmpty())
        q.addBindValue(state);
    q.addBindValue(limit);
    if (q.exec())
        while (q.next())
            out << msgFrom(q);
    return out;
}

QVector<InboxMessage> TeamStore::messagesForSession(const QString &sessionId, const QString &state)
{
    QVector<InboxMessage> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM agent_messages WHERE to_session=? AND state=? ORDER BY id ASC")
                  .arg(QLatin1String(kMsgCols)));
    q.addBindValue(sessionId);
    q.addBindValue(state);
    if (q.exec())
        while (q.next())
            out << msgFrom(q);
    return out;
}

QVector<InboxMessage> TeamStore::queued(int limit, qint64 afterId)
{
    QVector<InboxMessage> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM agent_messages WHERE state='queued' AND id>? AND next_attempt<=?"
                             " ORDER BY id ASC LIMIT ?")
                  .arg(QLatin1String(kMsgCols)));
    q.addBindValue(afterId);
    q.addBindValue(now());
    q.addBindValue(limit);
    if (q.exec())
        while (q.next())
            out << msgFrom(q);
    return out;
}

QVector<InboxMessage> TeamStore::thread(const QString &t)
{
    QVector<InboxMessage> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM agent_messages WHERE thread=? ORDER BY id ASC").arg(QLatin1String(kMsgCols)));
    q.addBindValue(t);
    if (q.exec())
        while (q.next())
            out << msgFrom(q);
    return out;
}

bool TeamStore::threadBetween(const QString &thread, const QString &a, const QString &b)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT 1 FROM agent_messages WHERE thread=? AND "
                             "((from_agent=? AND to_agent=?) OR (from_agent=? AND to_agent=?)) LIMIT 1"));
    q.addBindValue(thread);
    q.addBindValue(a);
    q.addBindValue(b);
    q.addBindValue(b);
    q.addBindValue(a);
    return q.exec() && q.next();
}

int TeamStore::messageCountSince(const QString &sender, qint64 since)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT COUNT(*) FROM agent_messages WHERE from_agent=? AND created>=?"));
    q.addBindValue(sender);
    q.addBindValue(since);
    return q.exec() && q.next() ? q.value(0).toInt() : -1;
}

int TeamStore::threadMessageCount(const QString &thread)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT COUNT(*) FROM agent_messages WHERE thread=?"));
    q.addBindValue(thread);
    return q.exec() && q.next() ? q.value(0).toInt() : -1;
}

QJsonArray TeamStore::threads(const QString &agent)
{
    QJsonArray out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT thread, COUNT(*), MAX(id), SUM(state='queued') FROM agent_messages"
                             " WHERE thread<>'' AND (to_agent=? OR from_agent=?) GROUP BY thread ORDER BY MAX(id) DESC"));
    q.addBindValue(agent);
    q.addBindValue(agent);
    if (q.exec())
        while (q.next())
            out.append(QJsonObject{{QStringLiteral("thread"), q.value(0).toString()},
                                   {QStringLiteral("messages"), q.value(1).toInt()},
                                   {QStringLiteral("last_id"), q.value(2).toLongLong()},
                                   {QStringLiteral("queued"), q.value(3).toInt()}});
    return out;
}

bool TeamStore::markDelivered(qint64 id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE agent_messages SET state='delivered', delivered_at=? WHERE id=? AND state='queued'"));
    q.addBindValue(now());
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

bool TeamStore::ack(qint64 id, const QString &byAgent)
{
    const auto record = message(id);
    if (!record || (!byAgent.isEmpty() && record->toAgent != byAgent))
        return false;
    if (record->state == QStringLiteral("acked") || record->ackedAt > 0)
        return true;
    if (!byAgent.isEmpty() && record->state != QStringLiteral("delivered") && record->state != QStringLiteral("dispatching"))
        return false;
    QSqlQuery q(m_db);
    const qint64 acknowledgedAt = now();
    q.prepare(QStringLiteral("UPDATE agent_messages SET state=CASE WHEN state='dispatching' THEN state ELSE 'acked' END,"
                             " acked_at=?, delivered_at=CASE WHEN delivered_at=0 THEN ? ELSE delivered_at END"
                             " WHERE id=? AND acked_at=0 AND state<>'acked'%1")
                  .arg(byAgent.isEmpty() ? QString() : QStringLiteral(" AND to_agent=?")));
    q.addBindValue(acknowledgedAt);
    q.addBindValue(acknowledgedAt);
    q.addBindValue(id);
    if (!byAgent.isEmpty())
        q.addBindValue(byAgent);
    return q.exec() && q.numRowsAffected() == 1;
}

bool TeamStore::claimDelivery(qint64 id, const QString &botId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE agent_messages SET state='dispatching', delivery_attempts=delivery_attempts+1"
                             " WHERE id=? AND to_agent=? AND state='queued' AND next_attempt<=?"));
    q.addBindValue(id);
    q.addBindValue(botId);
    q.addBindValue(now());
    return q.exec() && q.numRowsAffected() == 1;
}

QString TeamStore::finishDelivery(qint64 id, const QString &botId, bool succeeded)
{
    QSqlQuery q(m_db);
    const qint64 finished = now();
    q.prepare(QStringLiteral("UPDATE agent_messages "
                             "SET state=CASE WHEN acked_at>0 THEN 'acked' WHEN ? THEN 'delivered'"
                             " WHEN delivery_attempts>=4 THEN 'held' ELSE 'queued' END,"
                             " delivered_at=CASE WHEN acked_at>0 OR ? THEN ? ELSE delivered_at END,"
                             " next_attempt=?+30000*delivery_attempts WHERE id=? AND to_agent=? AND state='dispatching'"
                             " RETURNING state"));
    q.addBindValue(succeeded);
    q.addBindValue(succeeded);
    q.addBindValue(finished);
    q.addBindValue(finished);
    q.addBindValue(id);
    q.addBindValue(botId);
    return q.exec() && q.next() ? q.value(0).toString() : QString();
}

void TeamStore::holdDelivery(qint64 id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE agent_messages SET state='held' WHERE id=? AND state='queued'"));
    q.addBindValue(id);
    q.exec();
}

bool TeamStore::recoverDeliveries()
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE agent_messages SET state=CASE WHEN acked_at>0 THEN 'acked' "
                             "WHEN delivery_attempts>=4 THEN 'held' ELSE 'queued' END,"
                             " delivered_at=CASE WHEN acked_at>0 THEN ? ELSE delivered_at END WHERE state='dispatching'"));
    q.addBindValue(now());
    return q.exec();
}

bool TeamStore::link(const QString &a, const QString &b)
{
    if (a.isEmpty() || b.isEmpty() || a == b)
        return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT OR IGNORE INTO agent_links (a, b, created) VALUES (?,?,?)"));
    q.addBindValue(qMin(a, b));
    q.addBindValue(qMax(a, b));
    q.addBindValue(now());
    return q.exec();
}

bool TeamStore::unlink(const QString &a, const QString &b)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM agent_links WHERE a=? AND b=?"));
    q.addBindValue(qMin(a, b));
    q.addBindValue(qMax(a, b));
    return q.exec() && q.numRowsAffected() > 0;
}

bool TeamStore::linked(const QString &a, const QString &b)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT 1 FROM agent_links WHERE a=? AND b=?"));
    q.addBindValue(qMin(a, b));
    q.addBindValue(qMax(a, b));
    return q.exec() && q.next();
}

QJsonArray TeamStore::links()
{
    QJsonArray out;
    QSqlQuery q(m_db);
    q.exec(QStringLiteral("SELECT a, b, created FROM agent_links ORDER BY created"));
    while (q.next())
        out.append(QJsonObject{{QStringLiteral("a"), q.value(0).toString()},
                               {QStringLiteral("b"), q.value(1).toString()},
                               {QStringLiteral("created"), q.value(2).toLongLong()}});
    return out;
}

qint64 TeamStore::hold(const PriorityHold &h)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO priority_holds (requester, target, scope, until, reason, created) VALUES (?,?,?,?,?,?)"));
    q.addBindValue(h.requester);
    q.addBindValue(h.target);
    q.addBindValue(h.scope.isEmpty() ? QStringLiteral("*") : h.scope);
    q.addBindValue(h.until);
    q.addBindValue(h.reason);
    q.addBindValue(now());
    return q.exec() ? q.lastInsertId().toLongLong() : 0;
}

bool TeamStore::release(qint64 id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM priority_holds WHERE id=?"));
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() > 0;
}

QVector<PriorityHold> TeamStore::holds(const QString &target, qint64 nowMs)
{
    QVector<PriorityHold> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT id, requester, target, scope, until, reason FROM priority_holds"
                             " WHERE until>?%1 ORDER BY id").arg(target.isEmpty() ? QString() : QStringLiteral(" AND target=?")));
    q.addBindValue(nowMs > 0 ? nowMs : now());
    if (!target.isEmpty())
        q.addBindValue(target);
    if (q.exec())
        while (q.next())
            out << PriorityHold{q.value(0).toLongLong(), q.value(1).toString(), q.value(2).toString(),
                                q.value(3).toString(),   q.value(4).toLongLong(), q.value(5).toString()};
    return out;
}

bool TeamStore::putHeld(const QString &kind, const QString &key, const QJsonObject &value)
{
    if (!isOpen())
        return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT OR REPLACE INTO held (kind, key, value) VALUES (?,?,?)"));
    q.addBindValue(kind);
    q.addBindValue(key);
    q.addBindValue(QString::fromUtf8(QJsonDocument(value).toJson(QJsonDocument::Compact)));
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

bool TeamStore::dropHeld(const QString &kind, const QString &key)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM held WHERE kind=? AND key=?"));
    q.addBindValue(kind);
    q.addBindValue(key);
    return q.exec();
}

bool TeamStore::quarantinePendingTurns()
{
    if (!isOpen() || !QSqlQuery(m_db).exec(QStringLiteral("BEGIN IMMEDIATE"))) return false;
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral("INSERT INTO stopped_pending_turns(session_id,value) SELECT key,value FROM held WHERE kind='pending_turn'")) ||
        !q.exec(QStringLiteral("DELETE FROM held WHERE kind='pending_turn'")) || !m_db.commit()) {
        m_db.rollback();
        return false;
    }
    return true;
}

std::optional<QVector<QPair<qint64, QString>>> TeamStore::unreportedStoppedTurns()
{
    if (!isOpen()) return std::nullopt;
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral("SELECT id,session_id FROM stopped_pending_turns WHERE reported=0 ORDER BY id")))
        return std::nullopt;
    QVector<QPair<qint64, QString>> result;
    while (q.next()) result.append(qMakePair(q.value(0).toLongLong(), q.value(1).toString()));
    return result;
}

bool TeamStore::markStoppedTurnReported(qint64 id)
{
    if (!isOpen() || id <= 0) return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE stopped_pending_turns SET reported=1 WHERE id=? AND reported=0"));
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

std::optional<bool> TeamStore::heldExists(const QString &kind, const QString &key)
{
    if (!isOpen())
        return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT 1 FROM held WHERE kind=? AND key=?"));
    q.addBindValue(kind);
    q.addBindValue(key);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    return q.next();
}

bool TeamStore::heldEquals(const QString &kind, const QString &key, const QJsonObject &expected)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT 1 FROM held WHERE kind=? AND key=? AND value=?"));
    q.addBindValue(kind);
    q.addBindValue(key);
    q.addBindValue(QString::fromUtf8(QJsonDocument(expected).toJson(QJsonDocument::Compact)));
    return q.exec() && q.next();
}

bool TeamStore::readHeldRaw(const QString &kind, const QString &key, QString *value, bool *found)
{
    if (!isOpen() || !value || !found)
        return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT value FROM held WHERE kind=? AND key=?"));
    q.addBindValue(kind);
    q.addBindValue(key);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    *found = q.next();
    *value = *found ? q.value(0).toString() : QString();
    return true;
}

bool TeamStore::dropHeldIfRawEquals(const QString &kind, const QString &key, const QString &expected)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM held WHERE kind=? AND key=? AND value=?"));
    q.addBindValue(kind);
    q.addBindValue(key);
    q.addBindValue(expected);
    return q.exec() && q.numRowsAffected() == 1;
}

bool TeamStore::dropHeldIfEquals(const QString &kind, const QString &key, const QJsonObject &expected)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM held WHERE kind=? AND key=? AND value=?"));
    q.addBindValue(kind);
    q.addBindValue(key);
    q.addBindValue(QString::fromUtf8(QJsonDocument(expected).toJson(QJsonDocument::Compact)));
    return q.exec() && q.numRowsAffected() == 1;
}

QVector<QPair<QString, QJsonObject>> TeamStore::held(const QString &kind)
{
    QVector<QPair<QString, QJsonObject>> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT key, value FROM held WHERE kind=?"));
    q.addBindValue(kind);
    if (q.exec())
        while (q.next())
            out << qMakePair(q.value(0).toString(), QJsonDocument::fromJson(q.value(1).toString().toUtf8()).object());
    return out;
}

} // namespace jarvis
