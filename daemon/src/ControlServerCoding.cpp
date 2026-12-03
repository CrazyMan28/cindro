#include "ControlServer.h"

#include "jarvis/ActionCanon.h"
#include "jarvis/DesktopResources.h"
#include "jarvis/InjectionGuard.h"
#include "jarvis/Redactor.h"
#include "jarvis/WorkspaceRecipe.h"

#include <QElapsedTimer>
#include <QProcess>
#include <QTemporaryDir>
#include <QThread>
#include <QTimer>

namespace jarvis {

QString ControlServer::workspaceRecipeReadPolicyHash()
{
    const auto context = buildPolicyContext();
    QJsonArray rules;
    for (const auto &rule : context.rules)
        if (rule.layer == QStringLiteral("deny") || rule.layer == QStringLiteral("ask"))
            rules.append(rule.toJson());
    QJsonArray legacy;
    for (const auto &rule : context.legacyRules)
        legacy.append(rule.toJson());
    return ActionCanon::hash(QJsonObject{{QStringLiteral("rules"), rules},
        {QStringLiteral("legacy_rules"), legacy}, {QStringLiteral("legacy_default"), context.legacyDefault},
        {QStringLiteral("constitution"), m_constitution.allRules()},
        {QStringLiteral("trust_domains"), m_domains.toJson()},
        {QStringLiteral("policy_revision"), context.policyRev},
        {QStringLiteral("can_read"), !context.killedTools.contains(QStringLiteral("workspace")) &&
                                    !context.killedTools.contains(QStringLiteral("workspace.read"))}});
}

void ControlServer::captureWorkspaceRecipe(const WorkspaceRoot &workspace, const CanonicalAction &action,
                                            const QString &sid, bool materialize,
                                            const std::function<void(const std::shared_ptr<WorkspaceRecipeCapture> &)> &ready)
{
    auto captured = std::make_shared<WorkspaceRecipeCapture>();
    captured->rootId = workspace.id;
    captured->rootPath = workspace.serverPath;
    captured->owner = workspace.owner;
    captured->policyHash = workspaceRecipeReadPolicyHash();

    // Capture the effective read rules and identity on Core's thread. The
    // filesystem worker never accesses Core's stores or sessions.
    const auto context = buildPolicyContext();
    auto read = action;
    const auto constitution = m_constitution; // immutable policy snapshot for the filesystem worker
    read.tool = QStringLiteral("workspace.read");
    read.actorDomain = agentDesktopDomain(sid);
    if (read.actorDomain.isEmpty())
        read.actorDomain = QStringLiteral("personal");
    auto *thread = QThread::create([captured, context, constitution, action, read, materialize] {
        if (materialize) {
            captured->snapshot = std::make_shared<QTemporaryDir>();
            if (!captured->snapshot->isValid()) {
                captured->error = QStringLiteral("Could not open a private directory for the build.");
                return;
            }
        }
        bool contextualReadBlocked = false;
        const auto mayRead = [&](const QString &path) {
            auto file = read;
            file.path = path;
            file.args = {{QStringLiteral("root_id"), captured->rootId}, {QStringLiteral("path"), path}};
            auto fileContext = context;
            fileContext.semanticRulesApplicable = constitution.hasSemanticRules(&file, context.nowMs);
            if (fileContext.semanticRulesApplicable) {
                contextualReadBlocked = true;
                return false; // snapshotting cannot silently bypass a contextual read restriction
            }
            if (PolicyEngine::decide(file, fileContext).decision != QStringLiteral("allow"))
                return false;
            auto taskAction = action;
            taskAction.actorDomain = read.actorDomain;
            taskAction.path = path;
            const auto decision = PolicyEngine::decide(taskAction, context);
            return decision.decision != QStringLiteral("deny") && decision.layer != QStringLiteral("mandatory_ask");
        };
        captured->digest = WorkspaceRecipe::capture(captured->rootPath,
            captured->snapshot ? captured->snapshot->path() : QString(), &captured->error, mayRead, false,
            action.args.value(QStringLiteral("local_root_identity")).toString());
        if (contextualReadBlocked)
            captured->error = QStringLiteral("The project snapshot was blocked by a contextual file-access rule. Narrow the rule or authorize the required files explicitly before running a project recipe; no protected file was copied.");
    });
    ++m_workspaceRecipeCaptures;
    connect(thread, &QThread::finished, thread, &QObject::deleteLater);
    connect(thread, &QThread::finished, this, [this, captured, ready] {
        --m_workspaceRecipeCaptures;
        ready(captured);
    });
    thread->start();
}

Response ControlServer::runWorkspaceRecipe(const ActionRow &action, const QJsonObject &args, const QString &root,
                                           const std::shared_ptr<QTemporaryDir> &snapshot,
                                           const std::function<void(const Response &)> &complete)
{
#ifdef Q_OS_LINUX
    if (!complete || !snapshot)
        return Response::failure(0, QStringLiteral("unavailable"), QStringLiteral("The build executor is unavailable."));

    const QString rootId = args.value(QStringLiteral("root_id")).toString();
    const auto taskScope = IntentEnvelope::fromJson(action.details.value(QStringLiteral("task_scope")).toObject());
    const auto authorized = [this, action, rootId, root, taskScope] {
        if (m_emergency.isEngaged() || m_userStopped.contains(action.sessionId) || m_policy.rev() != action.policyRev)
            return false;
        const auto now = QDateTime::currentMSecsSinceEpoch();
        const auto current = m_actions.get(action.id);
        const auto workspace = m_workspaces.root(rootId);
        const auto bot = m_team.bot(action.botId);
        const auto owner = workspace ? m_team.bot(workspace->owner) : std::nullopt;
        const auto session = m_store.get(action.sessionId);
        const bool local = session && localWorkspaceSession(*session);
        const auto localRoot = local ? localWorkspaceRoot(*session, WorkspaceAccess::Write) : std::nullopt;
        const bool localAccess = localRoot && localRoot->id == rootId && localRoot->serverPath == root &&
            nativeCompanionId(*session) == action.botId &&
            localWorkspaceRootIdentity(*session) == action.details.value(QStringLiteral("private_policy_action")).toObject()
                .value(QStringLiteral("args")).toObject().value(QStringLiteral("local_root_identity")).toString();
        const bool standingAccess = workspace && workspace->serverPath == root && bot && !bot->archived && owner && !owner->archived &&
            m_store.standingSession(action.botId) == action.sessionId &&
            (bot->kind == QStringLiteral("executive") || bot->trustDomain == owner->trustDomain) &&
            m_workspaces.canAccess(rootId, action.botId, WorkspaceAccess::Write);
        if (!(now < action.expiresAt && (taskScope.expiresAt == 0 || now < taskScope.expiresAt) &&
            current && current->status == QStringLiteral("executing") && (localAccess || (!local && standingAccess))))
            return false;
        auto canonical = CanonicalAction::fromJson(action.details.value(QStringLiteral("private_policy_action")).toObject());
        canonical.verifiedBotId = action.botId;
        canonical.verifiedNativeScope = action.details.value(QStringLiteral("verified_routine")).toBool();
        canonical.classifierMayAllow = true; // current executor checks above established the same resource scope
        canonical.root = root;
        canonical.source = action.details.value(QStringLiteral("origin")).toString();
        if (canonical.args.value(QStringLiteral("read_policy_binding")).toString() != workspaceRecipeReadPolicyHash())
            return false;
        canonical.dataDomain = local ? localWorkspaceDomain(*session)
            : m_domains.domainOf(QStringLiteral("agent"), owner->id);
        if (!local && canonical.dataDomain.isEmpty())
            canonical.dataDomain = owner->trustDomain;
        const auto d = decideAction(canonical, action.sessionId, /*dryRun=*/true);
        return d.decision == QStringLiteral("allow") ||
            (d.decision != QStringLiteral("deny") && !action.approvalId.isEmpty() && d.policyRev == action.policyRev);
    };
    const auto revoked = [] {
        return Response::failure(0, QStringLiteral("authorization_changed"),
            QStringLiteral("The workspace build stopped because authorization changed."));
    };
    if (!authorized())
        return revoked();

    QString error;
    std::shared_ptr<DesktopResources> resources;
    if (DesktopResources::supported() || qEnvironmentVariable("CINDRO_DESKTOP_BUDGETS") == QStringLiteral("delegated")) {
        resources = std::make_shared<DesktopResources>();
        if (!resources->create(QStringLiteral("recipe-") + action.id.mid(4), DesktopBudget{100, 1024}, &error))
            return Response::failure(0, QStringLiteral("recipe_unavailable"), error);
    }

    struct Run {
        QByteArray output;
        qint64 outputBytes = 0;
        QString stopped;
        QElapsedTimer elapsed;
        std::shared_ptr<DesktopResources> resources;
    };
    auto *process = new QProcess(this);
    auto *watchdog = new QTimer(process);
    const auto run = std::make_shared<Run>();
    run->resources = std::move(resources);
    process->setProcessChannelMode(QProcess::MergedChannels);
    const auto collect = [process, run] {
        constexpr qsizetype tailLimit = 12 * 1024;
        const QByteArray output = process->readAllStandardOutput();
        run->outputBytes += output.size();
        run->output = (run->output + output.right(tailLimit)).right(tailLimit);
        if (run->outputBytes > 2 * 1024 * 1024 && run->stopped.isEmpty()) {
            run->stopped = QStringLiteral("The build produced more than 2 MiB of output.");
            process->kill();
        }
    };
    const auto finish = [this, process, watchdog, complete, snapshot, run](const Response &result) {
        watchdog->stop();
        process->disconnect();
        process->deleteLater();
        run->resources.reset();
        snapshot->remove();
        m_runningWorkspaceRecipe.clear();
        complete(result);
        scheduleActionPump();
    };
    connect(process, &QProcess::readyReadStandardOutput, this, collect);
    connect(process, &QProcess::finished, this,
        [authorized, revoked, run, collect, finish](int code, QProcess::ExitStatus status) {
            collect();
            if (!authorized()) {
                finish(revoked());
            } else if (!run->stopped.isEmpty() || status != QProcess::NormalExit) {
                finish(Response::failure(0, QStringLiteral("recipe_interrupted"), run->stopped.isEmpty()
                    ? QStringLiteral("The sandboxed build was interrupted.") : run->stopped));
            } else {
                const QString output = Redactor::redact(QString::fromUtf8(run->output));
                const bool withhold = InjectionGuard::shouldGate(InjectionGuard::scanText(output));
                finish(Response::success(0, {{QStringLiteral("passed"), code == 0},
                    {QStringLiteral("exit_code"), code}, {QStringLiteral("output"), withhold ? QString() : output},
                    {QStringLiteral("output_withheld"), withhold},
                    {QStringLiteral("output_truncated"), run->outputBytes > run->output.size()}}));
            }
        });
    connect(process, &QProcess::errorOccurred, this, [finish](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart)
            finish(Response::failure(0, QStringLiteral("recipe_unavailable"), QStringLiteral("Could not launch the offline build sandbox.")));
    });
    connect(watchdog, &QTimer::timeout, this, [process, run, authorized] {
        if (!authorized()) {
            process->kill();
        } else if (run->elapsed.elapsed() >= 120 * 1000 && run->stopped.isEmpty()) {
            run->stopped = QStringLiteral("The build exceeded its two-minute time limit.");
            process->kill();
        }
    });

    m_runningWorkspaceRecipe = action.id;
    if (!WorkspaceRecipe::start(*process, snapshot->path(), args.value(QStringLiteral("recipe")).toString(),
                                action.operation == QStringLiteral("workspace.test.run"), &error, run->resources.get())) {
        m_runningWorkspaceRecipe.clear();
        delete process;
        return Response::failure(0, QStringLiteral("recipe_unavailable"), error);
    }
    if (process->state() != QProcess::NotRunning) {
        run->elapsed.start();
        watchdog->start(250);
    }
    return Response::deferredReply(0);
#else
    Q_UNUSED(action)
    Q_UNUSED(args)
    Q_UNUSED(root)
    Q_UNUSED(snapshot)
    Q_UNUSED(complete)
    return Response::failure(0, QStringLiteral("recipe_unavailable"), QStringLiteral("Offline workspace builds require Linux."));
#endif
}

} // namespace jarvis
