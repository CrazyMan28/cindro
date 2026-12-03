#include "ControlServer.h"

#include "jarvis/Redactor.h"

#include <QDateTime>
#include <QJsonArray>

namespace jarvis {

namespace {
// Diagnostics are display data, never signed authority. Redact string leaves
// without serializing and reparsing JSON, which can change its structure.
QJsonValue displayValue(const QJsonValue &value)
{
    if (value.isString())
        return Redactor::redact(value.toString());
    if (value.isArray()) {
        QJsonArray array;
        for (const auto &item : value.toArray())
            array.append(displayValue(item));
        return array;
    }
    if (value.isObject()) {
        QJsonObject object;
        const auto source = value.toObject();
        for (auto it = source.begin(); it != source.end(); ++it)
            object.insert(it.key(), displayValue(it.value()));
        return object;
    }
    return value;
}
}

bool ControlServer::isSecuritySettingsMethod(const QString &method)
{
    return method == QStringLiteral("security.overview") ||
           method == QStringLiteral("security.diagnostics") ||
           method == QStringLiteral("security.activity");
}

Response ControlServer::dispatchSecuritySettings(const Request &req)
{
    const auto actor = currentActor();
    if (actor != QStringLiteral("admin") && !actor.startsWith(QStringLiteral("device:")))
        return Response::failure(req.id, QStringLiteral("forbidden"),
                                 QStringLiteral("Security settings require an authenticated user app."));

    if (req.method == QStringLiteral("security.activity")) {
        // Reuse the existing durable policy/judge history. Filters are explicitly
        // within the latest bounded window, rather than implying an unlimited
        // search through audit data.
        auto response = dispatchJudge({req.id, QStringLiteral("policy.decisions"),
                                       {{QStringLiteral("limit"), 200}}});
        if (!response.ok)
            return response;
        QJsonArray filtered;
        const int limit = qBound(1, req.params.value(QStringLiteral("limit")).toInt(100), 200);
        for (const auto &value : response.result.value(QStringLiteral("decisions")).toArray()) {
            const auto row = value.toObject();
            const auto card = row.value(QStringLiteral("card")).toObject();
            bool matches = true;
            for (const char *field : {"session_id", "actor", "decision", "layer", "tool", "target"}) {
                const auto key = QString::fromLatin1(field);
                const auto wanted = req.params.value(key).toString();
                if (!wanted.isEmpty() && row.value(key).toString() != wanted)
                    matches = false;
            }
            const auto bot = req.params.value(QStringLiteral("bot_id")).toString();
            if (!bot.isEmpty() && row.value(QStringLiteral("actor")).toString() != bot &&
                row.value(QStringLiteral("bot_id")).toString() != bot)
                matches = false;
            const auto task = req.params.value(QStringLiteral("task_id")).toString();
            if (!task.isEmpty() && row.value(QStringLiteral("task_id")).toString() != task &&
                row.value(QStringLiteral("task")).toString() != task &&
                card.value(QStringLiteral("task")).toString() != task)
                matches = false;
            const auto at = row.value(QStringLiteral("at")).toInteger();
            const auto since = req.params.value(QStringLiteral("since_ms")).toInteger();
            const auto until = req.params.value(QStringLiteral("until_ms")).toInteger();
            if ((since > 0 && at < since) || (until > 0 && at > until))
                matches = false;
            if (matches && filtered.size() < limit)
                filtered.append(displayValue(row));
        }
        response.result.insert(QStringLiteral("decisions"), filtered);
        QJsonArray pending;
        for (const auto &approval : m_approvalStore.pending()) {
            const auto requestedSession = req.params.value(QStringLiteral("session_id")).toString();
            if (!requestedSession.isEmpty() && approval.sessionId != requestedSession)
                continue;
            pending.append(displayValue(QJsonObject{
                {QStringLiteral("approval_id"), approval.id}, {QStringLiteral("session_id"), approval.sessionId},
                {QStringLiteral("question"), approval.question}, {QStringLiteral("risk"), approval.risk},
                {QStringLiteral("created_at"), approval.createdAt}, {QStringLiteral("expires_at"), approval.expiresAt},
                {QStringLiteral("card"), approval.payload.value(QStringLiteral("card"))}}));
        }
        response.result.insert(QStringLiteral("pending_approvals"), pending);
        response.result.insert(QStringLiteral("window_limit"), 200);
        response.result.insert(QStringLiteral("filter_scope"), QStringLiteral("latest_200_decisions"));
        return response;
    }

    auto modeResponse = dispatchPolicyV2({req.id, QStringLiteral("policy.mode.get"), {}});
    if (!modeResponse.ok)
        return modeResponse;
    QJsonObject result = modeResponse.result;
    const auto health = judgeStatus();
    const auto mode = m_policy.mode();
    result.insert(QStringLiteral("global_mode"), mode);
    result.insert(QStringLiteral("reviewer"), displayValue(health));
    result.insert(QStringLiteral("rules"), displayValue(m_constitution.allRules()));
    result.insert(QStringLiteral("conflicts"), displayValue(m_constitution.conflicts()));
    result.insert(QStringLiteral("checked_at"), QDateTime::currentMSecsSinceEpoch());
    QJsonArray issues;
    auto issue = [&issues](const QString &code, const QString &severity, const QString &title,
                           const QString &detail, const QString &recovery, const QString &bot = QString()) {
        QJsonObject row{{QStringLiteral("code"), code}, {QStringLiteral("severity"), severity},
                        {QStringLiteral("title"), title}, {QStringLiteral("detail"), Redactor::redact(detail)},
                        {QStringLiteral("recovery"), recovery}};
        if (!bot.isEmpty())
            row.insert(QStringLiteral("bot_id"), bot);
        issues.append(row);
    };
    const bool policyDown = result.value(QStringLiteral("policy_down")).toBool() || m_constitution.corrupt();
    result.insert(QStringLiteral("policy_down"), policyDown);
    if (policyDown)
        issue(QStringLiteral("policy_down"), QStringLiteral("error"), QStringLiteral("Security state needs repair"),
              QStringLiteral("A security store could not be verified. Core applies its fail-closed restrictions."), QStringLiteral("advanced"));
    if (m_emergency.isEngaged())
        issue(QStringLiteral("emergency_stop"), QStringLiteral("error"), QStringLiteral("Emergency stop is active"),
              QStringLiteral("Execution remains stopped until you explicitly resume it."), QStringLiteral("advanced"));
    if (!m_config.isServer() && m_settings.letJarvisUseComputer())
        issue(QStringLiteral("host_isolation_required"), QStringLiteral("warning"), QStringLiteral("Host computer control requires isolation"),
              QStringLiteral("This standalone host shares Core's administrative identity. Model control of its unisolated desktop is unavailable. Use an isolated Core computer or an authorized paired device. Scoped local project tools remain available."),
              QStringLiteral("access"));
    if (m_settings.agentMode() == QStringLiteral("plan"))
        issue(QStringLiteral("task_plan"), QStringLiteral("warning"), QStringLiteral("Plan task strategy restricts execution"),
              QStringLiteral("Conversations remain read-only until you sign their presented plan for the current task. Global approval mode does not lift this task restriction. Choose a different task strategy in Settings to leave Plan for future work."),
              QStringLiteral("advanced"));
    const bool autoMode = mode == QStringLiteral("Auto");
    // A saved profile or a completed connection test is not activation.
    const bool reviewerReady = !m_policy.judgeShadow() && health.value(QStringLiteral("operational")).toBool();
    if (autoMode && !reviewerReady)
        issue(QStringLiteral("reviewer_inactive"), QStringLiteral("error"), QStringLiteral("Auto-review needs attention"),
              m_policy.judgeShadow()
                  ? QStringLiteral("The reviewer is inactive. Configure it, test the connection, run the safety evaluation and activate it.")
                  : health.value(QStringLiteral("detail")).toString(
                        QStringLiteral("The reviewer is unavailable. Check its connection and model.")),
              QStringLiteral("reviewer"));
    if (m_trustPolicies.defaultAction() != QStringLiteral("allow"))
        issue(QStringLiteral("legacy_default"), QStringLiteral("warning"), QStringLiteral("An advanced default still applies"),
              QStringLiteral("The legacy tool policy default is %1. Review it in Advanced; global mode does not erase deliberate restrictions.")
                  .arg(m_trustPolicies.defaultAction()), QStringLiteral("advanced"));
    if (!m_constitution.conflicts().isEmpty())
        issue(QStringLiteral("rule_conflict"), QStringLiteral("warning"), QStringLiteral("Some rules overlap"),
              QStringLiteral("Never allow takes precedence over Always ask, then Allow without asking. Review the affected rules."),
              QStringLiteral("rules"));
    if (m_constitution.hasSemanticRules() && !autoMode)
        issue(QStringLiteral("contextual_rules"), QStringLiteral("warning"), QStringLiteral("Some rules need contextual review"),
              QStringLiteral("Context-dependent restrictions cannot be automatically evaluated in this mode. Affected actions remain approval-gated; review these rules before changing modes."),
              QStringLiteral("rules"));
    if (mode == QStringLiteral("Run Everything")) {
        bool indirect = false;
        for (const auto &value : m_constitution.toJson())
            indirect |= value.toObject().value(QStringLiteral("indirect_actions_require_review")).toBool();
        if (indirect)
            issue(QStringLiteral("indirect_rule_review"), QStringLiteral("warning"), QStringLiteral("Indirect actions can still require approval"),
                  QStringLiteral("Your deterministic rules remain active. Browser clicks, terminal commands and opaque integration actions may implement a protected operation, so they need human approval when Core cannot establish that the rule does not apply."),
                  QStringLiteral("rules"));
    }
    for (const auto &value : result.value(QStringLiteral("bots")).toArray()) {
        const auto bot = value.toObject();
        const auto id = bot.value(QStringLiteral("id")).toString(bot.value(QStringLiteral("bot_id")).toString());
        const auto stage = bot.value(QStringLiteral("stage")).toString();
        if (!bot.value(QStringLiteral("approval_restricted_resources")).toArray().isEmpty())
            issue(QStringLiteral("resource_ask"), QStringLiteral("warning"), QStringLiteral("A resource explicitly requires approval"),
                  QStringLiteral("Some of this bot's authorized resources are set to Always ask. They keep asking while the bot inherits the global mode. Choose global approval behavior for those resources in Access to remove that explicit override."),
                  QStringLiteral("access"), id);
        if (stage == QStringLiteral("supervised") || stage == QStringLiteral("observe"))
            issue(QStringLiteral("bot_stage"), QStringLiteral("warning"), QStringLiteral("A bot has an explicit restriction"),
                  QStringLiteral("%1 uses the %2 stage. Review its restrictions and inheritance in Access.")
                      .arg(bot.value(QStringLiteral("name")).toString(id), stage), QStringLiteral("access"), id);
        if (bot.value(QStringLiteral("effective_mode")).toString() == QStringLiteral("Ask") && mode != QStringLiteral("Ask"))
            issue(QStringLiteral("bot_ask_override"), QStringLiteral("warning"), QStringLiteral("A bot always asks"),
                  QStringLiteral("This bot's effective mode is Ask. Remove its override to resume inheritance."), QStringLiteral("access"), id);
    }
    result.insert(QStringLiteral("issues"), issues);
    result.insert(QStringLiteral("operational"), !policyDown && !m_emergency.isEngaged() && (!autoMode || reviewerReady));
    return Response::success(req.id, displayValue(result).toObject());
}

} // namespace jarvis
