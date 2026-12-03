#include "ControlServer.h"
#include "jarvis/ActionCanon.h"
#include "jarvis/Redactor.h"

#include <QDateTime>
#include <QJsonDocument>
#include <QFile>
#include <QSaveFile>
#include <QScopedValueRollback>
#include <QDir>
#include <QUrl>
#include "jarvis/Config.h"

namespace jarvis {
namespace {

bool onlyWithdrawsLending(const QJsonObject &patch)
{
    if (patch.isEmpty()) return false;
    for (auto it = patch.begin(); it != patch.end(); ++it) {
        if (it.key() == QStringLiteral("paused") && it.value() == true) continue;
        if ((it.key() == QStringLiteral("files") || it.key() == QStringLiteral("desktop") ||
             it.key() == QStringLiteral("provider_computer")) && it.value() == false) continue;
        if (it.key() == QStringLiteral("real") && it.value() == QStringLiteral("never")) continue;
        if (it.key() == QStringLiteral("approved_dirs") && it.value().isArray() && it.value().toArray().isEmpty()) continue;
        if (it.key() == QStringLiteral("provider_environments") && it.value().isObject()) {
            bool withdrawing = true;
            for (const auto &mode : it.value().toObject())
                withdrawing &= mode == QStringLiteral("off") || mode == QStringLiteral("never");
            if (withdrawing) continue;
        }
        return false;
    }
    return true;
}

} // namespace

bool ControlServer::requiresHostSecurityProof(const Request &req) const
{
    if (m_config.isServer())
        return false; // isolated Core has no model-accessible administrative identity
    const auto patch = req.params.value(QStringLiteral("patch")).toObject();
    const bool enablingComputer = req.method == QStringLiteral("settings.set") &&
        patch.value(QStringLiteral("let_jarvis_use_computer")) == true;
    if (!m_localHostAuthorityExposed && !m_settings.letJarvisUseComputer() && !enablingComputer)
        return false;
    const auto &method = req.method;
    if (method == QStringLiteral("session.create")) {
        if (req.params.value(QStringLiteral("target_ref")).toString().startsWith(QStringLiteral("proxmox-")))
            return true;
        if (req.params.value(QStringLiteral("parent_session_id")).toString().isEmpty() &&
            req.params.value(QStringLiteral("profile")).toString(QStringLiteral("coder")) == QStringLiteral("coder")) {
            const QString selected = req.params.value(QStringLiteral("cwd")).toString(m_config.defaultCwd);
            return !selected.isEmpty() && QDir::cleanPath(selected) != QDir::homePath();
        }
    }
    if (method == QStringLiteral("settings.set")) {
        // Cosmetic settings and withdrawing computer access remain immediate.
        static const QSet<QString> securityKeys{QStringLiteral("api_keys"), QStringLiteral("default_brain"),
            QStringLiteral("default_model"), QStringLiteral("hooks_allow_unsandboxed"),
            QStringLiteral("desktop_pin"), QStringLiteral("desktop_pin_current"),
            QStringLiteral("auth_lock_enabled"), QStringLiteral("agent_mode")};
        if (enablingComputer) return true;
        for (auto it = patch.begin(); it != patch.end(); ++it) {
            if (!securityKeys.contains(it.key())) continue;
            if (it.key() == QStringLiteral("hooks_allow_unsandboxed") && it.value() == false) continue;
            if (it.key() == QStringLiteral("agent_mode") && it.value() == QStringLiteral("plan")) continue;
            if (it.key() == QStringLiteral("auth_lock_enabled") && it.value() == true) continue;
            return true;
        }
        return false;
    }
    if (method == QStringLiteral("policy.mode.set") && req.params.value(QStringLiteral("mode")) == QStringLiteral("Read-only"))
        return false;
    if (method == QStringLiteral("grants.set_agent") && req.params.value(QStringLiteral("mode")) == QStringLiteral("n"))
        return false;
    if (method == QStringLiteral("devices.lend.set") && onlyWithdrawsLending(patch))
        return false;
    if ((method == QStringLiteral("mcp.set_enabled") || method == QStringLiteral("mcp.cli_set_enabled") ||
         method == QStringLiteral("plugins.set_enabled")) && req.params.value(QStringLiteral("enabled")) == false)
        return false;
    if (method == QStringLiteral("policy.rules.add")) {
        const auto rule = req.params.value(QStringLiteral("rule")).toObject();
        bool replaces = false;
        for (const auto &known : m_policy.rules())
            replaces |= known.id == rule.value(QStringLiteral("id")).toString();
        if (!replaces && (rule.value(QStringLiteral("layer")) == QStringLiteral("deny") ||
                          rule.value(QStringLiteral("layer")) == QStringLiteral("ask")))
            return false;
    }
    // An NL rule's category is not proof that its arbitrary text only
    // restricts behavior. All NL policy writes need independent authorization.
    // These are withdrawal/independently proof-gated paths. They must remain
    // available to stop or recover from a hostile host process.
    static const QSet<QString> exempt{QStringLiteral("grants.revoke"), QStringLiteral("devices.revoke"),
        QStringLiteral("mcp.remove"), QStringLiteral("plugins.remove"), QStringLiteral("connectors.remove"),
        QStringLiteral("connector.ungrant"), QStringLiteral("connector.revoke"),
        QStringLiteral("judge.demote"), QStringLiteral("judge.promote"), QStringLiteral("judge.eval.run"),
        QStringLiteral("judge.eval.record"), QStringLiteral("approval.respond"),
        QStringLiteral("take_over.request"), QStringLiteral("take_over.cancel"),
        QStringLiteral("workspace.request_root"), QStringLiteral("workspace.grant.request")};
    if (exempt.contains(method)) return false;
    return isAuthorityMutation(method) || method == QStringLiteral("recovery_pin.set") ||
        method == QStringLiteral("profile.set") || method == QStringLiteral("profile.remove") ||
        method == QStringLiteral("mcp.provider.pair_start");
}

std::optional<Response> ControlServer::gateHostSecurityChange(const Request &req, bool remote)
{
    const auto actor = currentActor();
    const QString digest = ActionCanon::hash(QJsonObject{{QStringLiteral("method"), req.method},
        {QStringLiteral("params"), req.params}, {QStringLiteral("actor"), actor}, {QStringLiteral("remote"), remote}});
    if (!m_hostSecurityApprovedRequest.isEmpty() && m_hostSecurityApprovedRequest == digest) {
        m_hostSecurityApprovedRequest.clear();
        return std::nullopt; // exact one-use replay, consumed BEFORE entering a handler
    }
    if (!m_config.isServer()) {
        const QString path = Config::configDir() + QStringLiteral("/host-authority-exposed");
        if (!m_hostExposureLatchLoaded) {
            m_localHostAuthorityExposed = QFile::exists(path);
            m_hostExposureLatchLoaded = true;
        }
        if (m_settings.letJarvisUseComputer()) {
            m_localHostAuthorityExposed = true;
            if (!QFile::exists(path)) {
                QSaveFile marker(path);
                const QByteArray value("cindro-host-authority-exposure-v1\n");
                if (!marker.open(QIODevice::WriteOnly) ||
                    !marker.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner) ||
                    marker.write(value) != value.size() || !marker.commit()) {
                    if (isAuthorityMutation(req.method))
                        return Response::failure(req.id, QStringLiteral("save_failed"),
                            QStringLiteral("Core could not persist the host security boundary. Computer access cannot be enabled."));
                }
            }
        }
    }
    if (!requiresHostSecurityProof(req))
        return std::nullopt;
    if (actor != QStringLiteral("admin") && !actor.startsWith(QStringLiteral("device:")))
        return Response::failure(req.id, QStringLiteral("forbidden"),
            QStringLiteral("Only an authenticated user can request a security configuration change."));
    if (!m_approvalStore.isOpen())
        return Response::failure(req.id, QStringLiteral("approval_unavailable"), QStringLiteral("The approval service is unavailable."));
    if (!m_approvalKeys.anyEnrolled() && (!m_recoveryPin || !m_recoveryPin->isSet()))
        return Response::failure(req.id, QStringLiteral("independent_authorization_required"),
            m_localHostAuthorityExposed
                ? QStringLiteral("This installation previously exposed host control and has no independent approver. Stop Core and recover the recovery PIN or enroll a trusted approval key from a trusted system administrator session. Host control and its bearer cannot authorize their own security changes.")
                : QStringLiteral("Set a recovery PIN or enroll your phone before enabling computer use. Host control cannot authorize its own security changes."));
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    for (const auto &id : m_hostSecurityChanges.keys())
        if (!m_pendingApprovals.contains(id) || m_hostSecurityChanges.value(id).expiresAt <= now)
            m_hostSecurityChanges.remove(id);
    if (m_hostSecurityChanges.size() >= 16)
        return Response::failure(req.id, QStringLiteral("too_many_pending"), QStringLiteral("Resolve the pending security changes first."));
    for (auto it = m_hostSecurityChanges.begin(); it != m_hostSecurityChanges.end(); ++it)
        if (it->digest == digest && it->policyRev == m_policy.rev()) {
            const auto pending = m_pendingApprovals.value(it.key());
            return Response::success(req.id, {{QStringLiteral("needs_approval"), true},
                {QStringLiteral("pending_approval"), true}, {QStringLiteral("applied"), false},
                {QStringLiteral("state"), QStringLiteral("awaiting_authorization")},
                {QStringLiteral("approval_id"), it.key()}, {QStringLiteral("card"), pending.payload.value(QStringLiteral("card"))}});
        }
    CanonicalAction action;
    action.actor = QStringLiteral("you");
    action.actorKind = QStringLiteral("user");
    action.tool = QStringLiteral("security.configuration.change");
    action.target = QStringLiteral("core:security");
    action.args = {{QStringLiteral("method"), req.method}, {QStringLiteral("request_digest"), digest}};
    QString proposed;
    const auto rule = req.params.value(QStringLiteral("rule")).toObject();
    const auto profile = req.params.value(QStringLiteral("profile")).toObject();
    if (req.method == QStringLiteral("session.create") && req.params.value(QStringLiteral("target_ref")).toString().startsWith(QStringLiteral("proxmox-"))) {
        proposed = QStringLiteral("Authorize dedicated Proxmox access: %1\nThe requested conversation can act within this integration's resource permissions, subject to the current approval mode and security rules.")
            .arg(req.params.value(QStringLiteral("target_ref")).toString());
    } else if (req.method == QStringLiteral("session.workspace.set") || req.method == QStringLiteral("session.create")) {
        proposed = QStringLiteral("Authorize local workspace: %1\nConversation: %2\nOnly typed file operations and isolated offline builds/tests are enabled. Replacing a workspace cancels its previous task authority.").arg(
            req.params.value(QStringLiteral("cwd")).toString(m_config.defaultCwd),
            req.params.value(QStringLiteral("session_id")).toString(QStringLiteral("new conversation")));
    } else if (req.method == QStringLiteral("policy.mode.set")) {
        proposed = QStringLiteral("Approval mode: %1").arg(req.params.value(QStringLiteral("mode")).toString(QStringLiteral("inherit global")));
        if (!req.params.value(QStringLiteral("bot_id")).toString().isEmpty())
            proposed += QStringLiteral("\nBot: ") + req.params.value(QStringLiteral("bot_id")).toString();
    } else if (req.method.startsWith(QStringLiteral("constitution.")) || req.method.startsWith(QStringLiteral("policy.rules."))) {
        proposed = QStringLiteral("Rule %1: %2\n%3").arg(rule.value(QStringLiteral("id")).toString(req.params.value(QStringLiteral("id")).toString()),
            rule.value(QStringLiteral("category")).toString(rule.value(QStringLiteral("layer")).toString()),
            Redactor::redact(rule.value(QStringLiteral("text")).toString()));
        if (!rule.value(QStringLiteral("scope")).isUndefined())
            proposed += QStringLiteral("\nScope: ") + rule.value(QStringLiteral("scope")).toVariant().toString();
        if (rule.value(QStringLiteral("enabled")) == false)
            proposed += QStringLiteral("\nDisable this rule");
        if (!rule.value(QStringLiteral("match")).toObject().isEmpty())
            proposed += QStringLiteral("\nStructured scope:\n") + Redactor::redact(QString::fromUtf8(
                QJsonDocument(rule.value(QStringLiteral("match")).toObject()).toJson(QJsonDocument::Indented)));
    } else if (req.method == QStringLiteral("judge.profile.set") || req.method == QStringLiteral("profile.set")) {
        auto resolved = profile;
        const auto selection = req.params.value(QStringLiteral("selection")).toObject();
        if (req.method == QStringLiteral("judge.profile.set") && !selection.isEmpty()) {
            const auto connection = selection.value(QStringLiteral("provider")).toString();
            const auto selected = SecurityJudge::profileForConnection(connection, selection.value(QStringLiteral("model")).toString(),
                selection.value(QStringLiteral("effort")).toString(), m_config.isServer(), profile);
            if (selected) resolved = selected->toJson();
            else if (m_judgeProfile && connection == reviewerConnectionId(*m_judgeProfile)) {
                resolved = m_judgeProfile->toJson();
                resolved.insert(QStringLiteral("model"), selection.value(QStringLiteral("model")));
                resolved.insert(QStringLiteral("effort"), selection.value(QStringLiteral("effort")));
            } else resolved = selection;
            proposed = QStringLiteral("Model connection: %1\n").arg(connection);
        }
        proposed += QStringLiteral("Reviewer: %1 / %2\nReasoning: %3").arg(resolved.value(QStringLiteral("provider")).toString(),
            resolved.value(QStringLiteral("model")).toString(), resolved.value(QStringLiteral("effort")).toString().isEmpty()
                ? QStringLiteral("Provider default") : resolved.value(QStringLiteral("effort")).toString());
        if (!resolved.value(QStringLiteral("base_url")).toString().isEmpty())
            proposed += QStringLiteral("\nEndpoint: ") + QUrl(resolved.value(QStringLiteral("base_url")).toString()).adjusted(QUrl::RemoveUserInfo | QUrl::RemoveQuery | QUrl::RemoveFragment).toString();
        const QMap<QString, QString> limitLabels{{QStringLiteral("timeout_ms"), QStringLiteral("Timeout (ms)")},
            {QStringLiteral("concurrency"), QStringLiteral("Concurrent reviews")},
            {QStringLiteral("daily_call_limit"), QStringLiteral("Reviews per day")},
            {QStringLiteral("daily_token_limit"), QStringLiteral("Daily allowance (tokens)")},
            {QStringLiteral("daily_cost_limit_usd"), QStringLiteral("Daily estimated cost (USD)")},
            {QStringLiteral("input_usd_per_million"), QStringLiteral("Input price (USD per million)")},
            {QStringLiteral("output_usd_per_million"), QStringLiteral("Output price (USD per million)")}};
        for (auto it = limitLabels.cbegin(); it != limitLabels.cend(); ++it)
            if (profile.contains(it.key())) proposed += QStringLiteral("\n%1: %2").arg(it.value(), profile.value(it.key()).toVariant().toString());
        if (req.params.contains(QStringLiteral("api_key")))
            proposed += QStringLiteral("\nReplace stored reviewer credentials");
    } else if (req.method == QStringLiteral("settings.set")) {
        const auto changed = req.params.value(QStringLiteral("patch")).toObject();
        QStringList settings;
        for (auto it = changed.begin(); it != changed.end(); ++it)
            settings << (it.key() == QStringLiteral("api_keys") || it.key().contains(QStringLiteral("pin"))
                ? QStringLiteral("%1: replace protected value").arg(it.key())
                : QStringLiteral("%1: %2").arg(it.key(), Redactor::redact(it.value().toVariant().toString())));
        proposed = settings.join(QLatin1Char('\n'));
    } else if (req.method.startsWith(QStringLiteral("grants."))) {
        proposed = QStringLiteral("Bot: %1\nAccess: %2\nPermission: %3").arg(
            req.params.value(QStringLiteral("agent")).toString(), req.params.value(QStringLiteral("group")).toString(),
            req.params.value(QStringLiteral("mode")).toString());
    } else if (req.method.contains(QStringLiteral("pair_start"))) {
        proposed = QStringLiteral("Enroll a new %1 device. An enrolled approval phone can authorize security changes.")
            .arg(req.params.value(QStringLiteral("role")).toString(QStringLiteral("client")));
    } else {
        proposed = QStringLiteral("%1\nChanged fields: %2").arg(req.method, req.params.keys().join(QStringLiteral(", ")));
    }
    QJsonObject card{{QStringLiteral("title"), QStringLiteral("Change Security & Permissions")},
        {QStringLiteral("why"), QStringLiteral("This computer can be controlled by an agent. Confirm this configuration change independently with your phone or recovery PIN.")},
        {QStringLiteral("what"), Redactor::redact(proposed)},
        {QStringLiteral("detail"), QJsonObject{{QStringLiteral("kind"), QStringLiteral("text")},
            {QStringLiteral("text"), Redactor::redact(proposed)}}},
        {QStringLiteral("target"), QStringLiteral("Cindro security settings")},
        {QStringLiteral("risk"), QStringLiteral("high")},
        {QStringLiteral("choices"), QJsonArray{QStringLiteral("once"), QStringLiteral("deny")}}};
    QJsonObject payload{{QStringLiteral("host_security_change"), true},
        {QStringLiteral("binding"), QJsonObject{{QStringLiteral("action"), action.toJson()},
            {QStringLiteral("action_hash"), action.hash()}, {QStringLiteral("actor"), action.actor},
            {QStringLiteral("policy_rev"), m_policy.rev()}}}, {QStringLiteral("card"), card}};
    const QString id = registerAsk(QStringLiteral("ask"), QStringLiteral("security-configuration"), {},
        QStringLiteral("Confirm a change to Security & Permissions"),
        {QStringLiteral("Allow"), QStringLiteral("Deny")}, QStringLiteral("high"), payload, kApprovalTtlMs);
    if (id.isEmpty())
        return Response::failure(req.id, QStringLiteral("approval_unavailable"), QStringLiteral("Could not save the security confirmation."));
    // Credentials/endpoint keys remain in memory only, never in cards, logs or
    // the persisted approval. A restart requires re-entering this change.
    m_hostSecurityChanges.insert(id, {req, actor, remote, m_policy.rev(), digest, now + kApprovalTtlMs});
    return Response::success(req.id, {{QStringLiteral("needs_approval"), true},
        {QStringLiteral("pending_approval"), true}, {QStringLiteral("applied"), false},
        {QStringLiteral("state"), QStringLiteral("awaiting_authorization")},
        {QStringLiteral("approval_id"), id}, {QStringLiteral("card"), card}});
}

Response ControlServer::applyHostSecurityChange(const QString &approvalId, const QJsonObject &payload)
{
    const auto refused = [this, approvalId](const QString &code, const QString &reason) {
        const auto row = m_approvalStore.get(approvalId);
        const auto method = row ? row->payload.value(QStringLiteral("binding")).toObject()
            .value(QStringLiteral("action")).toObject().value(QStringLiteral("args")).toObject()
            .value(QStringLiteral("method")).toString() : QString();
        QJsonObject event{{QStringLiteral("approval_id"), approvalId}, {QStringLiteral("method"), method},
            {QStringLiteral("ok"), false}, {QStringLiteral("error"), reason}};
        if (m_approvalStore.claimExecution(approvalId) || (row && row->execution == QStringLiteral("executing")))
            m_approvalStore.finishExecution(approvalId, false, event);
        broadcastAdminEvent(QStringLiteral("security.configuration_applied"), event);
        return Response::failure(0, code, reason);
    };
    const auto found = m_hostSecurityChanges.find(approvalId);
    if (found == m_hostSecurityChanges.end())
        return refused(QStringLiteral("resubmit_required"),
            QStringLiteral("Re-enter this security change after Core restarts; its private values were not persisted."));
    const auto held = found.value();
    m_hostSecurityChanges.erase(found);
    const auto approved = payload.value(QStringLiteral("binding")).toObject().value(QStringLiteral("action")).toObject();
    if (held.policyRev != m_policy.rev() || held.expiresAt <= QDateTime::currentMSecsSinceEpoch() ||
        approved.value(QStringLiteral("args")).toObject().value(QStringLiteral("request_digest")) != held.digest ||
        (held.actor.startsWith(QStringLiteral("device:")) &&
            (!m_deviceReg.get(held.actor.mid(7)) || m_kills.isKilled(QStringLiteral("device"), held.actor.mid(7)))) ||
        !m_approvalStore.claimExecution(approvalId))
        return refused(QStringLiteral("authorization_changed"), QStringLiteral("The security configuration or requesting device changed. Submit the change again."));
    if (held.request.method == QStringLiteral("settings.set") &&
        held.request.params.value(QStringLiteral("patch")).toObject().value(QStringLiteral("let_jarvis_use_computer")) == true) {
        const QString path = Config::configDir() + QStringLiteral("/host-authority-exposed");
        QSaveFile marker(path);
        const QByteArray value("cindro-host-authority-exposure-v1\n");
        if (!marker.open(QIODevice::WriteOnly) ||
            !marker.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner) ||
            marker.write(value) != value.size() || !marker.commit())
            return refused(QStringLiteral("save_failed"), QStringLiteral("Could not persist the host security boundary. Computer access remains disabled."));
        m_localHostAuthorityExposed = true;
        m_hostExposureLatchLoaded = true;
    }
    const auto finished = [this, approvalId, request = held.request, origin = held.actor](const Response &result) {
        ActorScope actor(this, origin);
        auditRpc(request, result, origin);
        m_audit.record(QStringLiteral("security.configuration.applied"), result.ok,
            QStringLiteral("high"), request.method + QStringLiteral(" (independent approval %1)").arg(approvalId));
        QJsonObject event{{QStringLiteral("approval_id"), approvalId},
            {QStringLiteral("method"), request.method}, {QStringLiteral("ok"), result.ok},
            {QStringLiteral("error"), Redactor::redact(result.errorMessage)}};
        if (request.method == QStringLiteral("session.create") || request.method == QStringLiteral("session.workspace.set")) {
            QJsonObject scope;
            for (const char *field : {"session_id", "root_id"})
                if (result.result.contains(QLatin1String(field)))
                    scope.insert(QLatin1String(field), result.result.value(QLatin1String(field)));
            event.insert(QStringLiteral("result"), scope);
        }
        if (!m_approvalStore.finishExecution(approvalId, result.ok, event))
            event.insert(QStringLiteral("receipt_error"), QStringLiteral("The operation completed but its safe result receipt could not be persisted. Refresh the actual configuration before retrying."));
        broadcastAdminEvent(QStringLiteral("security.configuration_applied"), event);
    };
    ReplyCtx trusted;
    trusted.req = held.request;
    trusted.actor = held.actor;
    trusted.nativeReply = finished; // async completion never replies to a spent original RPC
    QScopedValueRollback<ReplyCtx> replyState(m_replyCtx, trusted);
    ActorScope actor(this, held.actor);
    m_hostSecurityApprovedRequest = held.digest;
    const auto result = held.remote ? dispatchConfigMethod(held.request, true) : dispatchRequest(nullptr, held.request);
    m_hostSecurityApprovedRequest.clear();
    if (!result.deferred)
        finished(result);
    return result.deferred ? Response::success(0, {{QStringLiteral("applying"), true}, {QStringLiteral("applied"), false}}) : result;
}

} // namespace jarvis
