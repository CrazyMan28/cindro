// M4 / E21.09: a bot's server workspace, synced both ways with a folder the
// user picks on each laptop (per OS on a dual-boot machine). The sync engine
// runs on the laptop (desktop FolderSync); the server only answers:
//
//   workspace.manifest   {bot}                         -> {root, files:[{path,size,mtime,sha256}]}
//   workspace.read       {bot, path}                   -> {path, sha256, data_b64}
//   workspace.write      {bot, path, data_b64, base_sha?}  base_sha = "" means "must not exist yet";
//                                                       a different current hash -> conflict
//   workspace.remove     {bot, path, base_sha?}
//   workspace.folder.get {bot?}                        -> {folders:{bot:{"<host>:<os>": path}}}
//   workspace.folder.set {bot, host, os, path}         records which laptop folder mirrors the bot
//
// People only (the desktop app / a client desktop); never the engine, which
// already works inside the workspace. Paths are relative, never escape the
// root, never follow links; files are capped at 16 MB.

#include "ControlServer.h"
#include "jarvis/DataPaths.h"
#include "jarvis/FileBroker.h"
#include "jarvis/ActionCanon.h"
#include "jarvis/PolicyEngine.h"
#include "jarvis/WorkspaceExcludes.h"

#include <QCryptographicHash>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QProcess>
#include <QStandardPaths>
#include <QSaveFile>
#include <QUuid>

using namespace jarvis;

namespace {
constexpr qint64 kMaxFile = 16LL * 1024 * 1024;
constexpr int kMaxFiles = 5000;

QString sha256File(const QString &path)
{
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly))
        return {};
    QCryptographicHash h(QCryptographicHash::Sha256);
    h.addData(&f);
    return QString::fromLatin1(h.result().toHex());
}

// "a/b.txt" stays; "/etc/passwd", "../x", "a/../../x", "" and ".cindro-*" are refused.
WorkspaceAccess rootAccess(const WorkspaceRoot &root, const QString &bot)
{
    return root.owner == bot ? root.ownerAccess : root.shares.value(bot, WorkspaceAccess::None);
}

QString selectableRoot(const QString &path)
{
    const QFileInfo info(path);
    const QString canonical = info.canonicalFilePath();
    if (!info.isAbsolute() || !info.isDir() || info.isSymLink() || canonical.isEmpty() ||
        QDir(canonical).isRoot() || workspaceSyncRootExcluded(canonical))
        return {};
    // Daemon and engine state must never become a workspace. Block either
    // containment direction, including a home directory that contains config.
    for (const QString &protectedDir : {dataDir(), Config::configDir()}) {
        const QString checked = QFileInfo(protectedDir).canonicalFilePath();
        const QString protectedPath = checked.isEmpty() ? QDir::cleanPath(protectedDir) : checked;
        if (canonical == protectedPath || canonical.startsWith(protectedPath + QLatin1Char('/')) ||
            protectedPath.startsWith(canonical + QLatin1Char('/')))
            return {};
    }
    return canonical;
}

bool safeRel(const QString &rel, QString *clean)
{
    if (rel.isEmpty() || rel.startsWith(QLatin1Char('/')) || rel.startsWith(QLatin1Char('\\')) || rel.contains(QLatin1Char(':')))
        return false;
    const QString c = QDir::cleanPath(QString(rel).replace(QLatin1Char('\\'), QLatin1Char('/')));
    if (c.isEmpty() || c == QStringLiteral(".") || c.startsWith(QStringLiteral("../")) || c == QStringLiteral("..")
        || c.contains(QStringLiteral("/../")))
        return false;
    if (workspaceSyncExcluded(c))
        return false;
    *clean = c;
    return true;
}
} // namespace

// Re-hashing a whole workspace on every 30 s sync froze the event loop; hash
// only files whose (size, mtime, inode-ish birth) changed since the last manifest.
QString ControlServer::cachedSha(const QString &abs, const QFileInfo &fi)
{
    const qint64 mt = fi.lastModified().toMSecsSinceEpoch();
    auto it = m_wsShaCache.constFind(abs);
    if (it != m_wsShaCache.constEnd() && it->size == fi.size() && it->mtime == mt)
        return it->sha;
    const QString sha = sha256File(abs);
    if (m_wsShaCache.size() > 50000)
        m_wsShaCache.clear();
    m_wsShaCache.insert(abs, WsSha{fi.size(), mt, sha});
    return sha;
}

bool ControlServer::isWorkspaceMethod(const QString &m)
{
    return m.startsWith(QStringLiteral("workspace."));
}

std::optional<WorkspaceRoot> ControlServer::primaryWorkspace(const QString &botId, QString *error)
{
    if (!m_team.isOpen() || !m_workspaces.open(error))
        return std::nullopt;
    const auto bot = m_team.bot(botId);
    if (!bot || bot->archived || bot->kind == QStringLiteral("worker"))
        return std::nullopt;
    const QString id = QStringLiteral("primary-") + bot->id;
    if (auto present = m_workspaces.root(id))
        return present;

    // The primary directory already exists by convention. Migrate the selected
    // M4 path and per-OS mappings without changing any files on the peer.
    const QString path = bot->workspaceRoot.isEmpty()
        ? dataDir() + QStringLiteral("/bots/") + bot->id + QStringLiteral("/workspace")
        : bot->workspaceRoot;
    if (!QDir::isAbsolutePath(path) || !QDir().mkpath(path))
        return std::nullopt;
    WorkspaceRoot root{id, bot->id, bot->name, path, {}, {}};
    QFile legacy(dataDir() + QStringLiteral("/bot_folders.json"));
    if (legacy.open(QIODevice::ReadOnly)) {
        const QJsonObject saved = QJsonDocument::fromJson(legacy.readAll()).object().value(bot->id).toObject();
        for (auto it = saved.constBegin(); it != saved.constEnd(); ++it)
            if (WorkspaceRegistry::validDevicePath(it.value().toString()))
                root.devicePaths.insert(it.key(), it.value().toString());
    }
    return m_workspaces.addRoot(root, error) ? m_workspaces.root(id) : std::nullopt;
}

bool ControlServer::serverWorkerNeedsWorkspace(const SessionRow &row) const
{
#ifdef Q_OS_LINUX
    return m_config.isServer() && !row.parentSessionId.isEmpty() &&
           (row.brain == QStringLiteral("codex") || row.brain == QStringLiteral("claude"));
#else
    Q_UNUSED(row)
    return false;
#endif
}

WorkspaceAccess ControlServer::approvedWorkerPath(const QString &parentSession, const QString &path)
{
    const auto parent = botRowOf(parentSession);
    if (!parent || parent->archived || !m_workspaces.open())
        return WorkspaceAccess::None;
    // Include the conventionally managed root even before its first sync.
    primaryWorkspace(parent->id);
    WorkspaceAccess access = WorkspaceAccess::None;
    for (const auto &registered : m_workspaces.rootsFor(parent->id)) {
        const QString root = registered.serverPath;
        if (QFileInfo(root).canonicalFilePath() != root ||
            (path != root && !path.startsWith(root + QLatin1Char('/'))))
            continue;
        if (m_workspaces.canAccess(registered.id, parent->id, WorkspaceAccess::Write))
            return WorkspaceAccess::Write;
        if (m_workspaces.canAccess(registered.id, parent->id, WorkspaceAccess::Read))
            access = WorkspaceAccess::Read;
    }
    return access;
}

std::optional<WorkspaceProcess> ControlServer::workerWorkspace(const SessionRow &row,
                                                               const QString &requested,
                                                               const QString &taskId, QString *error)
{
    auto fail = [error](const QString &reason) -> std::optional<WorkspaceProcess> {
        if (error)
            *error = reason;
        return std::nullopt;
    };
    const QString privateRoot = dataDir() + QStringLiteral("/worker-sandboxes/") + row.id;
    auto privateDirectory = [](const QString &directory) {
        return QDir().mkpath(directory) && QFileInfo(directory).canonicalFilePath() == directory &&
               QFile::setPermissions(directory, QFileDevice::ReadOwner | QFileDevice::WriteOwner |
                                                QFileDevice::ExeOwner);
    };
    const QString processState = privateRoot + QStringLiteral("/state");
    if (!privateDirectory(privateRoot) || !privateDirectory(processState))
        return fail(QStringLiteral("cannot prepare the private worker state directory"));

    QString cwd = requested;
    QString workItemId = taskId;
    if (cwd.isEmpty()) {
        // Older durable tasks already record their checkout and session, even
        // though they predate worker scope records.
        if (const auto item = m_kanban.findBySession(row.id); item && !item->worktree.isEmpty()) {
            cwd = item->worktree;
            workItemId = item->id;
        }
    }
    if (cwd.isEmpty()) {
        const QString scratch = privateRoot + QStringLiteral("/scratch");
        if (!privateDirectory(scratch))
            return fail(QStringLiteral("cannot prepare the private worker scratch directory"));
        return WorkspaceProcess{scratch, processState, true};
    }

    const QFileInfo requestedDir(cwd);
    const QString canonical = requestedDir.canonicalFilePath();
    if (!requestedDir.isAbsolute() || !requestedDir.isDir() || canonical.isEmpty() ||
        QDir::cleanPath(cwd) != canonical || QDir(canonical).isRoot())
        return fail(QStringLiteral("worker workspace must be an existing canonical directory"));

    WorkspaceProcess scope{canonical, processState, false};
    WorkspaceAccess access = approvedWorkerPath(row.parentSessionId, canonical);
    if (!workItemId.isEmpty()) {
        const auto lock = m_worktrees.lockFor(workItemId);
        if (!lock || lock->path != canonical ||
            approvedWorkerPath(row.parentSessionId, QFileInfo(lock->repo).canonicalFilePath()) != WorkspaceAccess::Write)
            return fail(QStringLiteral("task worktree is outside the parent's approved writable workspace"));
        access = WorkspaceAccess::Write;
        const QString repoRoot = QFileInfo(lock->repo).canonicalFilePath();
        const QString allowedGit = repoRoot + QStringLiteral("/.git");
        QProcess git;
        git.start(QStringLiteral("git"), {QStringLiteral("-C"), canonical, QStringLiteral("rev-parse"),
                                           QStringLiteral("--path-format=absolute"), QStringLiteral("--git-common-dir"),
                                           QStringLiteral("--absolute-git-dir")});
        if (!git.waitForFinished(2500) || git.exitCode() != 0)
            return fail(QStringLiteral("could not inspect the approved worktree metadata"));
        const auto locations = QString::fromUtf8(git.readAllStandardOutput()).trimmed().split(QLatin1Char('\n'));
        if (locations.size() != 2 ||
            QFileInfo(locations.at(0)).canonicalFilePath() != allowedGit ||
            !locations.at(1).startsWith(allowedGit + QStringLiteral("/worktrees/")) ||
            QFileInfo(locations.at(1)).canonicalFilePath() != locations.at(1))
            return fail(QStringLiteral("the task worktree metadata is outside its approved repository"));
        scope.gitCommonDir = allowedGit;
        scope.gitWorktreeDir = locations.at(1);
    }
    if (access == WorkspaceAccess::None)
        return fail(QStringLiteral("worker workspace is outside the parent's approved roots"));
    scope.write = access == WorkspaceAccess::Write;
    return scope;
}

void ControlServer::revalidateWorkerWorkspaces()
{
    const QStringList sessions = m_workerMounts.keys();
    for (const QString &session : sessions) {
        const auto row = m_store.get(session);
        if (!row)
            continue;
        const auto persisted = m_memSettings.value(QStringLiteral("worker_workspaces")).toObject()
                                   .value(session).toObject();
        const auto current = workerWorkspace(*row, persisted.value(QStringLiteral("directory")).toString(),
                                             persisted.value(QStringLiteral("task_id")).toString(), nullptr);
        const auto previous = m_workerMounts.value(session);
        if (current && current->directory == previous.directory && (current->write || !previous.write))
            continue;
        // A standing CLI can keep a mount even while no turn is busy.
        // Destroy the launcher so bubblewrap releases it before returning.
        if (Brain *brain = m_brains.value(session))
            brain->disconnect(this);
        cancelSession(session, nullptr);
        delete m_brains.take(session);
        m_workerMounts.remove(session);
    }
}

QString ControlServer::botWorkspaceRoot(const QString &botId)
{
    const auto root = primaryWorkspace(botId);
    return root ? root->serverPath : QString();
}

bool ControlServer::applyWorkspaceApproval(const QJsonObject &action, const QString &approvalId, QString *failure)
{
    const QString owner = action.value(QStringLiteral("owner")).toString();
    const QString rootId = action.value(QStringLiteral("root_id")).toString();
    QString error;
    bool applied = false;
    const auto bot = m_team.bot(owner);
    if (!bot || bot->archived || bot->kind == QStringLiteral("worker")) {
        error = QStringLiteral("workspace bot is no longer active");
    } else if (m_workspaces.open(&error)) {
        const QString op = action.value(QStringLiteral("op")).toString();
        if (op == QStringLiteral("create") || op == QStringLiteral("register")) {
            const QString path = action.value(QStringLiteral("server_path")).toString();
            const QString managedDir = dataDir() + QStringLiteral("/workspaces");
            const bool create = op == QStringLiteral("create");
            const bool ready = create
                ? !QFileInfo(managedDir).isSymLink() && path == QDir(managedDir).filePath(rootId) &&
                  !QFileInfo(path).exists() && !QFileInfo(path).isSymLink() && QDir().mkpath(path)
                : !path.isEmpty() && selectableRoot(path) == path;
            if (!ready) {
                error = QStringLiteral("workspace directory is unavailable or changed before approval");
            } else {
                WorkspaceRoot root{rootId, owner, action.value(QStringLiteral("name")).toString(), path, {}, {}};
                root.ownerAccess = WorkspaceRegistry::parseAccess(action.value(QStringLiteral("access")).toString())
                                       .value_or(WorkspaceAccess::Read);
                applied = m_workspaces.addRoot(root, &error);
                if (!applied && create)
                    QDir().rmdir(path); // only the empty directory we just created
            }
        } else if (op == QStringLiteral("grant")) {
            const auto root = m_workspaces.root(rootId);
            const QString target = action.value(QStringLiteral("bot")).toString();
            const auto recipient = m_team.bot(target);
            const auto access = WorkspaceRegistry::parseAccess(action.value(QStringLiteral("access")).toString());
            const auto expected = WorkspaceRegistry::parseAccess(action.value(QStringLiteral("prior_access")).toString());
            if (root && root->owner == owner && recipient && !recipient->archived && access && expected &&
                rootAccess(*root, target) == *expected)
                applied = m_workspaces.setAccess(rootId, target, *access, &error);
            else
                error = QStringLiteral("workspace or recipient changed before approval");
        } else if (op == QStringLiteral("map")) {
            const auto root = m_workspaces.root(rootId);
            const QString device = action.value(QStringLiteral("device_id")).toString();
            const QString path = action.value(QStringLiteral("path")).toString();
            if (root && root->owner == owner && m_deviceReg.get(device) &&
                root->devicePaths.value(device) == action.value(QStringLiteral("prior_path")).toString() &&
                (path.isEmpty() || !workspaceSyncRootExcluded(path)))
                applied = m_workspaces.setDevicePath(rootId, device, path, &error);
            else
                error = QStringLiteral("the workspace or device mapping changed before approval");
        }
    }
    m_audit.record(QStringLiteral("workspace.approval.apply"), applied, QStringLiteral("high"),
                   applied ? rootId + QStringLiteral(" approved through ") + approvalId : error);
    QJsonObject event{{QStringLiteral("root_id"), rootId}, {QStringLiteral("approval_id"), approvalId},
                      {QStringLiteral("applied"), applied}};
    if (!applied) {
        event.insert(QStringLiteral("error"), error);
        *failure = error;
    }
    broadcastAdminEvent(QStringLiteral("workspace.roots.changed"), event);
    if (applied && action.value(QStringLiteral("op")).toString() == QStringLiteral("grant"))
        revalidateWorkerWorkspaces();
    return applied;
}

Response ControlServer::dispatchWorkspace(const Request &req)
{
    const QJsonObject p = req.params;
    const auto fail = [&](const QString &c, const QString &why) { return Response::failure(req.id, c, why); };
    const QString actor = currentActor();
    if (!(actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"))))
        return fail(QStringLiteral("forbidden"), QStringLiteral("only your own apps manage workspace roots"));
    QString error;
    if (!m_workspaces.open(&error))
        return fail(QStringLiteral("unavailable"), error);

    const QString method = req.method;
    const QString botSelector = p.value(QStringLiteral("bot")).toString();
    const auto selectedBot = botSelector.isEmpty() ? std::nullopt : m_team.bot(botSelector);
    if (!botSelector.isEmpty() && (!selectedBot || selectedBot->archived))
        return fail(QStringLiteral("no_bot"), QStringLiteral("unknown or inactive bot"));
    const QString bot = selectedBot ? selectedBot->id : QString();
    const QString rootId = p.value(QStringLiteral("root_id")).toString();
    if (method == QStringLiteral("workspace.list") || method == QStringLiteral("workspace.folder.get")) {
        QJsonObject folders;
        for (const BotRow &row : m_team.bots(false, false)) {
            if (!bot.isEmpty() && row.id != bot)
                continue;
            if (const auto root = primaryWorkspace(row.id))
                folders.insert(row.id, root->toJson().value(QStringLiteral("device_paths")));
        }
        if (method == QStringLiteral("workspace.folder.get"))
            return Response::success(req.id, {{QStringLiteral("folders"), folders}});
        QJsonArray roots;
        for (const WorkspaceRoot &root : m_workspaces.rootsFor(bot))
            if (const auto owner = m_team.bot(root.owner); owner && !owner->archived)
                roots.append(root.toJson());
        return Response::success(req.id, {{QStringLiteral("roots"), roots}});
    }

    if (method == QStringLiteral("workspace.request_root") || method == QStringLiteral("workspace.grant.request") ||
        method == QStringLiteral("workspace.map_device")) {
        if (m_emergency.isEngaged())
            return fail(QStringLiteral("emergency_stopped"), QStringLiteral("resume Cindro before requesting a workspace grant"));
        const auto owner = m_team.bot(bot);
        if (!owner || owner->archived || owner->kind == QStringLiteral("worker"))
            return fail(QStringLiteral("no_bot"), QStringLiteral("choose an active permanent bot"));
        const auto access = WorkspaceRegistry::parseAccess(p.value(QStringLiteral("access"))
                                                             .toString(QStringLiteral("read_write")));
        if (!access)
            return fail(QStringLiteral("bad_request"), QStringLiteral("invalid workspace access"));
        QJsonObject action{{QStringLiteral("owner"), owner->id},
                           {QStringLiteral("access"), WorkspaceRegistry::accessName(*access)}};
        QString question;
        if (method == QStringLiteral("workspace.request_root")) {
            const QString name = p.value(QStringLiteral("name")).toString().simplified().left(80);
            if (name.isEmpty() || *access == WorkspaceAccess::None)
                return fail(QStringLiteral("bad_request"), QStringLiteral("choose a name and access for the folder"));
            const QString id = QUuid::createUuid().toString(QUuid::WithoutBraces);
            const bool existing = p.contains(QStringLiteral("server_path"));
            const QString path = existing ? selectableRoot(p.value(QStringLiteral("server_path")).toString())
                                          : dataDir() + QStringLiteral("/workspaces/") + id;
            if (path.isEmpty())
                return fail(QStringLiteral("bad_path"), QStringLiteral("choose an existing directory outside Cindro state"));
            action.insert(QStringLiteral("op"), existing ? QStringLiteral("register") : QStringLiteral("create"));
            action.insert(QStringLiteral("name"), name);
            action.insert(QStringLiteral("root_id"), id);
            action.insert(QStringLiteral("server_path"), path);
            question = existing ? QStringLiteral("Give %1 %2 access to %3?").arg(owner->name, WorkspaceRegistry::accessName(*access), path)
                                : QStringLiteral("Create folder “%1” for %2 with %3 access?")
                                      .arg(name, owner->name, WorkspaceRegistry::accessName(*access));
        } else if (method == QStringLiteral("workspace.map_device")) {
            const auto root = m_workspaces.root(rootId);
            const QString deviceId = p.value(QStringLiteral("device_id")).toString();
            const QString path = p.value(QStringLiteral("path")).toString();
            const auto device = m_deviceReg.get(deviceId);
            if (!root || root->owner != owner->id || !device ||
                (!path.isEmpty() && (!WorkspaceRegistry::validDevicePath(path) || workspaceSyncRootExcluded(path))))
                return fail(QStringLiteral("bad_mapping"), QStringLiteral("choose an owned root, a paired device and an absolute path"));
            action.insert(QStringLiteral("op"), QStringLiteral("map"));
            action.insert(QStringLiteral("root_id"), rootId);
            action.insert(QStringLiteral("device_id"), deviceId);
            action.insert(QStringLiteral("path"), path);
            action.insert(QStringLiteral("prior_path"), root->devicePaths.value(deviceId));
            question = path.isEmpty() ? QStringLiteral("Remove the mapping for “%1” on device %2?").arg(root->name, deviceId)
                                      : QStringLiteral("Map “%1” to %2 on device %3?").arg(root->name, path, deviceId);
        } else {
            const auto root = m_workspaces.root(rootId);
            const auto recipient = m_team.bot(p.value(QStringLiteral("recipient")).toString());
            if (!root || root->owner != owner->id || !recipient || recipient->archived ||
                recipient->kind == QStringLiteral("worker") || (recipient->id == owner->id && *access == WorkspaceAccess::None))
                return fail(QStringLiteral("bad_request"), QStringLiteral("choose an owned folder and an active recipient"));
            action.insert(QStringLiteral("op"), QStringLiteral("grant"));
            action.insert(QStringLiteral("root_id"), rootId);
            action.insert(QStringLiteral("bot"), recipient->id);
            action.insert(QStringLiteral("prior_access"), WorkspaceRegistry::accessName(rootAccess(*root, recipient->id)));
            question = QStringLiteral("Set %1’s access to “%2” to %3?")
                       .arg(recipient->name, root->name, WorkspaceRegistry::accessName(*access));
        }
        CanonicalAction canonical;
        canonical.tool = method;
        canonical.actor = actor;
        canonical.actorKind = QStringLiteral("user");
        canonical.args = action;
        Decision decision;
        decision.decision = QStringLiteral("ask");
        decision.reason = question;
        decision.policyRev = m_policy.rev();
        QJsonObject card = PolicyEngine::approvalCard(canonical, decision, QStringLiteral("high"));
        card.insert(QStringLiteral("choices"), QJsonArray{QStringLiteral("once"), QStringLiteral("deny")});
        const QJsonObject payload{{QStringLiteral("workspace_action"), action}, {QStringLiteral("card"), card},
            {QStringLiteral("binding"), QJsonObject{{QStringLiteral("action"), canonical.toJson()},
                {QStringLiteral("action_hash"), canonical.hash()}, {QStringLiteral("policy_rev"), decision.policyRev}}}};
        const QString approval = registerAsk(QStringLiteral("ask"), QStringLiteral("workspace"), {}, question,
            QJsonArray{QStringLiteral("Approve"), QStringLiteral("Deny")}, QStringLiteral("high"), payload, 15 * 60 * 1000);
        return Response::success(req.id, {{QStringLiteral("needs_approval"), true},
                                          {QStringLiteral("approval_id"), approval}});
    }

    const auto record = rootId.isEmpty() ? primaryWorkspace(bot, &error) : m_workspaces.root(rootId);
    if (!record)
        return fail(QStringLiteral("no_workspace"), error.isEmpty() ? QStringLiteral("unknown workspace") : error);
    const auto owner = m_team.bot(record->owner);
    if (!owner || owner->archived)
        return fail(QStringLiteral("no_workspace"), QStringLiteral("workspace owner is inactive"));
    const QString root = record->serverPath;
    if (!bot.isEmpty()) {
        const auto access = (method == QStringLiteral("workspace.write") || method == QStringLiteral("workspace.remove"))
                          ? WorkspaceAccess::Write : WorkspaceAccess::Read;
        if (!m_workspaces.canAccess(record->id, bot, access))
            return fail(QStringLiteral("forbidden"), QStringLiteral("bot lacks access to this workspace"));
    }
    if (QFileInfo(root).canonicalFilePath() != root)
        return fail(QStringLiteral("unavailable"), QStringLiteral("workspace directory changed or is offline"));
    const QString canonicalData = QFileInfo(dataDir()).canonicalFilePath();
    const bool managedWorkspace = !canonicalData.isEmpty() &&
        (root == canonicalData + QStringLiteral("/bots/") + record->owner + QStringLiteral("/workspace") ||
         root == canonicalData + QStringLiteral("/workspaces/") + record->id);
    if (!managedWorkspace && workspaceSyncRootExcluded(root))
        return fail(QStringLiteral("bad_path"), QStringLiteral("credential and browser locations cannot sync"));
    if (method == QStringLiteral("workspace.folder.set")) {
        const QString host = p.value(QStringLiteral("host")).toString().trimmed().left(80);
        const QString os = p.value(QStringLiteral("os")).toString().trimmed().left(40);
        const QString path = p.value(QStringLiteral("path")).toString().trimmed();
        if (!rootId.isEmpty() || host.isEmpty() || os.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("use the bot’s primary folder, with host and OS"));
        if (!path.isEmpty() && workspaceSyncRootExcluded(path))
            return fail(QStringLiteral("bad_mapping"), QStringLiteral("credential and browser locations cannot sync"));
        if (!m_workspaces.setDevicePath(record->id, host + QLatin1Char(':') + os, path, &error))
            return fail(QStringLiteral("bad_mapping"), error);
        broadcastAdminEvent(QStringLiteral("workspace.folders.changed"), {{QStringLiteral("bot"), bot}});
        return Response::success(req.id, {{QStringLiteral("folders"), m_workspaces.root(record->id)->toJson()
                                                                       .value(QStringLiteral("device_paths"))},
                                          {QStringLiteral("root"), root}});
    }

#ifdef Q_OS_UNIX
    const FileBroker broker(root, kMaxFile);
#endif
    if (req.method == QStringLiteral("workspace.manifest")) {
        QJsonArray files, skipped;
        WorkspaceSyncEntries entries(root);
        const bool knowsExclusions = p.value(QStringLiteral("exclusion_policy")).toInt() == 1;
        bool truncated = false;
        while (entries.next()) {
            const QFileInfo &fi = entries.info;
            const QString &rel = entries.path;
            if (entries.excluded || fi.isSymLink() || fi.size() > kMaxFile) {
                // Older clients could read an omitted descendant as a
                // server delete. The current client excludes it locally.
                if (!knowsExclusions && fi.isDir())
                    truncated = true;
                if (entries.excluded && knowsExclusions)
                    continue;
                if (skipped.size() < kMaxFiles)
                    skipped.append(rel);
                else
                    truncated = true;
                continue;
            }
            if (files.size() >= kMaxFiles) {
                truncated = true;
                break;
            }
            const QString abs = fi.absoluteFilePath();
#ifdef Q_OS_UNIX
            if (m_wsShaCache.size() > 50000)
                m_wsShaCache.clear();
            const auto previous = m_wsShaCache.value(abs);
            const auto entry = broker.inspect(rel, previous.version, previous.sha);
            if (entry.status != FileBroker::Status::Ok) {
                skipped.append(rel);
                continue;
            }
            m_wsShaCache.insert(abs, WsSha{entry.size, entry.modifiedMs, entry.sha256, entry.version});
            files.append(QJsonObject{{QStringLiteral("path"), rel}, {QStringLiteral("size"), double(entry.size)},
                                     {QStringLiteral("mtime"), double(entry.modifiedMs)},
                                     {QStringLiteral("sha256"), entry.sha256}});
#else
            files.append(QJsonObject{{QStringLiteral("path"), rel}, {QStringLiteral("size"), double(fi.size())},
                                     {QStringLiteral("mtime"), double(fi.lastModified().toMSecsSinceEpoch())},
                                     {QStringLiteral("sha256"), cachedSha(abs, fi)}});
#endif
        }
        return Response::success(req.id, QJsonObject{{QStringLiteral("root"), root}, {QStringLiteral("files"), files},
                                                     {QStringLiteral("truncated"), truncated},
                                                     {QStringLiteral("skipped"), skipped}});
    }

    QString rel;
    if (!safeRel(p.value(QStringLiteral("path")).toString(), &rel))
        return fail(QStringLiteral("bad_path"), QStringLiteral("path must be relative and inside the workspace"));
#ifdef Q_OS_UNIX
    // Reject traversal syntax before using the normalized compatibility path.
    QString input = p.value(QStringLiteral("path")).toString();
    input.replace(QLatin1Char('\\'), QLatin1Char('/'));
    if (!FileBroker::validPath(input))
        return fail(QStringLiteral("bad_path"), QStringLiteral("file paths cannot traverse directories"));
    const QString base = p.value(QStringLiteral("base_sha")).toString();
    const QString *expected = p.contains(QStringLiteral("base_sha")) ? &base : nullptr;
    FileBroker::Result operation;
    if (method == QStringLiteral("workspace.read"))
        operation = broker.read(rel);
    else if (method == QStringLiteral("workspace.write"))
        operation = broker.write(rel, QByteArray::fromBase64(p.value(QStringLiteral("data_b64")).toString().toLatin1()),
                                 expected);
    else if (method == QStringLiteral("workspace.remove"))
        operation = broker.remove(rel, expected);
    else
        return fail(QStringLiteral("unknown_method"), method);

    QJsonObject result{{QStringLiteral("path"), rel}};
    using Status = FileBroker::Status;
    switch (operation.status) {
    case Status::Missing:
        if (method == QStringLiteral("workspace.remove")) {
            result.insert(QStringLiteral("removed"), false);
            return Response::success(req.id, result);
        }
        return fail(QStringLiteral("not_found"), rel);
    case Status::InvalidPath:
        return fail(QStringLiteral("bad_path"), QStringLiteral("links and special files cannot sync"));
    case Status::TooLarge:
        return fail(QStringLiteral("too_large"), QStringLiteral("files sync up to 16 MB"));
    case Status::Conflict:
        return fail(QStringLiteral("conflict"), QStringLiteral("changed on the server since your last sync"));
    case Status::IoError:
        return fail(QStringLiteral("io_error"), rel);
    case Status::Ok:
        break;
    }
    if (method == QStringLiteral("workspace.read"))
        result.insert(QStringLiteral("data_b64"), QString::fromLatin1(operation.contents.toBase64()));
    if (method == QStringLiteral("workspace.remove"))
        result.insert(QStringLiteral("removed"), operation.removed);
    else
        result.insert(QStringLiteral("sha256"), operation.sha256);
    if (method != QStringLiteral("workspace.read"))
        broadcastAdminEvent(QStringLiteral("workspace.changed"), {{QStringLiteral("bot"), bot},
                                                                 {QStringLiteral("path"), rel}});
    return Response::success(req.id, result);
#else
    const QString abs = root + QLatin1Char('/') + rel;
    // No escaping through a symlink anywhere on the way: every component that
    // exists must be a real file/dir inside the root (a missing parent used to
    // skip the check, and mkpath then followed a planted link).
    {
        QString walk = root;
        for (const QString &part : rel.split(QLatin1Char('/'))) {
            walk += QLatin1Char('/') + part;
            const QFileInfo wi(walk);
            if (wi.isSymLink())
                return fail(QStringLiteral("bad_path"), QStringLiteral("links aren't synced"));
            if (!wi.exists())
                break; // the rest is created by us below, inside the checked prefix
            const QString canon = wi.canonicalFilePath();
            if (canon != root && !canon.startsWith(root + QLatin1Char('/')))
                return fail(QStringLiteral("bad_path"), QStringLiteral("path leaves the workspace"));
        }
    }
    const bool exists = QFileInfo(abs).isFile();
    const QString cur = exists ? sha256File(abs) : QString();
    const bool hasBase = p.contains(QStringLiteral("base_sha"));
    const QString base = p.value(QStringLiteral("base_sha")).toString();
    auto conflict = [&] {
        return Response::failure(req.id, QStringLiteral("conflict"),
                                 QStringLiteral("changed on the server since your last sync"));
    };

    if (req.method == QStringLiteral("workspace.read")) {
        if (!exists)
            return fail(QStringLiteral("not_found"), rel);
        QFile f(abs);
        if (QFileInfo(abs).size() > kMaxFile || !f.open(QIODevice::ReadOnly))
            return fail(QStringLiteral("too_large"), rel);
        const QByteArray d = f.readAll();
        return Response::success(req.id, QJsonObject{{QStringLiteral("path"), rel}, {QStringLiteral("sha256"), cur},
                                                     {QStringLiteral("data_b64"), QString::fromLatin1(d.toBase64())}});
    }
    if (req.method == QStringLiteral("workspace.write")) {
        if (hasBase && base != cur)
            return conflict();
        const QByteArray d = QByteArray::fromBase64(p.value(QStringLiteral("data_b64")).toString().toLatin1());
        if (d.size() > kMaxFile)
            return fail(QStringLiteral("too_large"), QStringLiteral("files sync up to 16 MB"));
        QDir().mkpath(QFileInfo(abs).absolutePath());
        QSaveFile f(abs);
        if (!f.open(QIODevice::WriteOnly) || f.write(d) != d.size() || !f.commit())
            return fail(QStringLiteral("io_error"), rel);
        const QString sha = QString::fromLatin1(QCryptographicHash::hash(d, QCryptographicHash::Sha256).toHex());
        broadcastAdminEvent(QStringLiteral("workspace.changed"), QJsonObject{{QStringLiteral("bot"), bot}, {QStringLiteral("path"), rel}});
        return Response::success(req.id, QJsonObject{{QStringLiteral("path"), rel}, {QStringLiteral("sha256"), sha}});
    }
    if (req.method == QStringLiteral("workspace.remove")) {
        if (!exists)
            return Response::success(req.id, QJsonObject{{QStringLiteral("path"), rel}, {QStringLiteral("removed"), false}});
        if (hasBase && base != cur)
            return conflict();
        if (!QFile::remove(abs))
            return fail(QStringLiteral("io_error"), rel);
        // tidy now-empty parent folders (never the root)
        for (QDir d(QFileInfo(abs).absolutePath()); d.absolutePath() != root && d.isEmpty(); d.cdUp())
            if (!QDir().rmdir(d.absolutePath()))
                break;
        broadcastAdminEvent(QStringLiteral("workspace.changed"), QJsonObject{{QStringLiteral("bot"), bot}, {QStringLiteral("path"), rel}});
        return Response::success(req.id, QJsonObject{{QStringLiteral("path"), rel}, {QStringLiteral("removed"), true}});
    }
    return fail(QStringLiteral("unknown_method"), req.method);
#endif
}
