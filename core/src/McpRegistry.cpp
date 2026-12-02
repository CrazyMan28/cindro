#include "jarvis/McpRegistry.h"

#include <QByteArray>
#include <QDir>
#include <QElapsedTimer>
#include <QEventLoop>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QProcess>
#include <QHostAddress>
#include "jarvis/PluginSandbox.h"
#include <QRandomGenerator>
#include <QRegularExpression>
#include <QTimer>
#include <QUrl>

namespace jarvis {

namespace {

QString &stdioSandboxDir()
{
    static QString dir;
    return dir;
}

// E24.03: user-added stdio servers run under PluginSandbox, or not at all.
bool launchStdio(QProcess &proc, const McpServerRow &server, const QStringList &parts, QString *err)
{
    proc.setProcessChannelMode(QProcess::SeparateChannels);
    if (server.builtin) {
        proc.setProgram(parts.first());
        proc.setArguments(parts.mid(1));
        proc.start();
        return true;
    }
    if (!PluginSandbox::bwrapAvailable() && !PluginSandbox::systemdRunAvailable()) {
        if (err)
            *err = QStringLiteral("no sandbox (bwrap / systemd-run) on this machine: refusing to run an unsandboxed MCP server");
        return false;
    }
    const QString base = stdioSandboxDir().isEmpty() ? QDir::tempPath() + QStringLiteral("/cindro-mcp-sandbox")
                                                      : stdioSandboxDir();
    const QString work = base + QLatin1Char('/') + (server.id.isEmpty() ? QStringLiteral("anon") : server.id);
    QDir().mkpath(work);
    CommandSandboxOptions o;
    o.readWritePaths = {work};
    o.network = true; // MCP servers talk to their own APIs; secrets stay server-side
    o.workDir = work;
    // The server sees NOTHING of the user's home (config, vault key, secrets,
    // CLI logins, ssh keys): the whole $HOME is an empty tmpfs inside.
    o.maskPaths = {QDir::homePath()};
    o.passEnv << QStringLiteral("NODE_OPTIONS") << QStringLiteral("NPM_CONFIG_CACHE");
    QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
    // Its own resolved env (API keys the daemon injected for exactly this server).
    for (auto it = server.env.begin(); it != server.env.end(); ++it) {
        env.insert(it.key(), it.value().toString());
        o.passEnv << it.key();
    }
    env.insert(QStringLiteral("HOME"), work);
    env.insert(QStringLiteral("NPM_CONFIG_CACHE"), work + QStringLiteral("/.npm"));
    const SandboxPlan plan = PluginSandbox::commandPlan(parts.join(QLatin1Char(' ')), o, env);
    if (plan.backend.isEmpty()) {
        if (err)
            *err = QStringLiteral("could not build a sandbox for this MCP server");
        return false;
    }
    proc.setProcessEnvironment(env);
    proc.setProgram(plan.program);
    proc.setArguments(plan.arguments);
    proc.start();
    return true;
}

QString genId()
{
    auto *rng = QRandomGenerator::system();
    QByteArray bytes(8, Qt::Uninitialized);
    for (int i = 0; i < bytes.size(); ++i)
        bytes[i] = char(rng->bounded(256));
    return QStringLiteral("mcp_") + QString::fromLatin1(bytes.toHex());
}

QByteArray initializeRequest(int id)
{
    QJsonObject params;
    params.insert(QStringLiteral("protocolVersion"), QStringLiteral("2025-06-18"));
    params.insert(QStringLiteral("capabilities"), QJsonObject{});
    QJsonObject clientInfo;
    clientInfo.insert(QStringLiteral("name"), QStringLiteral("jarvis-core"));
    clientInfo.insert(QStringLiteral("version"), QStringLiteral("1.0"));
    params.insert(QStringLiteral("clientInfo"), clientInfo);

    QJsonObject req;
    req.insert(QStringLiteral("jsonrpc"), QStringLiteral("2.0"));
    req.insert(QStringLiteral("id"), id);
    req.insert(QStringLiteral("method"), QStringLiteral("initialize"));
    req.insert(QStringLiteral("params"), params);
    return QJsonDocument(req).toJson(QJsonDocument::Compact);
}

QByteArray toolsListRequest(int id)
{
    QJsonObject req;
    req.insert(QStringLiteral("jsonrpc"), QStringLiteral("2.0"));
    req.insert(QStringLiteral("id"), id);
    req.insert(QStringLiteral("method"), QStringLiteral("tools/list"));
    req.insert(QStringLiteral("params"), QJsonObject{});
    return QJsonDocument(req).toJson(QJsonDocument::Compact);
}

QByteArray initializedNotification()
{
    QJsonObject req;
    req.insert(QStringLiteral("jsonrpc"), QStringLiteral("2.0"));
    req.insert(QStringLiteral("method"), QStringLiteral("notifications/initialized"));
    return QJsonDocument(req).toJson(QJsonDocument::Compact);
}

QByteArray toolsCallRequest(int id, const QString &tool, const QJsonObject &arguments)
{
    QJsonObject params;
    params.insert(QStringLiteral("name"), tool);
    params.insert(QStringLiteral("arguments"), arguments);

    QJsonObject req;
    req.insert(QStringLiteral("jsonrpc"), QStringLiteral("2.0"));
    req.insert(QStringLiteral("id"), id);
    req.insert(QStringLiteral("method"), QStringLiteral("tools/call"));
    req.insert(QStringLiteral("params"), params);
    return QJsonDocument(req).toJson(QJsonDocument::Compact);
}

// Fold one tools/call JSON-RPC reply into an McpCallResult: top-level `error`
// or `result.isError` become .error; text content items concatenate into
// .content.
void fillCallResult(const QJsonObject &rpc, McpCallResult *res)
{
    if (rpc.contains(QStringLiteral("error"))) {
        res->error = rpc.value(QStringLiteral("error")).toObject()
                         .value(QStringLiteral("message"))
                         .toString(QStringLiteral("tools/call error"));
        return;
    }
    const QJsonObject result = rpc.value(QStringLiteral("result")).toObject();
    res->items = result.value(QStringLiteral("content")).toArray();
    QStringList parts;
    for (const QJsonValue &v : res->items) {
        const QJsonObject item = v.toObject();
        if (item.value(QStringLiteral("type")).toString() == QStringLiteral("text"))
            parts << item.value(QStringLiteral("text")).toString();
    }
    res->content = parts.join(QLatin1Char('\n'));
    if (result.value(QStringLiteral("isError")).toBool(false)) {
        res->error = res->content.isEmpty()
            ? QStringLiteral("tool reported an error") : res->content;
        return;
    }
    res->ok = true;
}

// Pull a JSON-RPC result object out of a body that may be raw JSON or SSE
// ("data: {json}"). Matches `wantId` (or any result if wantId<0).
std::optional<QJsonObject> extractRpcResult(const QByteArray &body, int wantId)
{
    auto tryParse = [&](const QByteArray &chunk) -> std::optional<QJsonObject> {
        QJsonParseError perr{};
        const QJsonDocument d = QJsonDocument::fromJson(chunk, &perr);
        if (perr.error != QJsonParseError::NoError || !d.isObject())
            return std::nullopt;
        const QJsonObject o = d.object();
        if (!o.contains(QStringLiteral("result")) && !o.contains(QStringLiteral("error")))
            return std::nullopt;
        if (wantId >= 0 && o.value(QStringLiteral("id")).toInt(-9999) != wantId)
            return std::nullopt;
        return o;
    };

    if (auto r = tryParse(body.trimmed()))
        return r;
    for (const QByteArray &raw : body.split('\n')) {
        QByteArray line = raw.trimmed();
        if (!line.startsWith("data:"))
            continue;
        if (auto r = tryParse(line.mid(5).trimmed()))
            return r;
    }
    return std::nullopt;
}

int countTools(const QJsonObject &toolsResult)
{
    return toolsResult.value(QStringLiteral("result")).toObject()
        .value(QStringLiteral("tools")).toArray().size();
}

McpTestResult testHttp(const McpServerRow &server, const QString &bearer, int timeoutMs)
{
    McpTestResult res;
    QNetworkAccessManager nam;
    QString sessionId;
    QElapsedTimer clock;
    clock.start();

    auto post = [&](const QByteArray &body, int wantId,
                    std::optional<QJsonObject> *out) -> bool {
        QNetworkRequest req{QUrl(server.endpoint)};
        // SSRF: never follow a redirect (it could point at a private address)
        req.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
        req.setHeader(QNetworkRequest::ContentTypeHeader, QByteArray("application/json"));
        req.setRawHeader("Accept", "application/json, text/event-stream");
        if (!bearer.isEmpty())
            req.setRawHeader("Authorization", QByteArray("Bearer ") + bearer.toUtf8());
        if (!sessionId.isEmpty())
            req.setRawHeader("Mcp-Session-Id", sessionId.toUtf8());

        QEventLoop loop;
        QTimer timer;
        timer.setSingleShot(true);
        const int remaining = qMax(1, timeoutMs - int(clock.elapsed()));
        QNetworkReply *reply = nam.post(req, body);
        QObject::connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
        QObject::connect(&timer, &QTimer::timeout, &loop, [&]() {
            reply->abort();
            loop.quit();
        });
        timer.start(remaining);
        loop.exec();
        timer.stop();

        if (reply->error() != QNetworkReply::NoError &&
            reply->error() != QNetworkReply::OperationCanceledError) {
            res.error = reply->errorString();
            reply->deleteLater();
            return false;
        }
        const QByteArray sid = reply->rawHeader("Mcp-Session-Id");
        if (!sid.isEmpty())
            sessionId = QString::fromUtf8(sid);
        const QByteArray payload = reply->readAll();
        reply->deleteLater();
        if (out)
            *out = extractRpcResult(payload, wantId);
        return true;
    };

    std::optional<QJsonObject> initResult;
    if (!post(initializeRequest(1), 1, &initResult)) {
        if (res.error.isEmpty())
            res.error = QStringLiteral("initialize request failed");
        return res;
    }
    if (!initResult) {
        res.error = QStringLiteral("no JSON-RPC result for initialize");
        return res;
    }
    if (initResult->contains(QStringLiteral("error"))) {
        res.error = initResult->value(QStringLiteral("error")).toObject()
                        .value(QStringLiteral("message")).toString(QStringLiteral("initialize error"));
        return res;
    }

    {
        std::optional<QJsonObject> ignore;
        post(initializedNotification(), -1, &ignore);
    }

    std::optional<QJsonObject> toolsResult;
    if (!post(toolsListRequest(2), 2, &toolsResult)) {
        if (res.error.isEmpty())
            res.error = QStringLiteral("tools/list request failed");
        return res;
    }
    if (!toolsResult) {
        res.error = QStringLiteral("no JSON-RPC result for tools/list");
        return res;
    }
    if (toolsResult->contains(QStringLiteral("error"))) {
        res.error = toolsResult->value(QStringLiteral("error")).toObject()
                        .value(QStringLiteral("message")).toString(QStringLiteral("tools/list error"));
        return res;
    }
    res.ok = true;
    res.toolsCount = countTools(*toolsResult);
    res.tools = toolsResult->value(QStringLiteral("result")).toObject().value(QStringLiteral("tools")).toArray();
    return res;
}

McpTestResult testStdio(const McpServerRow &server, int timeoutMs)
{
    McpTestResult res;
    const QStringList parts = server.endpoint.split(QLatin1Char(' '), Qt::SkipEmptyParts);
    if (parts.isEmpty()) {
        res.error = QStringLiteral("empty stdio command");
        return res;
    }

    QProcess proc;
    if (!launchStdio(proc, server, parts, &res.error))
        return res;
    if (!proc.waitForStarted(qMin(timeoutMs, 3000))) {
        res.error = QStringLiteral("failed to start stdio server: ") + proc.errorString();
        return res;
    }

    QElapsedTimer clock;
    clock.start();
    proc.write(initializeRequest(1) + "\n");
    proc.write(initializedNotification() + "\n");
    proc.write(toolsListRequest(2) + "\n");

    QByteArray buf;
    std::optional<QJsonObject> toolsResult;
    while (clock.elapsed() < timeoutMs) {
        if (!proc.waitForReadyRead(qMax(1, timeoutMs - int(clock.elapsed()))))
            break;
        buf += proc.readAllStandardOutput();
        int nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
            const QByteArray line = buf.left(nl);
            buf.remove(0, nl + 1);
            if (auto r = extractRpcResult(line, 2)) {
                toolsResult = r;
                break;
            }
        }
        if (toolsResult)
            break;
    }

    if (proc.state() != QProcess::NotRunning) {
        proc.terminate();
        if (!proc.waitForFinished(1000))
            proc.kill();
    }

    if (!toolsResult) {
        res.error = QStringLiteral("no tools/list result from stdio server");
        return res;
    }
    if (toolsResult->contains(QStringLiteral("error"))) {
        res.error = toolsResult->value(QStringLiteral("error")).toObject()
                        .value(QStringLiteral("message")).toString(QStringLiteral("tools/list error"));
        return res;
    }
    res.ok = true;
    res.toolsCount = countTools(*toolsResult);
    res.tools = toolsResult->value(QStringLiteral("result")).toObject().value(QStringLiteral("tools")).toArray();
    return res;
}

McpCallResult callToolHttp(const McpServerRow &server, const QString &bearer,
                           const QString &tool, const QJsonObject &arguments,
                           int timeoutMs)
{
    McpCallResult res;
    QNetworkAccessManager nam;
    QString sessionId;
    QElapsedTimer clock;
    clock.start();

    // Same Streamable-HTTP post shape as testHttp (kept in lockstep).
    auto post = [&](const QByteArray &body, int wantId,
                    std::optional<QJsonObject> *out) -> bool {
        QNetworkRequest req{QUrl(server.endpoint)};
        // SSRF: never follow a redirect (it could point at a private address)
        req.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
        req.setHeader(QNetworkRequest::ContentTypeHeader, QByteArray("application/json"));
        req.setRawHeader("Accept", "application/json, text/event-stream");
        if (!bearer.isEmpty())
            req.setRawHeader("Authorization", QByteArray("Bearer ") + bearer.toUtf8());
        if (!sessionId.isEmpty())
            req.setRawHeader("Mcp-Session-Id", sessionId.toUtf8());

        QEventLoop loop;
        QTimer timer;
        timer.setSingleShot(true);
        const int remaining = qMax(1, timeoutMs - int(clock.elapsed()));
        QNetworkReply *reply = nam.post(req, body);
        QObject::connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
        QObject::connect(&timer, &QTimer::timeout, &loop, [&]() {
            reply->abort();
            loop.quit();
        });
        timer.start(remaining);
        loop.exec();
        timer.stop();

        if (reply->error() != QNetworkReply::NoError &&
            reply->error() != QNetworkReply::OperationCanceledError) {
            res.error = reply->errorString();
            reply->deleteLater();
            return false;
        }
        const QByteArray sid = reply->rawHeader("Mcp-Session-Id");
        if (!sid.isEmpty())
            sessionId = QString::fromUtf8(sid);
        const QByteArray payload = reply->readAll();
        reply->deleteLater();
        if (out)
            *out = extractRpcResult(payload, wantId);
        return true;
    };

    std::optional<QJsonObject> initResult;
    if (!post(initializeRequest(1), 1, &initResult)) {
        if (res.error.isEmpty())
            res.error = QStringLiteral("initialize request failed");
        return res;
    }
    if (!initResult) {
        res.error = QStringLiteral("no JSON-RPC result for initialize");
        return res;
    }
    if (initResult->contains(QStringLiteral("error"))) {
        res.error = initResult->value(QStringLiteral("error")).toObject()
                        .value(QStringLiteral("message"))
                        .toString(QStringLiteral("initialize error"));
        return res;
    }

    {
        std::optional<QJsonObject> ignore;
        post(initializedNotification(), -1, &ignore);
    }

    std::optional<QJsonObject> callResult;
    if (!post(toolsCallRequest(2, tool, arguments), 2, &callResult)) {
        if (res.error.isEmpty())
            res.error = QStringLiteral("tools/call request failed");
        return res;
    }
    if (!callResult) {
        res.error = QStringLiteral("no JSON-RPC result for tools/call");
        return res;
    }
    fillCallResult(*callResult, &res);
    return res;
}

McpCallResult callToolStdio(const McpServerRow &server, const QString &tool,
                            const QJsonObject &arguments, int timeoutMs)
{
    McpCallResult res;
    const QStringList parts = server.endpoint.split(QLatin1Char(' '), Qt::SkipEmptyParts);
    if (parts.isEmpty()) {
        res.error = QStringLiteral("empty stdio command");
        return res;
    }

    QProcess proc;
    if (!launchStdio(proc, server, parts, &res.error))
        return res;
    if (!proc.waitForStarted(qMin(timeoutMs, 3000))) {
        res.error = QStringLiteral("failed to start stdio server: ") + proc.errorString();
        return res;
    }

    QElapsedTimer clock;
    clock.start();
    proc.write(initializeRequest(1) + "\n");
    proc.write(initializedNotification() + "\n");
    proc.write(toolsCallRequest(2, tool, arguments) + "\n");

    QByteArray buf;
    std::optional<QJsonObject> callResult;
    while (clock.elapsed() < timeoutMs) {
        if (!proc.waitForReadyRead(qMax(1, timeoutMs - int(clock.elapsed()))))
            break;
        buf += proc.readAllStandardOutput();
        int nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
            const QByteArray line = buf.left(nl);
            buf.remove(0, nl + 1);
            if (auto r = extractRpcResult(line, 2)) {
                callResult = r;
                break;
            }
        }
        if (callResult)
            break;
    }

    if (proc.state() != QProcess::NotRunning) {
        proc.terminate();
        if (!proc.waitForFinished(1000))
            proc.kill();
    }

    if (!callResult) {
        res.error = QStringLiteral("no tools/call result from stdio server");
        return res;
    }
    fillCallResult(*callResult, &res);
    return res;
}

} // namespace

QString McpRegistry::computerUseBearer()
{
    // ~/.computer-use/config.yaml: flat `bearer_token: <value>` line.
    QFile f(QDir::homePath() + QStringLiteral("/.computer-use/config.yaml"));
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return QString();
    const QString text = QString::fromUtf8(f.readAll());
    f.close();
    for (const QString &raw : text.split(QLatin1Char('\n'))) {
        const QString line = raw.trimmed();
        if (!line.startsWith(QStringLiteral("bearer_token")))
            continue;
        const int colon = line.indexOf(QLatin1Char(':'));
        if (colon < 0)
            continue;
        QString v = line.mid(colon + 1).trimmed();
        if (v.size() >= 2 &&
            ((v.front() == QLatin1Char('"') && v.back() == QLatin1Char('"')) ||
             (v.front() == QLatin1Char('\'') && v.back() == QLatin1Char('\''))))
            v = v.mid(1, v.size() - 2);
        return v;
    }
    return QString();
}

QString McpRegistry::proxmoxAgentBearer()
{
    // Plain single-line token file (no YAML parsing needed — the installer
    // writes exactly this format, see outpost.install_workload).
    QFile f(QStringLiteral("/etc/jarvis-proxmox-agent/mcp_token"));
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return QString();
    return QString::fromUtf8(f.readAll()).trimmed();
}

QString McpRegistry::proxmoxOperatorBearer()
{
    // Distinct token file from the tuning catalog's mcp_token — same plain
    // single-line format, written by outpost.install_dashboard.
    QFile f(QStringLiteral("/etc/jarvis-proxmox-agent/operator_mcp_token"));
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return QString();
    return QString::fromUtf8(f.readAll()).trimmed();
}

QString McpRegistry::add(const QString &name, const QString &transport,
                         const QString &endpoint, const QString &token, bool enabled,
                         const QString &risk, const QJsonObject &env, bool builtin,
                         const QString &fixedId)
{
    McpServerRow row;
    row.id = fixedId.isEmpty() ? genId() : fixedId;
    row.name = name;
    row.transport = transport;
    row.endpoint = endpoint;
    row.token = token;
    row.enabled = enabled;
    row.builtin = builtin;
    row.risk = risk;
    row.env = env;
    if (!m_store.addMcpServer(row))
        return QString();
    return row.id;
}

bool McpRegistry::remove(const QString &id)
{
    // Built-in servers (computer-use, phone) are daemon-seeded and non-removable.
    if (id == builtinId())
        return false;
    for (const McpServerRow &r : m_store.listMcpServers())
        if (r.id == id && r.builtin)
            return false;
    return m_store.removeMcpServer(id);
}

McpTestResult McpRegistry::test(const McpServerRow &server, int timeoutMs)
{
    if (server.transport == QStringLiteral("stdio"))
        return testStdio(server, timeoutMs);
    // http: built-in computer-use falls back to its config.yaml bearer.
    QString bearer = server.token;
    if (bearer.isEmpty() && server.id == builtinId())
        bearer = computerUseBearer();
    return testHttp(server, bearer, timeoutMs);
}

McpCallResult McpRegistry::callTool(const McpServerRow &server, const QString &tool,
                                    const QJsonObject &arguments, int timeoutMs)
{
    if (server.transport == QStringLiteral("stdio"))
        return callToolStdio(server, tool, arguments, timeoutMs);
    // http: built-in computer-use falls back to its config.yaml bearer.
    QString bearer = server.token;
    if (bearer.isEmpty() && server.id == builtinId())
        bearer = computerUseBearer();
    return callToolHttp(server, bearer, tool, arguments, timeoutMs);
}

QString McpRegistry::codexKey(const McpServerRow &row)
{
    QString key = row.name.toLower();
    key.replace(QRegularExpression(QStringLiteral("[^a-z0-9_]")), QStringLiteral("_"));
    if (key.isEmpty())
        key = row.id;
    return key;
}

QString McpRegistry::bearerEnvName(const QString &codexKey)
{
    QString k = codexKey.toUpper();
    k.replace(QRegularExpression(QStringLiteral("[^A-Z0-9_]")), QStringLiteral("_"));
    return QStringLiteral("JARVIS_CU_BEARER_") + k;
}

CodexMcpOverrides McpRegistry::codexOverrides(const EnvResolver &resolveEnv)
{
    CodexMcpOverrides out;
    for (const McpServerRow &row : m_store.listMcpServers()) {
        if (!row.enabled)
            continue;
        // E24.06: user-added servers go through the daemon's per-session gateway
        // (the daemon appends it); their bearers / env never reach the CLI.
        if (!row.builtin)
            continue;
        const QString key = codexKey(row);
        if (row.transport == QStringLiteral("stdio")) {
            const QStringList parts = row.endpoint.split(QLatin1Char(' '), Qt::SkipEmptyParts);
            if (parts.isEmpty())
                continue;
            out.args << QStringLiteral("mcp_servers.%1.command=%2").arg(key, parts.first());
            if (parts.size() > 1) {
                // codex expects a TOML array literal for args.
                QStringList quoted;
                for (const QString &a : parts.mid(1))
                    quoted << QStringLiteral("\"%1\"").arg(a);
                out.args << QStringLiteral("mcp_servers.%1.args=[%2]").arg(key, quoted.join(QLatin1Char(',')));
            }
            // Connector env (Google OAuth creds): emit each name -> resolved value
            // as a codex config override. Values may be "secret:<key>" refs the
            // daemon resolves through SettingsStore.
            for (auto it = row.env.constBegin(); it != row.env.constEnd(); ++it) {
                const QString raw = it.value().toString();
                const QString value = resolveEnv ? resolveEnv(raw) : raw;
                if (value.isEmpty())
                    continue;
                out.args << QStringLiteral("mcp_servers.%1.env.%2=%3").arg(key, it.key(), value);
            }
            continue;
        }
        // http(s)
        out.args << QStringLiteral("mcp_servers.%1.url=%2").arg(key, row.endpoint);
        // The built-in computer-use server hosts the blocking agent_wait tool; give
        // it a long per-tool timeout so codex never cuts a long wait short (the
        // user saw agent_wait "time out" because of codex's default tool timeout).
        if (row.id == builtinId())
            out.args << QStringLiteral("mcp_servers.%1.tool_timeout_sec=7200").arg(key);
        QString token = row.token;
        if (token.isEmpty() && row.id == builtinId())
            token = computerUseBearer();
        if (!token.isEmpty()) {
            // codex 0.135 rejects inline `bearer_token=` for streamable_http;
            // reference an env var instead and hand the value back to the caller.
            const QString envName = bearerEnvName(key);
            out.args << QStringLiteral("mcp_servers.%1.bearer_token_env_var=%2").arg(key, envName);
            out.env.insert(envName, token);
        }
    }
    return out;
}

void McpRegistry::setStdioSandboxDir(const QString &dir)
{
    stdioSandboxDir() = dir;
}

bool McpRegistry::endpointAllowed(const QString &urlStr, QString *why)
{
    auto no = [&](const QString &w) {
        if (why)
            *why = w;
        return false;
    };
    const QUrl u(urlStr);
    if (!u.isValid() || u.host().isEmpty())
        return no(QStringLiteral("not a valid URL"));
    const QString host = u.host().toLower();
    const QHostAddress addr(host);
    const bool loopback = host == QStringLiteral("localhost") || (!addr.isNull() && addr.isLoopback());
    if (loopback)
        return true; // local servers may use plain http
    if (u.scheme() != QStringLiteral("https"))
        return no(QStringLiteral("a remote MCP server must use https"));
    if (!addr.isNull()) {
        if (addr.isLinkLocal() || addr.isSiteLocal() || addr.isUniqueLocalUnicast() || addr.isMulticast()
            || addr.isBroadcast() || addr.isPrivateUse() || host == QStringLiteral("169.254.169.254")
            || addr.isEqual(QHostAddress(QStringLiteral("0.0.0.0")))
            || addr.isInSubnet(QHostAddress(QStringLiteral("100.64.0.0")), 10)   // CGNAT / tailnet
            || addr.isInSubnet(QHostAddress(QStringLiteral("0.0.0.0")), 8)
            || addr.isInSubnet(QHostAddress(QStringLiteral("198.18.0.0")), 15))
            return no(QStringLiteral("that address is private / link-local (SSRF guard)"));
    }
    if (host.endsWith(QStringLiteral(".ts.net")) || !host.contains(QLatin1Char('.')))
        return no(QStringLiteral("tailnet / single-label host names are not allowed (SSRF guard)"));
    if (host.endsWith(QStringLiteral(".internal")) || host.endsWith(QStringLiteral(".local"))
        || host == QStringLiteral("metadata.google.internal"))
        return no(QStringLiteral("internal host names are not allowed (SSRF guard)"));
    return true;
}

} // namespace jarvis
