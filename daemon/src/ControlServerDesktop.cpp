#include "ControlServer.h"
#include "jarvis/Redactor.h"
#include "jarvis/ActionCanon.h"
#include <sodium.h>
#include <QDateTime>

#include <QJsonDocument>
#include <QNetworkAccessManager>
#include <QNetworkProxy>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QSet>
#include <QUuid>

namespace jarvis {

bool ControlServer::isPersonalDesktopMethod(const QString &method)
{
    return method == QStringLiteral("desktop.browser") || method == QStringLiteral("desktop.input") || method == QStringLiteral("desktop.apps") ||
        method == QStringLiteral("desktop.takeover.begin") || method == QStringLiteral("desktop.takeover.end") ||
        method == QStringLiteral("desktop.takeover.status");
}

bool ControlServer::desktopUserControlled(const QString &sessionId) const
{
    const auto desktop = agentDesktopFor(sessionId);
    const auto lease = m_personalDesktopControl.constFind(desktop.ownerKey);
    // A disconnected controller stays paused until an authenticated app releases it.
    // Never resume model screenshots while the user may still be entering credentials.
    return lease != m_personalDesktopControl.cend() && lease->swaysock == desktop.swaysock;
}

Response ControlServer::dispatchPersonalDesktop(QWebSocket *client, const Request &req)
{
    const auto fail = [&](const QString &code, const QString &message) {
        return Response::failure(req.id, code, message);
    };
    const auto actor = currentActor();
    if (!client || (actor != QStringLiteral("admin") && !actor.startsWith(QStringLiteral("device:"))))
        return fail(QStringLiteral("forbidden"), QStringLiteral("Use an authenticated user app to control a personal computer."));
    if (actor != QStringLiteral("admin")) {
        const auto device = devices().get(actor.mid(7));
        if (!device || (device->role != QStringLiteral("client") && device->role != QStringLiteral("phone")) ||
            m_kills.killed(QStringLiteral("device")).contains(actor.mid(7)))
            return fail(QStringLiteral("forbidden"), QStringLiteral("This paired device cannot control personal computers."));
    }
    QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    const auto botId = req.params.value(QStringLiteral("bot_id")).toString();
    if (!botId.isEmpty()) {
        if (!sessionId.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("Choose one computer target."));
        const auto bot = m_team.bot(botId);
        if (!bot || bot->archived || bot->id != botId)
            return fail(QStringLiteral("no_agent_desktop"), QStringLiteral("This bot is unavailable."));
        sessionId = botViewingSession(botId);
    }
    const auto bot = botRowOf(sessionId);
    if (sessionId.isEmpty() || !m_store.get(sessionId) || (bot && bot->archived))
        return fail(QStringLiteral("no_agent_desktop"), QStringLiteral("Choose an active bot computer."));
    if (m_emergency.isEngaged() && req.method != QStringLiteral("desktop.takeover.end") &&
        req.method != QStringLiteral("desktop.takeover.status"))
        return fail(QStringLiteral("emergency_stop"), QStringLiteral("Computer operations are stopped."));
    if (m_emergency.isEngaged() && req.method == QStringLiteral("desktop.takeover.end"))
        return Response::success(req.id, {{QStringLiteral("ok"), true}, {QStringLiteral("user_control"), false}});
    QString error;
    const auto desktop = req.method == QStringLiteral("desktop.takeover.status")
        ? agentDesktopFor(sessionId) : wakeDesktopForViewer(sessionId, &error);
    auto held = m_personalDesktopControl.find(desktop.ownerKey);
    if (held != m_personalDesktopControl.end() && held->swaysock != desktop.swaysock) {
        setDeviceDesktopViewing(held->sessionId, false);
        m_personalDesktopControl.erase(held);
        held = m_personalDesktopControl.end();
    }
    const bool controlled = held != m_personalDesktopControl.end();
    bool yours = controlled && held->client == client && held->actor == actor;
    QJsonObject usage;
#ifdef Q_OS_LINUX
    if (req.method == QStringLiteral("desktop.takeover.status"))
        for (const auto &item : m_agentDesktops.resourceUsage())
            if (item.toObject().value(QStringLiteral("desk_id")) == desktop.ownerKey) usage = item.toObject();
#endif
    if (req.method == QStringLiteral("desktop.takeover.status"))
        return Response::success(req.id, {{QStringLiteral("desk_id"), desktop.ownerKey},
            {QStringLiteral("user_control"), controlled}, {QStringLiteral("held_by_you"), yours},
            {QStringLiteral("controller_connected"), controlled && held->client && held->client->state() == QAbstractSocket::ConnectedState},
            {QStringLiteral("input_ready"), yours && held->ready && !held->busy},
            {QStringLiteral("up"), desktop.up}, {QStringLiteral("suspended"), desktop.suspended},
            {QStringLiteral("state"), controlled ? QStringLiteral("user_control") : desktop.state},
            {QStringLiteral("diagnostic"), desktop.diagnostic}, {QStringLiteral("location"), QStringLiteral("cindro-core")},
            {QStringLiteral("usage"), usage}, {QStringLiteral("network"), m_agentDesktops.networkDiagnostics(sessionId)},
            {QStringLiteral("bot_id"), bot ? bot->id : QString()},
            {QStringLiteral("bot_name"), bot ? bot->name : QString()}});
    if (!desktop.up)
        return fail(QStringLiteral("desktop_starting"), error.isEmpty() ? QStringLiteral("The computer is waking. Try again when it is ready.") : error);
    const bool begin = req.method == QStringLiteral("desktop.takeover.begin");
    const bool end = req.method == QStringLiteral("desktop.takeover.end");
    const QString heldSession = controlled ? held->sessionId : sessionId;
    if (begin && controlled && !held->client && held->actor == actor) {
        if (held->busy)
            return fail(QStringLiteral("in_progress"), QStringLiteral("The control transfer is still running. Try again shortly."));
        held->client = client;
        yours = true;
    }
    if ((begin || end) && controlled && held->busy)
        return fail(QStringLiteral("in_progress"), QStringLiteral("The control transfer is still running. Try again shortly."));
    if (begin && yours && held->ready)
        return Response::success(req.id, {{QStringLiteral("ok"), true}, {QStringLiteral("user_control"), true}});
    if (end && !controlled)
        return Response::success(req.id, {{QStringLiteral("ok"), true}, {QStringLiteral("user_control"), false}});
    if (controlled && !yours && !(end && !held->client))
        return fail(QStringLiteral("user_control"), QStringLiteral("Another user app controls this computer. Return control there first."));
    if (req.method == QStringLiteral("desktop.input") && !yours)
        return fail(QStringLiteral("user_control_required"), QStringLiteral("Take control of this bot computer before sending input."));
    if (controlled && (req.method == QStringLiteral("desktop.input") || req.method == QStringLiteral("desktop.browser") ||
        req.method == QStringLiteral("desktop.apps")) && (!held->ready || held->busy))
        return fail(QStringLiteral("in_progress"), QStringLiteral("Wait for the control transfer to finish before sending input."));
    QString path, grantTool;
    QJsonObject body, grantArguments;
    bool contextRead = false;
    if (begin || end) {
        path = QStringLiteral("/desktop/control");
        body = {{QStringLiteral("held"), begin}};
        grantTool = QStringLiteral("desktop_control");
        grantArguments = body;
        if (begin) {
            if (!controlled) {
                m_personalDesktopControl.insert(desktop.ownerKey, {client, actor, desktop.port, desktop.bearer, desktop.swaysock, sessionId, false, true});
                // Retain only Core-owned task provenance. The eventual handback text conveys no authority.
                const auto intent = m_actionIntent.value(sessionId, m_intents.value(sessionId));
                const auto task = m_actionTasks.value(sessionId, intent.intentId);
                const auto origin = m_actionOrigins.value(sessionId, intent.trigger);
                QJsonObject resume;
                if (origin == QStringLiteral("user") && !task.isEmpty() && intent.intentId == task &&
                    intent.actor == m_store.standingBot(sessionId) && intent.trigger == QStringLiteral("user"))
                    resume = {{QStringLiteral("task_id"), task}, {QStringLiteral("task_scope"), intent.toJson()},
                        {QStringLiteral("objective"), Redactor::redact(m_actionObjectives.value(sessionId, intent.objective)).left(4000)},
                        {QStringLiteral("policy_rev"), m_policy.rev()}, {QStringLiteral("desk_id"), desktop.ownerKey}};
                m_sessionDiagnostics[sessionId].insert(QStringLiteral("_desktop_handback"), resume);
                setDeviceDesktopViewing(sessionId, true);
            } else {
                held->busy = true;
            }
            // Claim before contacting the engine, so the gateway stops model input immediately.
        } else held->busy = true;
    } else if (req.method == QStringLiteral("desktop.apps")) {
        const auto operation = req.params.value(QStringLiteral("operation")).toString(QStringLiteral("list"));
        if (operation != QStringLiteral("list") && operation != QStringLiteral("launch"))
            return fail(QStringLiteral("bad_request"), QStringLiteral("Choose list or launch."));
        const bool launch = operation == QStringLiteral("launch");
        if (launch && !yours)
            return fail(QStringLiteral("user_control_required"), QStringLiteral("Take control before launching an application."));
        path = QStringLiteral("/desktop/apps");
        body = {{QStringLiteral("operation"), operation}};
        grantTool = launch ? QStringLiteral("app_launch") : QStringLiteral("app_list");
        if (launch) {
            const auto app = req.params.value(QStringLiteral("app")).toString();
            if (app.isEmpty() || app.size() > 512)
                return fail(QStringLiteral("bad_request"), QStringLiteral("Choose an installed application."));
            body.insert(QStringLiteral("app"), app);
            grantArguments.insert(QStringLiteral("app"), app);
        }
    } else if (req.method == QStringLiteral("desktop.input")) {
        path = QStringLiteral("/desktop/input");
        body = req.params.value(QStringLiteral("event")).toObject();
        if (body.contains(QStringLiteral("nx")) && body.contains(QStringLiteral("ny"))) {
            const auto nx = body.take(QStringLiteral("nx"));
            const auto ny = body.take(QStringLiteral("ny"));
            if (!nx.isDouble() || !ny.isDouble() || nx.toDouble() < 0 || nx.toDouble() > 1 ||
                ny.toDouble() < 0 || ny.toDouble() > 1)
                return fail(QStringLiteral("bad_request"), QStringLiteral("Input must be inside the desktop."));
            body.insert(QStringLiteral("x"), qBound(0, int(nx.toDouble() * desktop.width), desktop.width - 1));
            body.insert(QStringLiteral("y"), qBound(0, int(ny.toDouble() * desktop.height), desktop.height - 1));
        }
        if (body.contains(QStringLiteral("nx2")) && body.contains(QStringLiteral("ny2"))) {
            const auto nx = body.take(QStringLiteral("nx2"));
            const auto ny = body.take(QStringLiteral("ny2"));
            if (!nx.isDouble() || !ny.isDouble() || nx.toDouble() < 0 || nx.toDouble() > 1 ||
                ny.toDouble() < 0 || ny.toDouble() > 1)
                return fail(QStringLiteral("bad_request"), QStringLiteral("Input must be inside the desktop."));
            body.insert(QStringLiteral("x2"), qBound(0, int(nx.toDouble() * desktop.width), desktop.width - 1));
            body.insert(QStringLiteral("y2"), qBound(0, int(ny.toDouble() * desktop.height), desktop.height - 1));
        }
        if (QJsonDocument(body).toJson(QJsonDocument::Compact).size() > 65536)
            return fail(QStringLiteral("bad_request"), QStringLiteral("The input event is too large."));
        grantTool = QStringLiteral("desktop_input");
        grantArguments = body;
    } else {
        static const QSet<QString> operations = {
            QStringLiteral("status"), QStringLiteral("context"), QStringLiteral("navigate"), QStringLiteral("back"),
            QStringLiteral("forward"), QStringLiteral("reload"), QStringLiteral("click"), QStringLiteral("screenshot"),
            QStringLiteral("snapshot"), QStringLiteral("tabs"), QStringLiteral("tab_new"), QStringLiteral("tab_close"),
            QStringLiteral("tab_activate"), QStringLiteral("type"), QStringLiteral("select"), QStringLiteral("scroll"),
            QStringLiteral("console"), QStringLiteral("downloads"), QStringLiteral("download"), QStringLiteral("upload")};
        const auto operation = req.params.value(QStringLiteral("operation")).toString();
        if (!operations.contains(operation))
            return fail(QStringLiteral("bad_request"), QStringLiteral("Unsupported browser operation."));
        static const QSet<QString> readOnly = {QStringLiteral("status"), QStringLiteral("context"),
            QStringLiteral("snapshot"), QStringLiteral("screenshot"), QStringLiteral("tabs"),
            QStringLiteral("console"), QStringLiteral("downloads")};
        if (!readOnly.contains(operation) && !yours)
            return fail(QStringLiteral("user_control_required"), QStringLiteral("Take control of the bot computer before changing its browser."));
        path = QStringLiteral("/browser/") + operation;
        body = req.params.value(QStringLiteral("arguments")).toObject();
        if (operation == QStringLiteral("status") || operation == QStringLiteral("tabs")) grantTool = QStringLiteral("browser_tabs");
        else if (operation == QStringLiteral("navigate") || operation == QStringLiteral("back") || operation == QStringLiteral("forward") || operation == QStringLiteral("reload")) grantTool = QStringLiteral("browser_navigate");
        else grantTool = QStringLiteral("browser_") + operation;
        for (const auto &key : {QStringLiteral("tab_id"), QStringLiteral("ref"), QStringLiteral("selector")})
            if (body.contains(key) && !body.value(key).isNull()) grantArguments.insert(key, body.value(key));
        if (operation == QStringLiteral("navigate") || operation == QStringLiteral("tab_new") || operation == QStringLiteral("download")) {
            QUrl url(body.value(QStringLiteral("url")).toString());
            const bool blank = operation == QStringLiteral("tab_new") && url == QUrl(QStringLiteral("about:blank"));
            if (!blank && (!url.isValid() || (url.scheme() != QStringLiteral("http") && url.scheme() != QStringLiteral("https")) ||
                url.host().isEmpty() || !url.userInfo().isEmpty()))
                return fail(QStringLiteral("bad_request"), QStringLiteral("Enter an HTTP or HTTPS address."));
#ifdef Q_OS_LINUX
            if (!blank && desktop.isolated) {
                const auto owner = m_store.get(sessionId);
                if (!owner) return fail(QStringLiteral("no_agent_desktop"), QStringLiteral("This bot conversation is unavailable."));
                body.insert(QStringLiteral("url"), url.toString());
                auto basis = nativeToolAction(*owner, QStringLiteral("browser.navigate"), body);
                basis.actorKind = QStringLiteral("user");
                basis.actor = QStringLiteral("you");
                if (!authorizeDesktopNetwork(sessionId, url, basis))
                    return fail(QStringLiteral("network_denied"), QStringLiteral("This website is outside the computer’s current network permissions."));
            }
#endif
            grantArguments.insert(QStringLiteral("url"), url.toString());
            body.insert(QStringLiteral("url"), url.toString());
        }
        if (operation == QStringLiteral("back") || operation == QStringLiteral("forward"))
            grantArguments.insert(QStringLiteral("url"), operation);
        if (operation == QStringLiteral("download") && body.contains(QStringLiteral("filename")) && !body.value(QStringLiteral("filename")).isNull())
            grantArguments.insert(QStringLiteral("filename"), body.value(QStringLiteral("filename")));
        if (operation == QStringLiteral("tab_new")) grantArguments.insert(QStringLiteral("activate"), body.value(QStringLiteral("activate")).toBool(true));
        if (operation == QStringLiteral("type")) {
            grantArguments.insert(QStringLiteral("text"), body.value(QStringLiteral("text")));
            grantArguments.insert(QStringLiteral("clear"), body.value(QStringLiteral("clear")).toBool(true));
            grantArguments.insert(QStringLiteral("submit"), body.value(QStringLiteral("submit")).toBool(false));
        }
        if (operation == QStringLiteral("select")) grantArguments.insert(QStringLiteral("value"), body.value(QStringLiteral("value")));
        if (operation == QStringLiteral("upload")) grantArguments.insert(QStringLiteral("paths"), body.value(QStringLiteral("paths")));
        if (operation == QStringLiteral("scroll")) {
            grantArguments.insert(QStringLiteral("direction"), body.value(QStringLiteral("direction")).toString(QStringLiteral("down")));
            grantArguments.insert(QStringLiteral("amount"), body.value(QStringLiteral("amount")).toInt(600));
        }
        if (operation == QStringLiteral("console")) grantArguments.insert(QStringLiteral("limit"), body.value(QStringLiteral("limit")).toInt(50));
        if (operation == QStringLiteral("downloads")) grantArguments.insert(QStringLiteral("download_id"), body.value(QStringLiteral("download_id")).isUndefined() ? QJsonValue(QJsonValue::Null) : body.value(QStringLiteral("download_id")));
        if (operation == QStringLiteral("context")) {
            contextRead = true;
            grantTool = QStringLiteral("browser_context");
            grantArguments.insert(QStringLiteral("tab_id"), body.value(QStringLiteral("tab_id")).isUndefined() ? QJsonValue(QJsonValue::Null) : body.value(QStringLiteral("tab_id")));
            if (body.contains(QStringLiteral("tab_id")) && !body.value(QStringLiteral("tab_id")).isNull()) path += QStringLiteral("?tab_id=") + QString::number(body.value(QStringLiteral("tab_id")).toInt());
        }
    }
    const ReplyCtx ctx{client, req, actor, {}};
    QStringList targets{sessionId};
#ifdef Q_OS_LINUX
    if (begin || end) {
        targets = m_agentDesktops.ownerSessions(sessionId);
        if (!targets.contains(sessionId)) targets.append(sessionId);
    }
#endif
    targets.removeDuplicates();
    targets.sort();
    // Each engine owns a PID namespace. Pause/resume its own background groups,
    // in parallel, before acknowledging a transfer for their shared compositor.
    const auto finish = [this, desktop, sessionId, heldSession, ctx, begin, end](bool valid, QJsonObject result, QString detail) {
        const auto now = agentDesktopFor(sessionId);
        auto lease = m_personalDesktopControl.find(desktop.ownerKey);
        if ((begin || end) && lease != m_personalDesktopControl.end() && lease->swaysock == desktop.swaysock)
            lease->busy = false;
        if (!valid || now.ownerKey != desktop.ownerKey || now.port != desktop.port || now.bearer != desktop.bearer) {
            // Keep a failed takeover paused: the engine may have accepted it before the connection failed.
            detail.replace(desktop.bearer, QStringLiteral("[private]"));
            if ((begin || end) && lease != m_personalDesktopControl.end()) {
                lease->ready = false;
#ifdef Q_OS_LINUX
                const bool stopped = m_agentDesktops.stopOwner(sessionId);
                detail = stopped ? QStringLiteral("The control transfer was not confirmed by every engine. Core stopped this computer’s applications to protect private input. Saved files and browser profile remain. Wake the computer and retry.")
                    : QStringLiteral("The control transfer failed. Core blocked this computer and could not confirm that every application stopped. Check desktop diagnostics before retrying.");
#endif
            }
            completeDeferred(ctx, Response::failure(ctx.req.id, QStringLiteral("desktop_unavailable"),
                detail.isEmpty() ? QStringLiteral("The computer did not confirm the operation. Check its state and retry.") : Redactor::redact(detail)));
            return;
        }
        const auto bot = botRowOf(sessionId);
        if (!ctx.socket || (bot && bot->archived) || (ctx.actor.startsWith(QStringLiteral("device:")) &&
            (!devices().get(ctx.actor.mid(7)) || m_kills.killed(QStringLiteral("device")).contains(ctx.actor.mid(7))))) {
            if ((begin || end) && lease != m_personalDesktopControl.end()) {
                lease->ready = false;
#ifdef Q_OS_LINUX
                m_agentDesktops.stopOwner(sessionId);
#endif
            }
            completeDeferred(ctx, Response::failure(ctx.req.id, QStringLiteral("forbidden"), QStringLiteral("Computer access changed before the operation completed.")));
            return;
        }
        if (end) {
            m_personalDesktopControl.remove(desktop.ownerKey);
            setDeviceDesktopViewing(heldSession, false);
            const auto retained = m_sessionDiagnostics[heldSession].take(QStringLiteral("_desktop_handback")).toObject();
            const auto scope = IntentEnvelope::fromJson(retained.value(QStringLiteral("task_scope")).toObject());
            const auto task = retained.value(QStringLiteral("task_id")).toString();
            const auto nowMs = QDateTime::currentMSecsSinceEpoch();
            const auto signature = QByteArray::fromBase64(scope.signature.toLatin1());
            const auto publicKey = m_deviceReg.identityPublicKey();
            const auto canonical = scope.canonicalBytes();
            const auto current = m_intents.value(heldSession);
            const bool newUserTask = (current.trigger == QStringLiteral("user") && !current.intentId.isEmpty() && current.intentId != task) ||
                (m_actionOrigins.value(heldSession) == QStringLiteral("user") && !m_actionTasks.value(heldSession).isEmpty() && m_actionTasks.value(heldSession) != task);
            const bool authentic = signature.size() == crypto_sign_BYTES && publicKey.size() == crypto_sign_PUBLICKEYBYTES &&
                crypto_sign_verify_detached(reinterpret_cast<const unsigned char *>(signature.constData()),
                    reinterpret_cast<const unsigned char *>(canonical.constData()), static_cast<unsigned long long>(canonical.size()),
                    reinterpret_cast<const unsigned char *>(publicKey.constData())) == 0;
            const bool resumes = !task.isEmpty() && scope.intentId == task && scope.trigger == QStringLiteral("user") &&
                scope.actor == m_store.standingBot(heldSession) && authentic &&
                (scope.expiresAt == 0 || scope.expiresAt > nowMs) && retained.value(QStringLiteral("policy_rev")).toInt(-1) == m_policy.rev() &&
                retained.value(QStringLiteral("desk_id")) == desktop.ownerKey && !m_userStopped.contains(heldSession) &&
                !m_emergency.isEngaged() && !newUserTask;
            bool queued = false;
            if (resumes && m_actions.isOpen()) {
                const QString key = QStringLiteral("desktop-handback:") + QUuid::createUuid().toString(QUuid::WithoutBraces);
                ActionRow continuation;
                continuation.id = QStringLiteral("evt_") + ActionCanon::hash(QJsonArray{heldSession, key});
                continuation.botId = scope.actor;
                continuation.sessionId = heldSession;
                continuation.taskId = task;
                continuation.tool = QStringLiteral("core.event");
                continuation.status = QStringLiteral("completed");
                continuation.continuation = QStringLiteral("wait");
                continuation.createdAt = continuation.updatedAt = nowMs;
                const auto objective = retained.value(QStringLiteral("objective")).toString();
                continuation.result = redactNativeToolResult({{QStringLiteral("type"), QStringLiteral("desktop.control_returned")},
                    {QStringLiteral("provenance"), QStringLiteral("cindro_core")}, {QStringLiteral("desktop_id"), desktop.ownerKey},
                    {QStringLiteral("continuation"), QStringLiteral("wait")}, {QStringLiteral("task_id"), task},
                    {QStringLiteral("task_origin"), QStringLiteral("user")}, {QStringLiteral("task_scope"), scope.toJson()},
                    {QStringLiteral("objective"), objective}, {QStringLiteral("task_objective"), objective},
                    {QStringLiteral("body"), QStringLiteral("Human control ended. Inspect the updated desktop before continuing this existing task. This event grants no new authority.")}});
                queued = m_actions.insert(continuation);
            }
            result.insert(QStringLiteral("continuation_queued"), queued);
            result.insert(QStringLiteral("continuation_state"), queued ? QStringLiteral("wait") : resumes ? QStringLiteral("unavailable") : QStringLiteral("no_current_authorized_task"));
            scheduleActionPump();
        } else if (begin && lease != m_personalDesktopControl.end()) lease->ready = true;
        if (begin || end)
            broadcastAdminEvent(QStringLiteral("desktop.changed"), {{QStringLiteral("session_id"), sessionId},
                {QStringLiteral("desk_id"), desktop.ownerKey}, {QStringLiteral("state"), end ? QStringLiteral("ready") : QStringLiteral("user_control")}});
        // Input text and browser contents must never enter model-visible audit logs.
        m_audit.record(ctx.req.method, true, QStringLiteral("low"),
                       QStringLiteral("Authenticated user computer operation"), sessionId);
        completeDeferred(ctx, Response::success(ctx.req.id, result));
    };
    struct Replies {
        int pending = 0;
        bool valid = true;
        QJsonObject result;
        QString detail;
    };
    auto replies = std::make_shared<Replies>();
    replies->pending = targets.size();
    auto *network = new QNetworkAccessManager(this);
    network->setProxy(QNetworkProxy::NoProxy);
    const auto received = [this, replies, network, finish, targets, sessionId, desktop, begin, end]
        (const QString &target, const AgentDesktopInfo &engine, bool valid, const QJsonObject &result) {
        const auto current = agentDesktopFor(target);
        valid = valid && current.up && current.ownerKey == desktop.ownerKey && current.swaysock == desktop.swaysock &&
            current.port == engine.port && current.bearer == engine.bearer;
        replies->valid = replies->valid && valid;
        if (!valid && replies->detail.isEmpty()) {
            replies->detail = result.value(QStringLiteral("detail")).toString().left(2048);
            replies->detail.replace(engine.bearer, QStringLiteral("[private]"));
        }
        if (target == sessionId) replies->result = result;
        if (--replies->pending != 0) return;
#ifdef Q_OS_LINUX
        if (begin || end) {
            auto currentTargets = m_agentDesktops.ownerSessions(sessionId);
            currentTargets.removeDuplicates(); currentTargets.sort();
            replies->valid = replies->valid && currentTargets == targets;
        }
#endif
        network->deleteLater();
        finish(replies->valid, replies->result, replies->detail);
    };
    for (const auto &target : targets) {
        const auto engine = agentDesktopFor(target);
        if (!engine.up || engine.ownerKey != desktop.ownerKey || engine.swaysock != desktop.swaysock ||
            engine.port < 1 || engine.bearer.isEmpty()) {
            QTimer::singleShot(0, this, [received, target, engine] { received(target, engine, false, {}); });
            continue;
        }
        QNetworkRequest upstream{QUrl(QStringLiteral("http://127.0.0.1:%1%2").arg(engine.port).arg(path))};
        upstream.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
        upstream.setRawHeader("Authorization", QByteArray("Bearer ") + engine.bearer.toUtf8());
        upstream.setRawHeader("X-Cindro-Desktop-Grant", desktopEngineGrant(target, grantTool, grantArguments));
        upstream.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
        upstream.setTransferTimeout(15000);
        auto *reply = contextRead ? network->get(upstream) : network->post(upstream, QJsonDocument(body).toJson(QJsonDocument::Compact));
        reply->setReadBufferSize(4 * 1024 * 1024 + 1);
        connect(reply, &QNetworkReply::readyRead, reply, [reply] {
            if (reply->bytesAvailable() > 4 * 1024 * 1024) reply->abort();
        });
        connect(reply, &QNetworkReply::finished, this, [received, reply, target, engine] {
            const auto data = QJsonDocument::fromJson(reply->readAll());
            const auto result = data.object();
            const bool valid = reply->error() == QNetworkReply::NoError && data.isObject() &&
                (!result.contains(QStringLiteral("error")) || result.value(QStringLiteral("error")).isNull()) &&
                result.value(QStringLiteral("ok")) != QJsonValue(false);
            reply->deleteLater();
            received(target, engine, valid, result);
        });
    }
    return Response::deferredReply(req.id);
}

} // namespace jarvis
