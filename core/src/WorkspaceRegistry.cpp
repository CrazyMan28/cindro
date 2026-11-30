#include "jarvis/WorkspaceRegistry.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QSaveFile>

#include <algorithm>

namespace jarvis {
namespace {

bool fail(QString *error, const QString &message)
{
    if (error)
        *error = message;
    return false;
}

bool validId(const QString &id)
{
    static const QRegularExpression pattern(QStringLiteral("\\A[A-Za-z0-9_-]{1,96}\\z"));
    return pattern.match(id).hasMatch();
}

bool validDeviceId(const QString &id)
{
    return !id.trimmed().isEmpty() && id.size() <= 160 &&
           std::none_of(id.cbegin(), id.cend(), [](QChar c) { return c.category() == QChar::Other_Control; });
}

WorkspaceAccess accessFor(const WorkspaceRoot &root, const QString &botId)
{
    return root.owner == botId ? root.ownerAccess : root.shares.value(botId, WorkspaceAccess::None);
}

bool overlaps(const QString &first, const QString &second)
{
#ifdef Q_OS_WIN
    constexpr auto sensitivity = Qt::CaseInsensitive;
#else
    constexpr auto sensitivity = Qt::CaseSensitive;
#endif
    return first.compare(second, sensitivity) == 0 ||
           first.startsWith(second + QLatin1Char('/'), sensitivity) ||
           second.startsWith(first + QLatin1Char('/'), sensitivity);
}

std::optional<WorkspaceRoot> parseRoot(const QJsonObject &object)
{
    WorkspaceRoot root;
    root.id = object.value(QStringLiteral("id")).toString();
    root.owner = object.value(QStringLiteral("owner")).toString();
    root.name = object.value(QStringLiteral("name")).toString();
    root.serverPath = object.value(QStringLiteral("server_path")).toString();
    const auto access = WorkspaceRegistry::parseAccess(object.value(QStringLiteral("owner_access")).toString());
    if (!validId(root.id) || !validId(root.owner) || !access || root.name.trimmed().isEmpty() ||
        !QDir::isAbsolutePath(root.serverPath) || QDir(root.serverPath).isRoot() ||
        QDir::cleanPath(root.serverPath) != root.serverPath)
        return std::nullopt;
    root.ownerAccess = *access;
    const QJsonObject shares = object.value(QStringLiteral("shares")).toObject();
    for (auto it = shares.constBegin(); it != shares.constEnd(); ++it) {
        const auto grant = WorkspaceRegistry::parseAccess(it.value().toString());
        if (!validId(it.key()) || it.key() == root.owner || !grant || *grant == WorkspaceAccess::None)
            return std::nullopt;
        root.shares.insert(it.key(), *grant);
    }
    const QJsonObject paths = object.value(QStringLiteral("device_paths")).toObject();
    for (auto it = paths.constBegin(); it != paths.constEnd(); ++it) {
        const QString path = it.value().toString();
        if (!validDeviceId(it.key()) || !WorkspaceRegistry::validDevicePath(path))
            return std::nullopt;
        root.devicePaths.insert(it.key(), path);
    }
    return root;
}

} // namespace

QJsonObject WorkspaceRoot::toJson() const
{
    QJsonObject grantObjects, paths;
    for (auto it = shares.constBegin(); it != shares.constEnd(); ++it)
        grantObjects.insert(it.key(), WorkspaceRegistry::accessName(it.value()));
    for (auto it = devicePaths.constBegin(); it != devicePaths.constEnd(); ++it)
        paths.insert(it.key(), it.value());
    return {{QStringLiteral("id"), id}, {QStringLiteral("name"), name}, {QStringLiteral("owner"), owner},
            {QStringLiteral("server_path"), serverPath}, {QStringLiteral("device_paths"), paths},
            {QStringLiteral("owner_access"), WorkspaceRegistry::accessName(ownerAccess)},
            {QStringLiteral("shares"), grantObjects}};
}

WorkspaceRegistry::WorkspaceRegistry(QString path) : m_path(std::move(path)) {}

bool WorkspaceRegistry::open(QString *error)
{
    if (m_open)
        return true;
    const QFileInfo info(m_path);
    if (info.isSymLink())
        return fail(error, QStringLiteral("workspace registry cannot be a symlink"));
    if (!info.exists()) {
        m_open = true;
        return true;
    }
    QFile file(m_path);
    if (!info.isFile() || info.size() > 8 * 1024 * 1024 || !file.open(QIODevice::ReadOnly))
        return fail(error, QStringLiteral("cannot read workspace registry"));
    const QJsonObject doc = QJsonDocument::fromJson(file.readAll()).object();
    if (doc.value(QStringLiteral("version")).toInt() != 1 || !doc.value(QStringLiteral("roots")).isArray())
        return fail(error, QStringLiteral("invalid workspace registry"));
    QMap<QString, WorkspaceRoot> loaded;
    for (const QJsonValue &value : doc.value(QStringLiteral("roots")).toArray()) {
        const auto parsed = parseRoot(value.toObject());
        if (!parsed || loaded.contains(parsed->id))
            return fail(error, QStringLiteral("invalid workspace root record"));
        for (const auto &existing : std::as_const(loaded))
            if (overlaps(existing.serverPath, parsed->serverPath))
                return fail(error, QStringLiteral("overlapping workspace roots"));
        loaded.insert(parsed->id, *parsed);
    }
    m_roots = std::move(loaded);
    m_open = true;
    return true;
}

std::optional<WorkspaceRoot> WorkspaceRegistry::root(const QString &id) const
{
    const auto it = m_roots.constFind(id);
    return it == m_roots.constEnd() ? std::nullopt : std::optional<WorkspaceRoot>(*it);
}

QList<WorkspaceRoot> WorkspaceRegistry::rootsFor(const QString &botId) const
{
    QList<WorkspaceRoot> roots;
    for (const auto &entry : m_roots)
        if (botId.isEmpty() || accessFor(entry, botId) != WorkspaceAccess::None)
            roots.append(entry);
    return roots;
}

bool WorkspaceRegistry::canAccess(const QString &id, const QString &botId, WorkspaceAccess required) const
{
    const auto it = m_roots.constFind(id);
    return it != m_roots.constEnd() && !botId.isEmpty() && required != WorkspaceAccess::None &&
           accessFor(*it, botId) >= required;
}

bool WorkspaceRegistry::addRoot(WorkspaceRoot root, QString *error)
{
    if (!m_open || m_roots.contains(root.id))
        return fail(error, QStringLiteral("workspace registry unavailable or root already exists"));
    const QFileInfo dir(root.serverPath);
    if (!dir.isAbsolute() || !dir.isDir() || dir.isSymLink())
        return fail(error, QStringLiteral("workspace root must be an existing directory"));
    root.serverPath = dir.canonicalFilePath();
    if (!parseRoot(root.toJson()))
        return fail(error, QStringLiteral("invalid workspace root"));
    for (const WorkspaceRoot &existing : m_roots)
        if (overlaps(existing.serverPath, root.serverPath))
            return fail(error, QStringLiteral("workspace overlaps a registered root"));
    auto updated = m_roots;
    updated.insert(root.id, std::move(root));
    return save(updated, error);
}

bool WorkspaceRegistry::setAccess(const QString &id, const QString &botId, WorkspaceAccess access,
                                  QString *error)
{
    auto updated = m_roots;
    auto it = updated.find(id);
    if (!m_open || it == updated.end() || !validId(botId) ||
        (it->owner == botId && access == WorkspaceAccess::None))
        return fail(error, QStringLiteral("unknown workspace or invalid grant"));
    if (it->owner == botId)
        it->ownerAccess = access;
    else if (access == WorkspaceAccess::None)
        it->shares.remove(botId);
    else
        it->shares.insert(botId, access);
    return save(updated, error);
}

bool WorkspaceRegistry::revokeShares(const QString &botId, QString *error)
{
    if (!m_open || !validId(botId))
        return fail(error, QStringLiteral("workspace registry unavailable or bot invalid"));
    auto updated = m_roots;
    bool changed = false;
    for (auto &root : updated)
        changed |= root.shares.remove(botId) != 0;
    return !changed || save(updated, error);
}

bool WorkspaceRegistry::setDevicePath(const QString &id, const QString &deviceId, const QString &path,
                                      QString *error)
{
    auto updated = m_roots;
    auto it = updated.find(id);
    if (!m_open || it == updated.end() || !validDeviceId(deviceId) ||
        (!path.isEmpty() && !validDevicePath(path)))
        return fail(error, QStringLiteral("unknown workspace or invalid device path"));
    if (path.isEmpty())
        it->devicePaths.remove(deviceId);
    else
        it->devicePaths.insert(deviceId, path);
    return save(updated, error);
}

bool WorkspaceRegistry::save(const QMap<QString, WorkspaceRoot> &roots, QString *error)
{
    if (!QDir().mkpath(QFileInfo(m_path).absolutePath()))
        return fail(error, QStringLiteral("cannot create workspace registry directory"));
    QJsonArray values;
    for (const auto &root : roots)
        values.append(root.toJson());
    const QByteArray data = QJsonDocument(QJsonObject{{QStringLiteral("version"), 1},
        {QStringLiteral("roots"), values}}).toJson(QJsonDocument::Compact);
    QSaveFile file(m_path);
    if (!file.open(QIODevice::WriteOnly) ||
        !file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner) ||
        file.write(data) != data.size() || !file.commit())
        return fail(error, QStringLiteral("could not save workspace registry"));
    m_roots = roots;
    return true;
}

QString WorkspaceRegistry::accessName(WorkspaceAccess access)
{
    switch (access) {
    case WorkspaceAccess::Read: return QStringLiteral("read");
    case WorkspaceAccess::Write: return QStringLiteral("read_write");
    case WorkspaceAccess::None: return QStringLiteral("none");
    }
    return {};
}

std::optional<WorkspaceAccess> WorkspaceRegistry::parseAccess(const QString &name)
{
    if (name == QStringLiteral("read")) return WorkspaceAccess::Read;
    if (name == QStringLiteral("read_write")) return WorkspaceAccess::Write;
    if (name == QStringLiteral("none")) return WorkspaceAccess::None;
    return std::nullopt;
}

bool WorkspaceRegistry::validDevicePath(const QString &path)
{
    if (path.size() > 1024 || path.contains(QChar::Null) ||
        path.contains(QLatin1Char('\n')) || path.contains(QLatin1Char('\r')))
        return false;
    const QString portable = QString(path).replace(QLatin1Char('\\'), QLatin1Char('/'));
    static const QRegularExpression drive(QStringLiteral("\\A[A-Za-z]:/[^/].*\\z"));
    static const QRegularExpression network(QStringLiteral("\\A//[^/]+/[^/]+(?:/.*)?\\z"));
    const bool local = portable.startsWith(QLatin1Char('/')) && !portable.startsWith(QStringLiteral("//")) &&
                       portable.size() > 1;
    if (!local && !drive.match(portable).hasMatch() && !network.match(portable).hasMatch())
        return false;
    return !portable.split(QLatin1Char('/')).contains(QStringLiteral(".."));
}

} // namespace jarvis
