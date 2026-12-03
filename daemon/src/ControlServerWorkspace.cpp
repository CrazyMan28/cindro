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
#include "jarvis/DesktopWorkspace.h"
#include "jarvis/ActionCanon.h"
#include "jarvis/PolicyEngine.h"
#include "jarvis/WorkspaceExcludes.h"
#include "jarvis/SyncManager.h"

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
#include <QScopedValueRollback>
#include <QStringDecoder>
#include <QTemporaryDir>
#include <QThread>
#include <QXmlStreamReader>
#include <QUuid>
#include <algorithm>
#ifdef Q_OS_UNIX
#include <unistd.h>
#endif

using namespace jarvis;

namespace {
constexpr qint64 kMaxFile = 16LL * 1024 * 1024;
constexpr qint64 kMaxMobileUpload = 11LL * 1024 * 1024;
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
QString syncStatePath()
{
    return dataDir() + QStringLiteral("/workspace_sync.json");
}

std::optional<QJsonObject> syncState(QString *error = nullptr)
{
    const QString path = syncStatePath();
    const QFileInfo info(path);
    QFile file(path);
    if (!info.exists() && !info.isSymLink())
        return QJsonObject{};
    constexpr qint64 maxRegistry = 4 * 1024 * 1024;
    if (!info.isSymLink() && info.isFile() && info.size() <= maxRegistry && file.open(QIODevice::ReadOnly)) {
        const auto state = QJsonDocument::fromJson(file.read(maxRegistry + 1));
        if (state.isObject())
            return state.object();
    }
    if (error)
        *error = QStringLiteral("the workspace sync registry is unavailable");
    return std::nullopt;
}

bool saveSyncState(const QJsonObject &state)
{
    QSaveFile file(syncStatePath());
    const QByteArray data = QJsonDocument(state).toJson(QJsonDocument::Compact);
    return file.open(QIODevice::WriteOnly) &&
           file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner) &&
           file.write(data) == data.size() && file.commit();
}

QString syncHome()
{
    return qEnvironmentVariable("CINDRO_SYNCTHING_HOME", dataDir() + QStringLiteral("/syncthing"));
}

bool overlapsProtectedPath(const QString &path, const QString &protectedDir)
{
    if (protectedDir.isEmpty())
        return false;
    const QString canonical = QFileInfo(protectedDir).canonicalFilePath();
    const QString checked = canonical.isEmpty() ? QDir::cleanPath(protectedDir) : canonical;
    return path == checked || path.startsWith(checked + QLatin1Char('/')) ||
           checked.startsWith(path + QLatin1Char('/'));
}

std::optional<SyncManager> serverSyncManager(QString *error)
{
    const QString path = QDir(syncHome()).filePath(QStringLiteral("config.xml"));
    const QFileInfo config(path);
    QFile file(path);
    if (!config.isFile() || config.isSymLink() ||
        (config.permissions() & (QFileDevice::ReadGroup | QFileDevice::ReadOther)) ||
        !file.open(QIODevice::ReadOnly)) {
        if (error)
            *error = QStringLiteral("the private Cindro Syncthing configuration is unavailable");
        return std::nullopt;
    }
    QXmlStreamReader xml(&file);
    while (!xml.atEnd()) {
        if (xml.readNext() != QXmlStreamReader::StartElement || xml.name() != u"gui")
            continue;
        QString key, address;
        while (xml.readNextStartElement()) {
            if (xml.name() == u"apikey")
                key = xml.readElementText();
            else if (xml.name() == u"address")
                address = xml.readElementText();
            else
                xml.skipCurrentElement();
        }
        bool validPort = false;
        const quint16 port = address.section(QLatin1Char(':'), 1).toUShort(&validPort);
        if (!xml.hasError() && address.startsWith(QStringLiteral("127.0.0.1:")) &&
            validPort && port > 0 && !key.isEmpty())
            return SyncManager(key, port);
        break;
    }
    if (error)
        *error = QStringLiteral("Syncthing has no authenticated loopback endpoint");
    return std::nullopt;
}

bool syncSafePath(const WorkspaceRoot &root)
{
    const QString path = root.serverPath;
    if (path.isEmpty() || QDir(path).isRoot() || QFileInfo(path).canonicalFilePath() != path ||
        overlapsProtectedPath(path, syncHome()) || overlapsProtectedPath(path, Config::configDir()))
        return false;
    const QString canonicalData = QFileInfo(dataDir()).canonicalFilePath();
    const bool managed = !canonicalData.isEmpty() &&
        (path == canonicalData + QStringLiteral("/bots/") + root.owner + QStringLiteral("/workspace") ||
         path == canonicalData + QStringLiteral("/workspaces/") + root.id);
    return managed || !workspaceSyncRootExcluded(path);
}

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
    for (const QString &protectedDir : {dataDir(), Config::configDir(), syncHome()})
        if (overlapsProtectedPath(canonical, protectedDir))
            return {};
    return canonical;
}

bool accessibleWorkspaceRoot(const WorkspaceRoot &root)
{
    const QFileInfo path(root.serverPath);
    if (!path.isDir() || path.canonicalFilePath() != root.serverPath ||
        overlapsProtectedPath(root.serverPath, syncHome()))
        return false;
    const QString canonicalData = QFileInfo(dataDir()).canonicalFilePath();
    const bool managed = !canonicalData.isEmpty() &&
        (root.serverPath == canonicalData + QStringLiteral("/bots/") + root.owner + QStringLiteral("/workspace") ||
         root.serverPath == canonicalData + QStringLiteral("/workspaces/") + root.id);
    return managed || selectableRoot(root.serverPath) == root.serverPath;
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

#ifdef Q_OS_UNIX
constexpr int kMaxRemovalBatch = 64;
constexpr qint64 kRetentionBytes = 256LL * 1024 * 1024;
constexpr qint64 kRetentionDays = 30;

QString retentionDirectory(const WorkspaceRoot &root)
{
    return dataDir() + QStringLiteral("/workspace-retention/") + root.id;
}

struct RetainedBatch {
    QJsonArray entries;
    qint64 bytes = 0;
    int batches = 0;
};

bool syncDirectory(const QString &path)
{
    const int descriptor = FileBroker::openDirectory(path);
    if (descriptor < 0)
        return false;
    const bool synced = ::fsync(descriptor) == 0;
    ::close(descriptor);
    return synced;
}

RetainedBatch retainedFiles(const QString &directory)
{
    RetainedBatch result;
    const auto snapshots = QDir(directory).entryInfoList({QStringLiteral("removal-*")},
        QDir::Dirs | QDir::NoSymLinks | QDir::NoDotAndDotDot, QDir::Time);
    const QDateTime cutoff = QDateTime::currentDateTimeUtc().addDays(-kRetentionDays);
    for (const auto &item : snapshots) {
        // This store is outside every workspace, and only root-owned journal
        // directories can be removed under the retention policy.
        if (item.lastModified().toUTC() < cutoff && QDir(item.absoluteFilePath()).removeRecursively())
            continue;
        ++result.batches;
        for (const auto &file : QDir(item.absoluteFilePath()).entryInfoList(QDir::Files | QDir::Hidden | QDir::NoSymLinks))
            result.bytes += file.size();
        QFile journal(QDir(item.absoluteFilePath()).filePath(QStringLiteral("manifest.json")));
        const QFileInfo manifest(journal);
        if (!manifest.isFile() || manifest.isSymLink() || manifest.size() > 256 * 1024 || !journal.open(QIODevice::ReadOnly))
            continue;
        const auto data = QJsonDocument::fromJson(journal.read(256 * 1024)).object();
        for (const auto &value : data.value(QStringLiteral("entries")).toArray()) {
            if (result.entries.size() >= 256)
                break;
            auto entry = value.toObject();
            entry.insert(QStringLiteral("batch_id"), item.fileName());
            result.entries.append(entry);
        }
    }
    return result;
}

bool normalizeRemovalList(const QJsonArray &requested, QJsonArray *files, int minimum)
{
    static const QRegularExpression hash(QStringLiteral("\\A[0-9a-f]{64}\\z"));
    if (requested.size() < minimum || requested.size() > kMaxRemovalBatch)
        return false;
    QMap<QString, QString> unique;
    for (const auto &value : requested) {
        const auto entry = value.toObject();
        const QString path = entry.value(QStringLiteral("path")).toString();
        const QString digest = entry.value(QStringLiteral("base_sha")).toString();
        QString clean;
        if (path.size() > 1024 || !FileBroker::validPath(path) || !safeRel(path, &clean) || clean != path ||
            std::any_of(path.cbegin(), path.cend(), [](QChar c) { return c.category() == QChar::Other_Control; }) ||
            !hash.match(digest).hasMatch() || unique.contains(path))
            return false;
        unique.insert(path, digest);
    }
    for (auto it = unique.cbegin(); it != unique.cend(); ++it)
        files->append(QJsonObject{{QStringLiteral("path"), it.key()}, {QStringLiteral("base_sha"), it.value()}});
    return true;
}

bool stillAbsentOnCore(const FileBroker &broker, const QJsonArray &files)
{
    for (const auto &value : files)
        if (broker.metadata(value.toObject().value(QStringLiteral("path")).toString()).status != FileBroker::Status::Missing)
            return false;
    return true;
}

bool retainAndRemove(const WorkspaceRoot &root, const QJsonArray &files, QString *error, const QString &destination = {})
{
    const auto fail = [error](const QString &message) { *error = message; return false; };
    const QString archive = retentionDirectory(root);
    if (!accessibleWorkspaceRoot(root) || !QDir().mkpath(archive) || QFileInfo(archive).canonicalFilePath() != archive ||
        !QFile::setPermissions(archive, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner))
        return fail(QStringLiteral("The private workspace retention directory is unavailable"));
    const auto previous = retainedFiles(archive);
    if (previous.batches >= 4096)
        return fail(QStringLiteral("Workspace retention is full. The files were kept."));
    QTemporaryDir batch(archive + QStringLiteral("/removal-XXXXXXXXXXXXXXXX"));
    if (!batch.isValid())
        return fail(QStringLiteral("Could not open a new retention batch"));
    const FileBroker broker(root.serverPath, kMaxFile);
    const FileBroker archiveBroker(batch.path(), kMaxFile);
    const QString absent;
    QJsonArray records;
    FileBroker::Result renameAttributes;
    qint64 bytes = 0;
    const qint64 removedAt = QDateTime::currentMSecsSinceEpoch();
    for (const auto &value : files) {
        const auto entry = value.toObject();
        const QString path = entry.value(QStringLiteral("path")).toString();
        const auto original = broker.read(path);
        if (original.status != FileBroker::Status::Ok || entry.value(QStringLiteral("base_sha")) != original.sha256)
            return fail(QStringLiteral("A file changed since deletion was requested: %1").arg(path));
        bytes += original.size;
        if (previous.bytes + bytes > kRetentionBytes)
            return fail(QStringLiteral("Workspace retention is full. The files were kept."));
        const QString object = QString::number(records.size()) + QStringLiteral(".data");
        if (archiveBroker.write(object, original.contents, &absent).status != FileBroker::Status::Ok)
            return fail(QStringLiteral("Could not retain %1 before deletion").arg(path));
        if (!destination.isEmpty()) {
            renameAttributes.permissions = original.permissions;
            renameAttributes.modifiedMs = original.modifiedMs;
        }
        records.append(QJsonObject{{QStringLiteral("path"), path}, {QStringLiteral("sha256"), original.sha256},
                                    {QStringLiteral("object"), object}, {QStringLiteral("size"), original.size},
                                    {QStringLiteral("permissions"), int(original.permissions)}, {QStringLiteral("modified_ms"), original.modifiedMs},
                                    {QStringLiteral("retained_ms"), removedAt}});
    }
    const QJsonObject manifest{{QStringLiteral("bytes"), bytes}, {QStringLiteral("entries"), records}};
    if (archiveBroker.write(QStringLiteral("manifest.json"), QJsonDocument(manifest).toJson(QJsonDocument::Compact),
                            &absent).status != FileBroker::Status::Ok || !syncDirectory(batch.path()) ||
        !syncDirectory(archive) || !syncDirectory(QFileInfo(archive).absolutePath()) || !syncDirectory(dataDir()))
        return fail(QStringLiteral("Could not commit the removal history"));
    if (!destination.isEmpty()) {
        const auto captured = archiveBroker.read(QStringLiteral("0.data"));
        if (captured.status != FileBroker::Status::Ok ||
            broker.write(destination, captured.contents, &absent, &renameAttributes).status != FileBroker::Status::Ok)
            return fail(QStringLiteral("The new file could not be created. The original was kept."));
    }
    batch.setAutoRemove(false);
    QStringList unchanged;
    for (const auto &value : files) {
        const auto entry = value.toObject();
        const QString path = entry.value(QStringLiteral("path")).toString();
        const QString expected = entry.value(QStringLiteral("base_sha")).toString();
        if (broker.remove(path, &expected).status != FileBroker::Status::Ok)
            unchanged.append(path);
    }
    return unchanged.isEmpty() || fail(QStringLiteral("Some files changed before removal. Retention captured the approved versions. Left in place: %1")
                                      .arg(unchanged.join(QStringLiteral(", "))));
}

constexpr int kConflictReviewLimit = 96;
constexpr int kConflictPreviewBytes = 64 * 1024;
constexpr int kConflictJournalBytes = 8 * 1024 * 1024;
constexpr qint64 kConflictNoticeCooldown = 3 * 60 * 1000;

QString conflictReviewFile(const QString &rootId)
{
    const auto name = QCryptographicHash::hash(rootId.toUtf8(), QCryptographicHash::Sha256).toHex();
    return dataDir() + QStringLiteral("/workspace-conflict-reviews/") + QString::fromLatin1(name) + QStringLiteral(".json");
}

std::optional<QJsonObject> readConflictReviews(const QString &rootId)
{
    QFile file(conflictReviewFile(rootId));
    const QFileInfo info(file);
    if (!info.exists() && !info.isSymLink())
        return QJsonObject{};
    if (info.isSymLink() || !info.isFile() || info.size() > kConflictJournalBytes || !file.open(QIODevice::ReadOnly))
        return std::nullopt;
    const auto doc = QJsonDocument::fromJson(file.read(kConflictJournalBytes + 1));
    return doc.isObject() ? std::optional(doc.object()) : std::nullopt;
}

bool saveConflictReviews(const QString &rootId, const QJsonObject &reviews)
{
    QSaveFile file(conflictReviewFile(rootId));
    if (!QDir().mkpath(QFileInfo(file.fileName()).absolutePath()))
        return false;
    const QByteArray bytes = QJsonDocument(reviews).toJson(QJsonDocument::Compact);
    return bytes.size() <= kConflictJournalBytes && file.open(QIODevice::WriteOnly) &&
           file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner) &&
           file.write(bytes) == bytes.size() && file.commit();
}

bool conflictPath(const QString &path, QString *original)
{
    QString clean;
    if (path.size() > 1024 || !FileBroker::validPath(path) || !safeRel(path, &clean) || clean != path)
        return false;
    *original = SyncManager::conflictOriginal(path);
    return FileBroker::validPath(*original) && safeRel(*original, &clean) && clean == *original;
}

QString conflictRevision(const FileBroker::Result &file)
{
    return file.version.isEmpty() ? QString() : QString::fromLatin1(
        QCryptographicHash::hash(file.version, QCryptographicHash::Sha256).toHex());
}

QJsonObject conflictPreview(const FileBroker &broker, const QString &path, const FileBroker::Result &file)
{
    const auto revision = conflictRevision(file);
    if (file.status == FileBroker::Status::Missing)
        return {{QStringLiteral("present"), false}, {QStringLiteral("revision"), revision}};
    QJsonObject out{{QStringLiteral("present"), true}, {QStringLiteral("size"), file.size},
                    {QStringLiteral("modified_ms"), file.modifiedMs}, {QStringLiteral("revision"), revision}};
    if (file.size <= kConflictPreviewBytes) {
        const auto read = broker.read(path);
        if (read.status != FileBroker::Status::Ok || read.version != file.version || read.contents.contains('\0'))
            return out;
        QStringDecoder decoder(QStringDecoder::Utf8);
        const QString text = decoder(read.contents);
        if (!decoder.hasError())
            out.insert(QStringLiteral("text"), text);
    }
    return out;
}

Response conflictReview(const Request &req, const WorkspaceRoot &root, const FileBroker &broker,
                        const QString &actor, bool mayWrite, AuditLog &audit)
{
    const auto fail = [&](const char *code, const char *message) {
        return Response::failure(req.id, QString::fromLatin1(code), QString::fromUtf8(message));
    };
    auto records = readConflictReviews(root.id);
    if (!records)
        return fail("unavailable", "Conflict review history is unavailable");
    auto reviewed = records->value(QStringLiteral("reviewed")).toObject();
    auto history = records->value(QStringLiteral("history")).toArray();
    const auto &p = req.params;
    if (req.method == QStringLiteral("workspace.conflicts")) {
        const QString directory = p.value(QStringLiteral("directory")).toString();
        QString clean;
        if (!directory.isEmpty() && (!FileBroker::validPath(directory) || !safeRel(directory, &clean) || clean != directory))
            return fail("bad_path", "Choose a folder inside this workspace");
        if (!directory.isEmpty() && broker.listPage(directory, {}, 1).status != FileBroker::Status::Ok)
            return fail("bad_path", "The folder is unavailable");
        QJsonArray conflicts, folders;
        const QString prefix = directory.isEmpty() ? QString() : directory + QLatin1Char('/');
        const auto addConflict = [&](const QString &copy) {
            QString original;
            if (!conflictPath(copy, &original))
                return;
            const auto current = broker.metadata(copy);
            if (current.status != FileBroker::Status::Ok)
                return;
            const auto first = broker.metadata(original);
            if (first.status != FileBroker::Status::Ok && first.status != FileBroker::Status::Missing)
                return;
            const auto marker = reviewed.value(copy).toObject();
            if (!marker.isEmpty() && marker.value(QStringLiteral("copy_revision")) == conflictRevision(current) &&
                marker.value(QStringLiteral("original_revision")) == conflictRevision(first))
                return;
            conflicts.append(QJsonObject{{QStringLiteral("path"), original}, {QStringLiteral("copy"), copy},
                                         {QStringLiteral("size"), current.size}, {QStringLiteral("modified_ms"), current.modifiedMs}});
        };
        bool truncated = false;
        QString next;
        if (p.value(QStringLiteral("browse")).toBool()) {
            const auto page = broker.listPage(directory, p.value(QStringLiteral("after")).toString(), 96);
            if (page.status != FileBroker::Status::Ok)
                return fail("inaccessible", "Could not list this folder");
            next = page.next;
            for (const auto &entry : page.entries) {
                if (entry.directory)
                    folders.append(entry.name);
                else
                    addConflict(prefix + entry.name);
            }
        } else {
            WorkspaceSyncEntries scan(QDir(root.serverPath).filePath(directory), true);
            int scanned = 0;
            while (scan.next()) {
                if (++scanned > 20000 || conflicts.size() >= kConflictReviewLimit) {
                    truncated = true;
                    break;
                }
                if (!scan.excluded && scan.info.isFile() && !scan.info.isSymLink())
                    addConflict(prefix + scan.path);
            }
        }
        return Response::success(req.id, {{QStringLiteral("conflicts"), conflicts}, {QStringLiteral("history"), history},
                                         {QStringLiteral("can_save_merge"), mayWrite}, {QStringLiteral("truncated"), truncated},
                                         {QStringLiteral("folders"), folders}, {QStringLiteral("next"), next}});
    }

    const QString copyPath = p.value(QStringLiteral("copy")).toString();
    QString originalPath;
    if (!conflictPath(copyPath, &originalPath))
        return fail("bad_path", "Choose a conflict copy inside the workspace");
    const auto original = broker.metadata(originalPath);
    const auto copy = broker.metadata(copyPath);
    if (copy.status != FileBroker::Status::Ok ||
        (original.status != FileBroker::Status::Ok && original.status != FileBroker::Status::Missing))
        return fail("inaccessible", "The compared files changed or are no longer accessible");

    if (req.method == QStringLiteral("workspace.conflict.inspect"))
        return Response::success(req.id, {{QStringLiteral("path"), originalPath}, {QStringLiteral("copy_path"), copyPath},
                                         {QStringLiteral("original"), conflictPreview(broker, originalPath, original)},
                                         {QStringLiteral("copy"), conflictPreview(broker, copyPath, copy)}});

    const QString originalRevision = conflictRevision(original);
    const QString copyRevision = conflictRevision(copy);
    if (p.value(QStringLiteral("original_revision")) != originalRevision || p.value(QStringLiteral("copy_revision")) != copyRevision)
        return fail("conflict", "A version changed. Compare the files again before resolving.");
    const QString choice = p.value(QStringLiteral("choice")).toString();
    const QString destination = p.value(QStringLiteral("path")).toString();
    const QByteArray text = p.value(QStringLiteral("text")).toString().toUtf8();
    const QJsonObject marker{{QStringLiteral("choice"), choice}, {QStringLiteral("saved_path"), destination},
                            {QStringLiteral("copy_revision"), copyRevision}, {QStringLiteral("original_revision"), originalRevision},
                            {QStringLiteral("content_hash"), QString::fromLatin1(QCryptographicHash::hash(text, QCryptographicHash::Sha256).toHex())}};
    if (choice == QStringLiteral("save_merge")) {
        if (!mayWrite)
            return fail("forbidden", "This workspace is read-only");
        QString clean;
        if (destination.size() > 1024 || !FileBroker::validPath(destination) || !safeRel(destination, &clean) || clean != destination ||
            QFileInfo(destination).path() != QFileInfo(copyPath).path() || !SyncManager::conflictOriginal(destination).isEmpty())
            return fail("bad_path", "Choose a new filename in the same folder");
        if (!p.value(QStringLiteral("text")).isString())
            return fail("bad_request", "Merged content must be text");
        if (text.size() > kConflictPreviewBytes)
            return fail("too_large", "Merged text can be at most 64 KiB");
    } else if (choice != QStringLiteral("keep_both") || !destination.isEmpty()) {
        return fail("bad_request", "Choose Keep both or Save merged copy");
    }
    if (reviewed.value(copyPath).toObject() == marker)
        return Response::success(req.id, {{QStringLiteral("resolved"), true}, {QStringLiteral("saved_path"), destination}});
    if (choice == QStringLiteral("save_merge")) {
        const QString absent;
        const auto written = broker.write(destination, text, &absent);
        if (written.status == FileBroker::Status::Conflict)
            return fail("conflict", "A file already uses that name");
        if (written.status != FileBroker::Status::Ok)
            return fail("inaccessible", "Could not save the merged file");
    }
    reviewed.insert(copyPath, marker);
    history.prepend(QJsonObject{{QStringLiteral("path"), originalPath}, {QStringLiteral("copy"), copyPath},
                                {QStringLiteral("choice"), choice}, {QStringLiteral("saved_path"), destination},
                                {QStringLiteral("reviewed_ms"), QDateTime::currentMSecsSinceEpoch()}, {QStringLiteral("actor"), actor}});
    while (history.size() > kConflictReviewLimit)
        history.removeLast();
    records->insert(QStringLiteral("reviewed"), reviewed);
    records->insert(QStringLiteral("history"), history);
    const bool saved = saveConflictReviews(root.id, *records);
    audit.record(req.method, saved, QStringLiteral("medium"), root.id + QLatin1Char(':') + copyPath);
    if (!saved && destination.isEmpty())
        return fail("unavailable", "Could not save the conflict review");
    return Response::success(req.id, {{QStringLiteral("resolved"), saved}, {QStringLiteral("saved_path"), destination}});
}
#endif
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

bool ControlServer::isSafeWorkspaceRoot(const WorkspaceRoot &root)
{
    return syncSafePath(root);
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

std::optional<QString> ControlServer::workerWorkspaceRoot(const QString &parentSession, const QString &rootId)
{
    const auto parent = botRowOf(parentSession);
    if (!m_config.isServer() || !parent || parent->archived || parent->kind == QStringLiteral("worker") ||
        m_store.standingSession(parent->id) != parentSession || !m_workspaces.open())
        return std::nullopt;
    const auto root = m_workspaces.root(rootId);
    const auto owner = root ? m_team.bot(root->owner) : std::nullopt;
    if (!root || !owner || owner->archived ||
        (parent->kind != QStringLiteral("executive") && parent->trustDomain != owner->trustDomain) ||
        !m_workspaces.canAccess(rootId, parent->id, WorkspaceAccess::Read) ||
        QFileInfo(root->serverPath).canonicalFilePath() != root->serverPath ||
        QDir(root->serverPath).isRoot() || approvedWorkerPath(parentSession, root->serverPath) == WorkspaceAccess::None)
        return std::nullopt;
    return root->serverPath;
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

    const bool managed = isManagedNativeWorker(row);
    QString cwd = managed ? QString() : requested;
    QString workItemId = taskId;
    if (cwd.isEmpty() && !managed) {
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
        return WorkspaceProcess{scratch, processState, !managed};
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

bool ControlServer::pauseWorkspaceSync(QJsonObject &registry, const QString &id,
                                       const QString &device, QString *error)
{
    QJsonObject record = registry.value(id).toObject();
    if (record.isEmpty())
        return true;
    auto peers = record.value(QStringLiteral("peers")).toObject();
    if (!device.isEmpty() && !peers.contains(device))
        return true;
    if (!device.isEmpty())
        peers.remove(device);
    else
        peers = QJsonObject{};
    record.insert(QStringLiteral("peers"), peers);
    record.insert(QStringLiteral("state"), QStringLiteral("pause_pending"));
    registry.insert(id, record);
    const bool recorded = saveSyncState(registry);
    const auto manager = serverSyncManager(error);
    if (!manager || !manager->pause(id, true, error))
        return false;
    record.insert(QStringLiteral("state"), QStringLiteral("paused"));
    registry.insert(id, record);
    if (saveSyncState(registry) || recorded)
        return true;
    if (error)
        *error = QStringLiteral("cannot persist the paused Syncthing configuration");
    return false;
}

void ControlServer::retryWorkspaceSyncPauses()
{
    if (m_workspaceSyncTransition)
        return;
    QScopedValueRollback<bool> transition(m_workspaceSyncTransition, true);
    auto registry = syncState();
    if (!registry)
        return;
    const auto roots = registry->keys();
    for (const auto &id : roots) {
        QJsonObject record = registry->value(id).toObject();
        const auto peers = record.value(QStringLiteral("peers")).toObject();
        for (const auto &device : peers.keys()) {
            if (!m_deviceReg.get(device))
                pauseWorkspaceSync(*registry, id, device, nullptr);
        }
        record = registry->value(id).toObject();
        const QString state = record.value(QStringLiteral("state")).toString();
        if (state == QStringLiteral("pause_pending") || state == QStringLiteral("configuring")) {
            const auto manager = serverSyncManager(nullptr);
            if (!manager || !manager->pause(id, true))
                return;
            record.remove(QStringLiteral("pending_device"));
            record.insert(QStringLiteral("state"), QStringLiteral("paused"));
            registry->insert(id, record);
            if (!saveSyncState(*registry))
                return;
        }
    }
}

void ControlServer::notifyWorkspaceConflict(const WorkspaceRoot &root, const QString &copy)
{
#ifdef Q_OS_UNIX
    QString original;
    if (!conflictPath(copy, &original) || !m_team.isOpen() || m_emergency.isEngaged())
        return;
    const auto bot = m_team.bot(root.owner);
    if (!bot || bot->archived || !accessibleWorkspaceRoot(root))
        return;
    const FileBroker broker(root.serverPath, kMaxFile);
    const auto conflict = broker.metadata(copy);
    if (conflict.status != FileBroker::Status::Ok)
        return;
    const auto current = broker.metadata(original);
    if (current.status != FileBroker::Status::Ok && current.status != FileBroker::Status::Missing)
        return;
    const QString copyRevision = conflictRevision(conflict);
    const QString originalRevision = conflictRevision(current);
    const auto key = QStringLiteral("workspace-conflict:") + root.id + QLatin1Char(':') + QString::fromLatin1(
        QCryptographicHash::hash(copy.toUtf8() + '\0' + copyRevision.toLatin1() + originalRevision.toLatin1(),
                                 QCryptographicHash::Sha256).toHex());
    if (m_workspaceConflictNotices.contains(key))
        return;
    const auto retryLater = [&] {
        auto &pending = m_pendingWorkspaceConflictNotices[root.id];
        if (pending.size() < kConflictReviewLimit)
            pending.insert(copy);
    };
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (now - m_workspaceConflictNoticeTime.value(root.id) < kConflictNoticeCooldown) {
        retryLater();
        return;
    }
    // A pending conflict may have been reviewed while its notice was waiting.
    const auto reviews = readConflictReviews(root.id);
    if (!reviews) {
        retryLater();
        return;
    }
    const auto marker = reviews->value(QStringLiteral("reviewed")).toObject().value(copy).toObject();
    if (marker.value(QStringLiteral("copy_revision")).toString() == copyRevision &&
        marker.value(QStringLiteral("original_revision")).toString() == originalRevision)
        return;
    InboxMessage message;
    message.toAgent = root.owner;
    message.from = QStringLiteral("system");
    message.kind = QStringLiteral("status");
    message.thread = QStringLiteral("workspace-conflicts:") + root.id;
    message.dedupeKey = key;
    message.body = QStringLiteral("A file sync conflict in your workspace is ready for user review. Both versions were kept. Leave both versions in place while the user reviews them.");
    bool duplicate = false;
    const qint64 sent = m_team.send(message, &duplicate);
    if (!sent && !duplicate) {
        retryLater();
        return;
    }
    if (m_workspaceConflictNotices.size() >= 1024)
        m_workspaceConflictNotices.clear();
    m_workspaceConflictNotices.insert(key);
    if (sent) {
        m_workspaceConflictNoticeTime.insert(root.id, now);
        broadcastAdminEvent(QStringLiteral("workspace.conflict.detected"), {{QStringLiteral("root_id"), root.id}});
    }
#else
    Q_UNUSED(root);
    Q_UNUSED(copy);
#endif
}

void ControlServer::retryWorkspaceConflictNotices()
{
#ifdef Q_OS_UNIX
    if (m_pendingWorkspaceConflictNotices.isEmpty() || m_workspaceSyncTransition ||
        m_emergency.isEngaged() || !m_workspaces.open())
        return;
    const auto now = QDateTime::currentMSecsSinceEpoch();
    const auto roots = m_pendingWorkspaceConflictNotices.keys();
    for (const auto &id : roots) {
        if (now - m_workspaceConflictNoticeTime.value(id) < kConflictNoticeCooldown)
            continue;
        const auto pending = m_pendingWorkspaceConflictNotices.take(id);
        if (const auto root = m_workspaces.root(id))
            for (const auto &copy : pending)
                notifyWorkspaceConflict(*root, copy);
    }
#endif
}

void ControlServer::notifySyncthingConflicts()
{
#ifdef Q_OS_UNIX
    if (m_workspaceSyncTransition || m_emergency.isEngaged())
        return;
    const auto prior = syncState();
    if (!prior || prior->isEmpty())
        return;
    const auto manager = serverSyncManager(nullptr);
    if (!manager)
        return;
    const auto events = manager->recentFileChanges();
    // The loopback query processes events. Recheck the current registrations in
    // case a device disconnected or its approval was revoked during the read.
    const auto registry = syncState();
    if (!registry || m_workspaceSyncTransition || !m_workspaces.open())
        return;
    for (const auto &entry : events) {
        const auto event = entry.toObject().value(QStringLiteral("data")).toObject();
        const QString id = event.value(QStringLiteral("folder")).toString();
        if (event.value(QStringLiteral("type")) != QStringLiteral("file") ||
            event.value(QStringLiteral("action")) == QStringLiteral("deleted") ||
            registry->value(id).toObject().value(QStringLiteral("state")) != QStringLiteral("enabled"))
            continue;
        if (const auto root = m_workspaces.root(id))
            notifyWorkspaceConflict(*root, event.value(QStringLiteral("path")).toString());
    }
#endif
}

bool ControlServer::revokeWorkspaceSync(const QString &owner, const QString &device, QString *error)
{
    if (m_workspaceSyncTransition) {
        if (error)
            *error = QStringLiteral("a workspace is already changing sync configuration");
        return false;
    }
    QScopedValueRollback<bool> transition(m_workspaceSyncTransition, true);
    auto registry = syncState(error);
    if (!registry)
        return false;
    if (registry->isEmpty())
        return true;
    if (!m_workspaces.open(error))
        return false;
    bool paused = true;
    const auto roots = registry->keys();
    for (const QString &id : roots) {
        const auto root = m_workspaces.root(id);
        if (owner.isEmpty() || (root && root->owner == owner)) {
            QString failure;
            if (!pauseWorkspaceSync(*registry, id, device, &failure)) {
                paused = false;
                if (error)
                    *error = failure;
            }
        }
    }
    return paused;
}

bool ControlServer::applyWorkspaceSyncPeer(const QJsonObject &action, QString *error)
{
    const QString rootId = action.value(QStringLiteral("root_id")).toString();
    const auto root = m_workspaces.root(rootId);
    const QString device = action.value(QStringLiteral("device_id")).toString();
    const QString fingerprint = action.value(QStringLiteral("fingerprint")).toString();
    const QString address = action.value(QStringLiteral("address")).toString();
    const int port = action.value(QStringLiteral("port")).toInt();
    if (!root || root->serverPath != action.value(QStringLiteral("server_path")).toString() ||
        root->owner != action.value(QStringLiteral("owner")).toString() ||
        root->ownerAccess != WorkspaceAccess::Write || root->devicePaths.value(device).isEmpty() ||
        workspaceSyncRootExcluded(root->devicePaths.value(device)) ||
        root->devicePaths.value(device) != action.value(QStringLiteral("device_path")).toString() ||
        !m_deviceReg.get(device) || !syncSafePath(*root) || !SyncManager::validDeviceId(fingerprint) ||
        port < 1 || port > 65535 || SyncManager::tailnetEndpoint(address, quint16(port)).isEmpty()) {
        if (error)
            *error = QStringLiteral("the approved root, peer or mapping changed before sync");
        return false;
    }
    auto registry = syncState(error);
    const auto manager = serverSyncManager(error);
    if (!registry || !manager)
        return false;
    QJsonObject record = registry->value(rootId).toObject();
    if (!record.isEmpty() && !manager->pause(rootId, true, error))
        return false;
    QJsonObject approved = record.value(QStringLiteral("peers")).toObject();
    approved.insert(device, QJsonObject{{QStringLiteral("fingerprint"), fingerprint},
                                       {QStringLiteral("address"), address}, {QStringLiteral("port"), port},
                                       {QStringLiteral("device_path"), root->devicePaths.value(device)}});
    SyncFolder folder{rootId, root->name, root->serverPath, {}, {}, syncHome() + QStringLiteral("/versions/") + rootId};
    const auto devices = approved.keys();
    for (const auto &deviceId : devices) {
        const auto peer = approved.value(deviceId).toObject();
        const QString mapped = root->devicePaths.value(deviceId);
        if (!m_deviceReg.get(deviceId) || mapped.isEmpty() || workspaceSyncRootExcluded(mapped) ||
            peer.value(QStringLiteral("device_path")).toString() != mapped) {
            approved.remove(deviceId);
            continue;
        }
        folder.peers.append({peer.value(QStringLiteral("fingerprint")).toString(), deviceId,
                             peer.value(QStringLiteral("address")).toString(),
                             quint16(peer.value(QStringLiteral("port")).toInt())});
    }
    QJsonObject pending = record;
    pending.insert(QStringLiteral("path"), root->serverPath);
    pending.insert(QStringLiteral("pending_device"), device);
    pending.insert(QStringLiteral("state"), QStringLiteral("configuring"));
    registry->insert(rootId, pending);
    if (!saveSyncState(*registry)) {
        if (error)
            *error = QStringLiteral("cannot save the approved sync configuration");
        return false;
    }
    bool ok = manager->configureFolder(folder, error);
    for (const auto &id : approved.keys()) {
        if (!m_deviceReg.get(id)) {
            ok = false;
            if (error)
                *error = QStringLiteral("a Syncthing peer was revoked during setup");
        }
    }
    pending.remove(QStringLiteral("pending_device"));
    if (ok) {
        pending.insert(QStringLiteral("peers"), approved);
        pending.insert(QStringLiteral("state"), QStringLiteral("enabled"));
    } else {
        // An interrupted final REST response can leave a newly configured
        // share live. Pause again while retaining the earlier approved peers.
        pending.insert(QStringLiteral("state"), manager->pause(rootId, true)
            ? QStringLiteral("error") : QStringLiteral("pause_pending"));
    }
    registry->insert(rootId, pending);
    if (!saveSyncState(*registry)) {
        manager->pause(rootId, true);
        if (error)
            *error = QStringLiteral("cannot persist the Syncthing configuration state");
        return false;
    }
    return ok;
}

bool ControlServer::applyWorkspaceApproval(const QJsonObject &action, const QString &approvalId, QString *failure)
{
    const QString owner = action.value(QStringLiteral("owner")).toString();
    const QString rootId = action.value(QStringLiteral("root_id")).toString();
    QString error;
    bool applied = false;
    const bool transitionInProgress = m_workspaceSyncTransition;
    QScopedValueRollback<bool> transition(m_workspaceSyncTransition, true);
    const auto bot = m_team.bot(owner);
    const QString nativeSession = action.value(QStringLiteral("native_session")).toString();
    if (!nativeSession.isEmpty()) {
        const auto row = m_store.get(nativeSession);
        const auto policy = row ? decideAction(nativeToolAction(*row, QStringLiteral("workspace.request_root"),
                                        {{QStringLiteral("name"), action.value(QStringLiteral("name"))}}), nativeSession, true) : Decision{};
        if (!row || row->standingBotId != owner ||
            !nativeToolPrerequisite(*row, QStringLiteral("Workspaces"), false, {}).isEmpty() ||
            policy.decision == QStringLiteral("deny")) {
            *failure = QStringLiteral("This companion can no longer request a workspace.");
            return false;
        }
    }
    if (transitionInProgress) {
        error = QStringLiteral("a workspace is already changing sync configuration");
    } else if (!bot || bot->archived || bot->kind == QStringLiteral("worker")) {
        error = QStringLiteral("workspace bot is no longer active");
    } else if (m_workspaces.open(&error)) {
        const QString op = action.value(QStringLiteral("op")).toString();
        if (op == QStringLiteral("remove_many")) {
#ifdef Q_OS_UNIX
            const auto root = m_workspaces.root(rootId);
            const QString requester = action.value(QStringLiteral("requester")).toString();
            const QString botId = action.value(QStringLiteral("bot")).toString();
            const auto requestingBot = botId.isEmpty() ? std::nullopt : m_team.bot(botId);
            QJsonArray files;
            if (!root || root->owner != owner || root->ownerAccess != WorkspaceAccess::Write ||
                root->serverPath != action.value(QStringLiteral("server_path")).toString() ||
                action.value(QStringLiteral("policy_rev")).toInteger() != m_policy.rev() ||
                (!botId.isEmpty() && (!requestingBot || requestingBot->archived ||
                 !m_workspaces.canAccess(rootId, botId, WorkspaceAccess::Write))) ||
                (requester != QStringLiteral("admin") &&
                 (!requester.startsWith(QStringLiteral("device:")) || !m_deviceReg.get(requester.mid(7)))) ||
                !normalizeRemovalList(action.value(QStringLiteral("files")).toArray(), &files, 2)) {
                error = QStringLiteral("The deletion scope or requesting device changed before approval");
            } else if (action.value(QStringLiteral("local")).toBool()) {
                const QString mapping = action.value(QStringLiteral("mapping_path")).toString();
                applied = accessibleWorkspaceRoot(*root) && !mapping.isEmpty() && root->devicePaths.values().contains(mapping) &&
                    stillAbsentOnCore(FileBroker(root->serverPath, kMaxFile), files);
                if (!applied)
                    error = QStringLiteral("The laptop mapping or files changed before approval");
            } else {
                applied = retainAndRemove(*root, files, &error);
            }
#else
            error = QStringLiteral("Workspace retention requires Cindro Core");
#endif
        } else if (op == QStringLiteral("sync_peer")) {
            applied = applyWorkspaceSyncPeer(action, &error);
        } else if (op == QStringLiteral("create") || op == QStringLiteral("register")) {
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
                rootAccess(*root, target) == *expected) {
                if (target != owner || *access == WorkspaceAccess::Write) {
                    applied = m_workspaces.setAccess(rootId, target, *access, &error);
                } else {
                    auto registry = syncState(&error);
                    applied = registry && pauseWorkspaceSync(*registry, rootId, {}, &error) &&
                              m_workspaces.setAccess(rootId, target, *access, &error);
                }
            } else
                error = QStringLiteral("workspace or recipient changed before approval");
        } else if (op == QStringLiteral("map")) {
            const auto root = m_workspaces.root(rootId);
            const QString device = action.value(QStringLiteral("device_id")).toString();
            const QString path = action.value(QStringLiteral("path")).toString();
            if (root && root->owner == owner && m_deviceReg.get(device) &&
                root->devicePaths.value(device) == action.value(QStringLiteral("prior_path")).toString() &&
                (path.isEmpty() || !workspaceSyncRootExcluded(path))) {
                auto registry = syncState(&error);
                applied = registry && pauseWorkspaceSync(*registry, rootId, device, &error) &&
                          m_workspaces.setDevicePath(rootId, device, path, &error);
            } else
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
    if (applied && action.value(QStringLiteral("op")).toString() == QStringLiteral("grant")) {
        revalidateWorkerWorkspaces();
        for (const QString &sid : m_brains.keys()) configureDesktopWorkspaces(sid);
    }
    return applied;
}

Response ControlServer::dispatchMobileWorkspace(const Request &req)
{
    const auto fail = [&](const QString &code, const QString &message) {
        return Response::failure(req.id, code, message);
    };
    if (!currentActor().startsWith(QStringLiteral("device:")))
        return fail(QStringLiteral("forbidden"), QStringLiteral("pair your phone to browse workspace files"));
#ifdef Q_OS_UNIX
    QString error;
    if (!m_workspaces.open(&error))
        return fail(QStringLiteral("unavailable"), error);
    const auto isVisible = [&](const WorkspaceRoot &root) {
        const auto owner = m_team.bot(root.owner);
        return owner && !owner->archived && root.ownerAccess != WorkspaceAccess::None &&
               accessibleWorkspaceRoot(root);
    };
    const QString method = req.method;
    if (method == QStringLiteral("workspace.mobile.roots")) {
        QJsonArray roots;
        for (const auto &bot : m_team.bots(false, false))
            primaryWorkspace(bot.id);
        for (const auto &root : m_workspaces.rootsFor()) {
            if (isVisible(root))
                roots.append(QJsonObject{{QStringLiteral("id"), root.id}, {QStringLiteral("name"), root.name},
                                         {QStringLiteral("owner"), root.owner},
                                         {QStringLiteral("can_upload"), root.ownerAccess == WorkspaceAccess::Write}});
        }
        return Response::success(req.id, {{QStringLiteral("roots"), roots}});
    }

    const auto p = req.params;
    const auto root = m_workspaces.root(p.value(QStringLiteral("root_id")).toString());
    if (!root || !isVisible(*root))
        return fail(QStringLiteral("no_workspace"), QStringLiteral("workspace unavailable"));
    const QString relative = p.value(QStringLiteral("path")).toString();
    const QString directory = p.value(QStringLiteral("directory")).toString();
    const FileBroker broker(root->serverPath, kMaxFile);
    using Status = FileBroker::Status;
    const auto resultError = [&](Status status) {
        switch (status) {
        case Status::InvalidPath:
            return fail(QStringLiteral("bad_path"), QStringLiteral("this file or folder is outside the workspace"));
        case Status::Missing:
            return fail(QStringLiteral("not_found"), QStringLiteral("this file or folder no longer exists"));
        case Status::TooLarge:
            return fail(QStringLiteral("too_large"), QStringLiteral("the file or folder exceeds the browse limit"));
        case Status::Conflict:
            return fail(QStringLiteral("conflict"), QStringLiteral("a file with this name already exists"));
        default:
            return fail(QStringLiteral("io_error"), QStringLiteral("could not access this workspace entry"));
        }
    };
    if (method == QStringLiteral("workspace.mobile.entries")) {
        const auto page = broker.listPage(directory, p.value(QStringLiteral("after")).toString(), 128);
        if (page.status != Status::Ok)
            return resultError(page.status);
        QJsonArray entries;
        for (const auto &entry : page.entries)
            entries.append(QJsonObject{{QStringLiteral("name"), entry.name}, {QStringLiteral("directory"), entry.directory},
                                        {QStringLiteral("size"), entry.size}});
        return Response::success(req.id, {{QStringLiteral("entries"), entries}, {QStringLiteral("next"), page.next}});
    }
    if (method == QStringLiteral("workspace.mobile.read")) {
        if (!FileBroker::validPath(relative) || workspaceSyncExcluded(relative))
            return resultError(Status::InvalidPath);
        const auto file = broker.read(relative);
        if (file.status != Status::Ok)
            return resultError(file.status);
        return Response::success(req.id, {{QStringLiteral("data_b64"), QString::fromLatin1(file.contents.toBase64())},
                                          {QStringLiteral("sha256"), file.sha256}});
    }
    if (method == QStringLiteral("workspace.mobile.upload")) {
        if (!m_workspaces.canAccess(root->id, root->owner, WorkspaceAccess::Write) || m_emergency.isEngaged())
            return fail(QStringLiteral("forbidden"), QStringLiteral("this workspace cannot accept uploads"));
        const QString name = p.value(QStringLiteral("name")).toString();
        const QString path = directory.isEmpty() ? name : directory + QLatin1Char('/') + name;
        if (name.isEmpty() || name.contains(QLatin1Char('/')) || !FileBroker::validPath(path) ||
            workspaceSyncExcluded(path))
            return resultError(Status::InvalidPath);
        const auto encoded = p.value(QStringLiteral("data_b64"));
        if (!encoded.isString())
            return fail(QStringLiteral("bad_request"), QStringLiteral("choose one file to upload"));
        const QByteArray bytes = encoded.toString().toLatin1();
        if (bytes.size() > (kMaxMobileUpload + 2) / 3 * 4)
            return fail(QStringLiteral("too_large"), QStringLiteral("phone uploads are limited to 11 MiB"));
        const auto decoded = QByteArray::fromBase64Encoding(bytes, QByteArray::AbortOnBase64DecodingErrors);
        if (!decoded)
            return fail(QStringLiteral("bad_request"), QStringLiteral("invalid file data"));
        if (decoded.decoded.size() > kMaxMobileUpload)
            return fail(QStringLiteral("too_large"), QStringLiteral("phone uploads are limited to 11 MiB"));
        const QString absent;
        const auto file = broker.write(path, decoded.decoded, &absent);
        if (file.status != Status::Ok)
            return resultError(file.status);
        m_audit.record(method, true, QStringLiteral("medium"), root->id + QLatin1Char('/') + path);
        broadcastAdminEvent(QStringLiteral("workspace.changed"), {{QStringLiteral("bot"), root->owner},
                                                                     {QStringLiteral("root_id"), root->id},
                                                                     {QStringLiteral("path"), path}});
        return Response::success(req.id, {{QStringLiteral("sha256"), file.sha256}});
    }
#endif
    return fail(QStringLiteral("unavailable"), QStringLiteral("mobile workspace browsing needs Cindro Core"));
}

Response ControlServer::dispatchWorkspace(const Request &req, const QString &nativeBot)
{
    const QJsonObject p = req.params;
    const auto fail = [&](const QString &c, const QString &why) { return Response::failure(req.id, c, why); };
    const QString actor = currentActor();
    const bool native = !nativeBot.isEmpty();
    const QString method = req.method;
    if (native) {
        static const QSet<QString> brokered = {QStringLiteral("workspace.list"), QStringLiteral("workspace.files.list"),
            QStringLiteral("workspace.read"), QStringLiteral("workspace.write"), QStringLiteral("workspace.sync_status"),
            QStringLiteral("workspace.request_root")};
        if (!brokered.contains(method))
            return fail(QStringLiteral("forbidden"), QStringLiteral("Only the user changes workspace access."));
    } else if (!(actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:")))) {
        return fail(QStringLiteral("forbidden"), QStringLiteral("only your own apps manage workspace roots"));
    }
    QString error;
    if (!m_workspaces.open(&error))
        return fail(QStringLiteral("unavailable"), error);

    const QString botSelector = native ? nativeBot : p.value(QStringLiteral("bot")).toString();
    const auto selectedBot = botSelector.isEmpty() ? std::nullopt : m_team.bot(botSelector);
    if (!botSelector.isEmpty() && (!selectedBot || selectedBot->archived))
        return fail(QStringLiteral("no_bot"), QStringLiteral("unknown or inactive bot"));
    const QString bot = selectedBot ? selectedBot->id : QString();
    const QString rootId = p.value(QStringLiteral("root_id")).toString();
    if (native && method == QStringLiteral("workspace.list")) {
        primaryWorkspace(bot, &error);
        QJsonArray roots;
        for (const WorkspaceRoot &root : m_workspaces.rootsFor(bot)) {
            const auto owner = m_team.bot(root.owner);
            if (!owner || owner->archived)
                continue;
            const WorkspaceAccess access = rootAccess(root, bot);
            // An explicit share is necessary. A specialist also cannot use a
            // root owned by a different trust domain.
            if (selectedBot->kind != QStringLiteral("executive") && selectedBot->trustDomain != owner->trustDomain)
                continue;
            roots.append(QJsonObject{{QStringLiteral("id"), root.id}, {QStringLiteral("name"), root.name},
                                     {QStringLiteral("access"), WorkspaceRegistry::accessName(access)}});
        }
        return Response::success(req.id, {{QStringLiteral("roots"), roots}});
    }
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
        method == QStringLiteral("workspace.map_device") || method == QStringLiteral("workspace.sync_peer")) {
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
            const bool existing = !native && p.contains(QStringLiteral("server_path"));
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
        } else if (method == QStringLiteral("workspace.sync_peer")) {
            const auto root = m_workspaces.root(rootId);
            const QString device = p.value(QStringLiteral("device_id")).toString();
            const QString fingerprint = p.value(QStringLiteral("fingerprint")).toString();
            const QString address = p.value(QStringLiteral("tailnet_address")).toString();
            const int port = p.value(QStringLiteral("port")).toInt(22000);
            if (!root || root->owner != owner->id || root->ownerAccess != WorkspaceAccess::Write ||
                root->devicePaths.value(device).isEmpty() || !m_deviceReg.get(device) ||
                !syncSafePath(*root) || !SyncManager::validDeviceId(fingerprint) ||
                port < 1 || port > 65535 || SyncManager::tailnetEndpoint(address, quint16(port)).isEmpty())
                return fail(QStringLiteral("bad_mapping"),
                            QStringLiteral("choose an approved writable root, mapped device and tailnet peer"));
            action.insert(QStringLiteral("op"), QStringLiteral("sync_peer"));
            action.insert(QStringLiteral("root_id"), rootId);
            action.insert(QStringLiteral("server_path"), root->serverPath);
            action.insert(QStringLiteral("device_id"), device);
            action.insert(QStringLiteral("device_path"), root->devicePaths.value(device));
            action.insert(QStringLiteral("fingerprint"), fingerprint);
            action.insert(QStringLiteral("address"), address);
            action.insert(QStringLiteral("port"), port);
            question = QStringLiteral("Sync “%1” with device %2 at %3? Confirm fingerprint %4.")
                           .arg(root->name, device, SyncManager::tailnetEndpoint(address, quint16(port)), fingerprint);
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
        const QString requestSession = native ? p.value(QStringLiteral("session_id")).toString() : QString();
        if (!requestSession.isEmpty())
            action.insert(QStringLiteral("native_session"), requestSession);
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
        const QString approval = registerAsk(QStringLiteral("ask"), QStringLiteral("workspace"), requestSession, question,
            QJsonArray{QStringLiteral("Approve"), QStringLiteral("Deny")}, QStringLiteral("high"), payload, 15 * 60 * 1000);
        return Response::success(req.id, {{QStringLiteral("needs_approval"), true},
                                          {QStringLiteral("approval_id"), approval}});
    }

    if (native && rootId.isEmpty())
        return fail(QStringLiteral("bad_request"), QStringLiteral("Choose a workspace from the list."));
    const auto record = rootId.isEmpty() ? primaryWorkspace(bot, &error) : m_workspaces.root(rootId);
    if (!record)
        return fail(QStringLiteral("no_workspace"), error.isEmpty() ? QStringLiteral("unknown workspace") : error);
    const auto owner = m_team.bot(record->owner);
    if (!owner || owner->archived)
        return fail(QStringLiteral("no_workspace"), QStringLiteral("workspace owner is inactive"));
    if (native && selectedBot->kind != QStringLiteral("executive") && selectedBot->trustDomain != owner->trustDomain)
        return fail(QStringLiteral("forbidden"), QStringLiteral("This workspace is in a different trust domain."));
    const QString root = record->serverPath;
    if (!bot.isEmpty()) {
        const auto access = (method == QStringLiteral("workspace.write") || method == QStringLiteral("workspace.remove"))
                          ? WorkspaceAccess::Write : WorkspaceAccess::Read;
        if (!m_workspaces.canAccess(record->id, bot, access))
            return fail(QStringLiteral("forbidden"), QStringLiteral("bot lacks access to this workspace"));
    }
    if (QFileInfo(root).canonicalFilePath() != root)
        return fail(QStringLiteral("unavailable"), QStringLiteral("workspace directory changed or is offline"));
    if (!accessibleWorkspaceRoot(*record))
        return fail(QStringLiteral("bad_path"), QStringLiteral("credential and browser locations cannot sync"));
    if (method == QStringLiteral("workspace.folder.set")) {
        const QString host = p.value(QStringLiteral("host")).toString().trimmed().left(80);
        const QString os = p.value(QStringLiteral("os")).toString().trimmed().left(40);
        const QString path = p.value(QStringLiteral("path")).toString().trimmed();
        if (!rootId.isEmpty() || host.isEmpty() || os.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("use the bot’s primary folder, with host and OS"));
        if (!path.isEmpty() && workspaceSyncRootExcluded(path))
            return fail(QStringLiteral("bad_mapping"), QStringLiteral("credential and browser locations cannot sync"));
        if (m_workspaceSyncTransition)
            return fail(QStringLiteral("sync_busy"), QStringLiteral("a workspace is changing sync configuration"));
        QScopedValueRollback<bool> transition(m_workspaceSyncTransition, true);
        const QString mapping = host + QLatin1Char(':') + os;
        auto registry = syncState(&error);
        if (!registry || !pauseWorkspaceSync(*registry, record->id, mapping, &error) ||
            !m_workspaces.setDevicePath(record->id, mapping, path, &error))
            return fail(QStringLiteral("bad_mapping"), error);
        broadcastAdminEvent(QStringLiteral("workspace.folders.changed"), {{QStringLiteral("bot"), bot}});
        return Response::success(req.id, {{QStringLiteral("folders"), m_workspaces.root(record->id)->toJson()
                                                                       .value(QStringLiteral("device_paths"))},
                                          {QStringLiteral("root"), root}});
    }

#ifdef Q_OS_UNIX
    const FileBroker broker(root, native ? 512 * 1024 : kMaxFile);
    if (method == QStringLiteral("workspace.retention.list")) {
        const QString archive = retentionDirectory(*record);
        const QFileInfo directory(archive);
        if (directory.isSymLink() || (directory.exists() && directory.canonicalFilePath() != archive))
            return fail(QStringLiteral("unavailable"), QStringLiteral("The retention directory changed"));
        const auto retained = retainedFiles(archive);
        return Response::success(req.id, {{QStringLiteral("entries"), retained.entries},
                                         {QStringLiteral("retention_days"), kRetentionDays}});
    }
    if (method == QStringLiteral("workspace.rename")) {
        if (record->ownerAccess != WorkspaceAccess::Write ||
            (!bot.isEmpty() && !m_workspaces.canAccess(record->id, bot, WorkspaceAccess::Write)))
            return fail(QStringLiteral("forbidden"), QStringLiteral("This workspace is read-only"));
        if (m_emergency.isEngaged())
            return fail(QStringLiteral("emergency_stopped"), QStringLiteral("Resume Cindro before renaming files"));
        QJsonArray files;
        const QJsonObject source{{QStringLiteral("path"), p.value(QStringLiteral("path"))},
                                 {QStringLiteral("base_sha"), p.value(QStringLiteral("base_sha"))}};
        const QString target = p.value(QStringLiteral("to")).toString();
        QString clean;
        if (!normalizeRemovalList(QJsonArray{source}, &files, 1) || !FileBroker::validPath(target) ||
            !safeRel(target, &clean) || clean != target || target == source.value(QStringLiteral("path")).toString())
            return fail(QStringLiteral("bad_path"), QStringLiteral("Choose a source revision and a new workspace path"));
        if (!retainAndRemove(*record, files, &error, target))
            return fail(QStringLiteral("rename_failed"), error);
        broadcastAdminEvent(QStringLiteral("workspace.changed"), {{QStringLiteral("bot"), record->owner},
                                                                 {QStringLiteral("path"), target}});
        return Response::success(req.id, {{QStringLiteral("path"), target}, {QStringLiteral("retained"), true}});
    }
    if (method == QStringLiteral("workspace.remove_many")) {
        if (record->ownerAccess != WorkspaceAccess::Write ||
            (!bot.isEmpty() && !m_workspaces.canAccess(record->id, bot, WorkspaceAccess::Write)))
            return fail(QStringLiteral("forbidden"), QStringLiteral("This workspace is read-only"));
        if (m_emergency.isEngaged())
            return fail(QStringLiteral("emergency_stopped"), QStringLiteral("Resume Cindro before deleting files"));
        QJsonArray files;
        if (!normalizeRemovalList(p.value(QStringLiteral("files")).toArray(), &files, 2))
            return fail(QStringLiteral("bad_request"), QStringLiteral("Choose 2–64 workspace files and their current hashes"));
        const bool local = p.value(QStringLiteral("local")).toBool();
        const QString mapping = local ? p.value(QStringLiteral("mapping_path")).toString() : QString();
        if (local && (mapping.isEmpty() || !record->devicePaths.values().contains(mapping) || !stillAbsentOnCore(broker, files)))
            return fail(QStringLiteral("conflict"), QStringLiteral("The laptop mapping or files are no longer current"));
        const QJsonObject action{{QStringLiteral("op"), QStringLiteral("remove_many")},
                                 {QStringLiteral("root_id"), record->id}, {QStringLiteral("server_path"), root},
                                 {QStringLiteral("owner"), record->owner}, {QStringLiteral("requester"), actor},
                                 {QStringLiteral("bot"), bot}, {QStringLiteral("policy_rev"), m_policy.rev()},
                                 {QStringLiteral("local"), local}, {QStringLiteral("mapping_path"), mapping},
                                 {QStringLiteral("files"), files}};
        reapResolvedApprovals();
        for (auto it = m_pendingApprovals.cbegin(); it != m_pendingApprovals.cend(); ++it)
            if (it->payload.value(QStringLiteral("workspace_action")).toObject() == action)
                return Response::success(req.id, {{QStringLiteral("needs_approval"), true}, {QStringLiteral("approval_id"), it.key()}});
        const QString previousId = p.value(QStringLiteral("approval_id")).toString();
        if (const auto prior = previousId.isEmpty() ? std::nullopt : m_approvalStore.get(previousId);
            prior && prior->payload.value(QStringLiteral("workspace_action")).toObject() == action) {
            if (prior->state == QStringLiteral("deny"))
                return Response::success(req.id, {{QStringLiteral("denied"), true}, {QStringLiteral("approval_id"), prior->id}});
            if (prior->state == QStringLiteral("allow")) {
                const bool approved = local && prior->expiresAt > QDateTime::currentMSecsSinceEpoch();
                if (approved || !local)
                    return Response::success(req.id, {{QStringLiteral("approved"), approved},
                                                     {QStringLiteral("approval_id"), prior->id}});
            }
        }
        QStringList paths;
        for (const auto &entry : files)
            paths.append(entry.toObject().value(QStringLiteral("path")).toString());
        const auto question = local
            ? QStringLiteral("Move %1 files from %2 to the laptop’s trash?\n%3").arg(files.size()).arg(mapping, paths.join(QLatin1Char('\n')))
            : QStringLiteral("Remove %1 files from %2? Core will retain the approved versions for %3 days.\n%4")
                  .arg(files.size()).arg(record->name).arg(kRetentionDays).arg(paths.join(QLatin1Char('\n')));
        CanonicalAction canonical;
        canonical.tool = method;
        canonical.actor = actor;
        canonical.actorKind = QStringLiteral("user");
        canonical.args = action;
        Decision decision;
        decision.decision = QStringLiteral("ask");
        decision.reason = question;
        decision.policyRev = m_policy.rev();
        auto card = PolicyEngine::approvalCard(canonical, decision, QStringLiteral("high"));
        card.insert(QStringLiteral("choices"), QJsonArray{QStringLiteral("once"), QStringLiteral("deny")});
        const QJsonObject payload{{QStringLiteral("workspace_action"), action}, {QStringLiteral("card"), card},
            {QStringLiteral("binding"), QJsonObject{{QStringLiteral("action"), canonical.toJson()},
                {QStringLiteral("action_hash"), canonical.hash()}, {QStringLiteral("policy_rev"), decision.policyRev}}}};
        const QString approval = registerAsk(QStringLiteral("ask"), QStringLiteral("workspace"), {}, question,
            QJsonArray{QStringLiteral("Approve"), QStringLiteral("Deny")}, QStringLiteral("high"), payload, 15 * 60 * 1000);
        return Response::success(req.id, {{QStringLiteral("needs_approval"), true}, {QStringLiteral("approval_id"), approval}});
    }
    if (method == QStringLiteral("workspace.conflicts") || method == QStringLiteral("workspace.conflict.inspect") ||
        method == QStringLiteral("workspace.resolve_conflict")) {
        if (method == QStringLiteral("workspace.resolve_conflict") && m_emergency.isEngaged())
            return fail(QStringLiteral("emergency_stopped"), QStringLiteral("Resume Cindro before resolving a conflict"));
        const bool writable = record->ownerAccess == WorkspaceAccess::Write &&
            (bot.isEmpty() || m_workspaces.canAccess(record->id, bot, WorkspaceAccess::Write));
        auto response = conflictReview(req, *record, broker, actor, writable, m_audit);
        if (response.ok && method == QStringLiteral("workspace.conflicts")) {
            const auto detected = response.result.value(QStringLiteral("conflicts")).toArray();
            for (const auto &item : detected)
                notifyWorkspaceConflict(*record, item.toObject().value(QStringLiteral("copy")).toString());
        }
        return response;
    }
    if (native && method == QStringLiteral("workspace.files.list")) {
        const QString path = p.value(QStringLiteral("path")).toString();
        QString clean;
        if (!path.isEmpty() && (!FileBroker::validPath(path) || !safeRel(path, &clean)))
            return fail(QStringLiteral("bad_path"), QStringLiteral("Choose a relative folder inside this workspace."));
        const auto result = broker.list(path, p.value(QStringLiteral("q")).toString(),
                                        p.value(QStringLiteral("limit")).toInt(20));
        if (result.status != FileBroker::Status::Ok)
            return fail(QStringLiteral("inaccessible"), QStringLiteral("Could not browse that folder."));
        QJsonArray entries;
        for (const auto &entry : result.entries)
            entries.append(QJsonObject{{QStringLiteral("name"), entry.name},
                                       {QStringLiteral("folder"), entry.directory},
                                       {QStringLiteral("bytes"), entry.size}});
        return Response::success(req.id, {{QStringLiteral("entries"), entries},
                                          {QStringLiteral("truncated"), result.truncated}});
    }
#endif
    if (method == QStringLiteral("workspace.sync_status")) {
        const auto registry = syncState(&error);
        const auto state = registry ? registry->value(record->id).toObject() : QJsonObject{};
        QJsonObject result{{QStringLiteral("transport"), registry && state.isEmpty() ? QStringLiteral("native")
                                                                                    : QStringLiteral("syncthing")}};
        if (!state.isEmpty()) {
            result.insert(QStringLiteral("configuration"), state.value(QStringLiteral("state")));
            if (state.value(QStringLiteral("last_verified_sync_ms")).isDouble())
                result.insert(QStringLiteral("last_verified_sync_ms"), state.value(QStringLiteral("last_verified_sync_ms")));
            if (!native && state.value(QStringLiteral("state")) != QStringLiteral("enabled")) {
                result.insert(QStringLiteral("health"), QStringLiteral("offline"));
                return Response::success(req.id, result);
            }
            const auto manager = serverSyncManager(&error);
            const auto status = manager ? manager->folderStatus(record->id, &error) : QJsonObject{};
            result.insert(QStringLiteral("status"), status);
            if (!native && manager && !status.isEmpty() && error.isEmpty()) {
                QStringList peers;
                for (const auto &peer : state.value(QStringLiteral("peers")).toObject())
                    peers.append(peer.toObject().value(QStringLiteral("fingerprint")).toString());
                peers.removeDuplicates();
                peers.sort();
                int sharing = 0;
                qint64 pending = status.value(QStringLiteral("needTotalItems")).toInteger();
                qint64 bytes = status.value(QStringLiteral("needBytes")).toInteger();
                QStringList revisions{QString::number(status.value(QStringLiteral("sequence")).toInteger())};
                for (const auto &peer : peers) {
                    const auto completion = manager->folderCompletion(record->id, peer, &error);
                    if (!error.isEmpty())
                        break;
                    if (completion.value(QStringLiteral("remoteState")) == QStringLiteral("valid"))
                        ++sharing;
                    revisions.append(peer + QLatin1Char(':') + QString::number(completion.value(QStringLiteral("sequence")).toInteger()));
                    pending += completion.value(QStringLiteral("needItems")).toInteger() +
                               completion.value(QStringLiteral("needDeletes")).toInteger();
                    bytes += completion.value(QStringLiteral("needBytes")).toInteger();
                }
                if (error.isEmpty()) {
                    const QString phase = status.value(QStringLiteral("state")).toString();
                    const bool failed = phase == QStringLiteral("error") || status.value(QStringLiteral("errors")).toInt() > 0;
                    const QString health = failed ? QStringLiteral("error") : peers.isEmpty() || sharing < peers.size() || phase == QStringLiteral("paused")
                        ? QStringLiteral("offline") : pending > 0 || phase != QStringLiteral("idle")
                        ? QStringLiteral("syncing") : QStringLiteral("synced");
                    result.insert(QStringLiteral("health"), health);
                    result.insert(QStringLiteral("pending"), pending);
                    result.insert(QStringLiteral("pending_bytes"), bytes);
                    result.insert(QStringLiteral("phase_changed_at"), status.value(QStringLiteral("stateChanged")));
                    result.insert(QStringLiteral("sharing_peers"), sharing);
                    result.insert(QStringLiteral("peers"), peers.size());
                    const QString revision = revisions.join(QLatin1Char('/'));
                    if (health == QStringLiteral("synced") && state.value(QStringLiteral("verified_revision")) != revision) {
                        auto latest = syncState();
                        if (latest && latest->value(record->id).toObject() == state) {
                            const qint64 now = QDateTime::currentMSecsSinceEpoch();
                            auto observed = state;
                            observed.insert(QStringLiteral("verified_revision"), revision);
                            observed.insert(QStringLiteral("last_verified_sync_ms"), now);
                            latest->insert(record->id, observed);
                            if (saveSyncState(*latest))
                                result.insert(QStringLiteral("last_verified_sync_ms"), now);
                        }
                    }
                }
            }
        }
        if (native) {
            const auto details = result.take(QStringLiteral("status")).toObject();
            for (const auto &key : {QStringLiteral("state"), QStringLiteral("globalFiles"),
                                    QStringLiteral("needFiles"), QStringLiteral("localFiles")})
                if (details.contains(key))
                    result.insert(key, details.value(key));
        }
        if (!error.isEmpty())
            result.insert(QStringLiteral("error"), native ? QStringLiteral("Sync status is temporarily unavailable.") : error);
        return Response::success(req.id, result);
    }

    if (req.method == QStringLiteral("workspace.manifest")) {
        const auto registry = syncState();
        const QJsonObject state = registry ? registry->value(record->id).toObject() : QJsonObject{};
        const QString device = actor.startsWith(QStringLiteral("device:")) ? actor.mid(7) : QString();
        const auto peers = state.value(QStringLiteral("peers")).toObject();
        const QJsonObject peer = peers.value(device).toObject();
        const QString mappedPath = QDir::fromNativeSeparators(p.value(QStringLiteral("mapping_path")).toString());
        const bool matched = !peer.isEmpty() && (mappedPath.isEmpty() ||
            mappedPath == QDir::fromNativeSeparators(peer.value(QStringLiteral("device_path")).toString()));
        if (!registry || matched || (!device.isEmpty() && state.value(QStringLiteral("pending_device")) == device))
            return Response::success(req.id, {{QStringLiteral("root"), root},
                                              {QStringLiteral("transport"), QStringLiteral("syncthing")},
                                              {QStringLiteral("truncated"), true}});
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
    else if (method == QStringLiteral("workspace.remove")) {
        if (record->ownerAccess != WorkspaceAccess::Write)
            return fail(QStringLiteral("forbidden"), QStringLiteral("This workspace is read-only"));
        if (m_emergency.isEngaged())
            return fail(QStringLiteral("emergency_stopped"), QStringLiteral("Resume Cindro before deleting files"));
        operation = broker.read(rel);
        if (operation.status == FileBroker::Status::Ok) {
            if (expected && operation.sha256 != *expected)
                return fail(QStringLiteral("conflict"), QStringLiteral("The file changed since the last sync"));
            const QJsonArray removal{QJsonObject{{QStringLiteral("path"), rel}, {QStringLiteral("base_sha"), operation.sha256}}};
            if (!retainAndRemove(*record, removal, &error))
                return fail(QStringLiteral("retention_failed"), error);
            operation.removed = true;
        }
    }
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
    if (native && method == QStringLiteral("workspace.write"))
        result.insert(QStringLiteral("executable"), (operation.permissions & 0111) != 0);
    if (method != QStringLiteral("workspace.read"))
        broadcastAdminEvent(QStringLiteral("workspace.changed"), {{QStringLiteral("bot"), bot},
                                                                 {QStringLiteral("path"), rel}});
    if (!native && method == QStringLiteral("workspace.write"))
        notifyWorkspaceConflict(*record, rel);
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

void ControlServer::configureDesktopWorkspaces(const QString &sid,
    std::function<void(bool, const QString &)> done)
{
#ifdef Q_OS_LINUX
    const auto row = m_store.get(sid);
    const auto bot = row ? desktopBotForSession(*row) : std::nullopt;
    const QString ownerKey = row ? desktopOwnerForSession(*row) : QString();
    const auto finish = [this, sid, done](bool ok, const QString &error) {
        if (!ok) m_agentDesktops.setWorkspaceMounts(sid, {}, {});
        if (done) done(ok, error);
    };
    if (!row || !bot || ownerKey.isEmpty() || m_emergency.isEngaged() || !m_workspaces.open()) {
        finish(false, QStringLiteral("The desktop's workspace identity is unavailable."));
        return;
    }
    // A borrowed computer retains its owner's working view; worker authority is
    // checked by its exclusive desktop lease, not by replacing shared mounts.
    const bool worker = row->standingBotId.isEmpty();
    if (worker && m_memSettings.value(QStringLiteral("worker_desktops")).toObject().value(sid).toObject()
            .value(QStringLiteral("mode")) == QStringLiteral("borrow")) {
        if (done) done(true, {});
        return;
    }
    QJsonArray roots;
    const auto add = [&](const WorkspaceRoot &root, bool writable) {
        const auto rootOwner = m_team.bot(root.owner);
        if (!rootOwner || rootOwner->archived || !accessibleWorkspaceRoot(root) ||
            (bot->kind != QStringLiteral("executive") && bot->trustDomain != rootOwner->trustDomain)) return;
        QString dataDomain = m_domains.domainOf(QStringLiteral("agent"), root.owner);
        if (dataDomain.isEmpty()) dataDomain = rootOwner->trustDomain;
        roots.append(QJsonObject{{QStringLiteral("id"), root.id}, {QStringLiteral("path"), root.serverPath},
            {QStringLiteral("domain"), dataDomain}, {QStringLiteral("writable"), writable}});
    };
    if (worker) {
        const auto scope = m_workerScopes.value(sid);
        if (scope.contains(QStringLiteral("files")) || scope.contains(QStringLiteral("workspace"))) {
            const auto root = nativeWorkerWorkspace(*row, WorkspaceAccess::Read);
            if (root) add(*root, nativeWorkerWorkspace(*row, WorkspaceAccess::Write).has_value());
        }
    } else {
        for (const auto &root : m_workspaces.rootsFor(bot->id))
            if (m_workspaces.canAccess(root.id, bot->id, WorkspaceAccess::Read))
                add(root, m_workspaces.canAccess(root.id, bot->id, WorkspaceAccess::Write));
    }
    const QString policyHash = workspaceRecipeReadPolicyHash();
    auto read = nativeToolAction(*row, QStringLiteral("workspace.read"), {});
    read.task = m_actionTasks.value(sid, m_intents.value(sid).intentId);
    read.actorDomain = agentDesktopDomain(sid);
    read.actorKind = worker ? QStringLiteral("worker") : QStringLiteral("agent");
    read.stage = bot->stage;
    auto context = buildPolicyContext();
    bool taskPolicy = false;
    for (const auto &rule : context.rules)
        taskPolicy |= rule.scope == QStringLiteral("task") && !rule.task.isEmpty();
    const QString binding = ActionCanon::hash(QJsonObject{{QStringLiteral("owner"), ownerKey},
        {QStringLiteral("policy"), policyHash}, {QStringLiteral("roots"), roots},
        {QStringLiteral("domain"), bot->trustDomain}, {QStringLiteral("stage"), bot->stage},
        {QStringLiteral("read_task"), taskPolicy ? read.task : QString()},
        {QStringLiteral("worker_scope"), QJsonArray::fromStringList(m_workerScopes.value(sid))}});
    const auto install = [this, sid, ownerKey, binding, finish](bool success, const QString &error) {
        const auto current = m_store.get(sid);
        const auto record = m_memSettings.value(QStringLiteral("desktop_workspace_views")).toObject().value(ownerKey).toObject();
        if (!success || !current || desktopOwnerForSession(*current) != ownerKey ||
            record.value(QStringLiteral("binding")) != binding || m_emergency.isEngaged()) {
            finish(false, error.isEmpty() ? QStringLiteral("Workspace authorization changed during startup.") : error);
            return;
        }
        QMap<QString, bool> mounts;
        QMap<QString, QString> sources;
        for (const auto &item : record.value(QStringLiteral("roots")).toArray()) {
            const auto root = item.toObject();
            const QString path = root.value(QStringLiteral("path")).toString();
            const QString source = root.value(QStringLiteral("source")).toString();
            if (QFileInfo(source).canonicalFilePath() != source || !QFileInfo(source).isDir()) {
                finish(false, QStringLiteral("A private workspace working copy is unavailable."));
                return;
            }
            mounts.insert(path, root.value(QStringLiteral("writable")).toBool());
            sources.insert(path, source);
        }
        m_agentDesktops.setWorkspaceMounts(sid, mounts, sources);
        finish(true, {});
    };
    const auto cached = m_memSettings.value(QStringLiteral("desktop_workspace_views")).toObject().value(ownerKey).toObject();
    if (cached.value(QStringLiteral("binding")) == binding) {
        install(true, {}); // Keep application edits, including after Core restarts.
        return;
    }
    // Revoke the owner's old generation before any slow capture begins, even
    // when this session has never installed mounts but a sibling uses it.
    bool revoked = true;
    for (const auto &session : m_store.list()) {
        const auto desktop = m_agentDesktops.info(session.id);
        if (desktop.ownerKey != ownerKey) continue;
        if (desktop.state == QStringLiteral("starting")) m_agentDesktops.teardown(session.id);
        revoked = m_agentDesktops.stopOwner(session.id) && revoked;
    }
    m_agentDesktops.setWorkspaceMounts(sid, {}, {});
    if (!revoked) {
        finish(false, QStringLiteral("The previous workspace generation is still stopping. Retry after its processes exit."));
        return;
    }
    if (m_desktopWorkspaceWaiters.contains(ownerKey)) {
        m_desktopWorkspaceWaiters[ownerKey].append(install);
        return;
    }
    m_desktopWorkspaceWaiters.insert(ownerKey, {install});
    const QString base = dataDir() + QStringLiteral("/desktop-workspaces");
    if (!QDir().mkpath(base) || QFileInfo(base).canonicalFilePath() != base) {
        const auto waiters = m_desktopWorkspaceWaiters.take(ownerKey);
        for (const auto &callback : waiters) callback(false, QStringLiteral("The private workspace store is unsafe or unavailable."));
        return;
    }
    QFile::setPermissions(base, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner);
    struct Capture { QJsonArray roots; QString error; };
    const auto captured = std::make_shared<Capture>();
    // The worker uses only deterministic copied policy. A classifier closure
    // may reference Core's network objects and must never cross threads.
    context.classifier = {};
    context.classifierAvailable = false;
    auto parentRead = read;
    parentRead.actor = worker ? sessionBot(row->parentSessionId) : read.actor;
    parentRead.actorKind = QStringLiteral("agent");
    parentRead.verifiedBotId = bot->id;
    parentRead.actorDomain = worker ? agentDesktopDomain(row->parentSessionId) : read.actorDomain;
    const QString destination = base + QLatin1Char('/') + ActionCanon::hash(QJsonObject{{QStringLiteral("owner"), ownerKey}})
        + QLatin1Char('/') + binding;
    auto *thread = QThread::create([captured, context, read, parentRead, worker, roots, destination] {
        if (!QDir().mkpath(destination) || QFileInfo(destination).canonicalFilePath() != destination) {
            captured->error = QStringLiteral("Could not create a private workspace generation.");
            return;
        }
        QFile::setPermissions(destination, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner);
        for (const auto &item : roots) {
            auto root = item.toObject();
            const QString id = root.value(QStringLiteral("id")).toString();
            const QString path = root.value(QStringLiteral("path")).toString();
            const QString target = destination + QLatin1Char('/') + ActionCanon::hash(QJsonObject{{QStringLiteral("root"), id}});
            // A failed partial generation is retained for diagnosis, never
            // overwritten. Each retry receives a fresh private directory.
            QTemporaryDir temporary(destination + QStringLiteral("/capture-XXXXXX"));
            if (!temporary.isValid()) { captured->error = QStringLiteral("Could not stage a private workspace."); return; }
            const auto mayRead = [&](const QString &relative) {
                auto action = read;
                action.path = relative;
                action.root = path;
                action.target = QStringLiteral("workspace:") + id;
                action.dataDomain = root.value(QStringLiteral("domain")).toString();
                action.args = {{QStringLiteral("root_id"), id}, {QStringLiteral("path"), relative}};
                if (PolicyEngine::decide(action, context).decision != QStringLiteral("allow")) return false;
                if (!worker) return true;
                auto parent = parentRead;
                parent.path = action.path;
                parent.root = action.root;
                parent.target = action.target;
                parent.dataDomain = action.dataDomain;
                parent.args = action.args;
                return PolicyEngine::decide(parent, context).decision == QStringLiteral("allow");
            };
            const auto copy = DesktopWorkspace::capture(path, temporary.path(), id, mayRead);
            if (copy.directory.isEmpty()) { captured->error = copy.error; return; }
            QString finalPath = target;
            if (QFileInfo::exists(finalPath)) finalPath += QLatin1Char('-') + QUuid::createUuid().toString(QUuid::WithoutBraces);
            if (!QDir().rename(temporary.path(), finalPath)) { captured->error = QStringLiteral("Could not retain the private workspace."); return; }
            temporary.setAutoRemove(false);
            root.insert(QStringLiteral("source"), finalPath);
            root.insert(QStringLiteral("captured_at"), QDateTime::currentMSecsSinceEpoch());
            root.insert(QStringLiteral("baseline_revisions"), copy.revisions);
            captured->roots.append(root);
        }
    });
    connect(thread, &QThread::finished, thread, &QObject::deleteLater);
    connect(thread, &QThread::finished, this, [this, sid, ownerKey, binding, policyHash, roots, captured,
        actorDomain = read.actorDomain, stage = bot->stage, readTask = read.task, taskPolicy,
        workerScope = m_workerScopes.value(sid)] {
        QString error = captured->error;
        const auto current = m_store.get(sid);
        const auto bot = current ? desktopBotForSession(*current) : std::nullopt;
        if (!current || !bot || desktopOwnerForSession(*current) != ownerKey ||
            policyHash != workspaceRecipeReadPolicyHash() || m_emergency.isEngaged() ||
            actorDomain != agentDesktopDomain(sid) || (bot && bot->stage != stage) ||
            workerScope != m_workerScopes.value(sid) ||
            (taskPolicy && readTask != m_actionTasks.value(sid, m_intents.value(sid).intentId)))
            error = QStringLiteral("Workspace authorization changed during capture. Retry the desktop operation.");
        const bool worker = current && current->standingBotId.isEmpty();
        const auto workerRead = worker && current ? nativeWorkerWorkspace(*current, WorkspaceAccess::Read) : std::nullopt;
        const auto workerWrite = worker && current ? nativeWorkerWorkspace(*current, WorkspaceAccess::Write) : std::nullopt;
        const auto scope = m_workerScopes.value(sid);
        QSet<QString> currentRoots, capturedRoots;
        const auto includeCurrent = [&](const WorkspaceRoot &root) {
            const auto owner = m_team.bot(root.owner);
            if (bot && owner && !owner->archived && accessibleWorkspaceRoot(root) &&
                m_workspaces.canAccess(root.id, bot->id, WorkspaceAccess::Read) &&
                (bot->kind == QStringLiteral("executive") || bot->trustDomain == owner->trustDomain))
                currentRoots.insert(root.id);
        };
        if (worker) {
            if (workerRead && (scope.contains(QStringLiteral("files")) || scope.contains(QStringLiteral("workspace"))))
                includeCurrent(*workerRead);
        } else if (bot) {
            for (const auto &root : m_workspaces.rootsFor(bot->id)) includeCurrent(root);
        }
        for (const auto &item : roots) {
            const auto root = item.toObject();
            const auto record = m_workspaces.root(root.value(QStringLiteral("id")).toString());
            const auto owner = record ? m_team.bot(record->owner) : std::nullopt;
            capturedRoots.insert(root.value(QStringLiteral("id")).toString());
            QString dataDomain = record ? m_domains.domainOf(QStringLiteral("agent"), record->owner) : QString();
            if (dataDomain.isEmpty() && owner) dataDomain = owner->trustDomain;
            if (!bot || !record || !owner || owner->archived || !accessibleWorkspaceRoot(*record) ||
                record->serverPath != root.value(QStringLiteral("path")) ||
                dataDomain != root.value(QStringLiteral("domain")) ||
                !m_workspaces.canAccess(record->id, bot->id, WorkspaceAccess::Read) ||
                (bot->kind != QStringLiteral("executive") && bot->trustDomain != owner->trustDomain) ||
                (worker ? (!workerRead || workerRead->id != record->id ||
                    (!scope.contains(QStringLiteral("files")) && !scope.contains(QStringLiteral("workspace"))) ||
                    workerWrite.has_value() != root.value(QStringLiteral("writable")).toBool()) :
                    m_workspaces.canAccess(record->id, bot->id, WorkspaceAccess::Write) != root.value(QStringLiteral("writable")).toBool()))
                error = QStringLiteral("Workspace access changed during capture. Retry the desktop operation.");
        }
        if (currentRoots != capturedRoots)
            error = QStringLiteral("Workspace scope changed during capture. Retry the desktop operation.");
        if (error.isEmpty()) {
            auto views = m_memSettings.value(QStringLiteral("desktop_workspace_views")).toObject();
            views.insert(ownerKey, QJsonObject{{QStringLiteral("binding"), binding}, {QStringLiteral("roots"), captured->roots}});
            m_memSettings.insert(QStringLiteral("desktop_workspace_views"), views);
            saveMemorySettings();
        }
        const auto waiters = m_desktopWorkspaceWaiters.take(ownerKey);
        for (const auto &callback : waiters) callback(error.isEmpty(), error);
    });
    thread->start();
#else
    Q_UNUSED(sid)
    if (done) done(true, {});
#endif
}

QJsonArray ControlServer::desktopWorkspaceStatus(const QString &sid)
{
    QJsonArray result;
    const auto row = m_store.get(sid);
    if (!row) return result;
    const auto record = m_memSettings.value(QStringLiteral("desktop_workspace_views")).toObject()
        .value(desktopOwnerForSession(*row)).toObject();
    for (const auto &item : record.value(QStringLiteral("roots")).toArray()) {
        const auto root = item.toObject();
        result.append(QJsonObject{{QStringLiteral("root_id"), root.value(QStringLiteral("id"))},
            {QStringLiteral("path"), root.value(QStringLiteral("path"))},
            {QStringLiteral("mode"), QStringLiteral("private_working_copy")},
            {QStringLiteral("writable"), root.value(QStringLiteral("writable"))},
            {QStringLiteral("captured_at"), root.value(QStringLiteral("captured_at"))},
            {QStringLiteral("baseline_file"), root.value(QStringLiteral("path")).toString() + QStringLiteral("/.cindro-workspace.json")},
            {QStringLiteral("publish_tool"), QStringLiteral("native__workspace_write")}});
    }
    return result;
}
