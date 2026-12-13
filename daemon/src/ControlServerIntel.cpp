// E14 — model profiles, the capability catalog, the usage ledger, the
// admission controller (queue + scheduler), provider auth health.
// See core/include/jarvis/Intelligence.h and docs/USAGE_PROVIDERS.md.

#include "ControlServer.h"

#include "jarvis/ApiBrain.h"
#include "jarvis/Brain.h"
#include "jarvis/ClaudeBrain.h"
#include "jarvis/CliResolve.h"
#include "jarvis/Config.h"
#include "jarvis/ControlTokens.h"
#include "jarvis/PolicyEngine.h"
#include "jarvis/Redactor.h"
#include "jarvis/DataPaths.h"
#include "jarvis/ServerClaudePolicy.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QPointer>
#include <QProcess>
#include <QSaveFile>
#include <QStandardPaths>
#include <QTemporaryDir>
#include <QTimer>
#include <QRegularExpression>
#include <QUuid>
#include <memory>
#include <utility>

namespace jarvis {

namespace {
bool isHuman(const QString &a) { return a == QStringLiteral("admin") || a.startsWith(QStringLiteral("device:")); }
QString str(const QJsonObject &o, const char *k) { return o.value(QString::fromLatin1(k)).toString(); }

QJsonObject defaultCapacity()
{
    // Claude-subscription concurrency is capped (one Pro/Max login); one slot
    // per provider is always kept for the user's interactive work.
    return QJsonObject{{QStringLiteral("provider_caps"), QJsonObject{{QStringLiteral("server_claude"), 2},
                                                                    {QStringLiteral("claude"), 2},
                                                                    {QStringLiteral("codex"), 3},
                                                                    {QStringLiteral("chatgpt"), 3}}},
                       {QStringLiteral("reserved_interactive"), 1},
                       {QStringLiteral("agent_budgets"), QJsonObject()}};
}
} // namespace

bool ControlServer::isIntelMethod(const QString &m)
{
    return m.startsWith(QStringLiteral("profile.")) || m.startsWith(QStringLiteral("usage."))
           || m.startsWith(QStringLiteral("capacity.")) || m.startsWith(QStringLiteral("admission."))
           || m == QStringLiteral("models.overview") || m == QStringLiteral("models.capabilities") || m == QStringLiteral("auth.health")
           || m.startsWith(QStringLiteral("auth.chatgpt.")) || m.startsWith(QStringLiteral("auth.claude."));
}

// ---- In-app Claude Code sign-in on cindro-core ------------------------------------
// The server's Claude login is `claude setup-token` run through the guard. It is
// interactive and jarvisd has no TTY, so the guard drives it on a PTY
// (--login-session); we surface the sign-in URL, forward the code the user
// pastes, and hand the printed token straight back to the guard (--store-token)
// which validates and stores it 0600. Nothing here persists the token.
namespace {
QString stripTerminal(QString text)
{
    static const QRegularExpression osc(QStringLiteral("\\x1b\\][^\\x07\\x1b]*(\\x07|\\x1b\\\\)"));
    static const QRegularExpression csi(QStringLiteral("\\x1b\\[[0-9;?]*[ -/]*[@-~]"));
    static const QRegularExpression other(QStringLiteral("\\x1b[@-Z\\\\-_]"));
    text.remove(osc);
    text.remove(csi);
    text.remove(other);
    return text;
}
}

QJsonObject ControlServer::claudeLoginState() const
{
    return {{QStringLiteral("login_id"), m_claudeLoginId},
            {QStringLiteral("running"), m_claudeLogin != nullptr},
            {QStringLiteral("url"), m_claudeLoginUrl},
            {QStringLiteral("awaiting_code"), m_claudeLogin != nullptr && !m_claudeLoginUrl.isEmpty()}};
}

void ControlServer::finishClaudeLogin(bool ok, const QString &detail)
{
    QJsonObject event = claudeLoginState();
    event.insert(QStringLiteral("running"), false);
    event.insert(QStringLiteral("done"), true);
    event.insert(QStringLiteral("success"), ok);
    event.insert(QStringLiteral("detail"), detail);
    m_audit.record(QStringLiteral("auth.claude.login"), ok, QStringLiteral("medium"), detail);
    broadcastAdminEvent(QStringLiteral("auth.claude.login"), event);
    if (ok)
        notifyUser(QStringLiteral("exec"), QStringLiteral("event"), QStringLiteral("normal"), QStringLiteral("Claude Code connected"),
                   QStringLiteral("Claude-subscription bots can run on this Core now."), QJsonObject(),
                   QStringLiteral("claude-login:%1").arg(m_claudeLoginId));
    m_claudeLoginUrl.clear();
    m_claudeLoginOutput.clear();
}

Response ControlServer::handleClaudeAuth(const Request &req, bool human)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    auto fail = [&](const QString &c, const QString &w) { return Response::failure(req.id, c, w); };
    if (!human)
        return fail(QStringLiteral("forbidden"), QStringLiteral("only the user signs in"));
    if (m == QStringLiteral("auth.claude.status"))
        return Response::success(req.id, claudeLoginState());
    if (!m_config.isServer())
        return fail(QStringLiteral("unsupported"), QStringLiteral("In-app Claude sign-in runs on a Cindro Core server. On this computer, sign in with `claude` in a terminal."));
    const auto launch = resolveServerClaudeLaunch(m_config, QStringLiteral("claude"));
    if (!launch.allowed)
        return fail(QStringLiteral("unavailable"), launch.reason);
    if (m == QStringLiteral("auth.claude.cancel")) {
        if (m_claudeLogin) {
            m_claudeLogin->kill();
        }
        return Response::success(req.id, claudeLoginState());
    }
    if (m == QStringLiteral("auth.claude.code")) {
        const QString code = p.value(QStringLiteral("code")).toString().trimmed();
        static const QRegularExpression shape(QStringLiteral("\\A[A-Za-z0-9_#\\-]{8,512}\\z"));
        if (!m_claudeLogin || p.value(QStringLiteral("login_id")).toString() != m_claudeLoginId)
            return fail(QStringLiteral("no_login"), QStringLiteral("Start Claude sign-in again."));
        if (!shape.match(code).hasMatch())
            return fail(QStringLiteral("bad_code"), QStringLiteral("Paste the code shown after you authorize in the browser."));
        // Claude Code's prompt reads one burst as a paste: "code\r" in a single
        // write lands in the field but never submits (verified on a real Core).
        // Type the code, then press Enter separately.
        m_claudeLogin->write(code.toUtf8());
        QPointer<QProcess> login = m_claudeLogin;
        QTimer::singleShot(400, this, [login] { if (login) login->write("\r"); });
        return Response::success(req.id, claudeLoginState());
    }
    if (m != QStringLiteral("auth.claude.login"))
        return fail(QStringLiteral("unknown_method"), m);
    if (m_claudeLogin)
        return Response::success(req.id, claudeLoginState());
    m_claudeLoginId = QUuid::createUuid().toString(QUuid::WithoutBraces).left(12);
    m_claudeLoginOutput.clear();
    m_claudeLoginUrl.clear();
    m_claudeLoginStored = false;
    auto *proc = new QProcess(this);
    m_claudeLogin = proc;
    proc->setProcessChannelMode(QProcess::MergedChannels);
    // A neutral working directory the service account owns (never a home dir).
    proc->setWorkingDirectory(QDir::tempPath());
    auto *timer = new QTimer(proc);
    timer->setSingleShot(true);
    connect(timer, &QTimer::timeout, proc, [proc] { proc->kill(); });
    connect(proc, &QProcess::readyRead, this, [this, proc] {
        if (proc != m_claudeLogin)
            return;
        m_claudeLoginOutput += QString::fromUtf8(proc->readAll());
        if (m_claudeLoginOutput.size() > 256 * 1024)
            m_claudeLoginOutput = m_claudeLoginOutput.right(128 * 1024);
        const QString clean = stripTerminal(m_claudeLoginOutput);
        static const QRegularExpression url(QStringLiteral("https://(?:claude\\.ai|claude\\.com|console\\.anthropic\\.com|platform\\.claude\\.com)/[^\\s\"'<>]*oauth[^\\s\"'<>]*"));
        static const QRegularExpression token(QStringLiteral("sk-ant-oat[0-9]{2}-[A-Za-z0-9_\\-]{20,}"));
        if (m_claudeLoginUrl.isEmpty()) {
            const auto match = url.match(clean);
            if (match.hasMatch()) {
                m_claudeLoginUrl = match.captured(0);
                broadcastAdminEvent(QStringLiteral("auth.claude.login"), claudeLoginState());
            }
        }
        const auto tok = token.match(clean);
        if (tok.hasMatch() && !m_claudeLoginStored) {
            m_claudeLoginStored = true;
            const QString value = tok.captured(0);
            Redactor::registerSecret(value);
            const auto launch = resolveServerClaudeLaunch(m_config, QStringLiteral("claude"));
            QProcess store;
            store.setWorkingDirectory(QDir::tempPath());
            store.start(launch.program, {QStringLiteral("--store-token")});
            store.waitForStarted(10000);
            store.write(value.toUtf8() + "\n");
            store.closeWriteChannel();
            const bool stored = store.waitForFinished(30000) && store.exitStatus() == QProcess::NormalExit && store.exitCode() == 0;
            m_claudeLoginOutput.replace(value, QStringLiteral("[stored]"));
            finishClaudeLogin(stored, stored ? QStringLiteral("signed in (setup token)")
                                             : QStringLiteral("Claude printed a token but the guard refused to store it: ") +
                                                   QString::fromUtf8(store.readAll()).trimmed().left(300));
            proc->kill();
        }
    });
    connect(proc, qOverload<int, QProcess::ExitStatus>(&QProcess::finished), this, [this, proc](int code, QProcess::ExitStatus) {
        if (proc == m_claudeLogin) {
            m_claudeLogin = nullptr;
            if (!m_claudeLoginStored) {
                QString tail = stripTerminal(m_claudeLoginOutput).simplified().right(300);
                finishClaudeLogin(false, code == 0 ? QStringLiteral("Claude sign-in ended without a token.")
                                                   : QStringLiteral("Claude sign-in stopped: ") + tail);
            }
        }
        proc->deleteLater();
    });
    proc->start(launch.program, {QStringLiteral("--login-session")});
    timer->start(15 * 60 * 1000);
    return Response::success(req.id, claudeLoginState());
}

// ---- E14.14: Sign in with ChatGPT, inside Cindro --------------------------------
// One account-only `codex app-server` (no thread) answers account/read,
// account/login/start (browser or device code), account/logout and
// account/rateLimits/read. It writes the user's own ~/.codex/auth.json, which
// every ChatGPT-profile session's isolated CODEX_HOME links to. Personal,
// self-hosted use only (see DECISIONS: OpenAI says app-server auth was never
// permitted for commercial or hosted services).
CodexAppServerBrain *ControlServer::chatgptAccount()
{
    if (m_chatgptAccount)
        return m_chatgptAccount;
    CodexAppServerBrain::Options o;
    o.program = QStringLiteral("codex"); // same binary CodexBrain runs (PATH)
    o.cwd = dataDir();
    m_chatgptAccount = new CodexAppServerBrain(o, this);
    m_chatgptAccount->setAccountOnly(true);
    connect(m_chatgptAccount, &CodexAppServerBrain::accountResult, this,
            [this](const QString &method, const QJsonObject &result, const QString &error) {
                if (method == QStringLiteral("model/list")) {
                    receiveCodexModelCatalog(result, error);
                    return;
                }
                auto &q = m_chatgptPending[method];
                if (method == QStringLiteral("account/login/start")) {
                    finishChatgptLoginStart(result, error);
                    return;
                }
                if (q.isEmpty())
                    return;
                const ReplyCtx rc = q.takeFirst();
                QJsonObject out = result;
                if (method == QStringLiteral("account/read")) {
                    const QJsonObject acc = result.value(QStringLiteral("account")).toObject();
                    out = QJsonObject{{QStringLiteral("signed_in"), error.isEmpty() && acc.value(QStringLiteral("type")).toString() == QStringLiteral("chatgpt")},
                                      {QStringLiteral("type"), acc.value(QStringLiteral("type"))},
                                      {QStringLiteral("email"), acc.value(QStringLiteral("email"))},
                                      {QStringLiteral("plan"), acc.value(QStringLiteral("planType"))}};
                }
                if (method == QStringLiteral("account/logout") && error.isEmpty())
                    broadcastAdminEvent(QStringLiteral("auth.chatgpt.login"), QJsonObject());
                completeDeferred(rc, error.isEmpty() ? Response::success(rc.req.id, out)
                                                     : Response::failure(rc.req.id, QStringLiteral("chatgpt"), error));
            });
    connect(m_chatgptAccount, &CodexAppServerBrain::accountNotice, this,
            [this](const QString &method, const QJsonObject &params) {
                if (method == QStringLiteral("account/login/completed")) {
                    const bool okLogin = params.value(QStringLiteral("success")).toBool();
                    const QString loginId = str(params, "loginId");
                    if (loginId == str(m_chatgptLogin, "loginId"))
                        m_chatgptLogin = QJsonObject();
                    // A code Cindro replaced with a newer one ends quietly:
                    // clients holding the new code ignore it (by loginId).
                    const bool replaced = m_chatgptReplaced.remove(loginId);
                    const QString raw = str(params, "error");
                    QJsonObject out = params;
                    if (!okLogin) {
                        out.insert(QStringLiteral("error"), plainChatgptLoginError(raw));
                        out.insert(QStringLiteral("detail"), raw);
                    }
                    broadcastAdminEvent(QStringLiteral("auth.chatgpt.login"), out);
                    m_audit.record(QStringLiteral("auth.chatgpt.login"), okLogin, QStringLiteral("medium"),
                                   okLogin ? QStringLiteral("signed in with ChatGPT") : raw);
                    if (!replaced)
                        notifyUser(QStringLiteral("exec"), QStringLiteral("event"), QStringLiteral("normal"),
                                   okLogin ? QStringLiteral("ChatGPT connected") : QStringLiteral("ChatGPT sign-in failed"),
                                   okLogin ? QStringLiteral("ChatGPT-plan bots can run now.") : str(out, "error"),
                                   QJsonObject(), QStringLiteral("chatgpt-login:%1").arg(loginId));
                } else if (method == QStringLiteral("account/rateLimits/updated")) {
                    broadcastAdminEvent(QStringLiteral("usage.chatgpt.limits"), params);
                }
            });
    connect(m_chatgptAccount, &CodexAppServerBrain::appServerStopped, this, [this](const QString &) {
        // Codex polled for the live code; nothing does now. Tell every client
        // to drop it so nobody types a code that can never sign them in.
        endChatgptLogin(str(m_chatgptLogin, "loginId"), plainChatgptLoginError(QStringLiteral("Login was not completed")));
    });
    connect(m_chatgptAccount, &QObject::destroyed, this, [this] { m_chatgptAccount = nullptr; });
    return m_chatgptAccount;
}

namespace {
qint64 envMs(const char *name, qint64 fallback)
{
    // Test hooks only (scripts/chatgpt_device_code_smoke.py).
    bool ok = false;
    const qint64 v = qEnvironmentVariable(name).toLongLong(&ok);
    return ok && v > 0 ? v : fallback;
}
}

// What the user reads when a ChatGPT sign-in ends or never starts: plain words
// naming the button that fixes it, never Codex's internal strings.
QString ControlServer::plainChatgptLoginError(const QString &raw)
{
    const QString lower = raw.toLower();
    if (lower.contains(QStringLiteral("timed out")) || lower.contains(QStringLiteral("expired")))
        return QStringLiteral("That code expired. Press Get a new code.");
    if (lower.contains(QStringLiteral("not enabled")))
        return QStringLiteral("Code sign-in is turned off for this ChatGPT account. Turn on device code sign-in in "
                              "ChatGPT Settings, Security, then press Get a new code.");
    if (lower.contains(QStringLiteral("failed to request device code")) || lower.contains(QStringLiteral("error sending request")))
        return QStringLiteral("ChatGPT did not answer. Check the internet connection and try again.");
    if (lower.contains(QStringLiteral("not completed")) || lower.contains(QStringLiteral("exited")))
        return QStringLiteral("Sign-in stopped. Press Get a new code.");
    return QStringLiteral("Sign-in did not finish. Press Get a new code.");
}

bool ControlServer::chatgptLoginLive() const
{
    // Hand a code out only while Codex has minutes left to poll for it: the
    // user still has to open the page, sign in to ChatGPT and type the code.
    return !str(m_chatgptLogin, "userCode").isEmpty() && QDateTime::currentMSecsSinceEpoch() < m_chatgptLoginReuseUntil;
}

void ControlServer::startChatgptLogin(const QString &type)
{
    m_chatgptLoginStarting = type;
    if (!m_chatgptStartTimer) {
        m_chatgptStartTimer = new QTimer(this);
        m_chatgptStartTimer->setSingleShot(true);
        connect(m_chatgptStartTimer, &QTimer::timeout, this, [this] {
            // Codex's request for a code hangs (blackholed network, a proxy that
            // never answers). Fail everyone waiting and restart the account
            // app-server so the hung request cannot answer late.
            const QString why = QStringLiteral("ChatGPT did not answer. Check the internet connection and try again.");
            m_chatgptLoginStarting.clear();
            for (const ReplyCtx &rc : std::exchange(m_chatgptPending[QStringLiteral("account/login/start")], {}))
                completeDeferred(rc, Response::failure(rc.req.id, QStringLiteral("chatgpt"), why));
            m_audit.record(QStringLiteral("auth.chatgpt.login"), false, QStringLiteral("medium"),
                           QStringLiteral("account/login/start timed out"));
            if (m_chatgptAccount)
                m_chatgptAccount->stopAppServer();
        });
    }
    m_chatgptStartTimer->start(int(envMs("CINDRO_CHATGPT_START_TIMEOUT_MS", 30 * 1000)));
}

void ControlServer::finishChatgptLoginStart(const QJsonObject &result, const QString &error)
{
    // One start is in flight at a time: everyone who asked meanwhile gets the
    // same code.
    if (m_chatgptStartTimer)
        m_chatgptStartTimer->stop();
    const QList<ReplyCtx> waiters = std::exchange(m_chatgptPending[QStringLiteral("account/login/start")], {});
    m_chatgptLoginStarting.clear();
    QJsonObject out = result;
    if (error.isEmpty() && str(result, "type") == QStringLiteral("chatgptDeviceCode")
        && !str(result, "loginId").isEmpty() && !str(result, "userCode").isEmpty()) {
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        // Codex polls for the code for 15 minutes (device_code_auth.rs); the
        // daemon hands it out for the first 12.
        out.insert(QStringLiteral("expiresAt"), now + 15 * 60 * 1000);
        const QString previous = str(m_chatgptLogin, "loginId");
        if (!previous.isEmpty() && previous != str(out, "loginId"))
            m_chatgptReplaced.insert(previous); // Codex dropped it for this one
        m_chatgptLogin = out;
        m_chatgptLoginReuseUntil = now + envMs("CINDRO_CHATGPT_CODE_REUSE_MS", 12 * 60 * 1000);
        // Every client shows this code: the other page, the phone.
        broadcastAdminEvent(QStringLiteral("auth.chatgpt.login"), out);
    }
    const QString why = error.isEmpty() ? QString() : plainChatgptLoginError(error);
    for (const ReplyCtx &rc : waiters)
        completeDeferred(rc, error.isEmpty() ? Response::success(rc.req.id, out)
                                             : Response::failure(rc.req.id, QStringLiteral("chatgpt"), why));
}

void ControlServer::endChatgptLogin(const QString &loginId, const QString &error)
{
    if (loginId.isEmpty() || loginId != str(m_chatgptLogin, "loginId"))
        return;
    m_chatgptLogin = QJsonObject();
    broadcastAdminEvent(QStringLiteral("auth.chatgpt.login"),
                        QJsonObject{{QStringLiteral("loginId"), loginId}, {QStringLiteral("success"), false},
                                    {QStringLiteral("error"), error}});
    m_audit.record(QStringLiteral("auth.chatgpt.login"), false, QStringLiteral("medium"), error);
}

void ControlServer::initIntel()
{
    m_modelProfiles.setPath(Config::configDir() + QStringLiteral("/profiles.json"));
    if (!m_usage.open(dataDir() + QStringLiteral("/usage.db")))
        qWarning("jarvisd: usage ledger unavailable");
    QFile cf(Config::configDir() + QStringLiteral("/capacity.json"));
    m_capacity = cf.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(cf.readAll()).object() : QJsonObject();
    if (m_capacity.isEmpty())
        m_capacity = defaultCapacity();
    QFile kf(Config::configDir() + QStringLiteral("/model_caps.json"));
    if (kf.open(QIODevice::ReadOnly))
        for (const QJsonValue &v : QJsonDocument::fromJson(kf.readAll()).array()) {
            const QJsonObject o = v.toObject();
            ModelCapability c;
            c.id = str(o, "id");
            c.provider = str(o, "provider");
            for (const QJsonValue &e : o.value(QStringLiteral("efforts")).toArray())
                c.efforts << e.toString();
            c.vision = o.value(QStringLiteral("vision")).toBool();
            c.tools = o.value(QStringLiteral("tools")).toBool(true);
            c.source = str(o, "source");
            c.fetchedAt = qint64(o.value(QStringLiteral("fetched_at")).toDouble());
            c.status = str(o, "status");
            c.note = str(o, "note");
            m_caps.upsert(c);
        }
    seedCapabilities();
    refreshAuthHealth();
    auto *t = new QTimer(this);
    t->setInterval(5 * 60 * 1000);
    connect(t, &QTimer::timeout, this, [this] { refreshAuthHealth(); });
    t->start();
}

void ControlServer::saveCapabilities()
{
    QSaveFile f(Config::configDir() + QStringLiteral("/model_caps.json"));
    if (f.open(QIODevice::WriteOnly)) {
        f.write(QJsonDocument(m_caps.toJson()).toJson(QJsonDocument::Compact));
        f.commit();
    }
}

void ControlServer::seedCapabilities()
{
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const QStringList codexEff = ProfileStore::efforts(QStringLiteral("codex"));
    const QStringList claudeEff = ProfileStore::efforts(QStringLiteral("claude"));
    for (const QJsonValue &v : mergedModelsForBrain(QStringLiteral("codex"))) {
        const QString id = v.isObject() ? v.toObject().value(QStringLiteral("id")).toString() : v.toString();
        if (id.isEmpty())
            continue;
        m_caps.upsert(ModelCapability{id, QStringLiteral("codex"), codexEff, true, true, QStringLiteral("bundled"), now});
        m_caps.upsert(ModelCapability{id, QStringLiteral("chatgpt"), codexEff, true, true, QStringLiteral("bundled"), now});
    }
    for (const QJsonValue &v : mergedModelsForBrain(QStringLiteral("api"))) {
        ApiBrain::Options opts;
        opts.model = v.toString();
        const QString provider = QStringLiteral("api:") + ApiBrain::resolveProvider(opts);
        if (!ProfileStore::providers().contains(provider))
            continue;
        const bool tools = provider != QStringLiteral("api:gemini");
        m_caps.upsert(ModelCapability{opts.model, provider, ProfileStore::efforts(provider),
                                      false, tools, QStringLiteral("static"), now});
    }
    if (!m_config.isServer())
        for (const QJsonValue &v : mergedModelsForBrain(QStringLiteral("claude")))
            m_caps.upsert(ModelCapability{v.toString(), QStringLiteral("claude"), claudeEff,
                                          true, true, QStringLiteral("bundled"), now});
    // E14.12: on cindro-core the pinned Claude Code 2.1.112 resolves its OWN
    // aliases to the newest models it supports.
    for (const char *alias : {"sonnet", "opus", "haiku"})
        m_caps.upsert(ModelCapability{QString::fromLatin1(alias), QStringLiteral("server_claude"), claudeEff, true, true,
                                      QStringLiteral("pinned-2.1.112"), now, QStringLiteral("verified"),
                                      QStringLiteral("an alias the pinned CLI resolves itself")});
    // Exact model ids too, so a bot can be pinned to one model rather than whatever
    // an alias resolves to. They stay "unverified" until Test connection runs them
    // through the pinned CLI on this server; a failed test hides them again.
    for (const QJsonValue &v : mergedModelsForBrain(QStringLiteral("claude")))
        if (v.toString().startsWith(QStringLiteral("claude-")))
            m_caps.upsert(ModelCapability{v.toString(), QStringLiteral("server_claude"), claudeEff, true, true,
                                          QStringLiteral("pinned-2.1.112"), now, QStringLiteral("unverified"),
                                          QStringLiteral("an exact model; Test connection confirms the pinned CLI can use it")});
    // The laptop's current Claude Code: its catalog is whatever the laptop
    // advertises (devices capability "claude_models"), never the server's
    // credentials (E14.02).
    for (auto it = m_deviceLive.cbegin(); it != m_deviceLive.cend(); ++it)
        for (const QJsonValue &v : it->caps.value(QStringLiteral("claude_models")).toArray())
            if (!v.toString().isEmpty())
                m_caps.upsert(ModelCapability{v.toString(), QStringLiteral("claude"), claudeEff, true, true,
                                              QStringLiteral("laptop"), now});
    for (const QString &connection : ProfileStore::providers()) {
        if (!connection.startsWith(QStringLiteral("api:"))) continue;
        for (const auto &model : m_liveModelCache.value(connection).models)
            m_caps.upsert(ModelCapability{model.toString(), connection, ProfileStore::efforts(connection), false, true,
                QStringLiteral("connection"), m_liveModelCache.value(connection).fetchedAtMs});
    }
}

// The provider a session's turns are billed to.
QString ControlServer::providerOf(const QString &sid)
{
    if (auto it = m_sessionProfile.constFind(sid); it != m_sessionProfile.constEnd())
        return it->provider;
    const auto row = m_store.get(sid);
    if (!row)
        return QString();
    if (row->brain == QStringLiteral("codex"))
        return QStringLiteral("codex");
    if (row->brain == QStringLiteral("claude"))
        return m_config.isServer() ? QStringLiteral("server_claude") : QStringLiteral("claude");
    ApiBrain::Options o;
    o.model = row->model;
    return QStringLiteral("api:") + ApiBrain::resolveProvider(o);
}

std::optional<ModelProfile> ControlServer::profileForNewSession(const QString &agentName, const QString &parentSid,
                                                                const QString &standingBotId)
{
    if (m_nextSessionProfile) {
        auto p = m_nextSessionProfile;
        m_nextSessionProfile.reset();
        return p;
    }
    QString bot;
    QString role;
    if (!parentSid.isEmpty()) {
        const auto pb = botRowOf(parentSid);
        bot = pb ? pb->id : QString();
        role = QStringLiteral("worker.default");
        // a worker runs on worker.default unless its parent bot set its own
        if (auto p = m_modelProfiles.get(QStringLiteral("worker.default")))
            return p;
    } else if (!standingBotId.isEmpty()) {
        bot = standingBotId;
    } else if (!agentName.isEmpty()) {
        if (auto b = m_team.bot(AgentStore::slug(agentName)))
            bot = b->id;
    } else {
        bot = QStringLiteral("exec");
    }
    if (parentSid.isEmpty())
        if (auto row = m_team.bot(bot))
            return standingBotId.isEmpty() ? profileForBot(*row) : talkerProfileFor(*row);
    if (bot == QStringLiteral("exec"))
        role = QStringLiteral("executive");
    return m_modelProfiles.resolve(bot, role);
}

std::optional<ModelProfile> ControlServer::profileForBot(const BotRow &bot) const
{
    return m_modelProfiles.resolve(bot.id, bot.profileRef);
}

QString ControlServer::modelForProfile(const ModelProfile &profile) const
{
    if (!profile.model.isEmpty())
        return profile.model;
    if (profile.provider == QStringLiteral("claude") || profile.provider == QStringLiteral("server_claude"))
        return QStringLiteral("sonnet");
    if (profile.provider.startsWith(QStringLiteral("api:"))) {
        for (const QJsonValue &v : mergedModelsForBrain(QStringLiteral("api"))) {
            ApiBrain::Options opts;
            opts.model = v.toString();
            if (QStringLiteral("api:") + ApiBrain::resolveProvider(opts) == profile.provider)
                return opts.model;
        }
    }
    return m_config.defaultModel.isEmpty()
        ? mergedModelsForBrain(QStringLiteral("codex")).first().toString() : m_config.defaultModel;
}

QJsonObject ControlServer::botModelSettings(const BotRow &bot)
{
    const QString key = QStringLiteral("agent:") + bot.id;
    const auto profile = profileForBot(bot);
    const auto standing = m_store.get(m_store.standingSession(bot.id));
    const auto agent = m_agents.get(bot.slug.isEmpty() ? bot.name : bot.slug);
    const QString legacyBrain = standing ? standing->brain
        : agent && !agent->fm.brain.isEmpty() ? agent->fm.brain : m_config.defaultBrain;
    const QString legacyModel = standing ? standing->model
        : agent && !agent->fm.model.isEmpty() ? agent->fm.model
        : legacyBrain == QStringLiteral("codex") ? m_config.defaultModel : QString();
    ApiBrain::Options opts;
    opts.model = legacyModel;
    const QString legacyProvider = legacyBrain == QStringLiteral("claude") && m_config.isServer()
        ? QStringLiteral("server_claude") : legacyBrain == QStringLiteral("api")
        ? QStringLiteral("api:") + ApiBrain::resolveProvider(opts) : legacyBrain;
    const QString provider = profile ? profile->provider : legacyProvider;
    return QJsonObject{{QStringLiteral("key"), key},
                       {QStringLiteral("provider"), provider},
                       {QStringLiteral("model"), profile ? modelForProfile(*profile) : legacyModel},
                       {QStringLiteral("source"), profile ? profile->roleKey : QStringLiteral("default")},
                       {QStringLiteral("profile"), profile ? profile->toJson() : QJsonObject()},
                       {QStringLiteral("unsupported"), profile ? m_caps.unsupportedReason(*profile) : QString()}};
}

bool ControlServer::syncStandingModel(const QString &sid, QString *error)
{
    if (const Brain *live = m_brains.value(sid); live && live->isBusy())
        return true;
    const auto row = m_store.get(sid);
    if (!row || row->standingBotId.isEmpty())
        return true;
    const auto bot = m_team.bot(row->standingBotId);
    if (!bot)
        return true;

    QJsonObject sessions = m_memSettings.value(QStringLiteral("session_profiles")).toObject();
    const QJsonValue stored = sessions.value(sid);
    const auto previous = m_sessionProfile.contains(sid)
        ? std::optional<ModelProfile>(m_sessionProfile.value(sid)) : ModelProfile::fromJson(stored.toObject());
    const auto next = talkerProfileFor(*bot); // the talker role applies to talker bots
    const auto manual = stored.toObject().value(QStringLiteral("manual"));
    if (manual.isObject() && manual.toObject() == (next ? next->toJson() : QJsonObject()))
        return true;
    if (!next && !previous && !stored.isString() && !manual.isObject())
        return true;
    const auto agent = m_agents.get(bot->slug.isEmpty() ? bot->name : bot->slug);
    const QString brain = next ? next->brainName()
        : agent && !agent->fm.brain.isEmpty() ? agent->fm.brain : m_config.defaultBrain;
    const QString model = next ? modelForProfile(*next)
        : agent && !agent->fm.model.isEmpty() ? agent->fm.model
        : brain == QStringLiteral("codex") && !m_config.defaultModel.isEmpty() ? m_config.defaultModel
        : mergedModelsForBrain(brain).first().toString();
    if (next) {
        const QString why = m_caps.unsupportedReason(*next);
        if (!why.isEmpty()) {
            if (error)
                *error = why;
            return false;
        }
    }
    if (next && previous && row->brain == brain && row->model == model) {
        QJsonObject current = previous->toJson();
        QJsonObject configured = next->toJson();
        current.remove(QStringLiteral("updated"));
        configured.remove(QStringLiteral("updated"));
        if (current == configured)
            return true;
    }
    // Older standing rows can already be on the requested Codex model
    // without a profile snapshot. Adopting that snapshot or changing effort
    // only requires a fresh adapter, and can resume the same on-disk thread.
    const bool sameThread = row->brain == brain && row->model == model &&
        ((next && previous && next->provider == previous->provider) ||
         (next && !previous && (brain == QStringLiteral("codex") || brain == QStringLiteral("claude"))));
    if (sameThread) {
        if (Brain *live = m_brains.take(sid)) {
            live->disconnect(this);
            live->deleteLater();
        }
        m_policyGuided.remove(sid);
        m_coworkGuided.remove(sid);
    } else if (!switchSessionModel(*row, brain, model)) {
        if (error)
            *error = m_store.lastError();
        return false;
    }

    if (next) {
        m_sessionProfile.insert(sid, *next);
        sessions.insert(sid, next->toJson());
    } else {
        m_sessionProfile.remove(sid);
        sessions.remove(sid);
    }
    m_memSettings.insert(QStringLiteral("session_profiles"), sessions);
    saveMemorySettings();
    return true;
}

void ControlServer::noteUsage(const QString &sid, const NormalizedBrainEvent &ev)
{
    if (!m_usage.isOpen() || ev.kind != NormalizedBrainEvent::Kind::Usage)
        return;
    UsageRow r;
    r.provider = providerOf(sid);
    r.session = sid;
    r.agent = botOf(sid);
    if (auto it = m_queueItemBySession.constFind(sid); it != m_queueItemBySession.constEnd())
        r.task = it.value();
    if (auto row = m_store.get(sid))
        r.model = row->model;
    r.host = m_config.isServer() ? QStringLiteral("cindro-core") : QStringLiteral("laptop");
    if (auto it = m_sessionProfile.constFind(sid); it != m_sessionProfile.constEnd())
        r.account = it->authRef;
    const QJsonObject rl = ev.fields.value(QStringLiteral("rate_limit")).toObject();
    if (!rl.isEmpty()) {
        r.source = QStringLiteral("unavailable"); // a limit notice carries no token counts
        r.rateLimitReset = qint64(rl.value(QStringLiteral("resets_at")).toDouble());
        r.rateLimitType = rl.value(QStringLiteral("type")).toString();
        m_usage.add(r);
        return;
    }
    r.inTokens = ev.fields.value(QStringLiteral("input_tokens")).toInteger();
    r.outTokens = ev.fields.value(QStringLiteral("output_tokens")).toInteger();
    if (r.inTokens == 0 && r.outTokens == 0) {
        // Some brains report nothing: estimate from the turn text (~4 chars/token).
        const auto hist = m_store.listEvents(sid, 6);
        qint64 chars = 0;
        for (const auto &e : hist)
            chars += e.ev.fields.value(QStringLiteral("text")).toString().size();
        r.outTokens = chars / 4;
        r.source = chars > 0 ? QStringLiteral("estimated") : QStringLiteral("unavailable");
    }
    r.costEst = UsageLedger::estimateCost(r.provider, r.model, r.inTokens, r.outTokens);
    m_usage.add(r);
}

AdmissionState ControlServer::admissionState()
{
    AdmissionState s;
    const QJsonObject caps = m_capacity.value(QStringLiteral("provider_caps")).toObject();
    for (auto it = caps.begin(); it != caps.end(); ++it)
        s.providerCap.insert(it.key(), it.value().toInt());
    s.reservedInteractive = m_capacity.value(QStringLiteral("reserved_interactive")).toInt(1);
    // E17: a mode that holds background work (sleep, away)
    if (const QJsonObject am = activeModeJson(QDateTime::currentMSecsSinceEpoch());
        am.value(QStringLiteral("hold_background")).toBool())
        s.holdingMode = am.value(QStringLiteral("label")).toString(am.value(QStringLiteral("mode")).toString());
    for (auto it = m_brains.cbegin(); it != m_brains.cend(); ++it) {
        if (!it.value() || !it.value()->isBusy())
            continue;
        ++s.runningByProvider[providerOf(it.key())];
        const QString b = botOf(it.key());
        if (!b.isEmpty())
            ++s.runningByAgent[b];
    }
    for (const ModelProfile &p : m_modelProfiles.all())
        if (p.roleKey.startsWith(QStringLiteral("agent:")) && p.concurrency > 0)
            s.agentCap.insert(p.roleKey.mid(6), p.concurrency);
    const qint64 dayStart = QDateTime::currentDateTime().date().startOfDay().toMSecsSinceEpoch();
    const QJsonObject budgets = m_capacity.value(QStringLiteral("agent_budgets")).toObject();
    for (auto it = budgets.begin(); it != budgets.end(); ++it)
        s.agentBudgetLeft.insert(it.key(), qint64(it.value().toDouble()) - m_usage.tokensSince(QStringLiteral("agent"), it.key(), dayStart));
    const QJsonObject rl = m_usage.isOpen() ? m_usage.rateLimits(QDateTime::currentMSecsSinceEpoch()) : QJsonObject();
    for (auto it = rl.begin(); it != rl.end(); ++it)
        s.providersLimited.insert(it.key());
    for (auto it = m_authHealth.begin(); it != m_authHealth.end(); ++it)
        if (const auto health = it.value().toObject(); !health.value(QStringLiteral("unknown")).toBool()
            && health.value(QStringLiteral("ok")).toBool(true) == false)
            s.providersAuthBad.insert(it.key());
    return s;
}

// Admission for one piece of background work owned by `bot`. On a rate limit
// or expired auth it may switch to an APPROVED fallback profile (never an
// unapproved, paid or weaker one); *fallback is set when it does.
AdmissionDecision ControlServer::admitWork(const QString &cls, const QString &bot, const QString &title,
                                           std::optional<ModelProfile> *fallback)
{
    const auto prof = m_modelProfiles.resolve(bot, bot == QStringLiteral("exec") ? QStringLiteral("executive") : QString());
    AdmissionRequest r;
    r.cls = cls;
    r.agent = bot;
    r.provider = prof ? prof->provider : (m_config.isServer() && m_config.defaultBrain == QStringLiteral("claude")
                                               ? QStringLiteral("server_claude")
                                               : m_config.defaultBrain);
    const AdmissionState st = admissionState();
    AdmissionDecision d = AdmissionController::admit(r, st);
    if (!d.admit && prof && fallback && (d.deferUntilHint == QStringLiteral("rate_limit") || d.deferUntilHint == QStringLiteral("auth"))) {
        for (const QString &fb : prof->fallback) {
            const auto fp = m_modelProfiles.get(fb);
            if (!fp)
                continue;
            AdmissionRequest r2 = r;
            r2.provider = fp->provider;
            const AdmissionDecision d2 = AdmissionController::admit(r2, st);
            if (d2.admit) {
                *fallback = fp;
                AdmissionDecision ok;
                ok.admit = true;
                ok.reason = QStringLiteral("approved fallback %1 (%2) because %3").arg(fb, fp->provider, d.reason);
                return ok;
            }
        }
    }
    if (!d.admit) {
        QJsonObject rec{{QStringLiteral("at"), QDateTime::currentMSecsSinceEpoch()}, {QStringLiteral("class"), cls},
                        {QStringLiteral("bot"), bot}, {QStringLiteral("provider"), r.provider}, {QStringLiteral("title"), title},
                        {QStringLiteral("reason"), d.reason}, {QStringLiteral("wait_for"), d.deferUntilHint}};
        m_deferrals.prepend(rec);
        while (m_deferrals.size() > 50)
            m_deferrals.removeLast();
    }
    return d;
}

void ControlServer::refreshAuthHealth()
{
    // E14.09: is each provider still signed in? Expired auth blocks only the
    // work that needs that provider (AdmissionState.providersAuthBad).
    QJsonObject h;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    {
        const QString codexHome = qEnvironmentVariable("CODEX_HOME", QDir::homePath() + QStringLiteral("/.codex"));
        QFile f(codexHome + QStringLiteral("/auth.json"));
        QJsonObject o;
        if (!QStandardPaths::findExecutable(QStringLiteral("codex")).isEmpty()) {
            if (f.open(QIODevice::ReadOnly)) {
                const QJsonObject a = QJsonDocument::fromJson(f.readAll()).object();
                const bool apiKey = !a.value(QStringLiteral("OPENAI_API_KEY")).toString().isEmpty();
                const bool chatgpt = !a.value(QStringLiteral("tokens")).toObject().value(QStringLiteral("refresh_token")).toString().isEmpty();
                o = QJsonObject{{QStringLiteral("ok"), apiKey || chatgpt},
                                {QStringLiteral("detail"), apiKey ? QStringLiteral("API key") : chatgpt ? QStringLiteral("Signed in with ChatGPT")
                                                                                                    : QStringLiteral("not signed in — run codex login")}};
            } else {
                // A missing file leaves the CLI's credential store unverified.
                // Keep admission available for accounts managed by the runtime.
                const bool envKey = !qEnvironmentVariable("OPENAI_API_KEY").isEmpty();
                o = QJsonObject{{QStringLiteral("ok"), envKey}, {QStringLiteral("unknown"), !envKey},
                                {QStringLiteral("detail"), envKey ? QStringLiteral("API key configured")
                                                                 : QStringLiteral("Check sign-in with codex login status on the inference host")}};
            }
            h.insert(QStringLiteral("codex"), o);
        } else {
            h.insert(QStringLiteral("codex"), QJsonObject{{QStringLiteral("ok"), false},
                                                          {QStringLiteral("detail"), QStringLiteral("Codex CLI is not installed")}});
        }
    }
    if (!m_config.isServer()) {
        const bool available = !QStandardPaths::findExecutable(QStringLiteral("claude")).isEmpty();
        const bool credential = !claudeOauthAccessToken().isEmpty()
                                || !qEnvironmentVariable("CLAUDE_CODE_OAUTH_TOKEN").isEmpty()
                                || !qEnvironmentVariable("ANTHROPIC_API_KEY").isEmpty();
        h.insert(QStringLiteral("claude"), QJsonObject{
            {QStringLiteral("ok"), available && credential},
            {QStringLiteral("unknown"), available && !credential},
            {QStringLiteral("detail"), !available ? QStringLiteral("Claude Code is not installed")
                : credential ? QStringLiteral("Local credentials detected")
                             : QStringLiteral("Sign in locally to use Claude Code")}});
    } else {
        h.insert(QStringLiteral("claude"), QJsonObject{
            {QStringLiteral("ok"), false},
            {QStringLiteral("detail"), QStringLiteral("This server cannot dispatch bot turns to laptop Claude Code")}});
    }
    if (!m_config.isServer()) {
        h.insert(QStringLiteral("server_claude"), QJsonObject{
            {QStringLiteral("ok"), false},
            {QStringLiteral("detail"), QStringLiteral("Requires a cindro-core server")}});
    } else {
        // The server's own setup-token login (the guard keeps it 0600 in its dir).
        QFileInfo fi(qEnvironmentVariable("JARVIS_SERVER_CLAUDE_TOKEN", QStringLiteral("/srv/cindro/state/claude/oauth_token")));
        const qint64 age = fi.exists() ? fi.lastModified().msecsTo(QDateTime::currentDateTime()) : -1;
        // setup-token tokens last about a year: warn a month before.
        const auto launch = resolveServerClaudeLaunch(m_config, QStringLiteral("claude"));
        const bool ok = launch.allowed && fi.isReadable() && fi.size() > 0 && age < 365LL * 86400 * 1000;
        h.insert(QStringLiteral("server_claude"),
                 QJsonObject{{QStringLiteral("ok"), ok},
                             {QStringLiteral("detail"), !launch.allowed ? launch.reason
                                                        : !fi.isReadable() || fi.size() <= 0 ? QStringLiteral("Not signed in: use Sign in to Claude in Models")
                                                        : !ok ? QStringLiteral("the setup token is over a year old — sign in again")
                                                        : age > 335LL * 86400 * 1000 ? QStringLiteral("expires within a month")
                                                                                    : QStringLiteral("signed in (setup token)")},
                             {QStringLiteral("expires_at"), fi.exists() ? fi.lastModified().toMSecsSinceEpoch() + 365LL * 86400 * 1000 : 0}});
    }
    // The laptop's Claude Code, as the laptop reports it.
    for (auto it = m_deviceLive.cbegin(); it != m_deviceLive.cend(); ++it) {
        const QJsonObject ca = it->caps.value(QStringLiteral("claude_auth")).toObject();
        if (m_config.isServer() && !ca.isEmpty()) {
            QJsonObject laptop = h.value(QStringLiteral("claude")).toObject();
            laptop.insert(QStringLiteral("device_detail"), ca.value(QStringLiteral("detail")));
            h.insert(QStringLiteral("claude"), laptop);
        }
    }
    for (const char *p : {"anthropic", "openai", "gemini", "mistral", "xai", "deepseek"}) {
        const QString prov = QString::fromLatin1(p);
        const bool keySet = m_settings.hasApiKey(prov);
        h.insert(QStringLiteral("api:") + prov, QJsonObject{{QStringLiteral("ok"), keySet},
            {QStringLiteral("detail"), keySet ? QStringLiteral("API key configured") : QStringLiteral("Add an API key in Settings")}});
    }
    // test hook: a provider forced bad (smokes only; never set in production)
    for (const QString &p : qEnvironmentVariable("JARVIS_TEST_AUTH_BAD").split(QLatin1Char(','), Qt::SkipEmptyParts))
        h.insert(p, QJsonObject{{QStringLiteral("ok"), false}, {QStringLiteral("detail"), QStringLiteral("sign-in expired")}});
    h.insert(QStringLiteral("_checked_at"), now);
    if (h.value(QStringLiteral("_checked_at")) != m_authHealth.value(QStringLiteral("_checked_at"))) {
        QJsonObject withoutTs = h, oldWithoutTs = m_authHealth;
        withoutTs.remove(QStringLiteral("_checked_at"));
        oldWithoutTs.remove(QStringLiteral("_checked_at"));
        m_authHealth = h;
        if (withoutTs != oldWithoutTs)
            broadcastAdminEvent(QStringLiteral("auth.health"), h);
    }
}

QJsonObject ControlServer::authProblems() const
{
    QSet<QString> selected;
    const QString brain = m_config.defaultBrain;
    if (brain == QStringLiteral("api")) {
        ApiBrain::Options opts;
        opts.model = m_config.defaultModel.isEmpty()
            ? mergedModelsForBrain(QStringLiteral("api")).first().toString() : m_config.defaultModel;
        selected.insert(QStringLiteral("api:") + ApiBrain::resolveProvider(opts));
    } else if (brain == QStringLiteral("claude") && m_config.isServer()) {
        selected.insert(QStringLiteral("server_claude"));
    } else {
        selected.insert(brain);
    }
    for (const ModelProfile &profile : m_modelProfiles.all())
        selected.insert(profile.provider);
    for (const ModelProfile &profile : m_sessionProfile)
        selected.insert(profile.provider);

    QJsonObject problems;
    for (const QString &provider : selected) {
        const QJsonObject health = m_authHealth.value(provider).toObject();
        if (!health.value(QStringLiteral("unknown")).toBool() && !health.value(QStringLiteral("ok")).toBool(true))
            problems.insert(provider, health);
    }
    return problems;
}

void ControlServer::runProfileTest(const QString &provider, const QString &model)
{
    // Use the selected provider's transport and send a small, tool-free turn.
    auto publish = [this, provider, model](bool ok, const QString &detail, bool catalogResult = true) {
        const QString message = Redactor::redact(detail).left(300);
        if (!model.isEmpty() && catalogResult) {
            m_caps.markTested(provider, model, ok, message);
            saveCapabilities();
        }
        broadcastAdminEvent(QStringLiteral("profile.test.result"),
                            QJsonObject{{QStringLiteral("provider"), provider}, {QStringLiteral("model"), model},
                                        {QStringLiteral("ok"), ok}, {QStringLiteral("detail"), message}});
    };
    const QString prompt = QStringLiteral("Reply with exactly: OK");
    Brain *test = nullptr;
    if (provider == QStringLiteral("chatgpt")) {
        auto home = std::make_shared<QTemporaryDir>();
        const QString auth = qEnvironmentVariable("CODEX_HOME", QDir::homePath() + QStringLiteral("/.codex"))
                             + QStringLiteral("/auth.json");
        QFile file(auth);
        if (!file.open(QIODevice::ReadOnly) || !home->isValid()) {
            publish(false, QStringLiteral("Sign in with ChatGPT on this inference host first."), false);
            return;
        }
        const QJsonObject account = QJsonDocument::fromJson(file.readAll()).object();
        if (account.value(QStringLiteral("tokens")).toObject().value(QStringLiteral("refresh_token")).toString().isEmpty()) {
            publish(false, QStringLiteral("ChatGPT sign-in is unavailable for this test."), false);
            return;
        }
        CodexAppServerBrain::Options opts;
        opts.cwd = home->path();
        opts.codexHome = home->path();
        opts.model = model;
        opts.sandbox = QStringLiteral("read-only");
        test = new CodexAppServerBrain(opts, this);
        connect(test, &QObject::destroyed, this, [home] {});
    } else if (provider.startsWith(QStringLiteral("api:"))) {
        ModelProfile profile;
        profile.provider = provider;
        profile.model = model;
        ApiBrain::Options opts;
        opts.provider = provider.mid(4);
        opts.model = modelForProfile(profile);
        opts.apiKey = m_settings.apiKey(opts.provider);
        opts.apiKeyPool = m_settings.apiKeyPool(opts.provider);
        if (opts.apiKey.isEmpty() && opts.provider != QStringLiteral("ollama")) {
            publish(false, QStringLiteral("Add an API key on the inference host first."), false);
            return;
        }
        test = new ApiBrain(opts, this);
    }
    if (test) {
        auto reply = std::make_shared<QString>();
        auto error = std::make_shared<QString>();
        connect(test, &Brain::event, this, [reply, error](const QString &, const NormalizedBrainEvent &event) {
            if (event.kind == NormalizedBrainEvent::Kind::Error)
                *error = event.fields.value(QStringLiteral("message")).toString();
            else if (event.kind == NormalizedBrainEvent::Kind::Message
                     && event.fields.value(QStringLiteral("role")).toString() == QStringLiteral("assistant"))
                *reply += event.fields.value(QStringLiteral("text")).toString();
        });
        connect(test, &Brain::turnFinished, this, [test, publish, reply, error] {
            const bool ok = error->isEmpty() && !reply->trimmed().isEmpty();
            publish(ok, ok ? QStringLiteral("The model replied.") : (error->isEmpty() ? QStringLiteral("No reply received.") : *error), ok);
            test->deleteLater();
        });
        QTimer::singleShot(90000, test, [this, test, publish] {
            test->disconnect(this);
            test->cancel();
            publish(false, QStringLiteral("The connection test timed out."), false);
            test->deleteLater();
        });
        test->send(prompt);
        return;
    }

    QString program = provider == QStringLiteral("codex") ? QStringLiteral("codex") : QStringLiteral("claude");
    QStringList args;
    QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
    ControlTokens::scrubChildEnvironment(env);
    if (provider == QStringLiteral("codex")) {
        args << QStringLiteral("exec") << QStringLiteral("--skip-git-repo-check")
             << QStringLiteral("--ignore-user-config") << QStringLiteral("--sandbox") << QStringLiteral("read-only");
        if (!model.isEmpty())
            args << QStringLiteral("-m") << model;
        args << prompt;
    } else {
        const bool server = provider == QStringLiteral("server_claude");
        if (server != m_config.isServer()) {
            publish(false, QStringLiteral("This provider runs on a different inference host."), false);
            return;
        }
        const ServerClaudeLaunch launch = resolveServerClaudeLaunch(m_config, program);
        if (!launch.allowed) {
            publish(false, launch.reason, false);
            return;
        }
        program = launch.program;
        env.insert(QStringLiteral("CLAUDE_CONFIG_DIR"),
                   launch.configDir.isEmpty() ? m_settings.claudeConfigDir() : launch.configDir);
        args = ClaudeBrain::profileTestArgs(model, prompt);
    }
    auto *proc = new QProcess(this);
    proc->setProcessEnvironment(env);
    auto *timer = new QTimer(proc);
    timer->setSingleShot(true);
    connect(timer, &QTimer::timeout, proc, [proc] { proc->kill(); });
    connect(proc, &QProcess::finished, this, [proc, publish](int code, QProcess::ExitStatus status) {
        const QString out = QString::fromUtf8(proc->readAllStandardOutput() + proc->readAllStandardError()).trimmed();
        const bool ok = status == QProcess::NormalExit && code == 0;
        publish(ok, ok ? QStringLiteral("The model replied.") : out.right(240), ok);
        proc->deleteLater();
    });
    connect(proc, &QProcess::errorOccurred, this, [proc, publish](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart) {
            publish(false, QStringLiteral("Could not start the provider: ") + proc->errorString(), false);
            proc->deleteLater();
        }
    });
    // On Windows an npm install is a `claude.cmd` / `codex.cmd` shim that
    // CreateProcess can't start on its own; real turns go through this too.
    jarvis::resolveCliLaunch(program, args);
    proc->start(program, args);
    proc->closeWriteChannel();
    timer->start(90000);
}

Response ControlServer::dispatchIntel(const Request &req)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    const bool human = isHuman(currentActor());
    auto ok = [&](const QJsonObject &o) { return Response::success(req.id, o); };
    auto fail = [&](const QString &c, const QString &w) { return Response::failure(req.id, c, w); };
    static const QSet<QString> reads = {QStringLiteral("profile.list"), QStringLiteral("profile.get"),
                                        QStringLiteral("usage.summary"), QStringLiteral("usage.by_agent"),
                                        QStringLiteral("usage.by_task"), QStringLiteral("capacity.get"),
                                        QStringLiteral("capacity.reservations.get"), QStringLiteral("admission.queue"),
                                        QStringLiteral("models.capabilities"), QStringLiteral("auth.health")};
    const bool propose = m == QStringLiteral("profile.propose");
    if (!human && !propose && !reads.contains(m))
        return fail(QStringLiteral("forbidden"), QStringLiteral("forbidden: only the user changes model profiles and limits"));

    if (m.startsWith(QStringLiteral("auth.claude.")))
        return handleClaudeAuth(req, human);
    if (m.startsWith(QStringLiteral("auth.chatgpt."))) {
        if (!human)
            return fail(QStringLiteral("forbidden"), QStringLiteral("only the user signs in"));
        if (!m_replyCtx.socket)
            return fail(QStringLiteral("unavailable"), QStringLiteral("needs a live connection"));
        QString method;
        QJsonObject params;
        if (m == QStringLiteral("auth.chatgpt.status")) {
            method = QStringLiteral("account/read");
            params = QJsonObject{{QStringLiteral("refreshToken"), false}};
        } else if (m == QStringLiteral("auth.chatgpt.login")) {
            // device code by default: cindro-core is headless, the code is
            // entered on any device (enable it in ChatGPT security settings).
            method = QStringLiteral("account/login/start");
            const QString type = p.value(QStringLiteral("device")).toBool(true) ? QStringLiteral("chatgptDeviceCode")
                                                                                  : QStringLiteral("chatgpt");
            params = QJsonObject{{QStringLiteral("type"), type}};
            // F1: a new start would make Codex drop the code a client already
            // shows (double click, the other page, the phone). Hand out the
            // live code, or join the start that is already in flight.
            // "Get a new code" sends fresh: true and replaces the live code.
            if (type == QStringLiteral("chatgptDeviceCode") && chatgptLoginLive() && !p.value(QStringLiteral("fresh")).toBool())
                return ok(m_chatgptLogin);
            if (!m_chatgptLoginStarting.isEmpty()) {
                if (m_chatgptLoginStarting != type)
                    return fail(QStringLiteral("busy"), QStringLiteral("A ChatGPT sign-in is already starting."));
                if (m_chatgptPending[method].size() >= 32)
                    return fail(QStringLiteral("busy"), QStringLiteral("A ChatGPT sign-in is already starting."));
                m_chatgptPending[method].append(m_replyCtx);
                return Response::deferredReply(req.id);
            }
            startChatgptLogin(type);
        } else if (m == QStringLiteral("auth.chatgpt.cancel")) {
            method = QStringLiteral("account/login/cancel");
            params = QJsonObject{{QStringLiteral("loginId"), p.value(QStringLiteral("login_id")).toString()}};
            if (str(params, "loginId") == str(m_chatgptLogin, "loginId"))
                m_chatgptLogin = QJsonObject(); // the next sign-in asks for a fresh code
        } else if (m == QStringLiteral("auth.chatgpt.logout")) {
            method = QStringLiteral("account/logout");
            m_chatgptLogin = QJsonObject(); // Codex cancels the active login on logout
        } else if (m == QStringLiteral("auth.chatgpt.limits")) {
            method = QStringLiteral("account/rateLimits/read");
        } else {
            return fail(QStringLiteral("unknown_method"), m);
        }
        m_chatgptPending[method].append(m_replyCtx);
        chatgptAccount()->accountRequest(method, params);
        return Response::deferredReply(req.id);
    }
    if (m == QStringLiteral("models.overview")) {
        if (!human)
            return fail(QStringLiteral("forbidden"), QStringLiteral("only the user can view model settings"));
        const bool refresh = p.value(QStringLiteral("refresh")).toBool();
        auto read = [this](const QString &method, const QJsonObject &params = QJsonObject()) {
            return dispatchIntel(Request{0, method, params}).result;
        };
        QJsonObject result = read(QStringLiteral("profile.list"));
        result.insert(QStringLiteral("models"), read(QStringLiteral("models.capabilities"),
                      QJsonObject{{QStringLiteral("refresh"), refresh}}).value(QStringLiteral("models")));
        if (refresh)
            refreshAuthHealth();
        result.insert(QStringLiteral("auth"), m_authHealth);
        result.insert(QStringLiteral("usage"), read(QStringLiteral("usage.summary")));
        result.insert(QStringLiteral("by_bot"), read(QStringLiteral("usage.by_agent")).value(QStringLiteral("rows")));
        result.insert(QStringLiteral("admission"), read(QStringLiteral("admission.queue")));
        result.insert(QStringLiteral("host"), m_config.isServer() ? QStringLiteral("cindro-core") : QStringLiteral("This computer"));
        result.insert(QStringLiteral("reviewer"), reviewerModels(refresh));
        QJsonArray bots;
        for (const BotRow &bot : m_team.bots(false, false)) {
            QJsonObject row = bot.toJson();
            row.insert(QStringLiteral("face"), botFaceJson(bot));
            row.insert(QStringLiteral("brain_settings"), botModelSettings(bot));
            bots.append(row);
        }
        result.insert(QStringLiteral("bots"), bots);
        return ok(result);
    }
    if (m == QStringLiteral("profile.list")) {
        QJsonArray profs;
        for (const ModelProfile &pr : m_modelProfiles.all()) {
            QJsonObject o = pr.toJson();
            const QString why = m_caps.unsupportedReason(pr);
            if (!why.isEmpty())
                o.insert(QStringLiteral("unsupported"), why);
            profs.append(o);
        }
        QJsonObject eff;
        for (const QString &prov : ProfileStore::providers())
            eff.insert(prov, QJsonArray::fromStringList(ProfileStore::efforts(prov)));
        return ok(QJsonObject{{QStringLiteral("profiles"), profs},
                              {QStringLiteral("roles"), QJsonArray::fromStringList(ProfileStore::roleKeys())},
                              {QStringLiteral("providers"), QJsonArray::fromStringList(ProfileStore::providers())},
                              {QStringLiteral("efforts"), eff}});
    }
    if (m == QStringLiteral("profile.get")) {
        const auto pr = m_modelProfiles.get(str(p, "role_key"));
        if (!pr)
            return fail(QStringLiteral("not_found"), QStringLiteral("no profile for that role"));
        QJsonObject o = pr->toJson();
        o.insert(QStringLiteral("unsupported"), m_caps.unsupportedReason(*pr));
        return ok(o);
    }
    if (m == QStringLiteral("profile.set") || m == QStringLiteral("profile.remove") || propose) {
        const bool remove = m == QStringLiteral("profile.remove");
        const QString removeKey = str(p, "role_key");
        QString err;
        auto pr = remove ? m_modelProfiles.get(removeKey)
                         : ModelProfile::fromJson(p.value(QStringLiteral("profile")).toObject(), &err);
        if (remove && !pr)
            return ok(QJsonObject{{QStringLiteral("ok"), true}});
        if (!pr)
            return fail(QStringLiteral("bad_request"), err);
        const QString caller = str(p, "session_id");
        if (propose) {
            const auto executive = botRowOf(caller);
            const auto target = pr->roleKey.startsWith(QStringLiteral("agent:"))
                ? m_team.bot(pr->roleKey.mid(6)) : std::nullopt;
            if (currentActor() != QStringLiteral("engine") || !executive || executive->kind != QStringLiteral("executive")
                || !target || target->archived || target->kind == QStringLiteral("worker") || pr->roleKey.mid(6) != target->id)
                return fail(QStringLiteral("forbidden"), QStringLiteral("only the executive can propose a model change for a standing bot"));
            // An executive can propose the ordinary model fields. Technical
            // settings and existing approved fallbacks remain user-owned.
            const auto existing = profileForBot(*target);
            pr->ctxBudget = existing ? existing->ctxBudget : 0;
            pr->concurrency = existing ? existing->concurrency : 0;
            pr->timeoutS = existing ? existing->timeoutS : 0;
            pr->authRef = existing ? existing->authRef : QString();
            pr->deviceAffinity = existing ? existing->deviceAffinity : QString();
            pr->fallback = existing ? existing->fallback : QStringList();
        }
        // The old RPC still accepts explicit force for expert CLI callers.
        const QString why = remove ? QString() : m_caps.unsupportedReason(*pr);
        if (!why.isEmpty() && (propose || !p.value(QStringLiteral("force")).toBool()))
            return fail(QStringLiteral("unsupported"), why);
        // The judge / escalation profiles are security-relevant: a change asks
        // for the fingerprint (same binding as every approval).
        // Always: the approved card applies the change itself (profile_set);
        // no caller-supplied approval_id can skip it.
        if (propose || pr->roleKey == QStringLiteral("classifier") || pr->roleKey == QStringLiteral("escalation")) {
            CanonicalAction a;
            a.tool = m;
            a.actor = propose ? QStringLiteral("exec") : QStringLiteral("you");
            a.actorKind = propose ? QStringLiteral("agent") : QStringLiteral("user");
            a.args = pr->toJson();
            Decision d;
            d.decision = QStringLiteral("ask");
            d.reason = remove ? QStringLiteral("Reset the %1 model profile").arg(pr->roleKey)
                              : QStringLiteral("Change the %1 model to %2 %3").arg(pr->roleKey, pr->provider, pr->model);
            d.policyRev = m_policy.rev();
            const QString aid = registerAsk(
                QStringLiteral("ask"), QStringLiteral("profile"), propose ? caller : QString(), d.reason,
                QJsonArray{QStringLiteral("Change it"), QStringLiteral("Keep")}, QStringLiteral("high"),
                QJsonObject{{remove ? QStringLiteral("profile_remove") : QStringLiteral("profile_set"), pr->toJson()},
                            {QStringLiteral("chat_transcript"), propose},
                            {QStringLiteral("binding"), QJsonObject{{QStringLiteral("action"), a.toJson()},
                                                                    {QStringLiteral("action_hash"), a.hash()},
                                                                    {QStringLiteral("actor"), a.actor},
                                                                    {QStringLiteral("policy_rev"), d.policyRev}}},
                            {QStringLiteral("card"), PolicyEngine::approvalCard(a, d, QStringLiteral("high"))}},
                600000);
            return ok(QJsonObject{{QStringLiteral("state"), QStringLiteral("needs_approval")}, {QStringLiteral("approval_id"), aid}});
        }
        if (remove) {
            if (!m_modelProfiles.remove(pr->roleKey))
                return fail(QStringLiteral("unavailable"), QStringLiteral("Could not remove profile"));
            broadcastAdminEvent(QStringLiteral("profile.changed"), QJsonObject{{QStringLiteral("role_key"), pr->roleKey}});
            return ok(QJsonObject{{QStringLiteral("ok"), true}});
        }
        if (!m_modelProfiles.set(*pr, &err))
            return fail(QStringLiteral("bad_request"), err);
        m_audit.record(m, true, QStringLiteral("medium"),
                       QStringLiteral("%1 -> %2 %3 %4").arg(pr->roleKey, pr->provider, pr->model, pr->effort));
        broadcastAdminEvent(QStringLiteral("profile.changed"), QJsonObject{{QStringLiteral("role_key"), pr->roleKey}});
        return ok(QJsonObject{{QStringLiteral("ok"), true}, {QStringLiteral("warning"), why}});
    }
    if (m == QStringLiteral("profile.test")) {
        const QString provider = str(p, "provider");
        if (!ProfileStore::providers().contains(provider))
            return fail(QStringLiteral("bad_request"), QStringLiteral("Unknown model provider"));
        // The model name reaches the CLI's argv and, on Windows, a cmd.exe shim
        // (resolveCliLaunch), so only plain model ids are accepted.
        static const QRegularExpression modelName(
            QRegularExpression::anchoredPattern(QStringLiteral("[a-zA-Z0-9_.:/][a-zA-Z0-9_.:/-]{0,127}")));
        const QString model = str(p, "model");
        if (!model.isEmpty() && !modelName.match(model).hasMatch())
            return fail(QStringLiteral("bad_request"), QStringLiteral("That is not a model name"));
        runProfileTest(provider, model);
        return ok(QJsonObject{{QStringLiteral("state"), QStringLiteral("testing")}});
    }
    if (m == QStringLiteral("models.capabilities")) {
        if (p.value(QStringLiteral("refresh")).toBool()) {
            refreshLiveModelCatalog(QStringLiteral("codex"));
            if (!m_config.isServer())
                refreshLiveModelCatalog(QStringLiteral("claude"));
            seedCapabilities();
        }
        QJsonArray out;
        const QString prov = str(p, "provider");
        for (const QJsonValue &v : m_caps.toJson())
            if (prov.isEmpty() || v.toObject().value(QStringLiteral("provider")).toString() == prov)
                out.append(v);
        return ok(QJsonObject{{QStringLiteral("models"), out}});
    }
    if (m.startsWith(QStringLiteral("usage."))) {
        const QString by = m == QStringLiteral("usage.by_agent") ? QStringLiteral("agent")
                           : m == QStringLiteral("usage.by_task") ? QStringLiteral("task")
                                                                  : (str(p, "by").isEmpty() ? QStringLiteral("provider") : str(p, "by"));
        const qint64 since = QDateTime::currentMSecsSinceEpoch() - qint64(p.value(QStringLiteral("hours")).toInt(24)) * 3600000;
        return ok(QJsonObject{{QStringLiteral("by"), by},
                              {QStringLiteral("rows"), m_usage.isOpen() ? m_usage.summary(by, since) : QJsonArray()},
                              {QStringLiteral("rate_limits"), m_usage.isOpen() ? m_usage.rateLimits(QDateTime::currentMSecsSinceEpoch()) : QJsonObject()}});
    }
    if (m == QStringLiteral("capacity.get") || m == QStringLiteral("capacity.reservations.get"))
        return ok(m_capacity);
    if (m == QStringLiteral("capacity.set") || m == QStringLiteral("capacity.reservations.set")) {
        QJsonObject c = m_capacity;
        for (const char *k : {"provider_caps", "agent_budgets"}) {
            const QString key = QString::fromLatin1(k);
            if (!p.value(key).isObject())
                continue;
            const QJsonObject patch = p.value(key).toObject();
            QJsonObject values = p.value(QStringLiteral("merge")).toBool() ? c.value(key).toObject() : QJsonObject();
            for (auto it = patch.begin(); it != patch.end(); ++it) {
                if (it.value().toInt() <= 0)
                    values.remove(it.key());
                else
                    values.insert(it.key(), it.value().toInt());
            }
            c.insert(key, values);
        }
        if (p.contains(QStringLiteral("reserved_interactive")))
            c.insert(QStringLiteral("reserved_interactive"), qBound(0, p.value(QStringLiteral("reserved_interactive")).toInt(), 4));
        QSaveFile f(Config::configDir() + QStringLiteral("/capacity.json"));
        const QByteArray data = QJsonDocument(c).toJson(QJsonDocument::Indented);
        if (!f.open(QIODevice::WriteOnly) || f.write(data) != data.size() || !f.commit())
            return fail(QStringLiteral("unavailable"), QStringLiteral("Could not save capacity settings"));
        m_capacity = c;
        m_audit.record(m, true, QStringLiteral("medium"), QString::fromUtf8(QJsonDocument(c).toJson(QJsonDocument::Compact)));
        broadcastAdminEvent(QStringLiteral("models.changed"), QJsonObject());
        return ok(c);
    }
    if (m == QStringLiteral("admission.queue")) {
        const AdmissionState s = admissionState();
        QJsonObject running;
        for (auto it = s.runningByProvider.cbegin(); it != s.runningByProvider.cend(); ++it)
            running.insert(it.key(), it.value());
        return ok(QJsonObject{{QStringLiteral("deferred"), m_deferrals},
                              {QStringLiteral("queued"), m_kanban.pendingCount()},
                              {QStringLiteral("running"), running},
                              {QStringLiteral("capacity"), m_capacity}});
    }
    if (m == QStringLiteral("auth.health")) {
        if (p.value(QStringLiteral("refresh")).toBool())
            refreshAuthHealth();
        QJsonObject health = m_authHealth;
        const QJsonObject problems = authProblems();
        for (const QString &provider : m_authHealth.keys()) {
            const QJsonObject status = m_authHealth.value(provider).toObject();
            if (status.value(QStringLiteral("unknown")).toBool())
                health.insert(provider, QJsonObject{{QStringLiteral("ok"), true},
                    {QStringLiteral("unknown"), true}, {QStringLiteral("detail"), status.value(QStringLiteral("detail"))}});
            else if (!status.value(QStringLiteral("ok")).toBool(true) && !problems.contains(provider))
                health.remove(provider);
        }
        return ok(health);
    }
    return fail(QStringLiteral("unknown_method"), m);
}

} // namespace jarvis
