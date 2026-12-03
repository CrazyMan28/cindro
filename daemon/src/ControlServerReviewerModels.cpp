#include "ControlServer.h"

#include "jarvis/ApiBrain.h"
#include "jarvis/CliResolve.h"
#include "jarvis/ControlTokens.h"
#include "jarvis/CodexBrain.h"
#include "jarvis/CodexAppServerBrain.h"
#include "jarvis/ModelCatalog.h"
#include "jarvis/ServerClaudePolicy.h"

#include <QCryptographicHash>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QProcess>
#include <QStandardPaths>
#include <QTemporaryDir>
#include <QTimer>
#include <memory>

namespace jarvis {

QString ControlServer::judgeCredential() const
{
    if (!m_judgeProfile) return {};
    const QString provider = SecurityJudge::sharedCredentialProvider(*m_judgeProfile);
    // A selected connection means that exact account/key pool. An old private
    // reviewer key for the same vendor must not silently substitute accounts.
    return !m_judgeProfile->connectionProvider.isEmpty()
        ? provider.isEmpty() ? QString() : m_settings.apiKey(provider)
        : m_settings.apiKey(judgeCredentialSlot());
}

QString ControlServer::judgeAuthenticationFingerprint() const
{
    if (!m_judgeProfile) return {};
    const auto &p = *m_judgeProfile;
    QByteArray identity = p.provider.toUtf8() + '\n' + p.connectionProvider.toUtf8() + '\n';
    auto read = [](const QString &path) {
        QFile f(path);
        return f.open(QIODevice::ReadOnly) ? f.read(1024 * 1024) : QByteArray();
    };
    if (p.provider == QStringLiteral("codex_cli")) {
        identity += qEnvironmentVariable("OPENAI_BASE_URL").toUtf8() + '\n';
        const auto auth = QJsonDocument::fromJson(read(qEnvironmentVariable("CODEX_HOME", QDir::homePath() + QStringLiteral("/.codex")) + QStringLiteral("/auth.json"))).object();
        const auto tokens = auth.value(QStringLiteral("tokens")).toObject();
        // Account identity survives ordinary access-token refreshes. API-key
        // accounts have no stable account ID, so bind their exact key instead.
        QString account = tokens.value(QStringLiteral("account_id")).toString();
        if (account.isEmpty()) account = auth.value(QStringLiteral("account_id")).toString();
        const QString environmentKey = p.connectionProvider == QStringLiteral("chatgpt") ? QString() : qEnvironmentVariable("OPENAI_API_KEY");
        const QString configuredKey = p.connectionProvider == QStringLiteral("chatgpt") ? QString() : auth.value(QStringLiteral("OPENAI_API_KEY")).toString();
        identity += !environmentKey.isEmpty() ? environmentKey.toUtf8() : !configuredKey.isEmpty() ? configuredKey.toUtf8()
            : !account.isEmpty() ? account.toUtf8() : QByteArray();
        if (account.isEmpty() && configuredKey.isEmpty() && environmentKey.isEmpty())
            identity += tokens.value(QStringLiteral("refresh_token")).toString().toUtf8();
    } else if (p.provider == QStringLiteral("claude_core")) {
        const auto launch = resolveServerClaudeLaunch(m_config, QStringLiteral("claude"));
        const QString dir = launch.configDir.isEmpty() ? m_settings.claudeConfigDir() : launch.configDir;
        identity += dir.toUtf8() + '\n';
        auto account = QJsonDocument::fromJson(read(dir + QStringLiteral("/.claude.json"))).object().value(QStringLiteral("oauthAccount")).toObject();
        if (account.isEmpty() && !m_config.isServer() && dir == QDir::homePath() + QStringLiteral("/.claude"))
            account = QJsonDocument::fromJson(read(QDir::homePath() + QStringLiteral("/.claude.json"))).object().value(QStringLiteral("oauthAccount")).toObject();
        if (m_config.isServer()) {
            // Only the guard reads the server setup token. Bind existing account
            // metadata when available, otherwise its non-secret file revision.
            const QString id = account.value(QStringLiteral("accountUuid")).toString(account.value(QStringLiteral("emailAddress")).toString());
            const QFileInfo token(qEnvironmentVariable("JARVIS_SERVER_CLAUDE_TOKEN", QStringLiteral("/srv/cindro/state/claude/oauth_token")));
            identity += !id.isEmpty() ? id.toUtf8() : token.absoluteFilePath().toUtf8() + '\n' +
                QByteArray::number(token.lastModified().toMSecsSinceEpoch()) + '\n' + QByteArray::number(token.size());
        } else {
            const QString id = account.value(QStringLiteral("accountUuid")).toString(account.value(QStringLiteral("emailAddress")).toString());
            identity += !id.isEmpty() ? id.toUtf8() : read(dir + QStringLiteral("/.credentials.json"));
            identity += qEnvironmentVariable("CLAUDE_CODE_OAUTH_TOKEN").toUtf8() + '\n' + qEnvironmentVariable("ANTHROPIC_API_KEY").toUtf8();
        }
    } else if (p.runsOnLaptop()) {
        QString device = p.connectionProvider.startsWith(QStringLiteral("claude:")) ? p.connectionProvider.mid(7) : QString();
        if (device.isEmpty()) judgeUnavailable(&device);
        if (device.isEmpty() && m_judgeActivation.value(QStringLiteral("profile")).toObject() == p.toJson()) {
            // A legacy unpinned reviewer is unavailable while every desktop is
            // offline. Keep its own signed binding until a live identity can
            // be checked; no operation can run through judgeUnavailable().
            return m_judgeActivation.value(QStringLiteral("authentication_fingerprint")).toString();
        }
        const auto enrolled = m_deviceReg.get(device);
        const auto auth = enrolled ? enrolled->caps.value(QStringLiteral("claude_auth")).toObject() : QJsonObject();
        identity += device.toUtf8() + '\n' + (enrolled ? enrolled->pubkey : QByteArray("revoked")) + '\n' +
            auth.value(QStringLiteral("account_fingerprint")).toString(QStringLiteral("unverified-account")).toUtf8();
    } else identity += SecurityJudge::endpointFor(p).toUtf8() + '\n' + judgeCredential().toUtf8();
    return QString::fromLatin1(QCryptographicHash::hash(identity, QCryptographicHash::Sha256).toHex());
}

QString ControlServer::reviewerConnectionId(const JudgeProfile &p) const
{
    if (!p.connectionProvider.isEmpty()) return p.connectionProvider;
    if (p.provider == QStringLiteral("codex_cli")) return QStringLiteral("codex");
    if (p.provider == QStringLiteral("claude_cli")) return QStringLiteral("claude");
    if (p.provider == QStringLiteral("claude_core")) return m_config.isServer() ? QStringLiteral("server_claude") : QStringLiteral("claude");
    if (m_judgeLegacyCredential && p.provider != QStringLiteral("openai_compatible"))
        return QStringLiteral("api:") + p.provider;
    return QStringLiteral("reviewer:") + QString::fromLatin1(QCryptographicHash::hash(
        SecurityJudge::endpointFor(p).toUtf8(), QCryptographicHash::Sha256).toHex().left(20));
}

void ControlServer::receiveCodexModelCatalog(const QJsonObject &body, const QString &error)
{
    auto &entry = m_liveModelCache[QStringLiteral("codex")];
    if (!entry.fetchInFlight) return; // late timeout response cannot replace current cache
    const auto parsed = error.isEmpty() ? parseCodexAccountModelCatalog(body) : ModelCatalogResult{};
    if (!parsed.ok || ++entry.pages > 10) {
        entry.detail = QStringLiteral("Codex could not return its account model catalog. The last known models remain visible.");
        storeLiveModelCatalog(QStringLiteral("codex"), {}, false);
        return;
    }
    entry.pendingModels = mergeModelCatalogs(entry.pendingModels, parsed.models);
    for (const auto &cap : parsed.capabilities) entry.pendingCapabilities.append(cap);
    if (!parsed.nextCursor.isEmpty()) {
        chatgptAccount()->accountRequest(QStringLiteral("model/list"),
            {{QStringLiteral("cursor"), parsed.nextCursor}, {QStringLiteral("limit"), 100}});
        return;
    }
    entry.detail = QStringLiteral("Models reported by the existing Codex account connection.");
    storeLiveModelCatalog(QStringLiteral("codex"), entry.pendingModels, true, entry.pendingCapabilities);
}

void ControlServer::fetchApiModelCatalog(const QString &connection)
{
    auto &entry = m_liveModelCache[connection];
    const QString provider = connection.mid(4);
    const QString key = m_settings.apiKey(provider);
    if (provider != QStringLiteral("ollama") && key.isEmpty()) {
        entry.detail = QStringLiteral("Connect this provider in Models to discover its models.");
        storeLiveModelCatalog(connection, {}, false);
        return;
    }
    entry.fetchInFlight = true;
    if (!m_modelCatalogNam) m_modelCatalogNam = new QNetworkAccessManager(this);
    const bool ollama = provider == QStringLiteral("ollama");
    const QUrl url(ollama ? QStringLiteral("http://127.0.0.1:11434/api/tags")
                         : provider == QStringLiteral("gemini") ? QStringLiteral("https://generativelanguage.googleapis.com/v1beta/models")
                         : ApiBrain::defaultBaseUrl(provider) + QStringLiteral("/models"));
    QNetworkRequest rq(url);
    rq.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
    if (provider == QStringLiteral("anthropic")) {
        rq.setRawHeader("x-api-key", key.toUtf8());
        rq.setRawHeader("anthropic-version", "2023-06-01");
    } else if (provider == QStringLiteral("gemini")) rq.setRawHeader("x-goog-api-key", key.toUtf8());
    else if (!key.isEmpty()) rq.setRawHeader("Authorization", "Bearer " + key.toUtf8());
    auto *reply = m_modelCatalogNam->get(rq);
    reply->setReadBufferSize(2 * 1024 * 1024 + 1);
    connect(reply, &QNetworkReply::readyRead, reply, [reply] {
        if (reply->bytesAvailable() > 2 * 1024 * 1024) reply->abort();
    });
    QTimer::singleShot(6000, reply, &QNetworkReply::abort);
    connect(reply, &QNetworkReply::finished, this, [this, reply, connection, provider, key, ollama] {
        const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
        QByteArray body = reply->readAll();
        if (provider == QStringLiteral("gemini")) {
            const auto doc = QJsonDocument::fromJson(body);
            if (doc.isObject() && doc.object().value(QStringLiteral("models")).isArray()) {
                QJsonArray rows;
                for (const auto &value : doc.object().value(QStringLiteral("models")).toArray()) {
                    const auto row = value.toObject();
                    if (!row.value(QStringLiteral("supportedGenerationMethods")).toArray().contains(QStringLiteral("generateContent"))) continue;
                    auto name = row.value(QStringLiteral("name")).toString();
                    if (name.startsWith(QStringLiteral("models/"))) name.remove(0, 7);
                    rows.append(QJsonObject{{QStringLiteral("id"), name}});
                }
                body = QJsonDocument(QJsonObject{{QStringLiteral("data"), rows}}).toJson(QJsonDocument::Compact);
            }
        }
        const auto parsed = reply->error() == QNetworkReply::NoError && status >= 200 && status < 300 &&
            m_settings.apiKey(provider) == key ? parseApiModelCatalog(body, ollama) : ModelCatalogResult{};
        m_liveModelCache[connection].detail = parsed.ok ? QStringLiteral("Models reported by this existing connection.")
            : ollama ? QStringLiteral("Local Ollama did not return a model catalog. Check that it is running on Core.")
            : QStringLiteral("The provider model catalog is unavailable%1. The last known models remain visible.")
                .arg(status ? QStringLiteral(" (HTTP %1)").arg(status) : QString());
        reply->deleteLater();
        storeLiveModelCatalog(connection, parsed.models, parsed.ok, parsed.capabilities);
    });
}

QJsonObject ControlServer::reviewerModels(bool refresh)
{
    QStringList providers = ProfileStore::providers();
    if (!m_config.isServer()) providers.removeAll(QStringLiteral("server_claude"));
    else providers.removeAll(QStringLiteral("claude")); // paired connections have exact device identities below
    QJsonArray caps = m_caps.toJson();
    QJsonObject pairedAuth, pairedLabels;
    for (auto it = m_deviceLive.cbegin(); m_config.isServer() && it != m_deviceLive.cend(); ++it) {
        const auto device = m_deviceReg.get(it.key());
        if (!device || device->role != QStringLiteral("client") ||
            (device->kind != QStringLiteral("pc") && device->kind != QStringLiteral("laptop")) ||
            it->caps.value(QStringLiteral("claude_version")).toString().isEmpty()) continue;
        const auto connection = QStringLiteral("claude:") + it.key();
        providers.append(connection);
        auto health = it->caps.value(QStringLiteral("claude_auth")).toObject();
        if (!it->online) health = {{QStringLiteral("ok"), false}, {QStringLiteral("detail"), QStringLiteral("This paired desktop is offline.")}};
        pairedAuth.insert(connection, health);
        pairedLabels.insert(connection, QStringLiteral("Claude Code · %1").arg(it->name));
        for (const auto &model : it->caps.value(QStringLiteral("claude_models")).toArray())
            if (!model.toString().isEmpty()) caps.append(QJsonObject{{QStringLiteral("provider"), connection},
                {QStringLiteral("id"), model}, {QStringLiteral("source"), QStringLiteral("paired_device")},
                {QStringLiteral("status"), QStringLiteral("unverified")}, {QStringLiteral("efforts"), QJsonArray()}});
    }
    for (const auto &provider : providers) {
        const QString source = provider == QStringLiteral("chatgpt") ? QStringLiteral("codex") : provider;
        if (refresh && !m_liveModelCache[source].fetchInFlight) m_liveModelCache[source].fetchedAtMs = 0;
        if (provider == QStringLiteral("codex") || provider == QStringLiteral("chatgpt") ||
            (provider == QStringLiteral("claude") && !m_config.isServer()) || provider.startsWith(QStringLiteral("api:")))
            refreshLiveModelCatalog(source);
    }
    QJsonObject auth = m_authHealth;
    auth.insert(QStringLiteral("chatgpt"), auth.value(QStringLiteral("codex")));
    for (const auto &provider : pairedAuth.keys()) auth.insert(provider, pairedAuth.value(provider));
    QJsonObject discovery, efforts, labels = pairedLabels;
    QJsonArray models;
    for (const auto &provider : providers) {
        const QString source = provider == QStringLiteral("chatgpt") ? QStringLiteral("codex") : provider;
        const auto entry = m_liveModelCache.value(source);
        QString state = entry.fetchInFlight ? QStringLiteral("loading") : entry.lastFetchFailed ? QStringLiteral("error")
            : entry.fetchedAtMs ? QStringLiteral("ready") : QStringLiteral("unavailable");
        QString detail = entry.detail;
        const auto connectionAuth = auth.value(provider).toObject();
        if (!entry.fetchInFlight && connectionAuth.value(QStringLiteral("ok")).isBool() &&
            !connectionAuth.value(QStringLiteral("ok")).toBool() && !connectionAuth.value(QStringLiteral("unknown")).toBool()) {
            state = QStringLiteral("unavailable");
            detail = connectionAuth.value(QStringLiteral("detail")).toString(detail);
        }
        if (provider == QStringLiteral("server_claude")) {
            state = QStringLiteral("ready");
            detail = QStringLiteral("Aliases resolved by the configured pinned server Claude Code connection.");
        } else if (provider.startsWith(QStringLiteral("claude:"))) {
            state = m_deviceLive.value(provider.mid(7)).online ? QStringLiteral("ready") : QStringLiteral("unavailable");
            detail = state == QStringLiteral("ready") ? QStringLiteral("Models advertised by this paired desktop's existing Claude Code connection.")
                : QStringLiteral("This paired desktop is offline.");
        }
        if (provider == QStringLiteral("api:ollama"))
            auth.insert(provider, QJsonObject{{QStringLiteral("ok"), state == QStringLiteral("ready")},
                {QStringLiteral("unknown"), state == QStringLiteral("loading")}, {QStringLiteral("detail"), detail}});
        discovery.insert(provider, QJsonObject{{QStringLiteral("state"), state}, {QStringLiteral("detail"), detail}});
        efforts.insert(provider, QJsonArray::fromStringList(ProfileStore::efforts(provider)));
        if (provider == QStringLiteral("api:ollama")) labels.insert(provider, QStringLiteral("Ollama · Core local"));
        for (const auto &value : caps) {
            auto cap = value.toObject();
            if (cap.value(QStringLiteral("provider")).toString() != provider) continue;
            QString error;
            auto profile = SecurityJudge::profileForConnection(provider, cap.value(QStringLiteral("id")).toString(), QString(), m_config.isServer(), {}, &error);
            if (!profile) continue;
            cap.insert(QStringLiteral("efforts_verified"), false);
            cap.insert(QStringLiteral("effort_source"), QStringLiteral("provider"));
            // Never invent per-model reasoning support when discovery supplied it.
            for (const auto &metadata : entry.capabilities) {
                const auto meta = metadata.toObject();
                if (meta.value(QStringLiteral("id")) != cap.value(QStringLiteral("id"))) continue;
                if (meta.contains(QStringLiteral("efforts"))) {
                    cap.insert(QStringLiteral("efforts"), meta.value(QStringLiteral("efforts")));
                    cap.insert(QStringLiteral("efforts_verified"), true);
                    cap.insert(QStringLiteral("effort_source"), QStringLiteral("model"));
                }
                if (meta.contains(QStringLiteral("display_name"))) cap.insert(QStringLiteral("display_name"), meta.value(QStringLiteral("display_name")));
            }
            cap.insert(QStringLiteral("reviewer_profile"), profile->toJson());
            models.append(cap);
        }
    }
    QJsonObject selected;
    if (m_judgeProfile) {
        const QString provider = reviewerConnectionId(*m_judgeProfile);
        selected = {{QStringLiteral("provider"), provider}, {QStringLiteral("model"), m_judgeProfile->model},
            {QStringLiteral("effort"), m_judgeProfile->effort}};
        bool present = false;
        for (const auto &v : models) {
            const auto o = v.toObject();
            present |= o.value(QStringLiteral("provider")).toString() == provider && o.value(QStringLiteral("id")).toString() == m_judgeProfile->model;
        }
        if (!providers.contains(provider)) {
            providers.append(provider);
            const bool privateStandard = provider.startsWith(QStringLiteral("reviewer:")) &&
                m_judgeProfile->provider != QStringLiteral("openai_compatible");
            labels.insert(provider, privateStandard ? QStringLiteral("Saved private reviewer connection") : QStringLiteral("Saved reviewer connection"));
            auth.insert(provider, QJsonObject{{QStringLiteral("unknown"), true}, {QStringLiteral("detail"), privateStandard
                ? QStringLiteral("This reviewer uses its saved private credentials, separate from the shared API connection. Test it to verify account access.")
                : QStringLiteral("Saved endpoint; test the reviewer connection to verify access.")}});
            discovery.insert(provider, QJsonObject{{QStringLiteral("state"), QStringLiteral("unavailable")},
                {QStringLiteral("detail"), privateStandard
                    ? QStringLiteral("Saved private reviewer retained; the shared account catalog does not identify its credentials.")
                    : QStringLiteral("Saved custom endpoint retained; no automatic catalog is configured for it.")}});
            efforts.insert(provider, QJsonArray{QStringLiteral("low"), QStringLiteral("medium"), QStringLiteral("high")});
        }
        if (!present) models.append(QJsonObject{{QStringLiteral("id"), m_judgeProfile->model},
            {QStringLiteral("provider"), provider}, {QStringLiteral("efforts"), efforts.value(provider)},
            {QStringLiteral("source"), QStringLiteral("saved")}, {QStringLiteral("status"), QStringLiteral("unverified")},
            {QStringLiteral("note"), QStringLiteral("Saved model retained outside the currently discovered catalog.")},
            {QStringLiteral("reviewer_profile"), m_judgeProfile->toJson()}});
    }
    return {{QStringLiteral("reviewer"), true}, {QStringLiteral("host"), m_config.isServer() ? QStringLiteral("cindro-core") : QStringLiteral("This computer")},
        {QStringLiteral("providers"), QJsonArray::fromStringList(providers)}, {QStringLiteral("models"), models},
        {QStringLiteral("efforts"), efforts}, {QStringLiteral("auth"), auth}, {QStringLiteral("discovery"), discovery},
        {QStringLiteral("provider_labels"), labels}, {QStringLiteral("selected"), selected}};
}

void ControlServer::runCoreClaudeJudge(const JudgeProfile &p, const QString &system, const QString &payload,
    std::function<void(const JudgeVerdict &)> done)
{
    auto temporary = std::make_shared<QTemporaryDir>();
    const auto launch = resolveServerClaudeLaunch(m_config, QStringLiteral("claude"));
    auto fail = [done](const QString &code, const QString &reason) {
        JudgeVerdict v; v.failure = code; v.reason = reason; done(v);
    };
    if (!temporary->isValid() || !launch.allowed) {
        QTimer::singleShot(0, this, [fail, launch] { fail(QStringLiteral("startup"), launch.allowed
            ? QStringLiteral("Core could not create an isolated reviewer directory.") : launch.reason); });
        return;
    }
    const QString promptFile = temporary->path() + QStringLiteral("/reviewer-system.txt");
    QFile prompt(promptFile);
    if (!prompt.open(QIODevice::WriteOnly) || !prompt.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner) ||
        prompt.write(system.toUtf8()) != system.toUtf8().size()) {
        QTimer::singleShot(0, this, [fail] { fail(QStringLiteral("startup"), QStringLiteral("Core could not prepare the private reviewer instructions.")); });
        return;
    }
    prompt.close();
    QString program = launch.program;
    QStringList args{QStringLiteral("-p"), QStringLiteral("--output-format"), QStringLiteral("json"),
        QStringLiteral("--strict-mcp-config"), QStringLiteral("--mcp-config"), QStringLiteral("{\"mcpServers\":{}}"),
        QStringLiteral("--tools="), QStringLiteral("--setting-sources="), QStringLiteral("--no-session-persistence"),
        QStringLiteral("--model"), p.model, QStringLiteral("--append-system-prompt-file"), promptFile};
    if (!p.effort.isEmpty()) args << QStringLiteral("--effort") << p.effort;
    resolveCliLaunch(program, args);
    auto *proc = new QProcess(this);
    proc->setProgram(program); proc->setArguments(args); proc->setWorkingDirectory(temporary->path());
    auto env = QProcessEnvironment::systemEnvironment();
    ControlTokens::scrubChildEnvironment(env);
    env.insert(QStringLiteral("CLAUDE_CONFIG_DIR"), launch.configDir.isEmpty() ? m_settings.claudeConfigDir() : launch.configDir);
    proc->setProcessEnvironment(env);
    auto *timer = new QTimer(proc); timer->setSingleShot(true);
    auto timedOut = std::make_shared<bool>(false);
    connect(timer, &QTimer::timeout, proc, [proc, timedOut] { *timedOut = true; killProcessTree(proc); });
    connect(proc, &QProcess::readyReadStandardError, proc, [proc] { proc->readAllStandardError(); });
    connect(proc, &QProcess::errorOccurred, this, [proc, timer, fail](QProcess::ProcessError e) {
        if (e != QProcess::FailedToStart) return;
        timer->stop(); proc->deleteLater(); fail(QStringLiteral("startup"), QStringLiteral("Core could not start its existing Claude Code connection."));
    });
    connect(proc, &QProcess::finished, this, [proc, timer, done, fail, timedOut, temporary](int code, QProcess::ExitStatus status) {
        timer->stop(); proc->deleteLater();
        if (*timedOut) return fail(QStringLiteral("timeout"), QStringLiteral("Claude Code did not return a reviewer verdict in time."));
        if (code != 0 || status != QProcess::NormalExit) return fail(QStringLiteral("provider"), QStringLiteral("Claude Code could not review. Check the existing account and selected model."));
        const auto result = QJsonDocument::fromJson(proc->readAllStandardOutput()).object();
        auto v = SecurityJudge::parse(result.value(QStringLiteral("result")).toString(), {});
        const auto usage = result.value(QStringLiteral("usage")).toObject();
        v.inputTokens = usage.value(QStringLiteral("input_tokens")).toInteger(-1);
        v.outputTokens = usage.value(QStringLiteral("output_tokens")).toInteger(-1);
        done(v);
    });
    connect(proc, &QProcess::started, proc, [proc, payload] { proc->write(payload.toUtf8()); proc->closeWriteChannel(); });
    timer->start(p.timeoutMs); proc->start();
}

void ControlServer::runCodexJudge(const JudgeProfile &p, const QString &system, const QString &payload,
    std::function<void(const JudgeVerdict &)> done)
{
    auto temporary = std::make_shared<QTemporaryDir>();
    if (!temporary->isValid()) {
        JudgeVerdict v; v.failure = QStringLiteral("startup"); v.reason = QStringLiteral("Core could not prepare the private Codex reviewer.");
        QTimer::singleShot(0, this, [done, v] { done(v); });
        return;
    }
    CodexBrain::Options native;
    native.nativeExec = false;
    CodexAppServerBrain::Options opts;
    opts.cwd = temporary->path();
    opts.codexHome = temporary->path() + QStringLiteral("/codex");
    opts.model = p.model;
    opts.effort = p.effort;
    opts.sandbox = QStringLiteral("read-only");
    opts.useLocalEnvironment = false; // supported removal of all provider-native host tools
    opts.forceChatGptLogin = p.connectionProvider == QStringLiteral("chatgpt");
    opts.configOverrides = CodexBrain::nativeExecOverrides(native);
    opts.turnTimeoutMs = p.timeoutMs;
    auto *brain = new CodexAppServerBrain(opts, this);
    brain->setSessionId(QStringLiteral("__security_reviewer__"));
    brain->setBotInstructions(system);
    auto text = std::make_shared<QString>();
    auto failure = std::make_shared<QString>();
    auto usage = std::make_shared<QJsonObject>();
    connect(brain, &Brain::event, this, [brain, text, failure, usage](const QString &, const NormalizedBrainEvent &ev) {
        if (ev.kind == NormalizedBrainEvent::Kind::Message && ev.fields.value(QStringLiteral("role")).toString() == QStringLiteral("assistant"))
            *text += ev.fields.value(QStringLiteral("text")).toString();
        else if (ev.kind == NormalizedBrainEvent::Kind::Error)
            *failure = QStringLiteral("The existing Codex connection could not review. Check its account access and selected model.");
        else if (ev.kind == NormalizedBrainEvent::Kind::Usage) *usage = ev.fields;
        else if (ev.kind == NormalizedBrainEvent::Kind::ToolCall) {
            *failure = QStringLiteral("The reviewer attempted a tool operation; no tool is authorized for security review.");
            brain->cancel();
        }
    });
    connect(brain, &Brain::turnFinished, this, [brain, done, text, failure, usage, temporary](const QString &) {
        auto v = SecurityJudge::parse(*text, {});
        if (!failure->isEmpty()) { v = {}; v.failure = QStringLiteral("provider"); v.reason = *failure; }
        v.inputTokens = usage->value(QStringLiteral("input_tokens")).toInteger(-1);
        v.outputTokens = usage->value(QStringLiteral("output_tokens")).toInteger(-1);
        done(v);
        brain->deleteLater();
    });
    brain->send(payload);
}

} // namespace jarvis
