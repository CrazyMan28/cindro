#include "ControlServer.h"

#include "jarvis/ActionCanon.h"
#include "jarvis/Config.h"
#include "jarvis/DataPaths.h"
#include "jarvis/FileBroker.h"
#include "jarvis/WorkspaceExcludes.h"

#include <QCryptographicHash>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QSaveFile>
#include <QUuid>
#include <sodium.h>

#ifdef Q_OS_UNIX
#include <unistd.h>
#endif

namespace jarvis {
namespace {
QString bindingPath() { return Config::configDir() + QStringLiteral("/local_workspaces.json"); }
QString principalFor(const QString &session)
{
    return QStringLiteral("local_") + QString::fromLatin1(
        QCryptographicHash::hash(session.toUtf8(), QCryptographicHash::Sha256).toHex().left(40));
}
bool inside(const QString &path, const QString &root)
{
    return path == root || path.startsWith(root + QLatin1Char('/'));
}
bool safeSelection(const QString &path)
{
    const QFileInfo selected(path);
    if (!selected.isAbsolute() || !selected.isDir() || selected.isSymLink() ||
        selected.canonicalFilePath() != path || QDir(path).isRoot() || workspaceSyncRootExcluded(path))
        return false;
    const QString home = QDir::homePath();
    if (path == home) return false;
    const QStringList protectedPaths{Config::configDir(), dataDir(), home + QStringLiteral("/.config"),
        home + QStringLiteral("/.ssh"), home + QStringLiteral("/.gnupg"), home + QStringLiteral("/.aws"),
        home + QStringLiteral("/.azure"), home + QStringLiteral("/.local/share/keyrings")};
    for (const QString &value : protectedPaths) {
        const QString root = QDir::cleanPath(QFileInfo(value).absoluteFilePath());
        if (inside(path, root) || inside(root, path)) return false;
    }
    return true;
}
QByteArray bindingBytes(QJsonObject binding)
{
    binding.remove(QStringLiteral("signature"));
    return QByteArray("cindro-local-workspace-v1\n") + ActionCanon::canonicalize(binding);
}
}

bool ControlServer::loadLocalWorkspaceBindings()
{
    if (m_localWorkspaceBindingsLoaded) return true;
    QFile file(bindingPath());
    if (!file.exists()) {
        m_localWorkspaceBindingsLoaded = true;
        return true;
    }
    if (QFileInfo(file).isSymLink() || file.size() > 2 * 1024 * 1024 || !file.open(QIODevice::ReadOnly))
        return false;
    QJsonParseError error;
    const QJsonDocument document = QJsonDocument::fromJson(file.readAll(), &error);
    const QJsonObject object = document.object();
    if (error.error != QJsonParseError::NoError || object.value(QStringLiteral("version")).toInt() != 1 ||
        !object.value(QStringLiteral("bindings")).isObject()) return false;
    m_localWorkspaceBindings = object.value(QStringLiteral("bindings")).toObject();
    m_localWorkspaceBindingsLoaded = true;
    return true;
}

QJsonObject ControlServer::localWorkspaceBinding(const SessionRow &row)
{
    if (!row.standingBotId.isEmpty() || !row.parentSessionId.isEmpty() || row.profile != QStringLiteral("coder") ||
        !m_store.get(row.id) || !loadLocalWorkspaceBindings()) return {};
    const QJsonObject binding = m_localWorkspaceBindings.value(row.id).toObject();
    if (binding.value(QStringLiteral("session_id")).toString() != row.id ||
        binding.value(QStringLiteral("principal")).toString() != principalFor(row.id)) return {};
    const QByteArray signature = QByteArray::fromBase64(binding.value(QStringLiteral("signature")).toString().toLatin1());
    const QByteArray publicKey = m_deviceReg.identityPublicKey();
    const QByteArray bytes = bindingBytes(binding);
    if (signature.size() != crypto_sign_BYTES || publicKey.size() != crypto_sign_PUBLICKEYBYTES ||
        crypto_sign_verify_detached(reinterpret_cast<const unsigned char *>(signature.constData()),
            reinterpret_cast<const unsigned char *>(bytes.constData()), bytes.size(),
            reinterpret_cast<const unsigned char *>(publicKey.constData())) != 0) return {};
    return binding;
}

std::optional<WorkspaceRoot> ControlServer::localWorkspaceRoot(const SessionRow &row, WorkspaceAccess access)
{
#ifdef Q_OS_UNIX
    const QJsonObject binding = localWorkspaceBinding(row);
    if (binding.isEmpty() || !m_workspaces.open()) return std::nullopt;
    const QString directory = binding.value(QStringLiteral("directory")).toString();
    const QString principal = binding.value(QStringLiteral("principal")).toString();
    const QString rootId = binding.value(QStringLiteral("root_id")).toString();
    auto root = m_workspaces.root(rootId);
    if (!root || root->serverPath != binding.value(QStringLiteral("registered_path")).toString() ||
        root->owner != binding.value(QStringLiteral("registered_owner")).toString() ||
        !inside(directory, root->serverPath) || !safeSelection(directory) ||
        !m_workspaces.canAccess(rootId, principal, access)) return std::nullopt;
    const int descriptor = FileBroker::openDirectory(directory, binding.value(QStringLiteral("root_identity")).toString());
    if (descriptor < 0) return std::nullopt;
    ::close(descriptor);
    // The registry grant and the signed session scope are intersected. A local
    // session selecting a subfolder never receives its parent's other files.
    root->serverPath = directory;
    root->name = QFileInfo(directory).fileName();
    return root;
#else
    Q_UNUSED(row)
    Q_UNUSED(access)
    return std::nullopt;
#endif
}

bool ControlServer::localWorkspaceSession(const SessionRow &row)
{
    return localWorkspaceRoot(row, WorkspaceAccess::Read).has_value();
}

QString ControlServer::localWorkspacePrincipal(const SessionRow &row)
{
    return localWorkspaceSession(row) ? principalFor(row.id) : QString();
}

QString ControlServer::localWorkspaceRootIdentity(const SessionRow &row)
{
    return localWorkspaceSession(row) ? localWorkspaceBinding(row).value(QStringLiteral("root_identity")).toString() : QString();
}

QString ControlServer::localWorkspaceDomain(const SessionRow &row)
{
    const auto root = localWorkspaceRoot(row, WorkspaceAccess::Read);
    if (!root) return {};
    QString domain = m_domains.domainOfTarget(QStringLiteral("workspace:") + root->id);
    if (domain.isEmpty()) {
        const auto owner = m_team.bot(root->owner);
        if (owner) domain = owner->trustDomain;
        else domain = localWorkspaceBinding(row).value(QStringLiteral("domain")).toString();
    }
    return domain.isEmpty() ? QStringLiteral("personal") : domain;
}

bool ControlServer::bindLocalWorkspace(const SessionRow &row, const QString &directory, QString *error)
{
    const auto fail = [error](const QString &message) { if (error) *error = message; return false; };
#ifdef Q_OS_UNIX
    if (currentActor() != QStringLiteral("admin") || !row.standingBotId.isEmpty() ||
        !row.parentSessionId.isEmpty() || row.profile != QStringLiteral("coder"))
        return fail(QStringLiteral("Only the authenticated desktop administrator can select a local coding workspace."));
    if (!safeSelection(directory))
        return fail(QStringLiteral("Choose an existing project directory outside home, credentials and Cindro state; symbolic links are not accepted."));
    if (!loadLocalWorkspaceBindings() || !m_workspaces.open(error))
        return fail(QStringLiteral("The local workspace authorization store needs repair."));
    const int descriptor = FileBroker::openDirectory(directory);
    if (descriptor < 0) return fail(QStringLiteral("The selected workspace could not be opened safely."));
    const QString identity = FileBroker::directoryIdentity(descriptor);
    ::close(descriptor);
    if (identity.isEmpty()) return fail(QStringLiteral("The selected workspace identity is unavailable."));
    const QString principal = principalFor(row.id);
    std::optional<WorkspaceRoot> root;
    for (const auto &candidate : m_workspaces.rootsFor()) {
        if (inside(directory, candidate.serverPath)) root = candidate;
        else if (inside(candidate.serverPath, directory))
            return fail(QStringLiteral("This selection contains another registered workspace. Select a project scope inside one registered root."));
    }
    if (!root) {
        WorkspaceRoot created;
        created.id = QStringLiteral("local-") + QUuid::createUuid().toString(QUuid::WithoutBraces);
        created.owner = principal;
        created.name = QFileInfo(directory).fileName();
        created.serverPath = directory;
        if (!m_workspaces.addRoot(created, error)) return false;
        root = m_workspaces.root(created.id);
    } else if (!m_workspaces.setAccess(root->id, principal, root->ownerAccess, error)) {
        return false;
    }
    if (!root) return fail(QStringLiteral("The authorized workspace was not saved."));
    QString domain = QStringLiteral("personal");
    if (const auto owner = m_team.bot(root->owner)) domain = owner->trustDomain;
    QJsonObject binding{{QStringLiteral("session_id"), row.id}, {QStringLiteral("principal"), principal},
        {QStringLiteral("root_id"), root->id}, {QStringLiteral("directory"), directory},
        {QStringLiteral("registered_path"), root->serverPath}, {QStringLiteral("registered_owner"), root->owner},
        {QStringLiteral("root_identity"), identity}, {QStringLiteral("domain"), domain},
        {QStringLiteral("created_at"), QDateTime::currentMSecsSinceEpoch()}};
    const QByteArray signature = m_deviceReg.signWithIdentity(bindingBytes(binding));
    if (signature.size() != crypto_sign_BYTES) return fail(QStringLiteral("Core could not sign the local workspace authorization."));
    binding.insert(QStringLiteral("signature"), QString::fromLatin1(signature.toBase64()));
    QJsonObject updated = m_localWorkspaceBindings;
    updated.insert(row.id, binding);
    const QByteArray bytes = QJsonDocument(QJsonObject{{QStringLiteral("version"), 1},
        {QStringLiteral("bindings"), updated}}).toJson(QJsonDocument::Compact);
    QSaveFile file(bindingPath());
    if (!file.open(QIODevice::WriteOnly) || !file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner) ||
        file.write(bytes) != bytes.size() || !file.commit())
        return fail(QStringLiteral("Core could not persist the local workspace authorization."));
    m_localWorkspaceBindings = updated;
    m_audit.record(QStringLiteral("session.workspace.authorized"), true, QStringLiteral("high"), root->id, row.id);
    notifyGatewayToolsChanged(row.id);
    return true;
#else
    Q_UNUSED(row)
    Q_UNUSED(directory)
    return fail(QStringLiteral("Local descriptor-based coding requires a Unix Core."));
#endif
}

Response ControlServer::dispatchLocalWorkspace(const SessionRow &row, const Request &req)
{
    const auto fail = [&](const QString &code, const QString &message) { return Response::failure(req.id, code, message); };
#ifdef Q_OS_UNIX
    const auto &params = req.params;
    const bool write = req.method == QStringLiteral("workspace.write");
    const auto root = localWorkspaceRoot(row, write ? WorkspaceAccess::Write : WorkspaceAccess::Read);
    if (!root || params.value(QStringLiteral("root_id")).toString() != root->id)
        return fail(QStringLiteral("forbidden"), QStringLiteral("This conversation has no current access to that workspace."));
    const QString identity = localWorkspaceRootIdentity(row);
    if (identity.isEmpty())
        return fail(QStringLiteral("authorization_changed"), QStringLiteral("The local workspace identity changed."));
    FileBroker broker(root->serverPath, 16 * 1024 * 1024, identity);
    const QString path = params.value(QStringLiteral("path")).toString();
    if (req.method == QStringLiteral("workspace.files.list")) {
        const auto listing = broker.list(path, params.value(QStringLiteral("q")).toString(), params.value(QStringLiteral("limit")).toInt(20));
        if (listing.status != FileBroker::Status::Ok)
            return fail(QStringLiteral("bad_path"), QStringLiteral("The selected project folder cannot be browsed safely."));
        QJsonArray entries;
        for (const auto &entry : listing.entries)
            entries.append(QJsonObject{{QStringLiteral("name"), entry.name}, {QStringLiteral("folder"), entry.directory},
                {QStringLiteral("bytes"), entry.size}});
        return Response::success(req.id, {{QStringLiteral("entries"), entries}, {QStringLiteral("truncated"), listing.truncated}});
    }
    if (!FileBroker::validPath(path) || workspaceSyncExcluded(path))
        return fail(QStringLiteral("bad_path"), QStringLiteral("Choose a relative project file outside protected files."));
    if (req.method != QStringLiteral("workspace.read") && !write)
        return fail(QStringLiteral("forbidden"), QStringLiteral("This local session only supports typed project file operations."));
    const QString base = params.value(QStringLiteral("base_sha")).toString();
    const QString *expected = params.contains(QStringLiteral("base_sha")) ? &base : nullptr;
    const auto result = write
        ? broker.write(path, QByteArray::fromBase64(params.value(QStringLiteral("data_b64")).toString().toLatin1()), expected)
        : broker.read(path);
    if (result.status != FileBroker::Status::Ok)
        return fail(result.status == FileBroker::Status::Conflict ? QStringLiteral("conflict") : QStringLiteral("file_unavailable"),
                    QStringLiteral("The project file changed, is protected, or is unavailable."));
    QJsonObject output{{QStringLiteral("path"), path}, {QStringLiteral("sha256"), result.sha256}};
    if (write) {
        output.insert(QStringLiteral("executable"), (result.permissions & 0111) != 0);
        broadcastAdminEvent(QStringLiteral("workspace.changed"), {{QStringLiteral("root_id"), root->id}, {QStringLiteral("path"), path}});
    } else output.insert(QStringLiteral("data_b64"), QString::fromLatin1(result.contents.toBase64()));
    return Response::success(req.id, output);
#else
    Q_UNUSED(row)
    return fail(QStringLiteral("unavailable"), QStringLiteral("Local descriptor-based coding requires a Unix Core."));
#endif
}

Response ControlServer::handleSessionWorkspace(const Request &req)
{
    if (currentActor() != QStringLiteral("admin"))
        return Response::failure(req.id, QStringLiteral("forbidden"),
            QStringLiteral("Select a project from the authenticated desktop app."));
    const QString sid = req.params.value(QStringLiteral("session_id")).toString();
    const auto row = m_store.get(sid);
    if (!row)
        return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("Choose an existing conversation."));
#ifdef Q_OS_UNIX
    const bool supported = row->standingBotId.isEmpty() && row->parentSessionId.isEmpty() && row->profile == QStringLiteral("coder");
#else
    const bool supported = false; // no descriptor-based host broker on this Core
#endif
    if (req.method == QStringLiteral("session.workspace.set")) {
        if (!supported)
            return Response::failure(req.id, QStringLiteral("forbidden"),
                QStringLiteral("Standing companions and workers use their own existing workspace permissions."));
        const QString directory = req.params.value(QStringLiteral("cwd")).toString();
        QString error;
        if (!m_policy.advanceRevision(&error))
            return Response::failure(req.id, QStringLiteral("storage_error"), error);
        const bool bound = bindLocalWorkspace(*row, QDir::cleanPath(directory), &error);
        onPolicyChanged(req.method);
        if (!bound)
            return Response::failure(req.id, QStringLiteral("workspace_authorization_failed"), error);
        // A resource selection does not authorize the old conversation task on
        // a new project. Cancel that task and require a fresh user instruction.
        cancelSession(sid, nullptr);
        if ((m_intents.remove(sid) > 0) | (m_talkerChains.remove(sid) > 0)) saveIntents();
        m_actionTasks.remove(sid);
        m_actionIntent.remove(sid);
        m_actionOrigins.remove(sid);
        m_actionObjectives.remove(sid);
        m_sessionCwd.insert(sid, directory);
        m_policyGuided.remove(sid);
        notifyGatewayToolsChanged(sid);
    }
    const auto root = localWorkspaceRoot(*row, WorkspaceAccess::Read);
    QJsonObject result{{QStringLiteral("session_id"), sid}, {QStringLiteral("supported"), supported},
        {QStringLiteral("available"), root.has_value()}};
    if (root) {
        result.insert(QStringLiteral("cwd"), root->serverPath);
        result.insert(QStringLiteral("root_id"), root->id);
        result.insert(QStringLiteral("name"), root->name);
        result.insert(QStringLiteral("writable"), localWorkspaceRoot(*row, WorkspaceAccess::Write).has_value());
    }
    return Response::success(req.id, result);
}
}
