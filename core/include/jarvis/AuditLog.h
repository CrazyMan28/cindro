#pragma once

// AuditLog — HERMES_FEATURES.md §5 (audit log + risk gate), hardened in E07.01.
//
// Every tool/action Jarvis takes is logged to a SQLite `audit` table in
// jarvis.db: {ts, tool, ok, risk, summary, (optional) remote, session_id}. The
// desktop/phone surface the last ~N entries via the `audit.list` method. The
// risk tier (low|medium|high) is the same vocabulary the prompt-injection gate
// (InjectionGuard) and the device capability tiers use; high-risk actions
// (system control, take-over, ssh) ride the existing approval cards.
//
// E07.01 — tamper evidence, redaction, export:
//  * Hash chain: every row stores prev_hash (the previous row's hash, or 64
//    zeros for the first row) and hash = SHA-256 over a length-prefixed
//    encoding of (id, ts, tool, ok, risk, summary, session_id, remote, actor,
//    prev_hash) -- see rowHash(). Editing any field (including WHO did it),
//    deleting or reordering any row breaks the chain at that row; verify()
//    reports the first bad id. Truncating the tail is caught by passing a
//    previously recorded head (id + hash) as the anchor (the backup manifest
//    records one).
//  * Actor (E44.02): "admin" (admin-token client), "engine" (engine-token
//    holder), "device:<id>" (paired phone) or "daemon" (internal). Stamped from
//    the actor provider the daemon installs, or passed to recordAs(). Never
//    empty on disk: a row without one is stored/normalised as "daemon".
//  * Redaction: summaries pass through Redactor before they are stored, so a
//    token or password that ends up in an action summary never reaches disk.
//    Rows that predate the chain are redacted when the chain is backfilled
//    (schema step audit v2).
//  * Export: exportJsonl() writes one JSON object per row, oldest first, with
//    prev_hash/hash; verifyJsonl() re-checks such a file with no database.
//    packaging/cindro-backup reimplements the same check in Python.
//
// Owns its own QSqlDatabase connection (distinct connection name) so it can
// coexist with SessionStore + MemoryStore on the same on-disk jarvis.db.

#include <QJsonObject>
#include <QSqlDatabase>
#include <QString>
#include <QVector>

#include <functional>

class QIODevice;

namespace jarvis {

// One audit entry. `ok` records whether the action succeeded; `risk` is the
// assessed tier; `summary` is a short human-readable description.
struct AuditRow {
    qint64 id = 0;       // autoincrement rowid
    qint64 ts = 0;       // unix ms
    QString tool;        // tool / action name (e.g. "ssh.exec", "computer_use.click")
    bool ok = true;      // did the action succeed
    QString risk;        // "low" | "medium" | "high"
    QString summary;     // short description (already redacted)
    QString sessionId;   // originating session (may be empty)
    bool remote = false; // initiated from a paired device (phone) vs the desktop
    // WHO caused it (E44.02): "admin", "engine", "device:<id>" or "daemon".
    // Covered by the chain hash. Empty is normalised to "daemon".
    QString actor;
    QString prevHash;    // hash of the previous row (genesis: 64 zeros)
    QString hash;        // this row's chain hash

    QJsonObject toJson() const;
    static AuditRow fromJson(const QJsonObject &o);
};

struct AuditVerifyResult {
    bool ok = false;
    qint64 rows = 0;        // rows checked
    qint64 firstBadId = 0;  // first row that broke the chain (0 = none)
    QString reason;         // why it failed ("" when ok)
    qint64 headId = 0;      // last row id seen
    QString headHash;       // last row hash seen (the chain head)

    QJsonObject toJson() const;
};

class AuditLog {
public:
    AuditLog() = default;
    ~AuditLog();

    AuditLog(const AuditLog &) = delete;
    AuditLog &operator=(const AuditLog &) = delete;

    // Default DB path: ~/.local/share/jarvis/jarvis.db (shared file).
    static QString defaultDbPath();

    // Open + migrate the `audit` table. Distinct connection name so it coexists
    // with the other stores. Returns false on failure (see lastError()).
    bool open(const QString &dbPath = QString(),
              const QString &connectionName = QStringLiteral("jarvis-audit"));
    bool isOpen() const;
    void close();

    QString lastError() const { return m_lastError; }

    // Append an entry; returns its rowid (or -1 on error). `ts` is stamped now.
    // The summary is redacted and the row is linked into the hash chain. The
    // actor comes from the actor provider (see setActorProvider), so every call
    // site gets one without passing it.
    qint64 record(const QString &tool, bool ok, const QString &risk,
                  const QString &summary, const QString &sessionId = QString(),
                  bool remote = false);
    // Same, with an explicit actor (overrides the provider).
    qint64 recordAs(const QString &actor, const QString &tool, bool ok,
                    const QString &risk, const QString &summary,
                    const QString &sessionId = QString(), bool remote = false);

    // Who is acting right now (the daemon sets this to its per-request actor).
    // Unset or returning "" => "daemon".
    void setActorProvider(std::function<QString()> provider) { m_actorProvider = std::move(provider); }

    // Newest-first list of the most recent `limit` entries (default ~100, the
    // HERMES_FEATURES retention target). limit<=0 => the default cap.
    QVector<AuditRow> list(int limit = 100);

    // Walk the whole chain oldest-first. With an anchor, also require that row
    // `anchorId` still exists with hash `anchorHash` (detects a cut-off tail).
    AuditVerifyResult verify(qint64 anchorId = 0, const QString &anchorHash = QString());

    // Write every row oldest-first as JSONL. Returns the verify result of the
    // exported rows (so the caller learns the head hash), ok=false on I/O error.
    AuditVerifyResult exportJsonl(QIODevice *out);
    AuditVerifyResult exportJsonlFile(const QString &path);

    // Re-check an exported JSONL stream without a database.
    static AuditVerifyResult verifyJsonl(QIODevice *in);
    static AuditVerifyResult verifyJsonlFile(const QString &path);

    static QString genesisHash();
    // The chain hash for `r` (uses r.prevHash; ignores r.hash).
    static QString rowHash(const AuditRow &r);

private:
    bool exec(const QString &sql, QString *err = nullptr);
    bool migrate();

    QSqlDatabase m_db;
    QString m_connectionName;
    QString m_lastError;
    std::function<QString()> m_actorProvider;
};

} // namespace jarvis
