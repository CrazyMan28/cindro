#pragma once

// ApprovalStore — persisted approvals (E05.03), the one store E10's fingerprint
// proofs bind to (build one, not two).
//
// Before: pending approvals lived only in ControlServer::m_pendingApprovals and
// vanished on restart; a second responder could not be told it was late.
//
// Now every registry approval (ask / plan / install, and later E10's
// server-sent approvals) is a row in the shared jarvis.db:
//
//   approvals(id PK, kind, ask_kind, session_id, question, options_json, risk,
//             payload_json, subject, state, decision_note, resolved_by,
//             created_at, expires_at, resolved_at, consumed)
//
// state: pending | allow | deny | cancelled | expired
//
// resolve() is FIRST-VALID-WINS: one conditional UPDATE ... WHERE state='pending'
// AND expires_at>=now — so of two devices answering at once exactly one wins and
// the other gets Stale (with who won), never a double approval.

#include <QJsonArray>
#include <QJsonObject>
#include <QSqlDatabase>
#include <QString>
#include <QVector>
#include <optional>

namespace jarvis {

struct ApprovalRow {
    QString id;
    QString kind;        // ask | plan | install | ...
    QString askKind;     // caller's tag (tool, phone, cmd_scan, mcp.add, ...)
    QString sessionId;
    QString question;
    QJsonArray options;
    QString risk;
    QJsonObject payload;
    QString subject;
    QString state = QStringLiteral("pending");
    QString note;
    QString resolvedBy;  // actor that answered, e.g. "device:<id>" / "admin"
    qint64 createdAt = 0;
    qint64 expiresAt = 0;
    qint64 resolvedAt = 0;
    bool consumed = false;
    QString execution;   // empty for caller-executed approvals
    QJsonObject executionResult;

    bool isPending() const { return state == QStringLiteral("pending"); }
    QJsonObject toJson() const;
};

class ApprovalStore {
public:
    enum class ResolveResult { Resolved, Stale, Expired, NotFound, Error };

    ApprovalStore() = default;
    ~ApprovalStore();
    ApprovalStore(const ApprovalStore &) = delete;
    ApprovalStore &operator=(const ApprovalStore &) = delete;

    bool open(const QString &dbPath = QString(),
              const QString &connectionName = QStringLiteral("jarvis-approvals"));
    bool isOpen() const;
    void close();
    QString lastError() const { return m_lastError; }

    bool insert(const ApprovalRow &row);
    std::optional<ApprovalRow> get(const QString &id);

    // First-valid-wins transition pending -> decision. On Stale, *winner (when
    // non-null) receives the row as it was resolved by the earlier responder.
    ResolveResult resolve(const QString &id, const QString &decision, const QString &by,
                          const QString &note = QString(), qint64 nowMs = 0,
                          ApprovalRow *winner = nullptr);
    bool setNote(const QString &id, const QString &note);
    // Single-use consumption of an allowed install approval.
    bool consume(const QString &id);

    // Core-owned continuations use a durable single-winner execution claim.
    bool claimExecution(const QString &id);
    bool finishExecution(const QString &id, bool succeeded, const QJsonObject &result);
    QVector<ApprovalRow> executions(const QString &state);
    QVector<ApprovalRow> recentExecutions(const QString &sessionId, qint64 nowMs, qint64 windowMs);

    // Pending rows (not yet expired at nowMs), oldest first.
    QVector<ApprovalRow> pending(qint64 nowMs = 0);
    // Flip pending rows past their expiry to "expired"; returns the ids flipped.
    QStringList expire(qint64 nowMs = 0);
    // Resolved rows newer than sinceMs (for approval.status after a restart).
    QVector<ApprovalRow> resolvedSince(qint64 sinceMs);
    // Drop resolved rows older than cutoffMs. Returns rows deleted.
    int prune(qint64 cutoffMs);

private:
    friend class ActionStore;
    bool migrate();
    QSqlDatabase m_db;
    QString m_connectionName;
    QString m_lastError;
};

} // namespace jarvis
