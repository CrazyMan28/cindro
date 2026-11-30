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

#include <QCryptographicHash>
#include <QDateTime>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QSaveFile>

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

QString ControlServer::botWorkspaceRoot(const QString &botId)
{
    if (!m_team.isOpen())
        return {};
    const auto b = m_team.bot(botId);
    if (!b)
        return {};
    // A bot without an explicit workspace_root gets one under the data dir.
    const QString root = b->workspaceRoot.isEmpty() ? dataDir() + QStringLiteral("/bots/") + b->id + QStringLiteral("/workspace")
                                                    : b->workspaceRoot;
    QDir().mkpath(root);
    return QFileInfo(root).canonicalFilePath();
}

Response ControlServer::dispatchWorkspace(const Request &req)
{
    const QJsonObject p = req.params;
    auto fail = [&](const QString &c, const QString &why) { return Response::failure(req.id, c, why); };
    const QString actor = currentActor();
    if (!(actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"))))
        return fail(QStringLiteral("forbidden"), QStringLiteral("only your own apps sync a bot's folder"));

    const QString foldersPath = dataDir() + QStringLiteral("/bot_folders.json");
    auto loadFolders = [&] {
        QFile f(foldersPath);
        return f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object() : QJsonObject();
    };

    if (req.method == QStringLiteral("workspace.folder.get")) {
        const QJsonObject all = loadFolders();
        const QString bot = p.value(QStringLiteral("bot")).toString();
        return Response::success(req.id, QJsonObject{{QStringLiteral("folders"),
                                                      bot.isEmpty() ? all : QJsonObject{{bot, all.value(bot)}}}});
    }

    const QString bot = p.value(QStringLiteral("bot")).toString();
    const QString root = botWorkspaceRoot(bot);
    if (root.isEmpty())
        return fail(QStringLiteral("no_bot"), QStringLiteral("unknown bot: ") + bot);

    if (req.method == QStringLiteral("workspace.folder.set")) {
        const QString host = p.value(QStringLiteral("host")).toString().trimmed().left(80);
        const QString os = p.value(QStringLiteral("os")).toString().trimmed().left(40);
        const QString path = p.value(QStringLiteral("path")).toString().trimmed().left(1024);
        if (host.isEmpty() || os.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("host and os are required"));
        QJsonObject all = loadFolders();
        QJsonObject mine = all.value(bot).toObject();
        if (path.isEmpty())
            mine.remove(host + QLatin1Char(':') + os);
        else
            mine.insert(host + QLatin1Char(':') + os, path);
        all.insert(bot, mine);
        QSaveFile f(foldersPath);
        if (f.open(QIODevice::WriteOnly)) {
            f.write(QJsonDocument(all).toJson(QJsonDocument::Compact));
            f.commit();
        }
        m_audit.record(QStringLiteral("workspace.folder.set"), true, QStringLiteral("low"),
                       QStringLiteral("%1 on %2:%3 -> %4").arg(bot, host, os, path.isEmpty() ? QStringLiteral("(none)") : path));
        broadcastAdminEvent(QStringLiteral("workspace.folders.changed"), QJsonObject{{QStringLiteral("bot"), bot}});
        return Response::success(req.id, QJsonObject{{QStringLiteral("folders"), mine}, {QStringLiteral("root"), root}});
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
