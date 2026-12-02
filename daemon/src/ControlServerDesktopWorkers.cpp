#include "ControlServer.h"
#include "jarvis/Redactor.h"

#include <QDateTime>
#include <QJsonArray>
#include <QJsonDocument>
#include <QFile>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QTimer>
#include <chrono>
#include <limits>
#include <utility>

namespace jarvis {
namespace {
constexpr qint64 leaseDuration = 2 * 60 * 1000;
QString desktopResourceScope(qint64 pid)
{
    QFile group(QStringLiteral("/proc/%1/cgroup").arg(pid));
    if (pid <= 1 || !group.open(QIODevice::ReadOnly))
        return {};
    for (const auto &line : group.readAll().split('\n'))
        if (line.startsWith("0::/") && line.contains("/cindro-jarvisd.service/desktops/desktop-") &&
            !line.contains(".."))
            return QStringLiteral("/sys/fs/cgroup") + QString::fromUtf8(line.mid(3));
    return {};
}
QString toolGroup(const QString &tool)
{
    if (tool.startsWith(QStringLiteral("browser_"))) return QStringLiteral("browser");
    if (tool.startsWith(QStringLiteral("bg_")) || tool.startsWith(QStringLiteral("terminal_"))) return QStringLiteral("terminal");
    if (tool.startsWith(QStringLiteral("fs_")) || tool.startsWith(QStringLiteral("file_")) ||
        tool == QStringLiteral("read_file") || tool == QStringLiteral("read_image")) return QStringLiteral("files");
    return QStringLiteral("desktop");
}
}

bool ControlServer::configureWorkerDesktop(const QString &sessionId, const QString &mode,
    const QStringList &scope, const QString &requestedCwd, QString *error)
{
    const auto fail = [&](const QString &message) { if (error) *error = message; return false; };
    if (mode.isEmpty() || mode == QStringLiteral("none"))
        return true;
    if (!m_settings.letJarvisUseComputer())
        return fail(QStringLiteral("Computer use is disabled in Settings."));
    if (mode != QStringLiteral("borrow") && mode != QStringLiteral("throwaway"))
        return fail(QStringLiteral("desktop_mode must be none, borrow or throwaway."));
    const auto row = m_store.get(sessionId);
    const auto parent = row ? nativeWorkerParent(*row) : std::nullopt;
    if (!m_config.isServer() || !row || !parent)
        return fail(QStringLiteral("Only an authorized managed worker can request a Core desktop."));
    // Borrowing is resource-level access: the existing desktop contains its
    // owner's browser state and files. A narrowed workspace cannot be made an
    // OS boundary inside that shared computer, even with visual input alone.
    if (!scope.contains(QStringLiteral("desktop")))
        return fail(QStringLiteral("A desktop task requires an explicit desktop scope."));
    if (mode == QStringLiteral("borrow") && !requestedCwd.isEmpty())
        return fail(QStringLiteral("Use throwaway for a worker with a narrower workspace. Borrow grants the parent's whole desktop resource."));
    if (mode == QStringLiteral("borrow") && persistentDesktopBot(row->parentSessionId, agentDesktopDomain(row->id)).isEmpty())
        return fail(QStringLiteral("A vault-bound or session-private desktop cannot be borrowed."));
    auto request = nativeToolAction(*row, QStringLiteral("desktop.borrow"), {});
    request.target = QStringLiteral("desktop:agent");
    request.dataDomain = parent->trustDomain;
    const auto parentDecision = nativeWorkerParentPolicy(*row, *parent, request);
    if (parentDecision.decision == QStringLiteral("deny"))
        return fail(parentDecision.reason);
    QJsonArray groups;
    for (const auto &group : scope)
        if (group != QStringLiteral("*") && !group.isEmpty()) groups.append(group);
    auto requests = m_memSettings.value(QStringLiteral("worker_desktops")).toObject();
    const auto parentIntent = m_actionIntent.value(row->parentSessionId, m_intents.value(row->parentSessionId));
    const QString parentIntentId = parentIntent.trigger == QStringLiteral("user") &&
        parentIntent.expiresAt > QDateTime::currentMSecsSinceEpoch() ? parentIntent.intentId : QString();
    requests.insert(sessionId, QJsonObject{{QStringLiteral("mode"), mode}, {QStringLiteral("scope"), groups},
        {QStringLiteral("parent_bot"), parent->id}, {QStringLiteral("domain"), agentDesktopDomain(row->id)},
        {QStringLiteral("parent_intent_id"), parentIntentId},
        {QStringLiteral("computer_ready"), false},
        {QStringLiteral("requested_at"), QDateTime::currentMSecsSinceEpoch()}});
    m_memSettings.insert(QStringLiteral("worker_desktops"), requests);
    saveMemorySettings();
    if (!m_workerDesktopLeaseTimer) {
        m_workerDesktopLeaseTimer = new QTimer(this);
        m_workerDesktopLeaseTimer->setInterval(1000);
        connect(m_workerDesktopLeaseTimer, &QTimer::timeout, this, &ControlServer::sweepWorkerDesktopLeases);
        m_workerDesktopLeaseTimer->start();
    }
    return true;
}

std::optional<BotRow> ControlServer::desktopBotForSession(const SessionRow &row)
{
    if (!row.standingBotId.isEmpty()) {
        const auto bot = m_team.bot(row.standingBotId);
        return bot && !bot->archived && bot->kind != QStringLiteral("worker") &&
            m_store.standingSession(bot->id) == row.id ? bot : std::nullopt;
    }
    const auto parent = nativeWorkerParent(row);
    const auto config = m_memSettings.value(QStringLiteral("worker_desktops")).toObject().value(row.id).toObject();
    if (!parent || config.value(QStringLiteral("parent_bot")) != parent->id ||
        config.value(QStringLiteral("domain")) != agentDesktopDomain(row.id) ||
        !QStringList{QStringLiteral("borrow"), QStringLiteral("throwaway")}.contains(config.value(QStringLiteral("mode")).toString()))
        return std::nullopt;
    return parent;
}

QString ControlServer::desktopOwnerForSession(const SessionRow &row)
{
    const auto bot = desktopBotForSession(row);
    if (!bot)
        return {};
    const auto config = m_memSettings.value(QStringLiteral("worker_desktops")).toObject().value(row.id).toObject();
    if (row.standingBotId.isEmpty())
        return config.value(QStringLiteral("mode")) == QStringLiteral("throwaway") ? row.id
            : bot->id + QLatin1Char(':') + agentDesktopDomain(row.id);
    const QString persistent = persistentDesktopBot(row.id, agentDesktopDomain(row.id));
    return persistent.isEmpty() ? row.id : persistent + QLatin1Char(':') + agentDesktopDomain(row.id);
}

QString ControlServer::desktopControlRefusal(const SessionRow &row)
{
    const QString owner = desktopOwnerForSession(row);
    if (owner.isEmpty())
        return QStringLiteral("This conversation has no authorized desktop resource.");
    const auto now = QDateTime::currentMSecsSinceEpoch();
    if (!m_workerDesktopLeases.mayControl(owner, row.id, now))
        return QStringLiteral("Another worker holds this computer's exclusive input lease. Wait for hand-back.");
    if (row.standingBotId.isEmpty()) {
        const auto lease = m_workerDesktopLeases.lease(owner);
        if (!lease || lease->holder != row.id || !m_workerDesktopLeases.renew(owner, row.id, lease->token, now, leaseDuration))
            return QStringLiteral("This worker's desktop lease is unavailable or expired.");
    }
    return {};
}

QString ControlServer::desktopWorkerToolRefusal(const SessionRow &row, const QString &tool)
{
    if (!row.standingBotId.isEmpty())
        return {};
    if (m_workerDesktopReleasing.contains(row.id))
        return QStringLiteral("This worker is returning control; no new computer operations are allowed.");
    const auto bot = desktopBotForSession(row);
    if (!bot)
        return QStringLiteral("The worker's parent or desktop scope has been revoked.");
    const auto config = m_memSettings.value(QStringLiteral("worker_desktops")).toObject().value(row.id).toObject();
    const auto groups = config.value(QStringLiteral("scope")).toArray();
    const QString group = toolGroup(tool);
    if (!groups.contains(group) ||
        (m_workerScopes.contains(row.id) && !m_workerScopes.value(row.id).contains(group)))
        return QStringLiteral("This tool is outside the worker's assigned task scope.");
    if (config.value(QStringLiteral("mode")) == QStringLiteral("borrow") &&
        (group == QStringLiteral("terminal") || group == QStringLiteral("files") ||
         tool.startsWith(QStringLiteral("clipboard_")) || tool == QStringLiteral("browser_eval") ||
         tool == QStringLiteral("browser_cdp") || tool == QStringLiteral("browser_upload") ||
         tool == QStringLiteral("desktop_reset") || tool == QStringLiteral("app_launch") ||
         tool.startsWith(QStringLiteral("lsp_")) || tool.startsWith(QStringLiteral("sheet_")) ||
         tool.startsWith(QStringLiteral("office_")) || tool.startsWith(QStringLiteral("excel_")) ||
         tool.startsWith(QStringLiteral("word_")) || tool.startsWith(QStringLiteral("ppt_"))))
        return QStringLiteral("Use a throwaway computer for terminal, file, clipboard or browser script operations.");
    return {};
}

void ControlServer::ensureWorkerDesktopAsync(const SessionRow &row, std::function<void(bool, const QString &)> done)
{
#ifdef Q_OS_LINUX
    const QString sid = row.id;
    const auto bot = desktopBotForSession(row);
    const QString owner = desktopOwnerForSession(row);
    if (!bot || !row.standingBotId.isEmpty() || !m_settings.letJarvisUseComputer() || m_emergency.isEngaged() || m_userStopped.contains(sid) ||
        m_workerDesktopReleasing.contains(sid)) {
        done(false, QStringLiteral("This worker's desktop authorization is unavailable."));
        return;
    }
    if (!m_workerDesktopLeaseTimer) {
        m_workerDesktopLeaseTimer = new QTimer(this);
        m_workerDesktopLeaseTimer->setInterval(1000);
        connect(m_workerDesktopLeaseTimer, &QTimer::timeout, this, &ControlServer::sweepWorkerDesktopLeases);
        m_workerDesktopLeaseTimer->start();
    }
    const auto config = m_memSettings.value(QStringLiteral("worker_desktops")).toObject().value(sid).toObject();
    const bool borrowed = config.value(QStringLiteral("mode")) == QStringLiteral("borrow");
    if (borrowed && m_agentDesktops.info(row.parentSessionId).up) {
        // Borrowing shares the existing application namespace. Never grant a
        // smaller worker file scope access to a larger parent's mounted view.
        const auto parentRow = m_store.get(row.parentSessionId);
        const auto views = m_memSettings.value(QStringLiteral("desktop_workspace_views")).toObject();
        const auto roots = parentRow ? views.value(desktopOwnerForSession(*parentRow)).toObject()
            .value(QStringLiteral("roots")).toArray() : QJsonArray{};
        const auto allowed = nativeWorkerWorkspace(row, WorkspaceAccess::Read);
        const auto writable = nativeWorkerWorkspace(row, WorkspaceAccess::Write);
        const auto scope = m_workerScopes.value(sid);
        for (const auto &item : roots) {
            const auto root = item.toObject();
            if (!allowed || (!scope.contains(QStringLiteral("files")) && !scope.contains(QStringLiteral("workspace"))) ||
                root.value(QStringLiteral("id")) != allowed->id ||
                (root.value(QStringLiteral("writable")).toBool() && !writable)) {
                releaseWorkerDesktop(sid);
                done(false, QStringLiteral("The parent's mounted files exceed this worker's file scope. Use a throwaway computer."));
                return;
            }
        }
    }
    if (desktopUserControlled(sid) || (borrowed && desktopUserControlled(row.parentSessionId))) {
        done(false, QStringLiteral("You control this desktop; worker input is paused."));
        return;
    }
    sweepWorkerDesktopLeases();
    if (!desktopBotForSession(row)) {
        done(false, QStringLiteral("Worker desktop request expired or was revoked."));
        return;
    }
    auto retry = [this, sid, done]() mutable {
        QTimer::singleShot(250, this, [this, sid, done = std::move(done)]() mutable {
            const auto current = m_store.get(sid);
            const auto request = m_memSettings.value(QStringLiteral("worker_desktops")).toObject().value(sid).toObject();
            if (!current || !desktopBotForSession(*current) ||
                QDateTime::currentMSecsSinceEpoch() - request.value(QStringLiteral("requested_at")).toDouble() > 5 * 60 * 1000) {
                releaseWorkerDesktop(sid);
                done(false, QStringLiteral("Worker desktop request canceled, revoked or timed out waiting for its input lease."));
                return;
            }
            ensureWorkerDesktopAsync(*current, std::move(done));
        });
    };
    if (borrowed && !m_workerDesktopLeases.lease(owner)) {
        for (const auto &caller : std::as_const(m_desktopCallSessions)) {
            const auto active = m_agentDesktops.info(caller);
            if (active.ownerKey == owner) {
                retry();
                return;
            }
        }
    }
    const auto result = m_workerDesktopLeases.acquire(owner, sid, row.parentSessionId,
        QDateTime::currentMSecsSinceEpoch(), leaseDuration);
    if (result.state == DesktopLease::State::Invalid) {
        done(false, QStringLiteral("Could not establish the worker's exclusive desktop lease."));
        return;
    }
    if (result.state == DesktopLease::State::Queued) {
        // The Action Manager owns the wait/continuation. Keep provisioning
        // nonblocking while an earlier worker finishes, and revalidate before
        // every retry. A canceled worker disappears from the persisted request.
        retry();
        return;
    }
    m_workerDesktopLeases.renew(owner, sid, result.lease->token, QDateTime::currentMSecsSinceEpoch(), leaseDuration);
    if (borrowed && !m_agentDesktops.info(row.parentSessionId).up) {
        ensureGatewayDesktopAsync(row.parentSessionId, [this, sid, done, retry](bool ready, const QString &error) mutable {
            const auto current = m_store.get(sid);
            if (!ready && error.startsWith(QStringLiteral("desktop_busy:"))) {
                retry();
                return;
            }
            if (!ready || !current) {
                releaseWorkerDesktop(sid);
                done(false, error);
            } else ensureWorkerDesktopAsync(*current, std::move(done));
        });
        return;
    }
    if (borrowed && !m_workerDesktopQuiescent.contains(result.lease->token)) {
        const QString token = result.lease->token;
        gatewayDesktopRpc(row.parentSessionId, QStringLiteral("bg_list"), {}, {},
            [this, sid, token, done](const Response &response) mutable {
                bool inspected = false;
                bool active = false;
                for (const auto &item : response.result.value(QStringLiteral("content")).toArray()) {
                    const auto object = QJsonDocument::fromJson(item.toObject().value(QStringLiteral("text")).toString().toUtf8()).object();
                    if (!object.value(QStringLiteral("jobs")).isArray()) continue;
                    inspected = true;
                    for (const auto &job : object.value(QStringLiteral("jobs")).toArray()) {
                        const QString state = job.toObject().value(QStringLiteral("state")).toString();
                        active |= !QStringList{QStringLiteral("done"), QStringLiteral("failed"), QStringLiteral("stopped"),
                            QStringLiteral("expired"), QStringLiteral("ended")}.contains(state);
                    }
                }
                const auto current = m_store.get(sid);
                const auto lease = m_workerDesktopLeases.lease(current ? desktopOwnerForSession(*current) : QString());
                const bool authorized = current && desktopBotForSession(*current) &&
                    !m_workerDesktopReleasing.contains(sid) && lease && lease->holder == sid &&
                    lease->token == token && lease->expiresAt > QDateTime::currentMSecsSinceEpoch();
                if (!response.ok || !inspected || active || !authorized) {
                    releaseWorkerDesktop(sid);
                    const QString reason = !response.ok
                        ? QStringLiteral("Could not verify the parent's background state (%1): %2")
                            .arg(response.errorCode, Redactor::redact(response.errorMessage).left(600))
                        : !authorized ? QStringLiteral("The worker session ended or its desktop authority changed while checking its parent's background state.")
                        : !inspected ? QStringLiteral("The parent computer did not return a valid background-job list.")
                        : QStringLiteral("The parent's background work must finish before borrowing. Use a throwaway computer meanwhile.");
                    done(false, reason);
                    return;
                }
                m_workerDesktopQuiescent.insert(token);
                ensureWorkerDesktopAsync(*current, std::move(done));
            });
        return;
    }
    auto provision = [this, sid, owner, retry, borrowed, bot, done](bool ready, const QString &workspaceError) mutable {
        if (!ready || !m_settings.letJarvisUseComputer()) {
            releaseWorkerDesktop(sid);
            done(false, workspaceError.isEmpty() ? QStringLiteral("Computer use is disabled in Settings.") : workspaceError);
            return;
        }
        m_agentDesktops.ensureForBotAsync(sid, borrowed ? bot->id : QString(), borrowed ? agentDesktopDomain(sid) : QString(),
        [this, sid, owner, retry, done = std::move(done)](const AgentDesktopInfo &desktop, const QString &error) mutable {
            const auto current = m_store.get(sid);
            if (!desktop.up && current && desktopBotForSession(*current) && error.startsWith(QStringLiteral("desktop_busy:"))) {
                retry();
                return;
            }
            if (!current || !m_settings.letJarvisUseComputer() || !desktopBotForSession(*current) || !m_workerDesktopLeases.mayControl(owner, sid,
                    QDateTime::currentMSecsSinceEpoch()) || !desktop.up || !desktop.isolated || desktop.ownerKey != owner) {
                releaseWorkerDesktop(sid);
                done(false, error.isEmpty() ? QStringLiteral("Worker desktop authorization or isolation changed during startup.") : error);
                return;
            }
            auto requests = m_memSettings.value(QStringLiteral("worker_desktops")).toObject();
            auto request = requests.value(sid).toObject();
            request.insert(QStringLiteral("computer_ready"), true);
            request.insert(QStringLiteral("resource_scope"), desktopResourceScope(desktop.swayPid));
            requests.insert(sid, request);
            m_memSettings.insert(QStringLiteral("worker_desktops"), requests);
            saveMemorySettings();
            done(true, {});
        });
    };
    if (borrowed) provision(true, {});
    else configureDesktopWorkspaces(sid, std::move(provision));
#else
    Q_UNUSED(row)
    done(false, QStringLiteral("Worker desktops require Linux Core."));
#endif
}

void ControlServer::releaseWorkerDesktop(const QString &sessionId)
{
    const auto requests = m_memSettings.value(QStringLiteral("worker_desktops")).toObject();
    if (!requests.contains(sessionId) || m_workerDesktopReleasing.contains(sessionId))
        return;
    m_workerDesktopReleasing.insert(sessionId);
    const auto desktop = m_agentDesktops.info(sessionId);
    QString owner = desktop.ownerKey;
    std::optional<DesktopLeaseRecord> held;
    for (const auto &lease : m_workerDesktopLeases.expired(std::numeric_limits<qint64>::max())) {
        if (lease.holder == sessionId) {
            held = lease;
            owner = lease.desktop;
            break;
        }
    }
    auto finish = [this, sessionId, held] {
        // A confirmed quiescent extension cannot emit old input after this
        // engine closes. Keep the exclusive lease until that confirmation.
        m_agentDesktops.releaseSession(sessionId);
        if (held) m_workerDesktopQuiescent.remove(held->token);
        m_workerDesktopLeases.cancel(sessionId);
        m_workerDesktopReleasing.remove(sessionId);
        auto next = m_memSettings.value(QStringLiteral("worker_desktops")).toObject();
        next.remove(sessionId);
        m_memSettings.insert(QStringLiteral("worker_desktops"), next);
        saveMemorySettings();
        m_audit.record(QStringLiteral("desktop.worker.release"), true, QStringLiteral("low"),
                       QStringLiteral("Confirmed desktop quiescence and returned its input lease."), sessionId);
    };
    // A queued worker never had input authority or an engine to quiesce.
    if (!held) {
        finish();
        return;
    }
    const auto requested = requests.value(sessionId).toObject();
    if (requested.value(QStringLiteral("computer_ready")).isBool() &&
        !requested.value(QStringLiteral("computer_ready")).toBool() &&
        !desktop.up && !desktop.suspended && desktop.enginePid <= 1 && desktop.swayPid <= 1) {
        // A provider can fail while its worker is still waiting for the parent's
        // read-only background check. No worker tool has received a ready
        // engine or input authority. Cancel only this pending session; killing
        // the shared parent would destroy unrelated windows unnecessarily.
        // Missing legacy flags and any already-running engine take the normal
        // acknowledged quiescence/whole-owner fallback path below.
        m_agentDesktops.teardown(sessionId);
        finish();
        return;
    }
    QSet<QString> ownerSessions;
    QString scope = requests.value(sessionId).toObject().value(QStringLiteral("resource_scope")).toString();
    if (!scope.startsWith(QStringLiteral("/sys/fs/cgroup/")) ||
        !scope.contains(QStringLiteral("/cindro-jarvisd.service/desktops/desktop-")) || scope.contains(QStringLiteral("..")))
        scope.clear();
    for (const auto &row : m_store.list()) {
        const auto member = m_agentDesktops.info(row.id);
        if (member.ownerKey != owner)
            continue;
        ownerSessions.insert(row.id);
        // Only a verified, dedicated kernel scope can prove that all old
        // compositor/browser descendants are gone after failed cancellation.
        const auto currentScope = desktopResourceScope(member.swayPid);
        if (!currentScope.isEmpty()) scope = currentScope;
    }
    ownerSessions.insert(sessionId);
    auto failClosed = [this, sessionId, owner, ownerSessions, scope, finish] {
        // WebSocket close alone is insufficient: Chromium can still be
        // executing an input sequence. Destroy the shared compositor boundary
        // if it cannot acknowledge cancellation, preserving only its data.
        for (const auto &row : m_store.list())
            if (m_agentDesktops.info(row.id).ownerKey == owner)
                m_agentDesktops.releaseSession(row.id);
        for (const auto &sid : ownerSessions)
            m_agentDesktops.releaseSession(sid);
        if (scope.isEmpty()) {
            m_audit.record(QStringLiteral("desktop.worker.release"), false, QStringLiteral("high"),
                QStringLiteral("Cancellation was not acknowledged; input lease held because kernel scope termination could not be verified."), sessionId);
            return;
        }
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
        auto wait = std::make_shared<std::function<void()>>();
        const std::weak_ptr<std::function<void()>> weak = wait;
        *wait = [this, scope, deadline, sessionId, finish, weak] {
            QFile events(scope + QStringLiteral("/cgroup.events"));
            if (!QFileInfo::exists(scope) || (events.open(QIODevice::ReadOnly) &&
                    events.readAll().split('\n').contains("populated 0"))) {
                finish();
                return;
            }
            if (std::chrono::steady_clock::now() >= deadline) {
                m_audit.record(QStringLiteral("desktop.worker.release"), false, QStringLiteral("high"),
                    QStringLiteral("The old desktop scope remains populated; its exclusive input lease stays held."), sessionId);
                return;
            }
            if (const auto next = weak.lock())
                QTimer::singleShot(50, this, [next] { (*next)(); });
        };
        (*wait)();
    };
    if (!desktop.up || !desktop.isolated || desktop.port <= 0 || desktop.gatewaySigningKey.isEmpty()) {
        failClosed();
        return;
    }
    if (!m_nam) m_nam = new QNetworkAccessManager(this);
    QNetworkRequest request{QUrl(m_agentDesktops.engineBase(sessionId) + QStringLiteral("/desktop/quiesce"))};
    request.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
    request.setRawHeader("Authorization", "Bearer " + desktop.bearer.toUtf8());
    request.setRawHeader("X-Cindro-Desktop-Grant", desktopEngineGrant(sessionId, QStringLiteral("desktop_quiesce"), {}));
    request.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    request.setTransferTimeout(12000);
    auto *reply = m_nam->post(request, "{}");
    reply->setReadBufferSize(4097);
    connect(reply, &QNetworkReply::finished, this, [reply, finish, failClosed] {
        const auto body = QJsonDocument::fromJson(reply->read(4097)).object();
        const bool quiet = reply->error() == QNetworkReply::NoError &&
            reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt() == 200 &&
            body.value(QStringLiteral("quiescent")).toBool();
        reply->deleteLater();
        if (quiet) finish();
        else failClosed();
    });
}

void ControlServer::sweepWorkerDesktopLeases()
{
    const auto requests = m_memSettings.value(QStringLiteral("worker_desktops")).toObject();
    const auto now = QDateTime::currentMSecsSinceEpoch();
    for (auto it = requests.constBegin(); it != requests.constEnd(); ++it) {
        const auto row = m_store.get(it.key());
        const QString owner = row ? desktopOwnerForSession(*row) : QString();
        const auto lease = m_workerDesktopLeases.lease(owner);
        if (!row || !desktopBotForSession(*row) || m_emergency.isEngaged() || m_userStopped.contains(it.key()) ||
            (lease && lease->holder == it.key() && lease->expiresAt <= now))
            releaseWorkerDesktop(it.key());
    }
}

} // namespace jarvis
