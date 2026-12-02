#include "ControlServer.h"

#include "jarvis/ActionCanon.h"
#include "jarvis/FileBroker.h"
#include "jarvis/WorkspaceExcludes.h"

#include <QCryptographicHash>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QStringDecoder>
#include <QUrl>

namespace jarvis {
namespace {

QString text(const QJsonObject &object, const char *key)
{
    return object.value(QLatin1String(key)).toString();
}

bool commitSha(const QString &value)
{
    static const QRegularExpression format(QStringLiteral(R"(\A[0-9a-f]{40}\z)"));
    return format.match(value).hasMatch();
}

} // namespace

Response ControlServer::prepareGitHubChanges(const SessionRow &row, CanonicalAction &action, bool includeContents)
{
    const auto fail = [](const char *code, const QString &message) { return Response::failure(0, QLatin1String(code), message); };
#ifdef Q_OS_UNIX
    const QString base = text(action.args, "base");
    static const QRegularExpression branch(QStringLiteral(R"(\A[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*\z)"));
    static const QRegularExpression lockSuffix(QStringLiteral(R"(\.lock(?:/|$))"));
    if (!branch.match(base).hasMatch() || base.contains(QStringLiteral("..")) || base.endsWith(QLatin1Char('.')) ||
        lockSuffix.match(base).hasMatch())
        return fail("bad_branch", QStringLiteral("Choose a valid existing target branch."));
    const QString rootId = text(action.args, "root_id");
    const auto workspace = m_workspaces.root(rootId);
    const auto owner = workspace ? m_team.bot(workspace->owner) : std::nullopt;
    const auto requester = m_team.bot(row.standingBotId);
    if (!workspace || !owner || owner->archived || !requester || !isSafeWorkspaceRoot(*workspace) ||
        (requester->kind != QStringLiteral("executive") && requester->trustDomain != owner->trustDomain) ||
        !m_workspaces.canAccess(rootId, requester->id, WorkspaceAccess::Write) ||
        !m_broker.refusal(requester->id, QStringLiteral("github.read")).isEmpty())
        return fail("forbidden", QStringLiteral("This companion needs read and write access to the repository and workspace."));
    action.root = workspace->serverPath;
    action.target = QStringLiteral("repo:") + text(action.args, "repo").toLower();
    if (const auto d = decideAction(action, row.id, true); d.decision == QStringLiteral("deny"))
        return fail("policy_denied", d.reason);

    const FileBroker broker(workspace->serverPath, 64 * 1024);
    QJsonArray manifest, files;
    const auto history = m_actions.list(row.id, 100);
    QSet<QString> paths;
    qsizetype total = 0;
    bool review = false;
    for (const auto &value : action.args.value(QStringLiteral("write_ids")).toArray()) {
        const auto receipt = m_actions.get(value.toString());
        if (!receipt || receipt->sessionId != row.id || receipt->taskId != action.task ||
            receipt->operation != QStringLiteral("workspace.write") || receipt->status != QStringLiteral("completed") ||
            text(receipt->result, "root_id") != rootId || !receipt->result.value(QStringLiteral("executable")).isBool() ||
            !receipt->result.value(QStringLiteral("base_revision")).isString())
            return fail("bad_receipt", QStringLiteral("Select completed file writes from this task and workspace."));
        const QString path = text(receipt->result, "path");
        if (!FileBroker::validPath(path) || workspaceSyncExcluded(path) || paths.contains(path))
            return fail("bad_path", QStringLiteral("Select one current write per permitted file."));
        paths.insert(path);
        auto read = action;
        read.tool = QStringLiteral("workspace.read");
        read.target = QStringLiteral("workspace:") + rootId;
        read.path = path;
        read.args = {{QStringLiteral("path"), path}, {QStringLiteral("root_id"), rootId}};
        read.dataDomain = m_domains.domainOf(QStringLiteral("agent"), owner->id);
        if (read.dataDomain.isEmpty())
            read.dataDomain = owner->trustDomain;
        auto share = action;
        share.path = path;
        const auto publication = decideAction(share, row.id, true);
        if (decideAction(read, row.id, true).decision != QStringLiteral("allow") || publication.decision == QStringLiteral("deny"))
            return fail("policy_denied", QStringLiteral("A selected file is outside current publication permissions."));
        review |= publication.layer == QStringLiteral("mandatory_ask");
        const auto file = broker.read(path);
        QString revision = text(receipt->result, "revision");
        revision.remove(QLatin1Char('.'));
        const bool executable = receipt->result.value(QStringLiteral("executable")).toBool();
        if (file.status != FileBroker::Status::Ok || file.sha256 != revision || executable != ((file.permissions & 0111) != 0) ||
            (total += file.contents.size()) > 256 * 1024)
            return fail("conflict", QStringLiteral("A file changed after the selected write or exceeds the publication limits."));
        QStringDecoder decoder(QStringDecoder::Utf8);
        const QString content = decoder(file.contents);
        if (decoder.hasError() || content.toUtf8() != file.contents || content.contains(QChar::Null) || MemoryStore::looksLikeCredential(content) ||
            MemoryStore::looksLikeCredential(path))
            return fail("credential_refused", QStringLiteral("A selected file cannot be shared as UTF-8 source code."));
        QString baseRevision = text(receipt->result, "base_revision");
        qint64 before = receipt->createdAt;
        for (const auto &prior : history) {
            if (!baseRevision.isEmpty() && prior.createdAt < before && prior.taskId == action.task &&
                prior.operation == QStringLiteral("workspace.write") && prior.status == QStringLiteral("completed") &&
                text(prior.result, "root_id") == rootId && text(prior.result, "path") == path &&
                text(prior.result, "revision") == baseRevision && prior.result.value(QStringLiteral("base_revision")).isString()) {
                baseRevision = text(prior.result, "base_revision");
                before = prior.createdAt;
            }
        }
        baseRevision.remove(QLatin1Char('.'));
        const QString mode = executable ? QStringLiteral("100755") : QStringLiteral("100644");
        manifest.append(QJsonObject{{QStringLiteral("path"), path}, {QStringLiteral("sha256"), file.sha256},
                                    {QStringLiteral("base_sha256"), baseRevision}, {QStringLiteral("mode"), mode}});
        if (includeContents)
            files.append(QJsonObject{{QStringLiteral("path"), path}, {QStringLiteral("type"), QStringLiteral("blob")},
                                     {QStringLiteral("content"), content}, {QStringLiteral("mode"), mode}});
    }
    action.args.insert(QStringLiteral("files"), manifest);
    action.args.insert(QStringLiteral("workspace_binding"), ActionCanon::hash(QJsonArray{workspace->owner, workspace->serverPath}));
    action.args.insert(QStringLiteral("read_policy_binding"), workspaceRecipeReadPolicyHash());
    return Response::success(0, {{QStringLiteral("files"), files}, {QStringLiteral("review"), review}});
#else
    Q_UNUSED(row)
    Q_UNUSED(action)
    Q_UNUSED(includeContents)
    return fail("unavailable", QStringLiteral("Publishing workspace changes requires the descriptor-based file broker."));
#endif
}

struct ControlServer::GitHubPublication {
    enum class Step { ReadBase, ReadCommit, CheckFiles, CreateTree, CreateCommit, CreateBranch, CreatePull };
    Step step = Step::ReadBase;
    QString repo, endpoint, branch, base, title, baseSha, treeSha, commitSha;
    QJsonArray files, manifest;
    qsizetype checkedFiles = 0;
    std::function<bool()> authorized;
    std::function<void(const Response &)> complete;
};

Response ControlServer::publishGitHubChanges(const ActionRow &action, const CanonicalAction &canonical, const QJsonArray &files,
                                             const std::function<void(const Response &)> &complete)
{
    if (!complete || files.isEmpty())
        return Response::failure(0, QStringLiteral("unavailable"), QStringLiteral("The publication payload is unavailable."));
    auto run = std::make_shared<GitHubPublication>();
    run->repo = canonical.target.mid(5);
    run->endpoint = qEnvironmentVariable("JARVIS_GITHUB_API", QStringLiteral("https://api.github.com")) +
        QStringLiteral("/repos/") + run->repo;
    run->branch = QStringLiteral("cindro/action-") + action.id.mid(4);
    run->base = text(canonical.args, "base");
    run->title = text(canonical.args, "title");
    run->files = files;
    run->manifest = canonical.args.value(QStringLiteral("files")).toArray();
    run->complete = complete;
    const qint64 scopeExpiry = action.details.value(QStringLiteral("task_scope")).toObject().value(QStringLiteral("expires_at")).toInteger();
    run->authorized = [this, action, canonical, scopeExpiry] {
        const auto now = QDateTime::currentMSecsSinceEpoch();
        if (m_emergency.isEngaged() || m_userStopped.contains(action.sessionId) || m_policy.rev() != action.policyRev ||
            now >= action.expiresAt || (scopeExpiry > 0 && now >= scopeExpiry) ||
            m_store.standingSession(action.botId) != action.sessionId ||
            text(canonical.args, "read_policy_binding") != workspaceRecipeReadPolicyHash())
            return false;
        const auto principal = m_team.bot(action.botId);
        const auto workspace = m_workspaces.root(text(canonical.args, "root_id"));
        const auto owner = workspace ? m_team.bot(workspace->owner) : std::nullopt;
        const auto connection = m_broker.connection(QStringLiteral("github"));
        if (!principal || principal->archived || !owner || owner->archived || !connection ||
            (principal->kind != QStringLiteral("executive") && principal->trustDomain != owner->trustDomain) ||
            text(canonical.args, "workspace_binding") != ActionCanon::hash(QJsonArray{workspace->owner, workspace->serverPath}) ||
            !m_workspaces.canAccess(workspace->id, action.botId, WorkspaceAccess::Write) ||
            connection->account != text(canonical.args, "account") ||
            connection->created != canonical.args.value(QStringLiteral("connection_since")).toInteger() ||
            !m_broker.refusal(action.botId, QStringLiteral("github.read")).isEmpty() ||
            !m_broker.refusal(action.botId, QStringLiteral("github.write")).isEmpty())
            return false;
        const auto d = decideAction(canonical, action.sessionId, true);
        return d.decision == QStringLiteral("allow") || (d.decision != QStringLiteral("deny") && !action.approvalId.isEmpty());
    };
    advanceGitHubPublication(run);
    return Response::deferredReply(0);
}

void ControlServer::advanceGitHubPublication(const std::shared_ptr<GitHubPublication> &run)
{
    using Step = GitHubPublication::Step;
    QString path, verb = QStringLiteral("GET");
    QJsonObject body;
    switch (run->step) {
    case Step::ReadBase: path = QStringLiteral("/git/ref/heads/") + run->base; break;
    case Step::ReadCommit: path = QStringLiteral("/git/commits/") + run->baseSha; break;
    case Step::CheckFiles:
        path = QStringLiteral("/contents/") + QString::fromLatin1(QUrl::toPercentEncoding(
            text(run->manifest.at(run->checkedFiles).toObject(), "path"), "/")) + QStringLiteral("?ref=") + run->baseSha;
        break;
    case Step::CreateTree:
        path = QStringLiteral("/git/trees");
        body = {{QStringLiteral("base_tree"), run->treeSha}, {QStringLiteral("tree"), run->files}};
        break;
    case Step::CreateCommit:
        path = QStringLiteral("/git/commits");
        body = {{QStringLiteral("tree"), run->treeSha}, {QStringLiteral("message"), run->title},
                {QStringLiteral("parents"), QJsonArray{run->baseSha}}};
        break;
    case Step::CreateBranch:
        path = QStringLiteral("/git/refs");
        body = {{QStringLiteral("ref"), QStringLiteral("refs/heads/") + run->branch}, {QStringLiteral("sha"), run->commitSha}};
        break;
    case Step::CreatePull:
        path = QStringLiteral("/pulls");
        body = {{QStringLiteral("head"), run->branch}, {QStringLiteral("base"), run->base},
                {QStringLiteral("title"), run->title}, {QStringLiteral("draft"), true}};
        break;
    }
    if (!body.isEmpty())
        verb = QStringLiteral("POST");
    brokerHttp(QStringLiteral("github"), verb, QUrl(run->endpoint + path),
        body.isEmpty() ? QByteArray{} : QJsonDocument(body).toJson(QJsonDocument::Compact),
        [this, run](int status, const QByteArray &bytes, const QString &error) {
            const auto problem = [run](bool uncertain) {
                run->complete(Response::failure(0, uncertain ? QStringLiteral("uncertain") : QStringLiteral("connector_failed"),
                    uncertain ? QStringLiteral("Check GitHub for a draft pull request or branch %1 before retrying.").arg(run->branch)
                              : QStringLiteral("GitHub could not confirm this publication step.")));
            };
            const auto result = QJsonDocument::fromJson(bytes).object();
            if (run->step == Step::CheckFiles) {
                if (!error.isEmpty() && status != 404)
                    return problem(false);
                const QString expected = text(run->manifest.at(run->checkedFiles).toObject(), "base_sha256");
                bool matches = status == 404 && expected.isEmpty();
                if (error.isEmpty() && !expected.isEmpty() && text(result, "type") == QStringLiteral("file") &&
                    text(result, "encoding") == QStringLiteral("base64")) {
                    QByteArray encoded = text(result, "content").toLatin1();
                    if (encoded.size() <= 100 * 1024) {
                        encoded.replace("\n", "");
                        encoded.replace("\r", "");
                        const auto decoded = QByteArray::fromBase64Encoding(encoded, QByteArray::AbortOnBase64DecodingErrors);
                        matches = decoded && QCryptographicHash::hash(decoded.decoded, QCryptographicHash::Sha256).toHex() == expected.toLatin1();
                    }
                }
                if (!matches)
                    return run->complete(Response::failure(0, QStringLiteral("branch_changed"),
                        QStringLiteral("The target branch has a different version of a selected file. Update the workspace and try again.")));
                if (++run->checkedFiles == run->manifest.size())
                    run->step = Step::CreateTree;
                return advanceGitHubPublication(run);
            }
            if (!error.isEmpty())
                return problem(run->step == Step::CreatePull ||
                    (run->step == Step::CreateBranch && (status == 0 || status >= 500 || status == 422)));
            switch (run->step) {
            case Step::ReadBase:
                run->baseSha = text(result.value(QStringLiteral("object")).toObject(), "sha");
                if (text(result, "ref") != QStringLiteral("refs/heads/") + run->base || !commitSha(run->baseSha))
                    return problem(false);
                run->step = Step::ReadCommit;
                break;
            case Step::ReadCommit:
                run->treeSha = text(result.value(QStringLiteral("tree")).toObject(), "sha");
                if (text(result, "sha") != run->baseSha || !commitSha(run->treeSha))
                    return problem(false);
                run->step = Step::CheckFiles;
                break;
            case Step::CheckFiles: break;
            case Step::CreateTree:
                run->treeSha = text(result, "sha");
                if (!commitSha(run->treeSha))
                    return problem(false);
                run->step = Step::CreateCommit;
                break;
            case Step::CreateCommit:
                run->commitSha = text(result, "sha");
                if (!commitSha(run->commitSha))
                    return problem(false);
                run->step = Step::CreateBranch;
                break;
            case Step::CreateBranch:
                if (text(result, "ref") != QStringLiteral("refs/heads/") + run->branch ||
                    text(result.value(QStringLiteral("object")).toObject(), "sha") != run->commitSha)
                    return problem(true);
                run->step = Step::CreatePull;
                break;
            case Step::CreatePull: {
                const auto head = result.value(QStringLiteral("head")).toObject();
                const auto number = result.value(QStringLiteral("number")).toInteger();
                if (!result.value(QStringLiteral("draft")).toBool() || number <= 0 || text(head, "ref") != run->branch ||
                    text(head, "sha") != run->commitSha || text(result.value(QStringLiteral("base")).toObject(), "ref") != run->base)
                    return problem(true);
                const QString url = QStringLiteral("https://github.com/%1/pull/%2").arg(run->repo).arg(number);
                return run->complete(Response::success(0, {{QStringLiteral("url"), url}, {QStringLiteral("number"), number},
                    {QStringLiteral("branch"), run->branch}, {QStringLiteral("commit"), run->commitSha}, {QStringLiteral("draft"), true}}));
            }
            }
            advanceGitHubPublication(run);
        }, run->authorized);
}

} // namespace jarvis
