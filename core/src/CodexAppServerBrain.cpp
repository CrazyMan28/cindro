#include "jarvis/CodexAppServerBrain.h"
#include "jarvis/DataPaths.h"
#include "jarvis/CliResolve.h"
#include "jarvis/CodexBrain.h"
#include "jarvis/ControlTokens.h"
#include "jarvis/Redactor.h"

#include <QJsonArray>
#include <QDir>
#include <QJsonDocument>
#include <QProcessEnvironment>
#include <utility>

namespace jarvis {

namespace {
QString s(const QJsonObject &o, const char *k) { return o.value(QString::fromLatin1(k)).toString(); }
}

QList<NormalizedBrainEvent> parseAppServerMessage(const QJsonObject &msg)
{
    QList<NormalizedBrainEvent> out;
    const QString method = s(msg, "method");
    const QJsonObject p = msg.value(QStringLiteral("params")).toObject();
    if (method == QStringLiteral("thread/started")) {
        out << NormalizedBrainEvent::threadStarted(p.value(QStringLiteral("thread")).toObject().value(QStringLiteral("id")).toString());
    } else if (method == QStringLiteral("turn/started")) {
        out << NormalizedBrainEvent::turnStarted();
    } else if (method == QStringLiteral("item/agentMessage/delta")) {
        const QString text = s(p, "delta");
        if (!text.isEmpty())
            out << NormalizedBrainEvent(NormalizedBrainEvent::Kind::MessageDelta, {{QStringLiteral("text"), text}});
    } else if (method == QStringLiteral("item/started") || method == QStringLiteral("item/completed")) {
        const bool done = method == QStringLiteral("item/completed");
        const QJsonObject it = p.value(QStringLiteral("item")).toObject();
        const QString type = s(it, "type");
        const QString id = s(it, "id");
        if (type == QStringLiteral("agentMessage") && done) {
            out << NormalizedBrainEvent::message(QStringLiteral("assistant"), s(it, "text"));
        } else if (type == QStringLiteral("reasoning") && done) {
            QStringList parts;
            for (const QJsonValue &v : it.value(QStringLiteral("summary")).toArray())
                parts << (v.isString() ? v.toString() : v.toObject().value(QStringLiteral("text")).toString());
            if (!parts.join(QString()).trimmed().isEmpty())
                out << NormalizedBrainEvent::thinking(parts.join(QStringLiteral("\n")));
        } else if (type == QStringLiteral("commandExecution")) {
            const QJsonObject args{{QStringLiteral("command"), it.value(QStringLiteral("command"))},
                                   {QStringLiteral("cwd"), it.value(QStringLiteral("cwd"))}};
            if (!done)
                out << NormalizedBrainEvent::toolCall(id, QStringLiteral("shell"), args);
            else
                out << NormalizedBrainEvent::toolResult(id, it.value(QStringLiteral("exitCode")).toInt(0) == 0
                                                                && s(it, "status") != QStringLiteral("failed"),
                                                        s(it, "aggregatedOutput"));
        } else if (type == QStringLiteral("mcpToolCall") || type == QStringLiteral("dynamicToolCall")) {
            const QString name = (type == QStringLiteral("mcpToolCall") ? s(it, "server") + QStringLiteral("__") : QString()) + s(it, "tool");
            if (!done) {
                out << NormalizedBrainEvent::toolCall(id, name, it.value(QStringLiteral("arguments")).toObject());
            } else {
                const QJsonValue res = it.value(QStringLiteral("result"));
                const QJsonValue error = it.value(QStringLiteral("error"));
                QString txt = Redactor::redact(error.toObject().value(QStringLiteral("message")).toString());
                if (res.isString())
                    txt = res.toString();
                else if (res.isObject())
                    txt = QString::fromUtf8(QJsonDocument(res.toObject()).toJson(QJsonDocument::Compact));
                const bool ok = (error.isNull() || error.isUndefined()) &&
                    !res.toObject().value(QStringLiteral("isError")).toBool();
                out << NormalizedBrainEvent::toolResult(id, ok && s(it, "status") != QStringLiteral("failed"),
                                                        txt, name, it.value(QStringLiteral("arguments")).toObject());
            }
        } else if (type == QStringLiteral("fileChange") && done) {
            for (const QJsonValue &v : it.value(QStringLiteral("changes")).toArray()) {
                const QJsonObject c = v.toObject();
                out << NormalizedBrainEvent::diff(s(c, "path"), s(c, "diff").isEmpty() ? s(c, "unified_diff") : s(c, "diff"));
            }
        } else if (type == QStringLiteral("webSearch") && !done) {
            out << NormalizedBrainEvent::toolCall(id, QStringLiteral("web_search"), QJsonObject{{QStringLiteral("query"), it.value(QStringLiteral("query"))}});
        } else if (type == QStringLiteral("webSearch") && done) {
            out << NormalizedBrainEvent::toolResult(id, true, QStringLiteral("searched"));
        }
    } else if (method == QStringLiteral("thread/tokenUsage/updated")) {
        const QJsonObject last = p.value(QStringLiteral("tokenUsage")).toObject().value(QStringLiteral("last")).toObject();
        out << NormalizedBrainEvent::usage(QJsonObject{{QStringLiteral("input_tokens"), last.value(QStringLiteral("inputTokens"))},
                                                       {QStringLiteral("output_tokens"), last.value(QStringLiteral("outputTokens"))},
                                                       {QStringLiteral("cached_input_tokens"), last.value(QStringLiteral("cachedInputTokens"))}});
    } else if (method == QStringLiteral("account/rateLimits/updated")) {
        // REPORTED by ChatGPT: the primary (5 h) window and its reset.
        const QJsonObject rl = p.value(QStringLiteral("rateLimits")).toObject();
        const QJsonObject prim = rl.value(QStringLiteral("primary")).toObject();
        const qint64 reset = qint64(prim.value(QStringLiteral("resetsAt")).toDouble()) * 1000;
        const int used = prim.value(QStringLiteral("usedPercent")).toInt();
        out << NormalizedBrainEvent::usage(QJsonObject{
            {QStringLiteral("rate_limit"), QJsonObject{{QStringLiteral("status"), used >= 100 ? QStringLiteral("limited") : QStringLiteral("allowed")},
                                                       {QStringLiteral("used_percent"), used},
                                                       {QStringLiteral("resets_at"), used >= 100 ? reset : qint64(0)},
                                                       {QStringLiteral("type"), s(rl, "limitName").isEmpty() ? QStringLiteral("primary") : s(rl, "limitName")},
                                                       {QStringLiteral("source"), QStringLiteral("reported")}}}});
    } else if (method == QStringLiteral("turn/completed")) {
        const QJsonObject turn = p.value(QStringLiteral("turn")).toObject();
        const QString st = s(turn, "status");
        if (st == QStringLiteral("failed"))
            out << NormalizedBrainEvent::error(turn.value(QStringLiteral("error")).toObject().value(QStringLiteral("message")).toString(QStringLiteral("turn failed")));
        NormalizedBrainEvent f = NormalizedBrainEvent::final_();
        if (st == QStringLiteral("interrupted"))
            f.fields.insert(QStringLiteral("cancelled"), true);
        out << f;
    } else if (method == QStringLiteral("error")) {
        out << NormalizedBrainEvent::error(p.value(QStringLiteral("error")).toObject().value(QStringLiteral("message")).toString(s(p, "message")));
    }
    return out;
}

CodexAppServerBrain::CodexAppServerBrain(Options opts, QObject *parent) : Brain(parent), m_opts(std::move(opts))
{
    m_threadId = m_opts.resumeThreadId;
    m_turnTimeout.setSingleShot(true);
    connect(&m_turnTimeout, &QTimer::timeout, this, [this] {
        emit event(sessionId(), NormalizedBrainEvent::error(QStringLiteral("Codex did not finish the turn before the timeout. Retry or switch providers.")));
        if (m_proc)
            m_proc->kill();
        finishTurn();
    });
}

CodexAppServerBrain::~CodexAppServerBrain()
{
    if (m_proc) {
        m_proc->disconnect(this);
        m_proc->kill();
        m_proc->waitForFinished(2000);
    }
}

QStringList CodexAppServerBrain::buildArgs() const
{
    QStringList args;
    for (const QString &c : m_opts.configOverrides)
        args << QStringLiteral("-c") << c;
    if (!m_opts.codexHome.isEmpty() && m_opts.forceChatGptLogin)
        args << QStringLiteral("-c") << QStringLiteral("forced_login_method=\"chatgpt\"");
    args << QStringLiteral("app-server");
    return args;
}

void CodexAppServerBrain::ensureStarted()
{
    if (m_proc)
        return;
    m_proc = new QProcess(this);
    QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
    ControlTokens::scrubChildEnvironment(env);
    if (!m_opts.codexHome.isEmpty()) {
        env.insert(QStringLiteral("CODEX_HOME"), CodexBrain::prepareIsolatedHome(m_opts.codexHome, false, m_opts.workspace.enabled()));
        if (m_opts.forceChatGptLogin)
            env.remove(QStringLiteral("OPENAI_API_KEY"));
    }
    for (auto it = m_opts.extraEnv.cbegin(); it != m_opts.extraEnv.cend(); ++it)
        env.insert(it.key(), it.value());
    m_proc->setProcessEnvironment(env);
    if (!m_opts.cwd.isEmpty())
        m_proc->setWorkingDirectory(m_opts.cwd);
    connect(m_proc, &QProcess::readyReadStandardOutput, this, &CodexAppServerBrain::onStdout);
    connect(m_proc, &QProcess::readyReadStandardError, this, [this] {
        if (m_proc)
            m_proc->readAllStandardError();
    });
    connect(m_proc, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart)
            processStopped(QStringLiteral("Codex app-server could not start: ") + m_proc->errorString());
    });
    connect(m_proc, &QProcess::finished, this, [this](int, QProcess::ExitStatus) {
        processStopped(QStringLiteral("Codex app-server exited"));
    });
    QString program = m_opts.program;
    QStringList args = buildArgs();
    resolveCliLaunch(program, args);
    QStringList runtimeFiles;
    if (m_opts.workspace.enabled()) {
        const QString attachments = dataDir() + QStringLiteral("/attachments/") + m_sessionId;
        if (!QDir().mkpath(attachments)) {
            processStopped(QStringLiteral("could not prepare the worker attachment directory"));
            return;
        }
        runtimeFiles << attachments;
    }
    QString scopeError;
    if (!m_opts.workspace.wrap(*m_proc, program, args, runtimeFiles, &scopeError)) {
        processStopped(scopeError);
        return;
    }
    m_proc->start(program, args);
    if (!m_proc)
        return;
    QJsonObject params{{QStringLiteral("clientInfo"), QJsonObject{{QStringLiteral("name"), QStringLiteral("cindro")},
        {QStringLiteral("title"), QStringLiteral("Cindro")}, {QStringLiteral("version"), QStringLiteral("1")}}}};
    if (!m_accountOnly && !m_opts.useLocalEnvironment)
        params.insert(QStringLiteral("capabilities"), QJsonObject{{QStringLiteral("experimentalApi"), true}});
    request(QStringLiteral("initialize"), params);
}

void CodexAppServerBrain::processStopped(const QString &error)
{
    m_proc->deleteLater();
    m_proc = nullptr;
    m_initialized = false;
    m_threadRequested = false;
    m_buf.clear();
    const auto pending = std::exchange(m_pending, {});
    settleSteer(QStringLiteral("unconfirmed"));
    const auto queued = std::exchange(m_accountQueue, {});
    for (const QString &method : pending)
        if (method.startsWith(QStringLiteral("account/")) || method == QStringLiteral("model/list"))
            emit accountResult(method, QJsonObject(), error);
    for (const auto &request : queued)
        emit accountResult(request.first, QJsonObject(), error);
    if (m_busy) {
        emit event(sessionId(), NormalizedBrainEvent::error(error));
        finishTurn();
    }
}

bool CodexAppServerBrain::steer(const QString &token, const QString &expectedTurnId, const QString &text)
{
    if (!m_busy || !m_proc || m_proc->state() != QProcess::Running || m_threadId.isEmpty() ||
        m_turnId.isEmpty() || expectedTurnId != m_turnId || token.trimmed().isEmpty() ||
        text.trimmed().isEmpty() || m_steerRequestId)
        return false;
    m_steerToken = token;
    m_steerTurnId = expectedTurnId;
    const QJsonArray input{QJsonObject{{QStringLiteral("type"), QStringLiteral("text")}, {QStringLiteral("text"), text}}};
    m_steerRequestId = request(QStringLiteral("turn/steer"), {{QStringLiteral("threadId"), m_threadId},
        {QStringLiteral("expectedTurnId"), expectedTurnId}, {QStringLiteral("input"), input}});
    const qint64 requestId = m_steerRequestId;
    QTimer::singleShot(30000, this, [this, requestId] {
        if (m_steerRequestId == requestId) settleSteer(QStringLiteral("unconfirmed"));
    });
    return true;
}

void CodexAppServerBrain::settleSteer(const QString &status)
{
    if (!m_steerRequestId) return;
    m_pending.remove(m_steerRequestId);
    m_steerRequestId = 0;
    const QString token = std::exchange(m_steerToken, {});
    m_steerTurnId.clear();
    emit steerResult(token, status);
}

qint64 CodexAppServerBrain::request(const QString &method, const QJsonObject &params)
{
    const qint64 id = m_nextId++;
    m_pending.insert(id, method);
    QJsonObject o{{QStringLiteral("jsonrpc"), QStringLiteral("2.0")}, {QStringLiteral("id"), id},
                        {QStringLiteral("method"), method}, {QStringLiteral("params"), params}};
    // This app-server method takes no params (an object is a protocol error).
    if (method == QStringLiteral("config/mcpServer/reload"))
        o.remove(QStringLiteral("params"));
    if (m_proc)
        m_proc->write(QJsonDocument(o).toJson(QJsonDocument::Compact) + '\n');
    return id;
}

void CodexAppServerBrain::notify(const QString &method, const QJsonObject &params)
{
    const QJsonObject o{{QStringLiteral("jsonrpc"), QStringLiteral("2.0")}, {QStringLiteral("method"), method},
                        {QStringLiteral("params"), params}};
    if (m_proc)
        m_proc->write(QJsonDocument(o).toJson(QJsonDocument::Compact) + '\n');
}

QJsonObject CodexAppServerBrain::threadParams() const
{
    QJsonObject tp{{QStringLiteral("approvalPolicy"), QStringLiteral("never")},
                   {QStringLiteral("sandbox"), m_opts.sandbox},
                   {QStringLiteral("serviceName"), QStringLiteral("cindro")}};
    if (!m_opts.cwd.isEmpty())
        tp.insert(QStringLiteral("cwd"), m_opts.cwd);
    if (!m_opts.model.isEmpty())
        tp.insert(QStringLiteral("model"), m_opts.model);
    if (!m_botInstructions.isEmpty())
        tp.insert(QStringLiteral("baseInstructions"), m_botInstructions);
    if (!m_devInstructions.trimmed().isEmpty())
        tp.insert(QStringLiteral("developerInstructions"), m_devInstructions.trimmed());
    return tp;
}

void CodexAppServerBrain::accountRequest(const QString &method, const QJsonObject &params)
{
    if (!m_initialized || !m_proc) {
        m_accountQueue.append({method, params});
        ensureStarted();
        return;
    }
    request(method, params);
}

void CodexAppServerBrain::send(const QString &text, const QStringList &images)
{
    m_queuedText = text;
    m_queuedImages = images;
    m_busy = true;
    if (m_opts.turnTimeoutMs > 0)
        m_turnTimeout.start(m_opts.turnTimeoutMs);
    ensureStarted();
    if (m_initialized && !m_threadId.isEmpty() && m_proc)
        prepareTurn();
    else if (m_initialized && m_threadId.isEmpty() && !m_threadRequested && m_proc) {
        // a previous thread/start failed: try again with the full settings
        m_threadRequested = true;
        request(QStringLiteral("thread/start"), threadParams());
    }
    // else: started from the initialize / thread responses below
}

void CodexAppServerBrain::invalidateGatewayTools()
{
    m_gatewayToolsDirty = true;
}

void CodexAppServerBrain::prepareTurn()
{
    if (m_gatewayToolsDirty) {
        m_gatewayToolsDirty = false;
        request(QStringLiteral("config/mcpServer/reload"), {});
        return;
    }
    startTurn();
}

void CodexAppServerBrain::startTurn()
{
    QJsonArray input{QJsonObject{{QStringLiteral("type"), QStringLiteral("text")}, {QStringLiteral("text"), m_queuedText}}};
    for (const QString &img : m_queuedImages)
        input.append(img.startsWith(QStringLiteral("data:")) || img.startsWith(QStringLiteral("http"))
                         ? QJsonObject{{QStringLiteral("type"), QStringLiteral("image")}, {QStringLiteral("url"), img}}
                         : QJsonObject{{QStringLiteral("type"), QStringLiteral("localImage")}, {QStringLiteral("path"), img}});
    QJsonObject p{{QStringLiteral("threadId"), m_threadId}, {QStringLiteral("input"), input}};
    // An empty environment list leaves the sandbox in place while removing
    // provider-native filesystem tools. Cindro MCP runs outside this environment.
    if (!m_opts.useLocalEnvironment)
        p.insert(QStringLiteral("environments"), QJsonArray{});
    if (!m_opts.effort.isEmpty())
        p.insert(QStringLiteral("effort"), m_opts.effort);
    if (!m_opts.model.isEmpty())
        p.insert(QStringLiteral("model"), m_opts.model);
    m_queuedText.clear();
    m_queuedImages.clear();
    request(QStringLiteral("turn/start"), p);
}

void CodexAppServerBrain::cancel()
{
    if (!m_busy)
        return;
    if (!m_turnId.isEmpty()) {
        request(QStringLiteral("turn/interrupt"), {{QStringLiteral("threadId"), m_threadId}, {QStringLiteral("turnId"), m_turnId}});
    } else {
        m_queuedText.clear();
        m_queuedImages.clear();
        if (m_proc)
            m_proc->kill();
        finishTurn();
    }
}

void CodexAppServerBrain::setSystemPromptAppend(const QString &text)
{
    if (text.isEmpty())
        return;
    m_devInstructions += (m_devInstructions.isEmpty() ? QString() : QStringLiteral("\n\n")) + text;
}

void CodexAppServerBrain::setBotInstructions(const QString &text)
{
    if (m_botInstructions == text)
        return;
    Brain::setBotInstructions(text);
    if (m_proc && !m_busy) {
        // Thread instructions are set at start/resume, not turn/start.
        // Reopen the existing provider thread with the changed bot identity.
        m_proc->disconnect(this);
        m_proc->kill();
        m_proc->waitForFinished(2000);
        processStopped(QStringLiteral("Cindro bot instructions changed"));
    }
}

void CodexAppServerBrain::onStdout()
{
    m_buf += m_proc->readAllStandardOutput();
    int nl;
    while ((nl = m_buf.indexOf('\n')) >= 0) {
        const QByteArray line = m_buf.left(nl).trimmed();
        m_buf.remove(0, nl + 1);
        if (line.isEmpty())
            continue;
        const QJsonObject msg = QJsonDocument::fromJson(line).object();
        if (!msg.isEmpty())
            handle(msg);
    }
}

void CodexAppServerBrain::handle(const QJsonObject &msg)
{
    // A response to one of our requests.
    if (msg.contains(QStringLiteral("id")) && !msg.contains(QStringLiteral("method"))) {
        const qint64 id = msg.value(QStringLiteral("id")).toInteger();
        const QString method = m_pending.take(id);
        if (method == QStringLiteral("turn/steer")) {
            if (id != m_steerRequestId) return;
            if (msg.contains(QStringLiteral("error"))) settleSteer(QStringLiteral("rejected"));
            else if (m_busy && m_turnId == m_steerTurnId &&
                     msg.value(QStringLiteral("result")).toObject().value(QStringLiteral("turnId")).toString() == m_steerTurnId)
                settleSteer(QStringLiteral("accepted"));
            else settleSteer(QStringLiteral("unconfirmed"));
            return;
        }
        if (method.isEmpty()) return; // late or unknown replies cannot affect the current turn
        if (method == QStringLiteral("config/mcpServer/reload")) {
            if (msg.contains(QStringLiteral("error"))) {
                // Older CLIs can still execute the stable remote entry points.
                // Retry refresh next turn without dropping this user's message.
                m_gatewayToolsDirty = true;
                qWarning("codex app-server could not refresh MCP tools: %s", qPrintable(
                    msg.value(QStringLiteral("error")).toObject().value(QStringLiteral("message")).toString()));
            }
            if (m_busy && !m_queuedText.isEmpty())
                startTurn();
            return;
        }
        if (method.startsWith(QStringLiteral("account/")) || method == QStringLiteral("model/list")) {
            emit accountResult(method, msg.value(QStringLiteral("result")).toObject(),
                               msg.value(QStringLiteral("error")).toObject().value(QStringLiteral("message")).toString());
            return;
        }
        if (msg.contains(QStringLiteral("error"))) {
            emit event(sessionId(), NormalizedBrainEvent::error(
                                        QStringLiteral("codex app-server %1: %2")
                                            .arg(method, msg.value(QStringLiteral("error")).toObject().value(QStringLiteral("message")).toString())));
            if (method == QStringLiteral("thread/resume") && m_opts.requireResume) {
                m_threadRequested = false;
                m_proc->kill();
                finishTurn();
                return;
            }
            if (method == QStringLiteral("thread/resume")) {
                m_threadId.clear(); // the old thread is gone: start a fresh one, same settings
                m_threadRequested = true;
                request(QStringLiteral("thread/start"), threadParams());
                return;
            }
            if (method == QStringLiteral("thread/start"))
                m_threadRequested = false; // the next send retries
            if (method == QStringLiteral("initialize") && m_proc) {
                // never initialized: restart the process on the next send
                m_proc->kill();
            }
            finishTurn();
            return;
        }
        const QJsonObject r = msg.value(QStringLiteral("result")).toObject();
        if (method == QStringLiteral("initialize")) {
            m_initialized = true;
            notify(QStringLiteral("initialized"), QJsonObject{});
            for (const auto &q : std::as_const(m_accountQueue))
                request(q.first, q.second);
            m_accountQueue.clear();
            if (m_accountOnly)
                return;
            QJsonObject tp = threadParams();
            m_threadRequested = true;
            if (!m_threadId.isEmpty()) {
                tp.insert(QStringLiteral("threadId"), m_threadId);
                request(QStringLiteral("thread/resume"), tp);
            } else {
                request(QStringLiteral("thread/start"), tp);
            }
        } else if (method == QStringLiteral("thread/start") || method == QStringLiteral("thread/resume")) {
            const QString tid = r.value(QStringLiteral("thread")).toObject().value(QStringLiteral("id")).toString();
            if (!tid.isEmpty() && tid != m_threadId) {
                m_threadId = tid;
                emit event(sessionId(), NormalizedBrainEvent::threadStarted(tid));
            }
            if (!tid.isEmpty())
                emit providerThreadOpened(method == QStringLiteral("thread/resume"));
            if (m_busy && !m_queuedText.isEmpty())
                prepareTurn();
        } else if (method == QStringLiteral("turn/start")) {
            m_turnId = r.value(QStringLiteral("turn")).toObject().value(QStringLiteral("id")).toString();
        }
        return;
    }
    // A server -> client REQUEST (approvals etc.): Cindro's policy gates tools
    // itself, so the app-server runs approvalPolicy=never; anything that still
    // asks is declined (fail closed) instead of hanging the turn.
    if (msg.contains(QStringLiteral("id")) && msg.contains(QStringLiteral("method"))) {
        const QJsonObject reply{{QStringLiteral("jsonrpc"), QStringLiteral("2.0")}, {QStringLiteral("id"), msg.value(QStringLiteral("id"))},
                                {QStringLiteral("result"), QJsonObject{{QStringLiteral("decision"), QStringLiteral("decline")}}}};
        if (m_proc)
            m_proc->write(QJsonDocument(reply).toJson(QJsonDocument::Compact) + '\n');
        return;
    }
    const QString method = msg.value(QStringLiteral("method")).toString();
    if (method.startsWith(QStringLiteral("account/")))
        emit accountNotice(method, msg.value(QStringLiteral("params")).toObject());
    if (method == QStringLiteral("thread/started")) {
        // also reported in the thread/start response; emitted once there
        return;
    }
    for (const NormalizedBrainEvent &ev : parseAppServerMessage(msg))
        emit event(sessionId(), ev);
    if (method == QStringLiteral("turn/completed"))
        finishTurn();
}

void CodexAppServerBrain::finishTurn()
{
    if (!m_busy)
        return;
    m_busy = false;
    settleSteer(QStringLiteral("unconfirmed"));
    m_turnTimeout.stop();
    m_turnId.clear();
    emit turnFinished(sessionId());
}

} // namespace jarvis
