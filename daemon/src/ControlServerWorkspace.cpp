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
#include "jarvis/ActionCanon.h"
#include "jarvis/PolicyEngine.h"

#include <QCryptographicHash>
#include <QDateTime>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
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

bool safeRel(const QString &rel, QString *clean)
{
    if (rel.isEmpty() || rel.startsWith(QLatin1Char('/')) || rel.startsWith(QLatin1Char('\\')) || rel.contains(QLatin1Char(':')))
        return false;
    const QString c = QDir::cleanPath(QString(rel).replace(QLatin1Char('\\'), QLatin1Char('/')));
    if (c.isEmpty() || c == QStringLiteral(".") || c.startsWith(QStringLiteral("../")) || c == QStringLiteral("..")
        || c.contains(QStringLiteral("/../")))
        return false;
    // Hidden files/dirs (and .cindro-*) are not synced, on either side: the laptop
    // scan never sees them, so the server must never offer or accept them either
    // (otherwise the next sync reads "absent here" as "deleted here").
    for (const QString &part : c.split(QLatin1Char('/')))
        if (part.startsWith(QLatin1Char('.')))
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

QString ControlServer::botWorkspaceRoot(const QString &botId)
{
    const auto root = primaryWorkspace(botId);
    return root ? root->serverPath : QString();
}

void ControlServer::applyWorkspaceApproval(const QJsonObject &action, const QString &approvalId)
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
        if (op == QStringLiteral("create")) {
            const QString path = action.value(QStringLiteral("server_path")).toString();
            const QString managedDir = dataDir() + QStringLiteral("/workspaces");
            if (QFileInfo(managedDir).isSymLink() || path != QDir(managedDir).filePath(rootId) ||
                QFileInfo(path).exists() || QFileInfo(path).isSymLink() || !QDir().mkpath(path)) {
                error = QStringLiteral("could not create a new workspace directory");
            } else {
                WorkspaceRoot root{rootId, owner, action.value(QStringLiteral("name")).toString(), path, {}, {}};
                root.ownerAccess = WorkspaceRegistry::parseAccess(action.value(QStringLiteral("access")).toString())
                                       .value_or(WorkspaceAccess::Read);
                applied = m_workspaces.addRoot(root, &error);
                if (!applied)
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
        }
    }
    m_audit.record(QStringLiteral("workspace.approval.apply"), applied, QStringLiteral("high"),
                   applied ? rootId + QStringLiteral(" approved through ") + approvalId : error);
    QJsonObject event{{QStringLiteral("root_id"), rootId}, {QStringLiteral("approval_id"), approvalId},
                      {QStringLiteral("applied"), applied}};
    if (!applied)
        event.insert(QStringLiteral("error"), error);
    broadcastAdminEvent(QStringLiteral("workspace.roots.changed"), event);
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
    const QString bot = p.value(QStringLiteral("bot")).toString();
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

    if (method == QStringLiteral("workspace.request_root") || method == QStringLiteral("workspace.grant.request")) {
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
            if (name.isEmpty() || *access == WorkspaceAccess::None || p.contains(QStringLiteral("server_path")))
                return fail(QStringLiteral("bad_request"), QStringLiteral("choose a name and access for a managed folder"));
            const QString id = QUuid::createUuid().toString(QUuid::WithoutBraces);
            action.insert(QStringLiteral("op"), QStringLiteral("create"));
            action.insert(QStringLiteral("name"), name);
            action.insert(QStringLiteral("root_id"), id);
            action.insert(QStringLiteral("server_path"), dataDir() + QStringLiteral("/workspaces/") + id);
            question = QStringLiteral("Create folder “%1” for %2 with %3 access?")
                       .arg(name, owner->name, WorkspaceRegistry::accessName(*access));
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
    if (method == QStringLiteral("workspace.folder.set")) {
        const QString host = p.value(QStringLiteral("host")).toString().trimmed().left(80);
        const QString os = p.value(QStringLiteral("os")).toString().trimmed().left(40);
        const QString path = p.value(QStringLiteral("path")).toString().trimmed();
        if (!rootId.isEmpty() || host.isEmpty() || os.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("use the bot’s primary folder, with host and OS"));
        if (!m_workspaces.setDevicePath(record->id, host + QLatin1Char(':') + os, path, &error))
            return fail(QStringLiteral("bad_mapping"), error);
        broadcastAdminEvent(QStringLiteral("workspace.folders.changed"), {{QStringLiteral("bot"), bot}});
        return Response::success(req.id, {{QStringLiteral("folders"), m_workspaces.root(record->id)->toJson()
                                                                       .value(QStringLiteral("device_paths"))},
                                          {QStringLiteral("root"), root}});
    }

    if (req.method == QStringLiteral("workspace.manifest")) {
        QJsonArray files, skipped;
        QDirIterator it(root, QDir::Files | QDir::NoDotAndDotDot | QDir::Hidden, QDirIterator::Subdirectories);
        bool truncated = false;
        while (it.hasNext()) {
            const QString abs = it.next();
            const QFileInfo fi(abs);
            if (fi.isSymLink() || fi.size() > kMaxFile) {
                skipped.append(QDir(root).relativeFilePath(abs));
                continue;
            }
            const QString rel = QDir(root).relativeFilePath(abs);
            bool hidden = false;
            for (const QString &part : rel.split(QLatin1Char('/')))
                hidden = hidden || part.startsWith(QLatin1Char('.'));
            if (hidden)
                continue;
            if (files.size() >= kMaxFiles) {
                truncated = true;
                break;
            }
            files.append(QJsonObject{{QStringLiteral("path"), rel}, {QStringLiteral("size"), double(fi.size())},
                                     {QStringLiteral("mtime"), double(fi.lastModified().toMSecsSinceEpoch())},
                                     {QStringLiteral("sha256"), cachedSha(abs, fi)}});
        }
        return Response::success(req.id, QJsonObject{{QStringLiteral("root"), root}, {QStringLiteral("files"), files},
                                                     {QStringLiteral("truncated"), truncated},
                                                     {QStringLiteral("skipped"), skipped}});
    }

    QString rel;
    if (!safeRel(p.value(QStringLiteral("path")).toString(), &rel))
        return fail(QStringLiteral("bad_path"), QStringLiteral("path must be relative and inside the workspace"));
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
}
