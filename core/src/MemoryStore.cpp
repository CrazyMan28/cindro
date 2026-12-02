#include "jarvis/MemoryStore.h"
#include "jarvis/SchemaMigrator.h"
#include "jarvis/FtsQuery.h"
#include "jarvis/DataPaths.h"
#include "jarvis/Redactor.h"

#include <QJsonDocument>

#include <QDir>
#include <QFileInfo>
#include <QJsonArray>
#include <QRandomGenerator>
#include <QRegularExpression>
#include <QSet>
#include <QSqlError>
#include <QSqlQuery>
#include <QVariant>
#include <QSqlRecord>
#include <cstring>

namespace jarvis {

namespace {

QString genRandomId(const QString &prefix)
{
    auto *rng = QRandomGenerator::system();
    QByteArray bytes(12, Qt::Uninitialized);
    for (int i = 0; i < bytes.size(); ++i)
        bytes[i] = char(rng->bounded(256));
    return prefix + QString::fromLatin1(bytes.toHex());
}

QString genMemoryId() { return genRandomId(QStringLiteral("mem_")); }
QString genEntityId() { return genRandomId(QStringLiteral("ent_")); }
QString genLinkId() { return genRandomId(QStringLiteral("lnk_")); }

QString tagsToStorage(const QStringList &tags)
{
    QStringList cleaned;
    for (const QString &t : tags) {
        const QString s = t.trimmed();
        if (!s.isEmpty())
            cleaned << s;
    }
    return cleaned.join(QLatin1Char(' '));
}

QStringList tagsFromStorage(const QString &s)
{
    QStringList out;
    for (const QString &t : s.split(QLatin1Char(' '), Qt::SkipEmptyParts))
        out << t;
    return out;
}

// prefetch() is the AUTOMATIC per-turn context injection (jarvisd prepends it
// to every ordinary chat turn — see ControlServer::prefetchMemoryBlock/
// memorySystemBlock). Ordinary turns have no notion of "which agent/machine"
// they belong to, so scope=="agent" rows (stored via remember(text=...,
// agent="some-id")) must never surface here as ambient baseline context.
// prefetch() strips them with this helper first, then deliberately
// re-injects a bounded set of them ONLY when the query itself names a known
// agent (see MemoryStore::agentRefsMentionedIn() and kMaxAgentInject in
// prefetch()) — per-agent memory, not global memory, per the 2026-07-06
// redesign. As of that redesign, search()/recall() with an empty entityRef
// ALSO excludes scope=="agent" rows (see search()): only list() (raw/debug
// "show me everything") and an explicitly-scoped search()/recall(agent=...)
// still see them.
QVector<MemoryRow> excludeAgentScoped(const QVector<MemoryRow> &rows)
{
    QVector<MemoryRow> out;
    out.reserve(rows.size());
    for (const MemoryRow &r : rows) {
        if (r.scope != QStringLiteral("agent"))
            out.push_back(r);
    }
    return out;
}

// Every memory SELECT uses this column list + rowAt(), so a new column is one edit.
QString memCols(const QString &p = QString())
{
    static const QStringList cols = {
        QStringLiteral("id"), QStringLiteral("text"), QStringLiteral("tags"), QStringLiteral("created"),
        QStringLiteral("updated"), QStringLiteral("scope"), QStringLiteral("entity_ref"), QStringLiteral("kind"),
        QStringLiteral("domain"), QStringLiteral("owner"), QStringLiteral("shared"), QStringLiteral("pinned"),
        QStringLiteral("state"), QStringLiteral("superseded_by"), QStringLiteral("provenance"),
        QStringLiteral("confidence"), QStringLiteral("source_ref"), QStringLiteral("evidence"),
        QStringLiteral("derived_from"), QStringLiteral("verified")};
    QStringList out;
    for (const QString &c : cols)
        out << p + c;
    return out.join(QLatin1Char(','));
}
constexpr int kMemColCount = 20;

MemoryRow rowAt(const QSqlQuery &q)
{
    MemoryRow r;
    r.id = q.value(0).toString();
    r.text = q.value(1).toString();
    r.tags = tagsFromStorage(q.value(2).toString());
    r.created = q.value(3).toLongLong();
    r.updated = q.value(4).toLongLong();
    r.scope = q.value(5).toString();
    r.entityRef = q.value(6).toString();
    r.kind = q.value(7).toString().isEmpty() ? QStringLiteral("fact") : q.value(7).toString();
    r.domain = q.value(8).toString();
    r.owner = q.value(9).toString();
    r.shared = q.value(10).isNull() ? true : q.value(10).toInt() != 0;
    r.pinned = q.value(11).toInt() != 0;
    r.state = q.value(12).toString().isEmpty() ? QStringLiteral("active") : q.value(12).toString();
    r.supersededBy = q.value(13).toString();
    r.provenance = q.value(14).toString().isEmpty() ? QStringLiteral("user") : q.value(14).toString();
    r.confidence = q.value(15).isNull() ? 1.0 : q.value(15).toDouble();
    r.sourceRef = q.value(16).toString();
    r.evidence = QJsonDocument::fromJson(q.value(17).toString().toUtf8()).array();
    r.derivedFrom = q.value(18).toString();
    r.verified = q.value(19).toInt() != 0;
    return r;
}

const QStringList &proceduralKinds()
{
    static const QStringList k = {QStringLiteral("procedure"), QStringLiteral("engineering"),
                                  QStringLiteral("instruction")};
    return k;
}

} // namespace

QString MemoryRow::layer() const
{
    return proceduralKinds().contains(kind) ? QStringLiteral("procedural") : QStringLiteral("semantic");
}

QJsonObject MemoryEpisode::toJson() const
{
    return QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("session_id"), sessionId},
                       {QStringLiteral("bot"), bot}, {QStringLiteral("kind"), kind},
                       {QStringLiteral("title"), title}, {QStringLiteral("summary"), summary},
                       {QStringLiteral("evidence"), evidence}, {QStringLiteral("domain"), domain},
                       {QStringLiteral("project"), project}, {QStringLiteral("ts"), ts}};
}

QJsonObject MemoryRow::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("id"), id);
    o.insert(QStringLiteral("text"), text);
    QJsonArray t;
    for (const QString &tag : tags)
        t.append(tag);
    o.insert(QStringLiteral("tags"), t);
    o.insert(QStringLiteral("created"), created);
    o.insert(QStringLiteral("updated"), updated);
    if (scope != QStringLiteral("global"))
        o.insert(QStringLiteral("scope"), scope);
    if (!entityRef.isEmpty())
        o.insert(QStringLiteral("entityRef"), entityRef);
    if (score != 0.0)
        o.insert(QStringLiteral("score"), score);
    o.insert(QStringLiteral("kind"), kind);
    o.insert(QStringLiteral("layer"), layer());
    o.insert(QStringLiteral("domain"), domain);
    o.insert(QStringLiteral("owner"), owner);
    o.insert(QStringLiteral("shared"), shared);
    o.insert(QStringLiteral("pinned"), pinned);
    o.insert(QStringLiteral("state"), state);
    if (!supersededBy.isEmpty())
        o.insert(QStringLiteral("superseded_by"), supersededBy);
    o.insert(QStringLiteral("provenance"), provenance);
    o.insert(QStringLiteral("confidence"), confidence);
    if (!sourceRef.isEmpty())
        o.insert(QStringLiteral("source_ref"), sourceRef);
    if (!evidence.isEmpty())
        o.insert(QStringLiteral("evidence"), evidence);
    if (!derivedFrom.isEmpty())
        o.insert(QStringLiteral("derived_from"), derivedFrom);
    if (kind == QStringLiteral("engineering"))
        o.insert(QStringLiteral("verified"), verified);
    return o;
}

QJsonObject EntityRow::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("id"), id);
    o.insert(QStringLiteral("kind"), QStringLiteral("entity"));
    o.insert(QStringLiteral("name"), name);
    o.insert(QStringLiteral("type"), type);
    o.insert(QStringLiteral("scope"), scope);
    if (!projectRef.isEmpty())
        o.insert(QStringLiteral("projectRef"), projectRef);
    o.insert(QStringLiteral("created"), created);
    o.insert(QStringLiteral("updated"), updated);
    return o;
}

QJsonObject MemoryLink::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("from"), fromId);
    o.insert(QStringLiteral("fromType"), fromType);
    o.insert(QStringLiteral("to"), toId);
    o.insert(QStringLiteral("toType"), toType);
    o.insert(QStringLiteral("relation"), relation);
    o.insert(QStringLiteral("created"), created);
    return o;
}

MemoryStore::~MemoryStore()
{
    close();
}

QString MemoryStore::defaultDbPath()
{
    return dataDir() + QStringLiteral("/jarvis.db");
}

bool MemoryStore::open(const QString &dbPath, const QString &connectionName)
{
    const QString path = dbPath.isEmpty() ? defaultDbPath() : dbPath;

    const QFileInfo fi(path);
    QDir dir = fi.absoluteDir();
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

    exec(QStringLiteral("PRAGMA journal_mode=WAL"));
    if (!migrate())
        return false;
    // One-time-per-memory backfill: memories written before the knowledge
    // graph existed (or by an older binary) never went through add()'s
    // auto-extraction. Best-effort — a store that opens but can't backfill
    // still functions as a plain memory store.
    backfillEntityExtraction();

    // One-time check (not once-per-prefetch-call): seed the agent-scoped-rows
    // flag so agentRefsMentionedIn() can skip its table scan entirely on
    // every ordinary chat turn when this store has no agent-scoped memory at
    // all (the common case).
    {
        QSqlQuery q(m_db);
        if (q.exec(QStringLiteral(
                "SELECT EXISTS(SELECT 1 FROM memories WHERE scope='agent' LIMIT 1)")) &&
            q.next())
            m_hasAgentScopedRows = q.value(0).toBool();
    }
    return true;
}

bool MemoryStore::isOpen() const
{
    return m_db.isValid() && m_db.isOpen();
}

void MemoryStore::close()
{
    if (m_db.isOpen())
        m_db.close();
    m_db = QSqlDatabase();
    if (!m_connectionName.isEmpty() && QSqlDatabase::contains(m_connectionName)) {
        QSqlDatabase::removeDatabase(m_connectionName);
        m_connectionName.clear();
    }
}

bool MemoryStore::exec(const QString &sql, QString *err)
{
    QSqlQuery q(m_db);
    if (!q.exec(sql)) {
        const QString e = q.lastError().text();
        m_lastError = e;
        if (err)
            *err = e;
        return false;
    }
    return true;
}

bool MemoryStore::migrate()
{
    // E06.01: versioned migrations (component "memory"). Step 1 = idempotent
    // baseline that adopts any older jarvis.db shape; new changes go in step 2+.
    SchemaMigrator mig(m_db, QStringLiteral("memory"));
    mig.setBaselineProbeTable(QStringLiteral("memories"));
    mig.addStep(1, QStringLiteral("baseline: memories(+scope,entity_ref), memories_fts, entities, memory_links"),
                [](QSqlDatabase &db, QString *err) {
        using M = SchemaMigrator;
        if (!M::exec(db, QStringLiteral(
                "CREATE TABLE IF NOT EXISTS memories ("
                " id TEXT PRIMARY KEY,"
                " text TEXT NOT NULL,"
                " tags TEXT,"
                " created INTEGER,"
                " updated INTEGER)"), err))
            return false;
        // Additive scope columns (agent-scoped memory). Existing rows default to
        // scope='global', entity_ref='' -- untouched and recalled exactly as before.
        if (!M::addColumnIfMissing(db, QStringLiteral("memories"), QStringLiteral("scope"),
                                   QStringLiteral("TEXT NOT NULL DEFAULT 'global'"), err) ||
            !M::addColumnIfMissing(db, QStringLiteral("memories"), QStringLiteral("entity_ref"),
                                   QStringLiteral("TEXT"), err))
            return false;
        // FTS5 virtual table mirroring text+tags, kept in sync manually (no
        // external-content table). FTS5 missing is a hard failure here.
        if (!M::exec(db, QStringLiteral(
                "CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts"
                " USING fts5(id UNINDEXED, text, tags)"), err))
            return false;
        // Knowledge graph (jarvis#70 phase 1): entities + directed links.
        return M::exec(db, QStringLiteral(
                   "CREATE TABLE IF NOT EXISTS entities ("
                   " id TEXT PRIMARY KEY,"
                   " name TEXT NOT NULL,"
                   " type TEXT NOT NULL DEFAULT 'misc',"
                   " scope TEXT NOT NULL DEFAULT 'global',"
                   " project_ref TEXT,"
                   " created INTEGER,"
                   " updated INTEGER)"), err) &&
               M::exec(db, QStringLiteral(
                   "CREATE UNIQUE INDEX IF NOT EXISTS entities_name_type_idx"
                   " ON entities(name COLLATE NOCASE, type)"), err) &&
               M::exec(db, QStringLiteral(
                   "CREATE TABLE IF NOT EXISTS memory_links ("
                   " id TEXT PRIMARY KEY,"
                   " from_id TEXT NOT NULL,"
                   " from_type TEXT NOT NULL,"
                   " to_id TEXT NOT NULL,"
                   " to_type TEXT NOT NULL,"
                   " relation TEXT NOT NULL DEFAULT 'relates_to',"
                   " created INTEGER)"), err) &&
               M::exec(db, QStringLiteral(
                   "CREATE UNIQUE INDEX IF NOT EXISTS memory_links_edge_idx"
                   " ON memory_links(from_id, to_id, relation)"), err) &&
               M::exec(db, QStringLiteral(
                   "CREATE INDEX IF NOT EXISTS memory_links_to_idx ON memory_links(to_id)"), err);
    });
    // E16 step 2: typed, owned, revisable memories + the other layers' tables.
    // Existing rows are kept and typed (E16.22): provenance "imported", kind
    // from their tags, agent-scoped rows keep their scope.
    mig.addStep(2, QStringLiteral("E16 layered memory: typed columns, revisions, episodes, usage, compactions, embeddings"),
                [](QSqlDatabase &db, QString *err) {
        using M = SchemaMigrator;
        const QList<QPair<QString, QString>> cols = {
            {QStringLiteral("kind"), QStringLiteral("TEXT NOT NULL DEFAULT 'fact'")},
            {QStringLiteral("domain"), QStringLiteral("TEXT NOT NULL DEFAULT ''")},
            {QStringLiteral("owner"), QStringLiteral("TEXT NOT NULL DEFAULT ''")},
            {QStringLiteral("shared"), QStringLiteral("INTEGER NOT NULL DEFAULT 1")},
            {QStringLiteral("pinned"), QStringLiteral("INTEGER NOT NULL DEFAULT 0")},
            {QStringLiteral("state"), QStringLiteral("TEXT NOT NULL DEFAULT 'active'")},
            {QStringLiteral("superseded_by"), QStringLiteral("TEXT")},
            {QStringLiteral("provenance"), QStringLiteral("TEXT NOT NULL DEFAULT 'user'")},
            {QStringLiteral("confidence"), QStringLiteral("REAL NOT NULL DEFAULT 1.0")},
            {QStringLiteral("source_ref"), QStringLiteral("TEXT")},
            {QStringLiteral("evidence"), QStringLiteral("TEXT")},
            {QStringLiteral("derived_from"), QStringLiteral("TEXT")},
            {QStringLiteral("verified"), QStringLiteral("INTEGER NOT NULL DEFAULT 0")}};
        for (const auto &c : cols)
            if (!M::addColumnIfMissing(db, QStringLiteral("memories"), c.first, c.second, err))
                return false;
        return M::exec(db, QStringLiteral("UPDATE memories SET provenance='imported'"), err) &&
               M::exec(db, QStringLiteral(
                   "UPDATE memories SET kind='preference' WHERE (' '||tags||' ') LIKE '% preference %'"
                   " OR (' '||tags||' ') LIKE '% pref %'"), err) &&
               M::exec(db, QStringLiteral(
                   "UPDATE memories SET kind='engineering' WHERE (' '||tags||' ') LIKE '% bug %'"
                   " OR (' '||tags||' ') LIKE '% engineering %' OR (' '||tags||' ') LIKE '% debug %'"), err) &&
               M::exec(db, QStringLiteral(
                   "UPDATE memories SET kind='procedure' WHERE (' '||tags||' ') LIKE '% howto %'"
                   " OR (' '||tags||' ') LIKE '% procedure %' OR (' '||tags||' ') LIKE '% workflow %'"), err) &&
               M::exec(db, QStringLiteral(
                   "UPDATE memories SET kind='person' WHERE (' '||tags||' ') LIKE '% person %'"), err) &&
               M::exec(db, QStringLiteral("UPDATE memories SET kind='project' WHERE kind='fact' AND scope='project'"), err) &&
               M::exec(db, QStringLiteral("CREATE INDEX IF NOT EXISTS memories_owner_idx ON memories(owner, state)"), err) &&
               M::exec(db, QStringLiteral(
                   "CREATE TABLE IF NOT EXISTS memory_revisions (id INTEGER PRIMARY KEY AUTOINCREMENT,"
                   " memory_id TEXT NOT NULL, text TEXT NOT NULL, tags TEXT, kind TEXT, at INTEGER,"
                   " by TEXT, reason TEXT)"), err) &&
               M::exec(db, QStringLiteral("CREATE INDEX IF NOT EXISTS memory_revisions_idx ON memory_revisions(memory_id)"), err) &&
               M::exec(db, QStringLiteral(
                   "CREATE TABLE IF NOT EXISTS memory_episodes (id INTEGER PRIMARY KEY AUTOINCREMENT,"
                   " session_id TEXT, bot TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, title TEXT, summary TEXT,"
                   " evidence TEXT, domain TEXT NOT NULL DEFAULT '', project TEXT NOT NULL DEFAULT '', ts INTEGER)"), err) &&
               M::exec(db, QStringLiteral("CREATE INDEX IF NOT EXISTS memory_episodes_ts ON memory_episodes(ts)"), err) &&
               M::exec(db, QStringLiteral(
                   "CREATE TABLE IF NOT EXISTS memory_usage (id INTEGER PRIMARY KEY AUTOINCREMENT,"
                   " session_id TEXT NOT NULL, epoch TEXT NOT NULL DEFAULT '', turn INTEGER, memory_id TEXT,"
                   " layer TEXT, reason TEXT, tokens INTEGER, ts INTEGER)"), err) &&
               M::exec(db, QStringLiteral("CREATE INDEX IF NOT EXISTS memory_usage_sess ON memory_usage(session_id, epoch)"), err) &&
               M::exec(db, QStringLiteral(
                   "CREATE TABLE IF NOT EXISTS memory_compactions (id INTEGER PRIMARY KEY AUTOINCREMENT,"
                   " session_id TEXT NOT NULL, ts INTEGER, before_tokens INTEGER, after_tokens INTEGER,"
                   " dropped INTEGER, kept TEXT, summary TEXT)"), err) &&
               M::exec(db, QStringLiteral(
                   "CREATE TABLE IF NOT EXISTS memory_embeddings (memory_id TEXT PRIMARY KEY, dims INTEGER, vec BLOB)"), err);
    });
    const SchemaMigrator::Result r = mig.run();
    if (!r.ok)
        m_lastError = r.error;
    return r.ok;
}

QString MemoryStore::add(const QString &text, const QStringList &tags, const QString &id,
                         const QString &scope, const QString &entityRef)
{
    // An existing id (a re-pulled report, the "user-name" slot): a superseded
    // row stays superseded (the correction wins); an active typed row keeps its
    // kind / owner / provenance and only gets the new text.
    if (!id.isEmpty())
        if (const auto cur = get(id)) {
            if (cur->state == QStringLiteral("superseded"))
                return id;
            if (cur->text == text && cur->tags == tags)
                return id;
            return replace(id, text, tags, QStringLiteral("import"), QStringLiteral("re-added")) ? id : QString();
        }
    MemoryWrite w;
    w.scope = scope.isEmpty() ? QStringLiteral("global") : scope;
    w.entityRef = entityRef;
    if (w.scope == QStringLiteral("project"))
        w.kind = QStringLiteral("project");
    return addTyped(text, tags, w, id);
}

bool MemoryStore::looksLikeCredential(const QString &text)
{
    if (Redactor::containsSecret(text))
        return true;
    // Prose the redactor (built for logs) leaves alone: "my password is hunter2",
    // "the wifi passcode: 1234", "recovery code 8f2k-…".
    static const QRegularExpression prose(
        QStringLiteral("\\b(password|passcode|passphrase|pin code|pin|2fa code|otp|recovery code|backup code|"
                       "api key|secret key|private key|access token|refresh token)\\b[^\\n.]{0,20}?\\b(is|=|:|was)\\s*[\"']?\\S{4,}"),
        QRegularExpression::CaseInsensitiveOption);
    return prose.match(text).hasMatch();
}

QString MemoryStore::addTyped(const QString &text, const QStringList &tags, const MemoryWrite &w,
                              const QString &id)
{
    if (text.trimmed().isEmpty()) {
        m_lastError = QStringLiteral("memory text is empty");
        return QString();
    }
    if (looksLikeCredential(text) || looksLikeCredential(tags.join(QLatin1Char(' ')))) {
        m_lastError = QStringLiteral("credential: passwords, tokens and keys are never stored as memories "
                                     "(keep them in the vault)");
        return QString();
    }
    const QString memId = id.isEmpty() ? genMemoryId() : id;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const QString tagStr = tagsToStorage(tags);
    const QString effectiveScope = w.scope.isEmpty() ? QStringLiteral("global") : w.scope;
    {
        QSqlQuery q(m_db);
        q.prepare(QStringLiteral(
            "INSERT INTO memories (id,text,tags,created,updated,scope,entity_ref,kind,domain,owner,shared,pinned,"
            " state,provenance,confidence,source_ref,evidence,derived_from,verified)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'active',?,?,?,?,?,?)"
            " ON CONFLICT(id) DO UPDATE SET text=excluded.text, tags=excluded.tags,"
            " updated=excluded.updated, scope=excluded.scope, entity_ref=excluded.entity_ref,"
            " kind=excluded.kind, domain=excluded.domain, owner=excluded.owner, shared=excluded.shared,"
            " state='active', provenance=excluded.provenance, confidence=excluded.confidence,"
            " source_ref=excluded.source_ref, evidence=excluded.evidence, verified=excluded.verified"));
        q.addBindValue(memId);
        q.addBindValue(text);
        q.addBindValue(tagStr);
        q.addBindValue(now);
        q.addBindValue(now);
        q.addBindValue(effectiveScope);
        q.addBindValue(w.entityRef.isNull() ? QStringLiteral("") : w.entityRef);
        q.addBindValue(w.kind.isEmpty() ? QStringLiteral("fact") : w.kind);
        q.addBindValue(w.domain.isNull() ? QStringLiteral("") : w.domain);
        q.addBindValue(w.owner.isNull() ? QStringLiteral("") : w.owner);
        q.addBindValue(w.shared ? 1 : 0);
        q.addBindValue(w.pinned ? 1 : 0);
        q.addBindValue(w.provenance.isEmpty() ? QStringLiteral("user") : w.provenance);
        q.addBindValue(w.confidence);
        q.addBindValue(w.sourceRef.isNull() ? QStringLiteral("") : w.sourceRef);
        q.addBindValue(w.evidence.isEmpty() ? QStringLiteral("") :
                       QString::fromUtf8(QJsonDocument(w.evidence).toJson(QJsonDocument::Compact)));
        q.addBindValue(w.derivedFrom.isNull() ? QStringLiteral("") : w.derivedFrom);
        q.addBindValue(w.verified ? 1 : 0);
        if (!q.exec()) {
            m_lastError = q.lastError().text();
            return QString();
        }
        if (effectiveScope == QStringLiteral("agent"))
            m_hasAgentScopedRows = true;
    }
    {
        QSqlQuery del(m_db);
        del.prepare(QStringLiteral("DELETE FROM memories_fts WHERE id=?"));
        del.addBindValue(memId);
        del.exec();
        QSqlQuery ins(m_db);
        ins.prepare(QStringLiteral("INSERT INTO memories_fts (id,text,tags) VALUES (?,?,?)"));
        ins.addBindValue(memId);
        ins.addBindValue(text);
        ins.addBindValue(tagStr);
        if (!ins.exec())
            m_lastError = ins.lastError().text();
    }
    relink(memId, text, tags);
    return memId;
}

// E16.01: a memory's auto-extracted edges are rebuilt from its CURRENT text +
// tags (an edit no longer leaves links to entities it stopped mentioning);
// hand-made links (memory.link, relation outside the auto set) are kept.
void MemoryStore::relink(const QString &memId, const QString &text, const QStringList &tags)
{
    QSqlQuery d(m_db);
    d.prepare(QStringLiteral("DELETE FROM memory_links WHERE from_id=? AND relation IN ('part_of','tagged','mentions')"));
    d.addBindValue(memId);
    d.exec();
    autoExtractEntities(memId, text, tags);
    pruneOrphanEntities();
}

void MemoryStore::pruneOrphanEntities()
{
    exec(QStringLiteral("DELETE FROM entities WHERE id NOT IN (SELECT from_id FROM memory_links)"
                        " AND id NOT IN (SELECT to_id FROM memory_links)"));
}

void MemoryStore::addRevision(const MemoryRow &old, const QString &by, const QString &reason)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO memory_revisions (memory_id,text,tags,kind,at,by,reason) VALUES (?,?,?,?,?,?,?)"));
    q.addBindValue(old.id);
    q.addBindValue(old.text);
    q.addBindValue(tagsToStorage(old.tags));
    q.addBindValue(old.kind);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(by.isEmpty() ? QStringLiteral("user") : by);
    q.addBindValue(reason.isNull() ? QStringLiteral("") : reason);
    q.exec();
}

bool MemoryStore::replace(const QString &id, const QString &text, const QStringList &tags)
{
    return replace(id, text, tags, QStringLiteral("user"), QString());
}

bool MemoryStore::replace(const QString &id, const QString &text, const QStringList &tags,
                          const QString &by, const QString &reason)
{
    m_embValid = false;
    const auto old = get(id);
    if (!old) {
        m_lastError = QStringLiteral("no such memory: ") + id;
        return false;
    }
    if (text.trimmed().isEmpty()) {
        m_lastError = QStringLiteral("memory text is empty");
        return false;
    }
    if (looksLikeCredential(text) || looksLikeCredential(tags.join(QLatin1Char(' ')))) {
        m_lastError = QStringLiteral("credential: passwords, tokens and keys are never stored as memories");
        return false;
    }
    if (old->text != text || old->tags != tags)
        addRevision(*old, by, reason);
    // E16.01: scope, entity_ref, kind, owner, domain ... are kept (the old
    // add()-based replace reset them to global).
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE memories SET text=?, tags=?, updated=? WHERE id=?"));
    q.addBindValue(text);
    q.addBindValue(tagsToStorage(tags));
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    QSqlQuery del(m_db);
    del.prepare(QStringLiteral("DELETE FROM memories_fts WHERE id=?"));
    del.addBindValue(id);
    del.exec();
    QSqlQuery ins(m_db);
    ins.prepare(QStringLiteral("INSERT INTO memories_fts (id,text,tags) VALUES (?,?,?)"));
    ins.addBindValue(id);
    ins.addBindValue(text);
    ins.addBindValue(tagsToStorage(tags));
    ins.exec();
    exec(QStringLiteral("DELETE FROM memory_embeddings WHERE memory_id='%1'").arg(QString(id).replace(QLatin1Char('\''), QStringLiteral("''"))));
    relink(id, text, tags);
    return true;
}

QString MemoryStore::supersede(const QString &oldId, const QString &text, const QStringList &tags,
                               const QString &by, const QString &reason)
{
    m_embValid = false;
    const auto old = get(oldId);
    if (!old) {
        m_lastError = QStringLiteral("no such memory: ") + oldId;
        return QString();
    }
    MemoryWrite w;
    w.kind = old->kind;
    w.domain = old->domain;
    w.owner = old->owner;
    w.shared = old->shared;
    w.pinned = old->pinned;
    w.scope = old->scope;
    w.entityRef = old->entityRef;
    // Who corrected it decides the new version's provenance: the user's own
    // correction is "user"; a bot's is machine-written ("model").
    w.provenance = (by.isEmpty() || by == QStringLiteral("user")) ? QStringLiteral("user") : QStringLiteral("model");
    w.confidence = w.provenance == QStringLiteral("user") ? 1.0 : old->confidence;
    w.sourceRef = old->sourceRef;
    w.evidence = old->evidence;
    w.verified = old->verified;
    const QString nid = addTyped(text, tags.isEmpty() ? old->tags : tags, w);
    if (nid.isEmpty())
        return QString();
    addRevision(*old, by, reason.isEmpty() ? QStringLiteral("superseded") : reason);
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE memories SET state='superseded', superseded_by=?, pinned=0, updated=? WHERE id=?"));
    q.addBindValue(nid);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(oldId);
    q.exec();
    // The old fact leaves search (it stays readable through revisions()).
    QSqlQuery f(m_db);
    f.prepare(QStringLiteral("DELETE FROM memories_fts WHERE id=?"));
    f.addBindValue(oldId);
    f.exec();
    return nid;
}

QJsonArray MemoryStore::revisions(const QString &id)
{
    QJsonArray out;
    // Walk back through the supersede chain: id, its predecessors, theirs ...
    QStringList chain = {id};
    QSet<QString> seen = {id};
    for (int i = 0; i < chain.size() && chain.size() < 64; ++i) {
        QSqlQuery q(m_db);
        q.prepare(QStringLiteral("SELECT id FROM memories WHERE superseded_by=?"));
        q.addBindValue(chain[i]);
        if (q.exec())
            while (q.next())
                if (!seen.contains(q.value(0).toString())) {
                    seen.insert(q.value(0).toString());
                    chain << q.value(0).toString();
                }
    }
    for (const QString &mid : chain) {
        if (mid != id)
            if (auto r = get(mid))
                out.append(QJsonObject{{QStringLiteral("memory_id"), mid}, {QStringLiteral("text"), r->text},
                                       {QStringLiteral("state"), r->state}, {QStringLiteral("at"), r->updated},
                                       {QStringLiteral("superseded_by"), r->supersededBy},
                                       {QStringLiteral("kind"), QStringLiteral("superseded")}});
        QSqlQuery q(m_db);
        q.prepare(QStringLiteral("SELECT text,tags,kind,at,by,reason FROM memory_revisions WHERE memory_id=? ORDER BY id DESC"));
        q.addBindValue(mid);
        if (q.exec())
            while (q.next())
                out.append(QJsonObject{{QStringLiteral("memory_id"), mid}, {QStringLiteral("text"), q.value(0).toString()},
                                       {QStringLiteral("tags"), q.value(1).toString()}, {QStringLiteral("at"), q.value(3).toLongLong()},
                                       {QStringLiteral("by"), q.value(4).toString()}, {QStringLiteral("reason"), q.value(5).toString()},
                                       {QStringLiteral("kind"), QStringLiteral("edit")}});
    }
    return out;
}

bool MemoryStore::setPinned(const QString &id, bool on)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE memories SET pinned=? WHERE id=? AND state='active'"));
    q.addBindValue(on ? 1 : 0);
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() > 0;
}

bool MemoryStore::setShared(const QString &id, bool on)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE memories SET shared=? WHERE id=?"));
    q.addBindValue(on ? 1 : 0);
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() > 0;
}

// E16.21: deleting a memory removes every trace — its FTS row, graph edges
// (both directions), embedding, revisions, usage records, the superseded
// versions before it and anything derived from it; orphaned entities go too.
bool MemoryStore::remove(const QString &id)
{
    m_embValid = false;
    if (!get(id)) {
        // FTS/links can still hold a stale row for an id that is already gone.
        QSqlQuery f(m_db);
        f.prepare(QStringLiteral("DELETE FROM memories_fts WHERE id=?"));
        f.addBindValue(id);
        f.exec();
        return false;
    }
    QStringList doomed = {id};
    QSet<QString> seen = {id};
    for (int i = 0; i < doomed.size() && doomed.size() < 512; ++i) {
        QSqlQuery q(m_db);
        q.prepare(QStringLiteral("SELECT id FROM memories WHERE superseded_by=? OR derived_from=?"));
        q.addBindValue(doomed[i]);
        q.addBindValue(doomed[i]);
        if (q.exec())
            while (q.next())
                if (!seen.contains(q.value(0).toString())) {
                    seen.insert(q.value(0).toString());
                    doomed << q.value(0).toString();
                }
    }
    m_db.transaction();
    for (const QString &d : doomed) {
        static const char *const stmts[] = {
            "DELETE FROM memories WHERE id=?",
            "DELETE FROM memories_fts WHERE id=?",
            "DELETE FROM memory_revisions WHERE memory_id=?",
            "DELETE FROM memory_embeddings WHERE memory_id=?",
            "DELETE FROM memory_usage WHERE memory_id=?",
        };
        for (const char *sql : stmts) {
            QSqlQuery q(m_db);
            q.prepare(QString::fromLatin1(sql));
            q.addBindValue(d);
            q.exec();
        }
        QSqlQuery l(m_db);
        l.prepare(QStringLiteral("DELETE FROM memory_links WHERE from_id=? OR to_id=?"));
        l.addBindValue(d);
        l.addBindValue(d);
        l.exec();
    }
    m_db.commit();
    pruneOrphanEntities();
    return true;
}

int MemoryStore::traceCount(const QString &id)
{
    int n = 0;
    static const char *const stmts[] = {
        "SELECT COUNT(*) FROM memories WHERE id=?",
        "SELECT COUNT(*) FROM memories_fts WHERE id=?",
        "SELECT COUNT(*) FROM memory_revisions WHERE memory_id=?",
        "SELECT COUNT(*) FROM memory_embeddings WHERE memory_id=?",
        "SELECT COUNT(*) FROM memory_usage WHERE memory_id=?",
        "SELECT COUNT(*) FROM memory_links WHERE from_id=?",
        "SELECT COUNT(*) FROM memory_links WHERE to_id=?",
    };
    for (const char *sql : stmts) {
        QSqlQuery q(m_db);
        q.prepare(QString::fromLatin1(sql));
        q.addBindValue(id);
        if (q.exec() && q.next())
            n += q.value(0).toInt();
    }
    return n;
}

std::optional<MemoryRow> MemoryStore::get(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM memories WHERE id=?").arg(memCols()));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    if (!q.next())
        return std::nullopt;
    return rowAt(q);
}

// --- Knowledge graph (entities + links) -------------------------------

QString MemoryStore::upsertEntity(const QString &name, const QString &type,
                                  const QString &scope, const QString &projectRef)
{
    const QString n = name.trimmed();
    if (n.isEmpty())
        return QString();
    const QString ty = type.isEmpty() ? QStringLiteral("misc") : type;
    const QString sc = scope.isEmpty() ? QStringLiteral("global") : scope;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();

    // Look up an existing entity by case-insensitive name+type first, since
    // the upsert must only ever ADVANCE scope global->project, never demote
    // an already project-scoped entity back to global.
    QSqlQuery sel(m_db);
    sel.prepare(QStringLiteral(
        "SELECT id, scope FROM entities WHERE name = ? COLLATE NOCASE AND type = ?"));
    sel.addBindValue(n);
    sel.addBindValue(ty);
    if (sel.exec() && sel.next()) {
        const QString id = sel.value(0).toString();
        const QString existingScope = sel.value(1).toString();
        QSqlQuery upd(m_db);
        if (sc == QStringLiteral("project") && !projectRef.isEmpty()) {
            upd.prepare(QStringLiteral(
                "UPDATE entities SET scope=?, project_ref=?, updated=? WHERE id=?"));
            upd.addBindValue(sc);
            upd.addBindValue(projectRef);
        } else {
            upd.prepare(QStringLiteral(
                "UPDATE entities SET scope=?, updated=? WHERE id=?"));
            upd.addBindValue(existingScope);
        }
        upd.addBindValue(now);
        upd.addBindValue(id);
        upd.exec();
        return id;
    }

    const QString id = genEntityId();
    QSqlQuery ins(m_db);
    ins.prepare(QStringLiteral(
        "INSERT INTO entities (id,name,type,scope,project_ref,created,updated)"
        " VALUES (?,?,?,?,?,?,?)"));
    ins.addBindValue(id);
    ins.addBindValue(n);
    ins.addBindValue(ty);
    ins.addBindValue(sc);
    ins.addBindValue(sc == QStringLiteral("project") ? projectRef : QString());
    ins.addBindValue(now);
    ins.addBindValue(now);
    if (!ins.exec()) {
        m_lastError = ins.lastError().text();
        return QString();
    }
    return id;
}

std::optional<EntityRow> MemoryStore::getEntity(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "SELECT id,name,type,scope,project_ref,created,updated FROM entities WHERE id=?"));
    q.addBindValue(id);
    if (!q.exec() || !q.next())
        return std::nullopt;
    EntityRow r;
    r.id = q.value(0).toString();
    r.name = q.value(1).toString();
    r.type = q.value(2).toString();
    r.scope = q.value(3).toString();
    r.projectRef = q.value(4).toString();
    r.created = q.value(5).toLongLong();
    r.updated = q.value(6).toLongLong();
    return r;
}

QVector<EntityRow> MemoryStore::listEntities(int limit)
{
    QVector<EntityRow> out;
    QString sql = QStringLiteral(
        "SELECT id,name,type,scope,project_ref,created,updated FROM entities"
        " ORDER BY updated DESC");
    if (limit > 0)
        sql += QStringLiteral(" LIMIT ") + QString::number(limit);
    QSqlQuery q(m_db);
    if (!q.exec(sql)) {
        m_lastError = q.lastError().text();
        return out;
    }
    while (q.next()) {
        EntityRow r;
        r.id = q.value(0).toString();
        r.name = q.value(1).toString();
        r.type = q.value(2).toString();
        r.scope = q.value(3).toString();
        r.projectRef = q.value(4).toString();
        r.created = q.value(5).toLongLong();
        r.updated = q.value(6).toLongLong();
        out.push_back(r);
    }
    return out;
}

bool MemoryStore::link(const QString &fromId, const QString &fromType, const QString &toId,
                       const QString &toType, const QString &relation)
{
    if (fromId.isEmpty() || toId.isEmpty())
        return false;
    const QString rel = relation.isEmpty() ? QStringLiteral("relates_to") : relation;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "INSERT INTO memory_links (id,from_id,from_type,to_id,to_type,relation,created)"
        " VALUES (?,?,?,?,?,?,?)"
        " ON CONFLICT(from_id,to_id,relation) DO NOTHING"));
    q.addBindValue(genLinkId());
    q.addBindValue(fromId);
    q.addBindValue(fromType);
    q.addBindValue(toId);
    q.addBindValue(toType);
    q.addBindValue(rel);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

bool MemoryStore::unlink(const QString &fromId, const QString &toId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM memory_links WHERE from_id=? AND to_id=?"));
    q.addBindValue(fromId);
    q.addBindValue(toId);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

QVector<QString> MemoryStore::neighborIds(const QString &nodeId, int depth)
{
    QVector<QString> result;
    if (nodeId.isEmpty() || depth <= 0)
        return result;

    QSet<QString> visited{nodeId};
    QVector<QString> frontier{nodeId};
    for (int d = 0; d < depth && !frontier.isEmpty(); ++d) {
        QVector<QString> next;
        for (const QString &cur : frontier) {
            QSqlQuery q(m_db);
            q.prepare(QStringLiteral(
                "SELECT to_id FROM memory_links WHERE from_id=?"
                " UNION SELECT from_id FROM memory_links WHERE to_id=?"));
            q.addBindValue(cur);
            q.addBindValue(cur);
            if (!q.exec())
                continue;
            while (q.next()) {
                const QString nid = q.value(0).toString();
                if (!visited.contains(nid)) {
                    visited.insert(nid);
                    result.push_back(nid);
                    next.push_back(nid);
                }
            }
        }
        frontier = next;
    }
    return result;
}

QJsonObject MemoryStore::graph(const QString &rootId, int depth)
{
    constexpr int kMaxNodes = 300;

    // Empty rootId == the overview: seed with EVERY entity and memory (not
    // just BFS-reachable ones) so isolated nodes and their edges still show
    // up. depth only matters for the rooted-subgraph case below.
    QVector<QString> seeds;
    if (rootId.isEmpty()) {
        for (const EntityRow &e : listEntities(kMaxNodes))
            seeds << e.id;
        for (const MemoryRow &m : list(kMaxNodes))
            seeds << m.id;
    } else {
        seeds << rootId;
    }

    QSet<QString> visited;
    for (const QString &s : seeds)
        visited.insert(s);
    QVector<QString> frontier = seeds;
    for (int d = 0; d < depth && !frontier.isEmpty() && visited.size() < kMaxNodes; ++d) {
        QVector<QString> next;
        for (const QString &cur : frontier) {
            if (visited.size() >= kMaxNodes)
                break;
            for (const QString &nid : neighborIds(cur, 1)) {
                if (visited.size() >= kMaxNodes)
                    break;
                if (!visited.contains(nid)) {
                    visited.insert(nid);
                    next.push_back(nid);
                }
            }
        }
        frontier = next;
    }

    // Entities are ALWAYS "ent_"-prefixed (only genEntityId() mints them), but
    // a memory id is caller-controlled (add(text,tags,id) — e.g. the daemon's
    // self-curated "user-name" slot) and need not start with "mem_". So
    // entity-prefix is authoritative; anything else is a memory-id candidate.
    QJsonArray nodesArr;
    for (const QString &id : visited) {
        if (id.startsWith(QStringLiteral("ent_"))) {
            if (auto r = getEntity(id))
                nodesArr.append(r->toJson());
        } else if (auto r = get(id)) {
            QJsonObject o = r->toJson();
            o.insert(QStringLiteral("kind"), QStringLiteral("memory"));
            nodesArr.append(o);
        }
    }

    QJsonArray edgesArr;
    {
        QSqlQuery q(m_db);
        if (q.exec(QStringLiteral("SELECT from_id,to_id,relation FROM memory_links"))) {
            while (q.next()) {
                const QString f = q.value(0).toString();
                const QString t = q.value(1).toString();
                if (visited.contains(f) && visited.contains(t)) {
                    QJsonObject e;
                    e.insert(QStringLiteral("from"), f);
                    e.insert(QStringLiteral("to"), t);
                    e.insert(QStringLiteral("relation"), q.value(2).toString());
                    edgesArr.append(e);
                }
            }
        }
    }

    QJsonObject out;
    out.insert(QStringLiteral("nodes"), nodesArr);
    out.insert(QStringLiteral("edges"), edgesArr);
    return out;
}

// Heuristic extraction (no NLP model): #tags become entity mentions (a
// "project:<name>" tag creates/attaches a scope=project entity instead), and
// runs of 2+ consecutive Capitalized Words in the text become "mentions"
// entities. Deliberately conservative — single capitalized words are too
// noisy (every sentence start) to be worth the false positives.
void MemoryStore::autoExtractEntities(const QString &memId, const QString &text,
                                      const QStringList &tags)
{
    for (const QString &tag : tags) {
        const QString t = tag.trimmed();
        if (t.isEmpty())
            continue;
        if (t.startsWith(QStringLiteral("project:"), Qt::CaseInsensitive)) {
            const QString projectName = t.mid(8).trimmed();
            if (projectName.isEmpty())
                continue;
            const QString entId = upsertEntity(projectName, QStringLiteral("project"),
                                               QStringLiteral("project"), projectName);
            if (!entId.isEmpty())
                link(memId, QStringLiteral("memory"), entId, QStringLiteral("entity"),
                    QStringLiteral("part_of"));
        } else {
            const QString entId = upsertEntity(t, QStringLiteral("topic"));
            if (!entId.isEmpty())
                link(memId, QStringLiteral("memory"), entId, QStringLiteral("entity"),
                    QStringLiteral("tagged"));
        }
    }

    static const QRegularExpression phraseRe(
        QStringLiteral("\\b[A-Z][a-zA-Z0-9]*(?:\\s+[A-Z][a-zA-Z0-9]*)+\\b"));
    QSet<QString> seen;
    int count = 0;
    auto it = phraseRe.globalMatch(text);
    while (it.hasNext() && count < 5) {
        const QString phrase = it.next().captured(0).trimmed();
        const QString key = phrase.toLower();
        if (phrase.isEmpty() || seen.contains(key))
            continue;
        seen.insert(key);
        const QString entId = upsertEntity(phrase, QStringLiteral("misc"));
        if (!entId.isEmpty()) {
            link(memId, QStringLiteral("memory"), entId, QStringLiteral("entity"),
                QStringLiteral("mentions"));
            ++count;
        }
    }
}

void MemoryStore::backfillEntityExtraction()
{
    struct Row { QString id; QString text; QString tags; };
    QVector<Row> rows;
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral(
            "SELECT m.id, m.text, m.tags FROM memories m"
            " WHERE NOT EXISTS (SELECT 1 FROM memory_links l WHERE l.from_id = m.id)")))
        return;
    while (q.next())
        rows.push_back({q.value(0).toString(), q.value(1).toString(), q.value(2).toString()});

    for (const Row &r : rows)
        autoExtractEntities(r.id, r.text, tagsFromStorage(r.tags));
}

QVector<MemoryRow> MemoryStore::list(int limit)
{
    QVector<MemoryRow> out;
    QSqlQuery q(m_db);
    QString sql = QStringLiteral("SELECT %1 FROM memories WHERE state='active' ORDER BY updated DESC").arg(memCols());
    if (limit > 0)
        sql += QStringLiteral(" LIMIT ") + QString::number(limit);
    if (!q.exec(sql)) {
        m_lastError = q.lastError().text();
        return out;
    }
    while (q.next()) {
        out.push_back(rowAt(q));
    }
    return out;
}

QVector<MemoryRow> MemoryStore::search(const QString &query, int limit, const QString &entityRef,
                                       bool includeAgentScoped)
{
    QVector<MemoryRow> out;
    if (limit <= 0)
        limit = 20;
    const bool scoped = !entityRef.isEmpty();

    const QString fts = toFtsQuery(query);
    if (!fts.isEmpty()) {
        QString sql = QStringLiteral(
            "SELECT %1, bm25(memories_fts) AS rank"
            " FROM memories_fts f JOIN memories m ON m.id=f.id"
            " WHERE memories_fts MATCH ? AND m.state='active'").arg(memCols(QStringLiteral("m.")));
        if (scoped)
            sql += QStringLiteral(" AND m.entity_ref = ?");
        else if (!includeAgentScoped)
            // Unscoped call: per-agent memories are only visible to a caller
            // that names the agent (entityRef set) — see search()'s doc
            // comment / the 2026-07-06 per-agent-memory redesign — UNLESS the
            // caller is a human-browse UI that opted in via includeAgentScoped.
            sql += QStringLiteral(" AND m.scope != 'agent'");
        sql += QStringLiteral(" ORDER BY rank ASC LIMIT ?");
        QSqlQuery q(m_db);
        q.prepare(sql);
        q.addBindValue(fts);
        if (scoped)
            q.addBindValue(entityRef);
        q.addBindValue(limit);
        if (q.exec()) {
            while (q.next()) {
                MemoryRow r = rowAt(q);
                const double rank = q.value(kMemColCount).toDouble();
                r.score = 1.0 / (1.0 + (rank < 0 ? -rank : rank));
                out.push_back(r);
            }
            if (!out.isEmpty())
                return out;
        } else {
            m_lastError = q.lastError().text();
        }
    }

    // Fallback: LIKE scan over text+tags (covers FTS-tokenless queries, empty
    // query, and any FTS error). Recency-ordered.
    QString sql = QStringLiteral(
        "SELECT %1 FROM memories WHERE state='active' AND (text LIKE ? OR tags LIKE ?)").arg(memCols());
    if (scoped)
        sql += QStringLiteral(" AND entity_ref = ?");
    else if (!includeAgentScoped)
        // Same unscoped exclusion (and human-browse opt-out) as the FTS branch above.
        sql += QStringLiteral(" AND scope != 'agent'");
    sql += QStringLiteral(" ORDER BY updated DESC LIMIT ?");
    QSqlQuery q(m_db);
    q.prepare(sql);
    const QString like = QStringLiteral("%") + query.trimmed() + QStringLiteral("%");
    q.addBindValue(like);
    q.addBindValue(like);
    if (scoped)
        q.addBindValue(entityRef);
    q.addBindValue(limit);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return out;
    }
    while (q.next()) {
        MemoryRow r = rowAt(q);
        r.score = 0.5; // unranked match
        out.push_back(r);
    }
    return out;
}

QStringList MemoryStore::agentRefsMentionedIn(const QString &query)
{
    QStringList out;
    if (query.trimmed().isEmpty())
        return out;
    // Cheap short-circuit: skip the full-table-scan DISTINCT query (and every
    // regex compile below) entirely when this store has never had a single
    // scope=="agent" memory written to it — the overwhelmingly common case,
    // and the hottest per-turn path in the daemon (prefetch() runs on every
    // ordinary chat turn).
    if (!m_hasAgentScopedRows)
        return out;

    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral(
            "SELECT DISTINCT entity_ref FROM memories WHERE scope='agent' AND entity_ref != ''")))
        return out;

    while (q.next()) {
        const QString ref = q.value(0).toString();
        if (ref.isEmpty())
            continue;
        // Own-token, case-insensitive match: \b alone treats '-' as a
        // non-word character, so "\bpve\b" would ALSO match inside the
        // unrelated, distinctly-registered agent "pve-backup" (the boundary
        // falls exactly on the hyphen). Require the char immediately before/
        // after the match (if any) to be neither a word char NOR '-', via
        // lookaround instead of \b, so a hyphen-prefixed/suffixed
        // continuation never counts as a boundary.
        const QRegularExpression wordRe(
            QStringLiteral("(?<![\\w-])") + QRegularExpression::escape(ref) +
                QStringLiteral("(?![\\w-])"),
            QRegularExpression::CaseInsensitiveOption);
        if (wordRe.match(query).hasMatch())
            out << ref;
    }
    // Deterministic order (SQL's DISTINCT gives none) so that when MULTIPLE
    // agents are mentioned in the same prefetch() call, the shared
    // kMaxAgentInject budget is distributed the same way every time — a
    // prerequisite for prefetch()'s fair round-robin injection, not just a
    // cosmetic nicety.
    out.sort();
    return out;
}

QVector<MemoryRow> MemoryStore::prefetch(const QString &query, int k)
{
    if (k <= 0)
        k = 6;

    // list() sees EVERY row (including scope=="agent" ones) by design — it's
    // the raw/debug listing and is deliberately left unfiltered (see its doc
    // comment) — so both places below that fall back to it must scrub
    // scope=="agent" rows themselves. search() with an empty entityRef
    // ALREADY excludes them at the SQL level (see search()'s doc comment /
    // the 2026-07-06 per-agent-memory redesign), so the query-driven branch
    // must NOT re-filter its result — doing so would be a no-op pass over
    // rows that are already filtered.
    QVector<MemoryRow> hits;
    if (query.trimmed().isEmpty()) {
        hits = excludeAgentScoped(list(k));
    } else {
        hits = search(query, k);
        if (hits.isEmpty())
            hits = excludeAgentScoped(list(k)); // no relevant match — still give recent context
    }

    QSet<QString> have;
    for (const MemoryRow &r : hits)
        have.insert(r.id);

    // Mention-based auto-recall: if the query clearly names one or more known
    // agents/paired-machines (each entity_ref appearing as its own token —
    // e.g. "let's check on pve"), pull those agents' own scoped memories in
    // too, IN ADDITION to the global-only hits above (never instead of them).
    // This is the one place scope=="agent" rows surface without an explicit
    // recall(agent=...)/search(entityRef=...) ask: a conversation that's
    // obviously about that machine shouldn't require re-naming it every turn
    // to see what's already known about it. A query naming no agent (or an
    // unrecognized one) injects nothing here, leaving the plain global-only
    // prefetch above untouched. Bounded to a small additive cap shared across
    // every agent mentioned (not per-agent), same spirit as kMaxExpand below
    // — but shared does NOT mean first-come-first-served: agentRefsMentionedIn()
    // returns its matches in a deterministic (alphabetical) order, and the
    // budget is distributed round-robin, one memory at a time, across every
    // mentioned agent. Without this, a turn naming two agents in the same
    // sentence could let whichever ref happens to iterate first (e.g. the one
    // with more stored rows) fully drain the shared cap, starving the other
    // mentioned agent of any injected memories at all.
    constexpr int kMaxAgentInject = 5;
    {
        const QStringList mentioned = agentRefsMentionedIn(query);
        if (!mentioned.isEmpty()) {
            QVector<QVector<MemoryRow>> perAgent;
            perAgent.reserve(mentioned.size());
            for (const QString &ref : mentioned)
                perAgent.push_back(search(QString(), kMaxAgentInject, ref));

            QVector<int> idx(perAgent.size(), 0);
            int injected = 0;
            bool progressed = true;
            while (injected < kMaxAgentInject && progressed) {
                progressed = false;
                for (int a = 0; a < perAgent.size() && injected < kMaxAgentInject; ++a) {
                    // Advance past any rows already present (dedup) so each
                    // agent still contributes its next NEW row this round,
                    // rather than being skipped for the round entirely.
                    while (idx[a] < perAgent[a].size()) {
                        const MemoryRow &r = perAgent[a][idx[a]];
                        ++idx[a];
                        if (have.contains(r.id))
                            continue;
                        have.insert(r.id);
                        hits.push_back(r);
                        ++injected;
                        progressed = true;
                        break; // one row per agent per round; move to the next agent
                    }
                }
            }
        }
    }

    // Graph-aware expansion: a memory sharing an entity (tag/topic/project)
    // with a top hit is relevant context even if its own text doesn't match
    // the query. Walk 2 hops (memory -> entity -> sibling memory) from each
    // of the top hits and fold in a bounded number of newly-discovered
    // memories so recall isn't limited to literal text matches.
    constexpr int kMaxExpand = 3;
    int added = 0;
    for (int i = 0; i < hits.size() && added < kMaxExpand; ++i) {
        for (const QString &nid : neighborIds(hits[i].id, 2)) {
            if (added >= kMaxExpand)
                break;
            // Entities are always "ent_"-prefixed; a memory id is not (e.g.
            // the daemon's caller-supplied "user-name" slot) — skip entities
            // by prefix, then try a memory lookup for everything else.
            if (have.contains(nid) || nid.startsWith(QStringLiteral("ent_")))
                continue;
            if (auto r = get(nid)) {
                have.insert(nid);
                // Same ambient-context rule applies to graph-expanded siblings:
                // an agent-scoped row must not ride in via a shared entity link
                // either, or the whole point of the filter above is defeated.
                if (r->scope != QStringLiteral("agent") && r->state == QStringLiteral("active")) {
                    hits.push_back(*r);
                    ++added;
                }
            }
        }
    }

    // Documented, enforced ceiling (see prefetch()'s header doc comment):
    // base k + up to kMaxAgentInject (mention injection) + up to kMaxExpand
    // (graph expansion). Each additive stage above already bounds itself, but
    // truncate here too so the contract is an explicit invariant of the
    // FINAL return value, not just an emergent property of today's stage
    // caps — a future change to either stage can never silently blow past
    // this without also touching this line.
    const int maxTotal = k + kMaxAgentInject + kMaxExpand;
    if (hits.size() > maxTotal)
        hits.resize(maxTotal);

    return hits;
}

// ---- E16: ACL'd reads ---------------------------------------------------------
// Bot reads see: active rows; the user's own rows ("" owner) and rows the bot
// owns, plus other bots' rows only when shared; and only domains the bot may
// read ("" general always). Paired-machine rows (scope=agent) stay out unless
// asked for by name, as before. The human browser sees everything.
QString MemoryStore::aclSql(const MemoryAccess &a, QVariantList *binds, const QString &p) const
{
    QString sql = QStringLiteral(" %1state='active'").arg(p);
    if (a.human)
        return sql;
    sql += QStringLiteral(" AND %1scope != 'agent'").arg(p);
    sql += QStringLiteral(" AND (%1owner='' OR %1owner=? OR %1shared=1)").arg(p);
    binds->append(a.bot);
    if (!a.domains.contains(QStringLiteral("*"))) {
        QStringList qs;
        for (const QString &d : a.domains) {
            qs << QStringLiteral("?");
            binds->append(d);
        }
        sql += qs.isEmpty() ? QStringLiteral(" AND %1domain=''").arg(p)
                            : QStringLiteral(" AND (%1domain='' OR %1domain IN (%2))").arg(p, qs.join(QLatin1Char(',')));
    }
    return sql;
}

bool MemoryStore::canRead(const MemoryRow &r, const MemoryAccess &a) const
{
    if (r.state != QStringLiteral("active"))
        return false;
    if (a.human)
        return true;
    if (r.scope == QStringLiteral("agent"))
        return false;
    if (!(r.owner.isEmpty() || r.owner == a.bot || r.shared))
        return false;
    return a.domains.contains(QStringLiteral("*")) || r.domain.isEmpty() || a.domains.contains(r.domain);
}

QVector<MemoryRow> MemoryStore::runRows(const QString &sql, const QVariantList &binds)
{
    QVector<MemoryRow> out;
    QSqlQuery q(m_db);
    q.prepare(sql);
    for (const QVariant &b : binds)
        q.addBindValue(b);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return out;
    }
    while (q.next()) {
        MemoryRow r = rowAt(q);
        if (q.record().count() > kMemColCount) {
            const double rank = q.value(kMemColCount).toDouble();
            r.score = 1.0 / (1.0 + (rank < 0 ? -rank : rank));
        }
        out.push_back(r);
    }
    return out;
}

static QString kindsSql(const QStringList &kinds, QVariantList *binds, const QString &p)
{
    if (kinds.isEmpty())
        return QString();
    QStringList qs;
    for (const QString &k : kinds) {
        qs << QStringLiteral("?");
        binds->append(k);
    }
    return QStringLiteral(" AND %1kind IN (%2)").arg(p, qs.join(QLatin1Char(',')));
}

QVector<MemoryRow> MemoryStore::searchFor(const QString &query, const MemoryAccess &a, int limit,
                                          const QStringList &kinds)
{
    if (limit <= 0)
        limit = 20;
    const QString fts = toFtsQuery(query);
    if (!fts.isEmpty()) {
        QVariantList binds{fts};
        QString sql = QStringLiteral("SELECT %1, bm25(memories_fts) AS rank FROM memories_fts f JOIN memories m ON m.id=f.id"
                                     " WHERE memories_fts MATCH ? AND").arg(memCols(QStringLiteral("m.")));
        sql += aclSql(a, &binds, QStringLiteral("m."));
        sql += kindsSql(kinds, &binds, QStringLiteral("m."));
        sql += QStringLiteral(" ORDER BY m.pinned DESC, rank ASC LIMIT ?");
        binds << limit;
        const QVector<MemoryRow> hits = runRows(sql, binds);
        if (!hits.isEmpty() || query.trimmed().isEmpty())
            return hits;
    }
    if (query.trimmed().isEmpty())
        return listFor(a, limit, kinds);
    QVariantList binds;
    const QString like = QStringLiteral("%") + query.trimmed() + QStringLiteral("%");
    binds << like << like;
    QString sql = QStringLiteral("SELECT %1 FROM memories WHERE (text LIKE ? OR tags LIKE ?) AND").arg(memCols());
    sql += aclSql(a, &binds, QString());
    sql += kindsSql(kinds, &binds, QString());
    sql += QStringLiteral(" ORDER BY pinned DESC, updated DESC LIMIT ?");
    binds << limit;
    QVector<MemoryRow> out = runRows(sql, binds);
    for (MemoryRow &r : out)
        r.score = 0.5;
    return out;
}

QVector<MemoryRow> MemoryStore::listFor(const MemoryAccess &a, int limit, const QStringList &kinds,
                                        const QString &owner, bool includeSuperseded)
{
    QVariantList binds;
    QString sql = QStringLiteral("SELECT %1 FROM memories WHERE").arg(memCols());
    QString acl = aclSql(a, &binds, QString());
    if (includeSuperseded && a.human)
        acl.replace(QStringLiteral("state='active'"), QStringLiteral("state IN ('active','superseded')"));
    sql += acl;
    sql += kindsSql(kinds, &binds, QString());
    if (!owner.isEmpty()) {
        sql += QStringLiteral(" AND owner=?");
        binds << (owner == QStringLiteral("user") ? QString(QStringLiteral("")) : owner);
    }
    sql += QStringLiteral(" ORDER BY pinned DESC, updated DESC");
    if (limit > 0) {
        sql += QStringLiteral(" LIMIT ?");
        binds << limit;
    }
    return runRows(sql, binds);
}

QVector<MemoryRow> MemoryStore::pinnedFor(const MemoryAccess &a, int limit, const QStringList &kinds)
{
    QVariantList binds;
    QString sql = QStringLiteral("SELECT %1 FROM memories WHERE pinned=1 AND").arg(memCols());
    sql += aclSql(a, &binds, QString());
    sql += kindsSql(kinds, &binds, QString());
    sql += QStringLiteral(" ORDER BY updated DESC LIMIT ?");
    binds << limit;
    return runRows(sql, binds);
}

// ---- episodes ------------------------------------------------------------------
qint64 MemoryStore::addEpisode(const MemoryEpisode &e)
{
    if (looksLikeCredential(e.summary) || looksLikeCredential(e.title)) {
        m_lastError = QStringLiteral("credential in episode");
        return 0;
    }
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO memory_episodes (session_id,bot,kind,title,summary,evidence,domain,project,ts)"
                             " VALUES (?,?,?,?,?,?,?,?,?)"));
    q.addBindValue(e.sessionId.isNull() ? QStringLiteral("") : e.sessionId);
    q.addBindValue(e.bot.isNull() ? QStringLiteral("") : e.bot);
    q.addBindValue(e.kind);
    q.addBindValue(e.title.left(300));
    q.addBindValue(e.summary.left(4000));
    q.addBindValue(QString::fromUtf8(QJsonDocument(e.evidence).toJson(QJsonDocument::Compact)));
    q.addBindValue(e.domain.isNull() ? QStringLiteral("") : e.domain);
    q.addBindValue(e.project.isNull() ? QStringLiteral("") : e.project);
    q.addBindValue(e.ts > 0 ? e.ts : QDateTime::currentMSecsSinceEpoch());
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return 0;
    }
    return q.lastInsertId().toLongLong();
}

QVector<MemoryEpisode> MemoryStore::timeline(const MemoryAccess &a, const QString &sessionId,
                                             const QString &kind, int limit, const QString &query)
{
    QVector<MemoryEpisode> out;
    QString sql = QStringLiteral("SELECT id,session_id,bot,kind,title,summary,evidence,domain,project,ts FROM memory_episodes WHERE 1=1");
    QVariantList binds;
    if (!sessionId.isEmpty()) {
        sql += QStringLiteral(" AND session_id=?");
        binds << sessionId;
    }
    if (!kind.isEmpty()) {
        sql += QStringLiteral(" AND kind=?");
        binds << kind;
    }
    if (!query.trimmed().isEmpty()) {
        sql += QStringLiteral(" AND (title LIKE ? OR summary LIKE ?)");
        const QString like = QStringLiteral("%") + query.trimmed() + QStringLiteral("%");
        binds << like << like;
    }
    if (!a.human) {
        // A bot sees its own episodes and the user's plain chats in its domains.
        sql += QStringLiteral(" AND (bot='' OR bot=? OR bot='exec')");
        binds << a.bot;
        if (!a.domains.contains(QStringLiteral("*"))) {
            QStringList qs;
            for (const QString &d : a.domains) {
                qs << QStringLiteral("?");
                binds << d;
            }
            sql += qs.isEmpty() ? QStringLiteral(" AND domain=''")
                                : QStringLiteral(" AND (domain='' OR domain IN (%1))").arg(qs.join(QLatin1Char(',')));
        }
    }
    sql += QStringLiteral(" ORDER BY ts DESC, id DESC LIMIT ?");
    binds << (limit > 0 ? limit : 50);
    QSqlQuery q(m_db);
    q.prepare(sql);
    for (const QVariant &b : binds)
        q.addBindValue(b);
    if (!q.exec())
        return out;
    while (q.next()) {
        MemoryEpisode e;
        e.id = q.value(0).toLongLong();
        e.sessionId = q.value(1).toString();
        e.bot = q.value(2).toString();
        e.kind = q.value(3).toString();
        e.title = q.value(4).toString();
        e.summary = q.value(5).toString();
        e.evidence = QJsonDocument::fromJson(q.value(6).toString().toUtf8()).array();
        e.domain = q.value(7).toString();
        e.project = q.value(8).toString();
        e.ts = q.value(9).toLongLong();
        out.push_back(e);
    }
    return out;
}

// ---- usage + compactions --------------------------------------------------------
void MemoryStore::recordUsage(const QString &sessionId, const QString &epoch, int turn, const QJsonArray &items)
{
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    m_db.transaction();
    for (const QJsonValue &v : items) {
        const QJsonObject o = v.toObject();
        QSqlQuery q(m_db);
        q.prepare(QStringLiteral("INSERT INTO memory_usage (session_id,epoch,turn,memory_id,layer,reason,tokens,ts) VALUES (?,?,?,?,?,?,?,?)"));
        q.addBindValue(sessionId);
        q.addBindValue(epoch.isNull() ? QStringLiteral("") : epoch);
        q.addBindValue(turn);
        q.addBindValue(o.value(QStringLiteral("id")).toString());
        q.addBindValue(o.value(QStringLiteral("layer")).toString());
        q.addBindValue(o.value(QStringLiteral("reason")).toString());
        q.addBindValue(o.value(QStringLiteral("tokens")).toInt());
        q.addBindValue(now);
        q.exec();
    }
    m_db.commit();
}

QJsonArray MemoryStore::usage(const QString &sessionId, int limit)
{
    QJsonArray out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT turn,memory_id,layer,reason,tokens,ts,epoch FROM memory_usage WHERE session_id=?"
                             " ORDER BY id DESC LIMIT ?"));
    q.addBindValue(sessionId);
    q.addBindValue(limit);
    if (q.exec())
        while (q.next())
            out.append(QJsonObject{{QStringLiteral("turn"), q.value(0).toInt()}, {QStringLiteral("id"), q.value(1).toString()},
                                   {QStringLiteral("layer"), q.value(2).toString()}, {QStringLiteral("reason"), q.value(3).toString()},
                                   {QStringLiteral("tokens"), q.value(4).toInt()}, {QStringLiteral("ts"), q.value(5).toLongLong()},
                                   {QStringLiteral("epoch"), q.value(6).toString()}});
    return out;
}

QSet<QString> MemoryStore::injectedIn(const QString &sessionId, const QString &epoch)
{
    QSet<QString> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT DISTINCT memory_id FROM memory_usage WHERE session_id=? AND epoch=?"));
    q.addBindValue(sessionId);
    q.addBindValue(epoch.isNull() ? QStringLiteral("") : epoch);
    if (q.exec())
        while (q.next())
            out.insert(q.value(0).toString());
    return out;
}

qint64 MemoryStore::recordCompaction(const QString &sessionId, const QJsonObject &c)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO memory_compactions (session_id,ts,before_tokens,after_tokens,dropped,kept,summary)"
                             " VALUES (?,?,?,?,?,?,?)"));
    q.addBindValue(sessionId);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(c.value(QStringLiteral("before_tokens")).toInt());
    q.addBindValue(c.value(QStringLiteral("after_tokens")).toInt());
    q.addBindValue(c.value(QStringLiteral("dropped")).toInt());
    q.addBindValue(QString::fromUtf8(QJsonDocument(c.value(QStringLiteral("kept")).toObject()).toJson(QJsonDocument::Compact)));
    q.addBindValue(c.value(QStringLiteral("summary")).toString().left(8000));
    if (!q.exec())
        return 0;
    return q.lastInsertId().toLongLong();
}

QJsonArray MemoryStore::compactions(const QString &sessionId, int limit)
{
    QJsonArray out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT id,ts,before_tokens,after_tokens,dropped,kept,summary FROM memory_compactions"
                             " WHERE session_id=? ORDER BY id DESC LIMIT ?"));
    q.addBindValue(sessionId);
    q.addBindValue(limit);
    if (q.exec())
        while (q.next())
            out.append(QJsonObject{{QStringLiteral("id"), q.value(0).toLongLong()}, {QStringLiteral("ts"), q.value(1).toLongLong()},
                                   {QStringLiteral("before_tokens"), q.value(2).toInt()}, {QStringLiteral("after_tokens"), q.value(3).toInt()},
                                   {QStringLiteral("dropped"), q.value(4).toInt()},
                                   {QStringLiteral("kept"), QJsonDocument::fromJson(q.value(5).toString().toUtf8()).object()},
                                   {QStringLiteral("summary"), q.value(6).toString()}});
    return out;
}

bool MemoryStore::setEmbedding(const QString &id, const QVector<float> &v)
{
    m_embValid = false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT OR REPLACE INTO memory_embeddings (memory_id,dims,vec) VALUES (?,?,?)"));
    q.addBindValue(id);
    q.addBindValue(int(v.size()));
    q.addBindValue(QByteArray(reinterpret_cast<const char *>(v.constData()), int(v.size() * sizeof(float))));
    return q.exec();
}

QHash<QString, QVector<float>> MemoryStore::embeddings()
{
    // Cached: hybrid search runs on every turn; the table only changes on a
    // write (setEmbedding / replace / supersede / remove clear the cache).
    if (m_embValid)
        return m_embCache;
    QHash<QString, QVector<float>> out;
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral("SELECT e.memory_id, e.dims, e.vec FROM memory_embeddings e JOIN memories m ON m.id=e.memory_id"
                               " WHERE m.state='active'")))
        return out;
    while (q.next()) {
        const int dims = q.value(1).toInt();
        const QByteArray b = q.value(2).toByteArray();
        if (dims <= 0 || b.size() != int(dims * sizeof(float)))
            continue;
        QVector<float> v(dims);
        std::memcpy(v.data(), b.constData(), b.size());
        out.insert(q.value(0).toString(), v);
    }
    m_embCache = out;
    m_embValid = true;
    return out;
}

QString MemoryStore::renderPromptBlock(const QVector<MemoryRow> &memories)
{
    if (memories.isEmpty())
        return QString();
    QString block = QStringLiteral(
        "## Relevant memory (Cindro long-term memory)\n"
        "These are facts you have previously saved. Use them if relevant; do not "
        "repeat them verbatim unless asked.\n");
    for (const MemoryRow &m : memories) {
        block += QStringLiteral("- ") + m.text;
        if (!m.tags.isEmpty())
            block += QStringLiteral("  [") + m.tags.join(QLatin1Char(',')) + QStringLiteral("]");
        block += QLatin1Char('\n');
    }
    return block;
}

} // namespace jarvis
