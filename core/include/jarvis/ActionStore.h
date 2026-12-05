#pragma once

#include "jarvis/ApprovalStore.h"

#include <QVariant>

namespace jarvis {

struct ActionRow {
    QString id;
    QString botId;
    QString sessionId;
    QString taskId;
    QString tool;
    QString operation;
    QString hash;
    int policyRev = 0;
    QString continuation;
    QString approvalId;
    QString status;
    qint64 createdAt = 0;
    qint64 expiresAt = 0;
    qint64 updatedAt = 0;
    qint64 resolvedAt = 0;
    int attempts = 0;
    int deliveries = 0;
    QJsonObject details;   // Redacted display fields and revalidation metadata.
    QJsonObject arguments; // Private runner input. Never serialized to clients.
    QJsonObject result;
    QString error;
    QString requestHash;
    bool acknowledged = false;

    QJsonObject publicJson() const;
    QString authorizationHash() const;
    bool terminal() const;
};

// Shares ApprovalStore's connection so approval linking and execution claims
// are transactional. Only Core's registered executors may claim action work.
class ActionStore {
public:
    explicit ActionStore(ApprovalStore &approvals) : m_approvals(approvals) {}
    bool migrate();
    bool isOpen() const { return m_ready && m_approvals.isOpen(); }

    bool insert(const ActionRow &action, const ApprovalRow *approval = nullptr);
    std::optional<ActionRow> get(const QString &id);
    std::optional<ActionRow> byApproval(const QString &id);
    std::optional<ActionRow> recent(const QString &session, const QString &task,
                                    const QString &hash, qint64 since);
    QVector<ActionRow> list(const QString &session, int limit);
    QVector<ActionRow> activeForSession(const QString &session);
    QJsonObject counts(const QString &session);
    QVector<ActionRow> runnable(int limit);
    int outstanding(const QString &session);
    // Includes uncertain outcomes, which must not be treated as confirmed stops.
    std::optional<bool> hasUnsettledWork(const QString &session);
    std::optional<bool> hasAnyUnsettledWork();
    bool hasWaiting(const QString &session, const QString &task = {});
    bool hasContinuationWork(const QString &session);
    std::optional<bool> continuationWorkExists(const QString &session);
    bool queue(const ActionRow &action, qint64 now);
    bool claim(const ActionRow &action, qint64 now, const QJsonObject &dispatchBinding = {});
    bool recordProgress(const QString &id, const QJsonObject &result, qint64 now);
    bool finish(const ActionRow &action, const QString &status, const QJsonObject &result,
                const QString &error, qint64 now);
    QVector<ActionRow> recover(qint64 now);
    QVector<ActionRow> cancelQueued(qint64 now);
    QVector<ActionRow> deliverable(qint64 now, int limit);
    bool startDelivery(const ActionRow &action, qint64 now);
    void acknowledge(const QString &id);
    bool acknowledgeSession(const QString &session);
    bool reviewUncertain(const ActionRow &action, qint64 now);
    void prune(qint64 cutoff);

private:
    QVector<ActionRow> query(const QString &clause, const QVariantList &values);
    ApprovalStore &m_approvals;
    bool m_ready = false;
    QString m_executionOwner;
};

} // namespace jarvis
