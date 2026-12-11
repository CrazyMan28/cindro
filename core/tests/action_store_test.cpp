#include "jarvis/ActionStore.h"

#include <QCoreApplication>
#include <QTemporaryDir>
#include <iostream>

using namespace jarvis;

#define CHECK(x) do { if (!(x)) { std::cerr << __LINE__ << ": " #x "\n"; return 1; } } while (false)

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir dir;
    CHECK(dir.isValid());
    const QString file = dir.filePath(QStringLiteral("test.db"));
    ApprovalStore approvals;
    ActionStore actions(approvals);
    CHECK(!actions.continuationWorkExists(QStringLiteral("standing")).has_value());
    CHECK(!actions.hasUnsettledWork(QStringLiteral("standing")).has_value());
    CHECK(!actions.hasAnyUnsettledWork().has_value());
    CHECK(approvals.open(file));
    CHECK(actions.migrate());
    ActionRow a;
    a.id = QStringLiteral("act_one");
    a.botId = QStringLiteral("exec");
    a.sessionId = QStringLiteral("standing");
    a.taskId = QStringLiteral("task");
    a.tool = QStringLiteral("native__workspace_request");
    a.operation = QStringLiteral("workspace.request_root");
    a.hash = QStringLiteral("action-hash");
    a.requestHash = QStringLiteral("request-hash");
    a.policyRev = 7;
    a.continuation = QStringLiteral("wait");
    a.approvalId = QStringLiteral("ask-one");
    a.status = QStringLiteral("awaiting_approval");
    a.createdAt = 10;
    a.updatedAt = 10;
    a.expiresAt = 1000;
    a.arguments.insert(QStringLiteral("name"), QStringLiteral("Exact workspace"));
    ApprovalRow approval;
    approval.id = a.approvalId;
    approval.sessionId = a.sessionId;
    approval.kind = QStringLiteral("ask");
    approval.askKind = QStringLiteral("action");
    approval.createdAt = a.createdAt;
    approval.expiresAt = a.expiresAt;
    approval.payload = {{QStringLiteral("managed_action_id"), a.id},
        {QStringLiteral("binding"), QJsonObject{{QStringLiteral("action_hash"), a.authorizationHash()},
                                                {QStringLiteral("policy_rev"), 7}}}};
    CHECK(actions.insert(a, &approval));
    CHECK(actions.hasUnsettledWork(a.sessionId) == std::optional<bool>(true));
    CHECK(actions.hasAnyUnsettledWork() == std::optional<bool>(true));
    CHECK(actions.hasUnsettledWork(QStringLiteral("another")) == std::optional<bool>(false));
    CHECK(actions.hasWaiting(a.sessionId, a.taskId));
    CHECK(!actions.counts(a.sessionId).contains(QStringLiteral("automatic_resolution_rate")));
    CHECK(actions.counts(a.sessionId).value(QStringLiteral("human_review_request_rate")).toDouble() == 1.0);
    CHECK(actions.hasContinuationWork(a.sessionId));
    CHECK(actions.continuationWorkExists(a.sessionId) == std::optional<bool>(true));
    CHECK(actions.recent(a.sessionId, a.taskId, a.requestHash, 1)->id == a.id);
    CHECK(!actions.insert(a, &approval));
    CHECK(actions.byApproval(a.approvalId)->status == QStringLiteral("awaiting_approval"));
    CHECK(actions.runnable(10).isEmpty());
    CHECK(approvals.resolve(approval.id, QStringLiteral("allow"), QStringLiteral("device:test"), {}, 20)
          == ApprovalStore::ResolveResult::Resolved);
    CHECK(approvals.resolve(approval.id, QStringLiteral("allow"), QStringLiteral("device:test"), {}, 21)
          == ApprovalStore::ResolveResult::Stale);
    CHECK(actions.get(a.id)->status == QStringLiteral("authorized"));
    CHECK(actions.queue(*actions.get(a.id), 22));
    auto queued = *actions.get(a.id);
    queued.arguments.insert(QStringLiteral("name"), QStringLiteral("Different workspace"));
    CHECK(!actions.claim(queued, 23));
    CHECK(!approvals.get(approval.id)->consumed);
    CHECK(!actions.claim(*actions.get(a.id), 1001));
    CHECK(!actions.recordProgress(a.id, {{QStringLiteral("progress"), QJsonObject{{QStringLiteral("job_id"), QStringLiteral("not-started")}}}}, 23));
    CHECK(actions.claim(*actions.get(a.id), 24));
    CHECK(actions.recordProgress(a.id, {{QStringLiteral("progress"), QJsonObject{
        {QStringLiteral("job_id"), QStringLiteral("actual-job")}, {QStringLiteral("state"), QStringLiteral("running")}}}}, 25));
    CHECK(actions.get(a.id)->status == QStringLiteral("executing"));
    CHECK(actions.get(a.id)->result.value(QStringLiteral("progress")).toObject().value(QStringLiteral("job_id")) == QStringLiteral("actual-job"));
    CHECK(!actions.claim(*actions.get(a.id), 25));
    CHECK(approvals.get(approval.id)->consumed);

    approvals.close();
    CHECK(approvals.open(file));
    CHECK(actions.migrate());
    CHECK(actions.recover(26).size() == 1);
    const auto recovered = actions.get(a.id);
    CHECK(recovered->status == QStringLiteral("uncertain"));
    CHECK(actions.hasUnsettledWork(a.sessionId) == std::optional<bool>(true));
    CHECK(actions.hasAnyUnsettledWork() == std::optional<bool>(true));
    CHECK(recovered->result.value(QStringLiteral("progress")).toObject().value(QStringLiteral("job_id")) == QStringLiteral("actual-job"));
    CHECK(!actions.recordProgress(a.id, {{QStringLiteral("progress"), QJsonObject()}}, 27));
    CHECK(recovered->arguments.isEmpty());
    CHECK(!actions.hasWaiting(a.sessionId, a.taskId));
    CHECK(actions.hasContinuationWork(a.sessionId));
    CHECK(actions.runnable(10).isEmpty());
    CHECK(actions.deliverable(26, 10).size() == 1);
    CHECK(actions.startDelivery(*recovered, 27));
    CHECK(!actions.startDelivery(*recovered, 27));
    CHECK(actions.deliverable(28, 10).isEmpty());
    CHECK(actions.deliverable(30028, 10).size() == 1);
    actions.acknowledge(a.id);
    CHECK(actions.deliverable(31000, 10).isEmpty());
    CHECK(!actions.hasContinuationWork(a.sessionId));
    CHECK(actions.reviewUncertain(*recovered, 31001));
    const auto reviewed = actions.get(a.id);
    CHECK(reviewed && reviewed->status == QStringLiteral("reviewed_uncertain") && reviewed->terminal() && reviewed->acknowledged);
    CHECK(actions.hasUnsettledWork(a.sessionId) == std::optional<bool>(false));
    CHECK(actions.hasAnyUnsettledWork() == std::optional<bool>(false));
    CHECK(!actions.reviewUncertain(*recovered, 31002));
    CHECK(actions.deliverable(61000, 10).isEmpty());

    a.id = QStringLiteral("act_two");
    a.approvalId.clear();
    a.status = QStringLiteral("authorized");
    a.continuation = QStringLiteral("silent");
    CHECK(actions.insert(a));
    CHECK(actions.hasContinuationWork(a.sessionId));
    CHECK(actions.queue(a, 30));
    CHECK(actions.claim(*actions.get(a.id), 31));
    CHECK(actions.finish(*actions.get(a.id), QStringLiteral("completed"),
                         {{QStringLiteral("actual"), true}}, {}, 32));
    CHECK(actions.get(a.id)->publicJson().value(QStringLiteral("result")).toObject()
              .value(QStringLiteral("actual")).toBool());
    CHECK(actions.deliverable(31000, 10).isEmpty());
    CHECK(!actions.hasContinuationWork(a.sessionId));
    const auto metrics = actions.counts(a.sessionId);
    CHECK(metrics.value(QStringLiteral("terminal_actions")).toInt() == 2);
    CHECK(metrics.value(QStringLiteral("automatically_resolved_actions")).toInt() == 1);
    CHECK(metrics.value(QStringLiteral("automatic_resolution_rate")).toDouble() == 0.5);
    CHECK(metrics.value(QStringLiteral("human_review_request_rate")).toDouble() == 0.5);

    a.id = QStringLiteral("act_three");
    a.approvalId = QStringLiteral("ask-three");
    a.status = QStringLiteral("awaiting_approval");
    approval.id = a.approvalId;
    CHECK(actions.insert(a, &approval));
    CHECK(approvals.expire(1001).contains(approval.id));
    CHECK(actions.get(a.id)->status == QStringLiteral("expired"));
    CHECK(actions.get(a.id)->arguments.isEmpty());

    a.id = QStringLiteral("act_worker_delivery");
    a.sessionId = QStringLiteral("worker");
    a.approvalId.clear();
    a.status = QStringLiteral("failed");
    a.continuation = QStringLiteral("notify");
    CHECK(actions.insert(a));
    CHECK(actions.hasContinuationWork(a.sessionId));
    for (const qint64 now : {10000LL, 40001LL, 100002LL})
        CHECK(actions.startDelivery(*actions.get(a.id), now));
    CHECK(!actions.hasContinuationWork(a.sessionId));
    CHECK(!actions.get(a.id)->acknowledged);
    return 0;
}
