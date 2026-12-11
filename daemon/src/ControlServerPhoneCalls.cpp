// Phone calls, custom path (docs/PHONE_CALLS_PLAN.md).
//
// The vendored phone server (phone/server) owns audio: VAD, Mistral STT and TTS,
// Twilio media. It already treats an extension whose owner is an "agent" as a
// remote agent that may connect over /ws. This file makes the daemon that agent
// for every provisioned bot extension (exec = 101, specialists = 2000+):
//
//   incoming_call      -> gate -> call_accept, bind the call to the bot's chat
//   transcript_final   -> a user turn in the bot's standing chat (talker)
//   talker send_message -> call_message{synthesize:true} -> spoken by the server
//   call_end/...       -> a "call" card in the chat + phone.call.changed
//
// Outbound: phone.call.place (the user pressed "Call me") and the talker tool
// call_user both send `dial` from the bot's extension; bot-initiated calls pass
// PhoneCallGate (Phone Permissions, quiet hours, rate limits, approval).

#include "ControlServer.h"
#include "PhoneEnv.h"

#include "jarvis/Config.h"
#include "jarvis/DataPaths.h"
#include "jarvis/VoiceService.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRandomGenerator>
#include <QRegularExpression>
#include <QSaveFile>
#include <QStandardPaths>
#include <QTime>
#include <QTimer>
#include <QWebSocket>

namespace jarvis {

namespace {

constexpr int kMaxTranscriptLines = 40;
constexpr int kMaxSpokenChars = 700;
constexpr int kScreeningTurns = 3;
constexpr qint64 kDialApprovalTtlMs = 10LL * 60 * 1000;
const char *kUserExtension = "100";
const char *kPstnExtension = "700";

QString randomToken()
{
    QByteArray bytes(32, Qt::Uninitialized);
    QRandomGenerator::system()->fillRange(reinterpret_cast<quint32 *>(bytes.data()),
                                          bytes.size() / int(sizeof(quint32)));
    return QString::fromLatin1(bytes.toBase64(QByteArray::Base64UrlEncoding | QByteArray::OmitTrailingEquals));
}

bool weakToken(const QString &token)
{
    return token.size() < 32 || token.startsWith(QStringLiteral("change-me"));
}

QString frame(const QJsonObject &o)
{
    return QString::fromUtf8(QJsonDocument(o).toJson(QJsonDocument::Compact));
}

// What a talker wrote, made sayable: no markdown, links or code, one paragraph.
QString speakable(QString text)
{
    static const QRegularExpression code(QStringLiteral("```.*?```"),
                                         QRegularExpression::DotMatchesEverythingOption);
    static const QRegularExpression link(QStringLiteral("\\[([^\\]]+)\\]\\([^)]+\\)"));
    static const QRegularExpression url(QStringLiteral("https?://\\S+"));
    static const QRegularExpression marks(QStringLiteral("[*_`#>|~]+"));
    static const QRegularExpression bullet(QStringLiteral("(^|\\n)\\s*[-•]\\s+"));
    text.replace(code, QStringLiteral(" (code omitted) "));
    text.replace(link, QStringLiteral("\\1"));
    text.replace(url, QStringLiteral("a link"));
    text.replace(bullet, QStringLiteral("\\1"));
    text.replace(marks, QString());
    text = text.simplified();
    if (text.size() > kMaxSpokenChars) {
        const int cut = text.lastIndexOf(QLatin1Char('.'), kMaxSpokenChars);
        text = text.left(cut > 200 ? cut + 1 : kMaxSpokenChars)
             + QStringLiteral(" The rest is in the chat.");
    }
    return text;
}

// Where the built phone server lives: the installed unit's WorkingDirectory
// first (install.sh writes the checkout path there), then dev/installed layouts.
QString phoneServerDir()
{
    QStringList candidates;
    const QString fromEnv = qEnvironmentVariable("JARVIS_PHONE_SERVER_DIR");
    if (!fromEnv.isEmpty())
        candidates << fromEnv;
    QFile unit(QDir::homePath() + QStringLiteral("/.config/systemd/user/jarvis-phone.service"));
    if (unit.open(QIODevice::ReadOnly | QIODevice::Text)) {
        for (const QByteArray &line : unit.readAll().split('\n')) {
            const QString l = QString::fromUtf8(line).trimmed();
            if (l.startsWith(QStringLiteral("WorkingDirectory=")))
                candidates << l.mid(17).replace(QStringLiteral("%h"), QDir::homePath());
        }
    }
    const QString exeDir = QCoreApplication::applicationDirPath();
    // Windows payload: {app}\phone-server\dist (build.ps1 stages no package.json).
    candidates << QDir(exeDir).absoluteFilePath(QStringLiteral("phone-server"))
               << QDir(exeDir).absoluteFilePath(QStringLiteral("../../phone/server"))
               << QDir(exeDir).absoluteFilePath(QStringLiteral("../phone/server"))
               << QDir(exeDir).absoluteFilePath(QStringLiteral("../share/jarvis/phone/server"))
               << QDir::homePath() + QStringLiteral("/.local/share/jarvis/phone/server");
    for (const QString &c : std::as_const(candidates))
        if (QFileInfo::exists(QDir(c).absoluteFilePath(QStringLiteral("package.json"))) ||
            QFileInfo::exists(QDir(c).absoluteFilePath(QStringLiteral("dist/main.js"))))
            return QDir(c).absolutePath();
    return {};
}

// Node for a phone server the daemon runs itself: the Windows installer's
// portable runtime ({app}\node\node.exe) first, then PATH.
QString phoneNodeBinary()
{
    const QString exeDir = QCoreApplication::applicationDirPath();
    for (const QString &c : {QStringLiteral("node/node.exe"), QStringLiteral("node/node"),
                             QStringLiteral("node/bin/node")}) {
        const QString p = QDir(exeDir).absoluteFilePath(c);
        if (QFileInfo(p).isExecutable())
            return p;
    }
    return QStandardPaths::findExecutable(QStringLiteral("node"));
}

bool phoneSystemdUnitInstalled()
{
#if defined(Q_OS_LINUX)
    return QFileInfo::exists(QDir::homePath() + QStringLiteral("/.config/systemd/user/jarvis-phone.service"));
#else
    return false;
#endif
}

QString callSettingsPath()
{
    return Config::configDir() + QStringLiteral("/phone-calls.json");
}

QJsonObject loadCallSettings()
{
    QFile f(callSettingsPath());
    if (!f.open(QIODevice::ReadOnly))
        return {};
    return QJsonDocument::fromJson(f.readAll()).object();
}

bool saveCallSettings(const QJsonObject &o, QString *err)
{
    QSaveFile f(callSettingsPath());
    if (!f.open(QIODevice::WriteOnly) || f.write(QJsonDocument(o).toJson()) < 0 || !f.commit()) {
        if (err)
            *err = f.errorString();
        return false;
    }
    return true;
}

int minuteOfDayNow()
{
    const QTime t = QTime::currentTime();
    return t.hour() * 60 + t.minute();
}

} // namespace

QJsonObject ControlServer::PhoneCall::toJson(const QString &botName) const
{
    const qint64 end = endedAt > 0 ? endedAt : QDateTime::currentMSecsSinceEpoch();
    return {{QStringLiteral("call_id"), id},
            {QStringLiteral("bot_id"), botId},
            {QStringLiteral("bot_name"), botName},
            {QStringLiteral("extension"), extension},
            {QStringLiteral("session_id"), sessionId},
            {QStringLiteral("peer"), peer},
            {QStringLiteral("peer_label"), peer == QLatin1String(kPstnExtension)
                                               ? QStringLiteral("Phone line") : QStringLiteral("You")},
            {QStringLiteral("direction"), direction},
            {QStringLiteral("state"), state},
            {QStringLiteral("reason"), screening ? QString() : reason},
            {QStringLiteral("origin"), origin},
            {QStringLiteral("outcome"), outcome},
            {QStringLiteral("screening"), screening},
            {QStringLiteral("started_at"), startedAt},
            {QStringLiteral("answered_at"), answeredAt},
            {QStringLiteral("ended_at"), endedAt},
            {QStringLiteral("duration_s"), answeredAt > 0 ? int((end - answeredAt) / 1000) : 0},
            {QStringLiteral("transcript"), QJsonArray::fromStringList(transcript)}};
}

// ---------------------------------------------------------------------------
// phone.setup
// ---------------------------------------------------------------------------

Response ControlServer::handlePhoneSetup(const Request &req)
{
    const QString action = req.params.value(QStringLiteral("action")).toString(QStringLiteral("status"));
    const QString envPath = Config::configDir() + QStringLiteral("/phone.env");
    const QString agentsPath = Config::configDir() + QStringLiteral("/phone-agents.json");
    const QString repoServer = phoneServerDir();

    const auto status = [&]() {
        const PhoneEnv env = readPhoneEnv();
        const bool envPresent = QFileInfo::exists(envPath);
        const bool tokensOk = !weakToken(env.adminToken) && !weakToken(env.deviceToken) &&
                              !weakToken(env.agentToken);
        const bool mistral = !m_settings.apiKey(QStringLiteral("mistral")).isEmpty();
        const bool node = !QStandardPaths::findExecutable(QStringLiteral("node")).isEmpty();
        const bool built = !repoServer.isEmpty() && QFileInfo::exists(repoServer + QStringLiteral("/dist/main.js"));
        const QString unit = QDir::homePath() + QStringLiteral("/.config/systemd/user/jarvis-phone.service");
        QJsonArray bots;
        for (auto it = m_phoneBotExtensions.constBegin(); it != m_phoneBotExtensions.constEnd(); ++it) {
            const auto bot = m_team.isOpen() ? m_team.bot(it.key()) : std::nullopt;
            bots.append(QJsonObject{{QStringLiteral("bot_id"), it.key()},
                                    {QStringLiteral("name"), bot ? bot->name : it.key()},
                                    {QStringLiteral("extension"), it.value()},
                                    {QStringLiteral("online"), m_phoneAgentOnline.contains(it.value())}});
        }
        const auto step = [](const QString &id, const QString &label, bool ok, const QString &fix) {
            return QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("label"), label},
                               {QStringLiteral("ok"), ok}, {QStringLiteral("fix"), ok ? QString() : fix}};
        };
        QJsonArray steps;
        steps.append(step(QStringLiteral("mistral"), QStringLiteral("Mistral key for speech"), mistral,
                          QStringLiteral("Add a Mistral API key in Settings › API keys.")));
        steps.append(step(QStringLiteral("node"), QStringLiteral("Node.js installed"), node,
                          QStringLiteral("Install Node.js 20 or newer.")));
        steps.append(step(QStringLiteral("server"), QStringLiteral("Phone server built"), built,
                          QStringLiteral("Run: cd phone/server && npm ci && npm run build")));
        steps.append(step(QStringLiteral("env"), QStringLiteral("Phone settings written"), envPresent && tokensOk,
                          QStringLiteral("Press Set up calling.")));
        Q_UNUSED(unit);
        steps.append(step(QStringLiteral("reachable"), QStringLiteral("Phone server running"), m_phoneAuthenticated,
                          phoneSystemdUnitInstalled()
                              ? QStringLiteral("Start it: systemctl --user enable --now jarvis-phone")
                              : QStringLiteral("Press Set up calling: Cindro starts the phone server itself.")));
        steps.append(step(QStringLiteral("bots"), QStringLiteral("Bots answer their extensions"),
                          !m_phoneAgentOnline.isEmpty(),
                          QStringLiteral("Waits for the phone server; bots connect on their own.")));
        bool ready = true;
        for (const QJsonValue &s : std::as_const(steps))
            ready = ready && s.toObject().value(QStringLiteral("ok")).toBool();
        return QJsonObject{{QStringLiteral("ready"), ready},
                           {QStringLiteral("configured"), envPresent && tokensOk},
                           {QStringLiteral("steps"), steps},
                           {QStringLiteral("bots"), bots},
                           {QStringLiteral("user_extension"), QLatin1String(kUserExtension)},
                           {QStringLiteral("server_port"), env.port},
                           {QStringLiteral("managed"), !phoneSystemdUnitInstalled()}};
    };

    if (action == QStringLiteral("status"))
        return Response::success(req.id, status());
    if (action != QStringLiteral("apply"))
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("action must be status or apply"));

    const QString mistralKey = m_settings.apiKey(QStringLiteral("mistral"));
    if (mistralKey.isEmpty())
        return Response::failure(req.id, QStringLiteral("mistral_key_missing"),
                                 QStringLiteral("Add a Mistral API key in Settings › API keys first. Calls use it to hear and speak."));

    const PhoneEnv env = readPhoneEnv();
    const bool exposeTailnet = req.params.value(QStringLiteral("expose_tailnet")).toBool();
    QMap<QString, QString> kv;
    // Keep strong existing tokens: rotating them would log out a paired phone app.
    if (weakToken(env.adminToken)) kv.insert(QStringLiteral("ADMIN_TOKEN"), randomToken());
    if (weakToken(env.deviceToken)) kv.insert(QStringLiteral("DEVICE_TOKEN"), randomToken());
    if (weakToken(env.agentToken)) kv.insert(QStringLiteral("AGENT_TOKEN"), randomToken());
    kv.insert(QStringLiteral("SERVER_PORT"), env.port.isEmpty() ? QStringLiteral("8801") : env.port);
    kv.insert(QStringLiteral("SERVER_HOST"), exposeTailnet ? QStringLiteral("0.0.0.0") : QStringLiteral("127.0.0.1"));
    kv.insert(QStringLiteral("DATABASE_URL"), QStringLiteral("file:") + dataDir() + QStringLiteral("/phone.sqlite"));
    kv.insert(QStringLiteral("PRODUCTION_MODE"), QStringLiteral("true"));
    kv.insert(QStringLiteral("MISTRAL_API_KEY"), mistralKey);
    kv.insert(QStringLiteral("MISTRAL_REAL_AUDIO"), QStringLiteral("true"));
    kv.insert(QStringLiteral("MISTRAL_STT_MODEL"), QStringLiteral("voxtral-mini-transcribe-3-0"));
    kv.insert(QStringLiteral("MISTRAL_TTS_MODEL"), QStringLiteral("voxtral-mini-tts-3-0"));
    kv.insert(QStringLiteral("MISTRAL_TTS_VOICE_ID"), VoiceService::defaultVoice());
    // No agents.config.json entry may spawn a separate brain for a bot's
    // extension: the daemon answers them all.
    kv.insert(QStringLiteral("AGENTS_CONFIG_PATH"), agentsPath);
    QString err;
    if (!writePhoneEnvKeys(kv, &err))
        return Response::failure(req.id, QStringLiteral("write_error"), QStringLiteral("Could not write phone.env: ") + err);
    if (!QFileInfo::exists(agentsPath)) {
        QSaveFile f(agentsPath);
        if (!f.open(QIODevice::WriteOnly) ||
            f.write(QByteArrayLiteral("{\"version\":1,\"agents\":[]}\n")) < 0 || !f.commit())
            return Response::failure(req.id, QStringLiteral("write_error"),
                                     QStringLiteral("Could not write phone-agents.json: ") + f.errorString());
    }
    m_audit.record(QStringLiteral("phone.setup"), true, QStringLiteral("high"),
                   QStringLiteral("wrote phone.env (%1 key(s), host %2)").arg(kv.size())
                       .arg(kv.value(QStringLiteral("SERVER_HOST"))));
    const bool restarted = restartPhoneServer();
    // The bridges retry on their own; nudge them so setup doesn't wait a minute.
    schedulePhoneWsReconnect(restarted ? 3000 : 500);
    QJsonObject r = status();
    r.insert(QStringLiteral("restarted"), restarted);
    r.insert(QStringLiteral("note"), restarted
        ? QStringLiteral("Phone settings saved. The phone service is restarting.")
        : QStringLiteral("Phone settings saved. Start the phone service to finish."));
    return Response::success(req.id, r);
}

// ---------------------------------------------------------------------------
// Agent sockets (one per bot extension)
// ---------------------------------------------------------------------------

QString ControlServer::phoneBotForExtension(const QString &extension) const
{
    for (auto it = m_phoneBotExtensions.constBegin(); it != m_phoneBotExtensions.constEnd(); ++it)
        if (it.value() == extension)
            return it.key();
    return {};
}

void ControlServer::disconnectPhoneCallAgents()
{
    const auto sockets = m_phoneAgentSockets;
    m_phoneAgentSockets.clear();
    m_phoneAgentOnline.clear();
    for (QWebSocket *ws : sockets) {
        ws->disconnect(this);
        ws->close();
        ws->deleteLater();
    }
    const auto calls = m_phoneCalls.keys();
    for (const QString &id : calls)
        finishPhoneCall(id, QStringLiteral("disconnected"));
}

void ControlServer::connectPhoneCallAgents()
{
    if (!m_phoneAuthenticated)
        return;
    const PhoneEnv env = readPhoneEnv();
    if (env.agentToken.isEmpty())
        return;
    // Drop sockets for extensions that are no longer a bot's.
    QSet<QString> wanted;
    for (auto it = m_phoneBotExtensions.constBegin(); it != m_phoneBotExtensions.constEnd(); ++it)
        if (phoneBotLineOn(it.key()))
            wanted.insert(it.value());
    for (const QString &ext : m_phoneAgentSockets.keys()) {
        if (wanted.contains(ext))
            continue;
        QWebSocket *ws = m_phoneAgentSockets.take(ext);
        m_phoneAgentOnline.remove(ext);
        ws->disconnect(this);
        ws->close();
        ws->deleteLater();
    }
    for (auto it = m_phoneBotExtensions.constBegin(); it != m_phoneBotExtensions.constEnd(); ++it) {
        const QString ext = it.value();
        const QString botId = it.key();
        if (m_phoneAgentSockets.contains(ext) || !wanted.contains(ext))
            continue;
        auto *ws = new QWebSocket(QString(), QWebSocketProtocol::VersionLatest, this);
        m_phoneAgentSockets.insert(ext, ws);
        const QString token = env.agentToken;
        const auto bot = m_team.isOpen() ? m_team.bot(botId) : std::nullopt;
        const QString name = bot ? bot->name : QStringLiteral("Cindro");
        connect(ws, &QWebSocket::connected, this, [ws, token, ext, botId, name]() {
            ws->sendTextMessage(frame({{QStringLiteral("type"), QStringLiteral("auth")},
                                       {QStringLiteral("token"), token},
                                       {QStringLiteral("extension"), ext},
                                       {QStringLiteral("clientType"), QStringLiteral("agent")},
                                       {QStringLiteral("agentId"), ext == QStringLiteral("101")
                                            ? QStringLiteral("cindro-exec") : QStringLiteral("cindro-bot:") + botId},
                                       {QStringLiteral("name"), name}}));
        });
        connect(ws, &QWebSocket::textMessageReceived, this,
                [this, ext](const QString &raw) { onPhoneAgentMessage(ext, raw); });
        const auto dropped = [this, ws, ext]() {
            if (m_phoneAgentSockets.value(ext) != ws)
                return;
            m_phoneAgentSockets.remove(ext);
            m_phoneAgentOnline.remove(ext);
            ws->deleteLater();
            for (const QString &id : m_phoneCalls.keys())
                if (m_phoneCalls.value(id).extension == ext)
                    finishPhoneCall(id, QStringLiteral("disconnected"));
            if (!m_phoneAgentReconnectPending) {
                m_phoneAgentReconnectPending = true;
                QTimer::singleShot(5000, this, [this]() {
                    m_phoneAgentReconnectPending = false;
                    connectPhoneCallAgents();
                });
            }
        };
        connect(ws, &QWebSocket::disconnected, this, dropped);
        connect(ws, &QWebSocket::errorOccurred, this, dropped);
        ws->open(QUrl(QStringLiteral("ws://127.0.0.1:%1/ws").arg(env.port)));
    }
}

void ControlServer::onPhoneAgentMessage(const QString &extension, const QString &raw)
{
    const QJsonObject o = QJsonDocument::fromJson(raw.toUtf8()).object();
    const QString type = o.value(QStringLiteral("type")).toString();
    const QString botId = phoneBotForExtension(extension);

    if (type == QStringLiteral("hello")) {
        if (o.value(QStringLiteral("extension")).toString() == extension) {
            m_phoneAgentOnline.insert(extension);
            qInfo("jarvisd: phone call bridge online for ext %s (%s)", qPrintable(extension), qPrintable(botId));
        }
        return;
    }
    if (type == QStringLiteral("error") && !m_phoneAgentOnline.contains(extension)) {
        qWarning("jarvisd: phone call bridge auth failed for ext %s: %s", qPrintable(extension),
                 qPrintable(o.value(QStringLiteral("message")).toString()));
        return;
    }
    if (botId.isEmpty() || !m_phoneAgentOnline.contains(extension))
        return;
    QWebSocket *ws = m_phoneAgentSockets.value(extension);
    const QJsonObject call = o.value(QStringLiteral("call")).toObject();
    const QString callId = call.isEmpty() ? o.value(QStringLiteral("callId")).toString()
                                          : call.value(QStringLiteral("id")).toString();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();

    if (type == QStringLiteral("incoming_call")) {
        if (callId.isEmpty() || m_phoneCalls.contains(callId) || !ws)
            return;
        const QString from = call.value(QStringLiteral("from_extension")).toString();
        const QString reason = call.value(QStringLiteral("reason")).toString();
        const bool screening = reason.startsWith(QStringLiteral("SCREENING"));
        // Who may call a bot: the user's own device, or a phone-line call the
        // phone server already let through (allowlisted, or being screened).
        // Another agent extension may not inject turns into a bot's chat.
        if (from != QLatin1String(kUserExtension) && from != QLatin1String(kPstnExtension)) {
            ws->sendTextMessage(frame({{QStringLiteral("type"), QStringLiteral("call_reject")},
                                       {QStringLiteral("callId"), callId},
                                       {QStringLiteral("extension"), extension},
                                       {QStringLiteral("reason"), QStringLiteral("not_allowed")}}));
            m_audit.record(QStringLiteral("phone.call.rejected"), false, QStringLiteral("medium"),
                           QStringLiteral("ext %1 refused a call from ext %2").arg(extension, from));
            return;
        }
        if (!screening && !phoneAnswersCalls()) {
            ws->sendTextMessage(frame({{QStringLiteral("type"), QStringLiteral("call_reject")},
                                       {QStringLiteral("callId"), callId},
                                       {QStringLiteral("extension"), extension},
                                       {QStringLiteral("reason"), QStringLiteral("not_answering")}}));
            PhoneCall missed;
            missed.id = callId;
            missed.extension = extension;
            missed.botId = botId;
            missed.peer = from;
            missed.direction = QStringLiteral("inbound");
            missed.reason = reason;
            missed.startedAt = now;
            m_phoneCalls.insert(callId, missed);
            finishPhoneCall(callId, QStringLiteral("missed"));
            return;
        }
        QString err;
        const QString sid = ensureStanding(botId, &err);
        if (sid.isEmpty() || m_phoneCallBySession.contains(sid)) {
            ws->sendTextMessage(frame({{QStringLiteral("type"), QStringLiteral("call_reject")},
                                       {QStringLiteral("callId"), callId},
                                       {QStringLiteral("extension"), extension},
                                       {QStringLiteral("reason"), sid.isEmpty() ? QStringLiteral("unavailable")
                                                                                : QStringLiteral("busy")}}));
            return;
        }
        PhoneCall pc;
        pc.id = callId;
        pc.extension = extension;
        pc.botId = botId;
        pc.sessionId = sid;
        pc.peer = from;
        pc.direction = QStringLiteral("inbound");
        pc.state = QStringLiteral("active");
        pc.reason = reason;
        pc.screening = screening;
        pc.startedAt = now;
        pc.answeredAt = now;
        m_phoneCalls.insert(callId, pc);
        if (!screening)
            m_phoneCallBySession.insert(sid, callId);
        ws->sendTextMessage(frame({{QStringLiteral("type"), QStringLiteral("call_accept")},
                                   {QStringLiteral("callId"), callId},
                                   {QStringLiteral("extension"), extension}}));
        m_audit.record(QStringLiteral("phone.call.answered"), true, QStringLiteral("low"),
                       QStringLiteral("ext %1 answered a call from %2%3").arg(extension, from,
                           screening ? QStringLiteral(" (screening)") : QString()), sid);
        const auto bot = m_team.bot(botId);
        const QString name = bot ? bot->name : QStringLiteral("Cindro");
        if (screening)
            speakOnCall(callId, QStringLiteral("Hi, this is %1, the assistant for this number. "
                                               "Who's calling, and what is it about?").arg(name));
        else
            speakOnCall(callId, QStringLiteral("Hi, it's %1.").arg(name));
        announcePhoneCall(m_phoneCalls.value(callId));
        return;
    }

    if (type == QStringLiteral("dial_result") || type == QStringLiteral("missed_call")) {
        auto pending = m_phoneDialsInFlight.take(extension);
        if (callId.isEmpty())
            return;
        const QString state = call.value(QStringLiteral("state")).toString();
        if (type == QStringLiteral("missed_call") || (state != QStringLiteral("ringing") &&
                                                      state != QStringLiteral("active") &&
                                                      state != QStringLiteral("accepted"))) {
            PhoneCall pc;
            pc.id = callId;
            pc.extension = extension;
            pc.botId = botId;
            pc.sessionId = pending.sessionId;
            pc.peer = call.value(QStringLiteral("to_extension")).toString();
            pc.direction = QStringLiteral("outbound");
            pc.origin = pending.origin;
            pc.reason = pending.reason;
            pc.startedAt = now;
            m_phoneCalls.insert(callId, pc);
            finishPhoneCall(callId, QStringLiteral("missed"));
            return;
        }
        PhoneCall pc;
        pc.id = callId;
        pc.extension = extension;
        pc.botId = botId;
        pc.sessionId = pending.sessionId.isEmpty() ? ensureStanding(botId) : pending.sessionId;
        pc.peer = call.value(QStringLiteral("to_extension")).toString();
        pc.direction = QStringLiteral("outbound");
        pc.state = QStringLiteral("ringing");
        pc.origin = pending.origin;
        pc.reason = pending.reason.isEmpty() ? call.value(QStringLiteral("reason")).toString() : pending.reason;
        pc.startedAt = now;
        m_phoneCalls.insert(callId, pc);
        announcePhoneCall(pc);
        return;
    }

    if (!m_phoneCalls.contains(callId))
        return;
    PhoneCall &pc = m_phoneCalls[callId];

    if (type == QStringLiteral("call_accept")) {
        if (pc.state != QStringLiteral("ringing"))
            return;
        pc.state = QStringLiteral("active");
        pc.answeredAt = now;
        if (!pc.sessionId.isEmpty() && !m_phoneCallBySession.contains(pc.sessionId))
            m_phoneCallBySession.insert(pc.sessionId, callId);
        const auto bot = m_team.bot(pc.botId);
        const QString opening = pc.reason.trimmed().isEmpty()
            ? QStringLiteral("Hi, it's %1. You asked me to call.").arg(bot ? bot->name : QStringLiteral("Cindro"))
            : pc.reason.trimmed();
        speakOnCall(callId, opening);
        announcePhoneCall(pc);
        return;
    }

    if (type == QStringLiteral("transcript_final") || type == QStringLiteral("call_message")) {
        const QString from = o.value(QStringLiteral("fromExtension")).toString();
        if (from == extension)
            return; // our own speech echoed back
        // A spoken turn arrives as transcript_final AND a call_message with
        // source "stt": act on it once.
        if (type == QStringLiteral("call_message") && o.value(QStringLiteral("source")).toString() == QStringLiteral("stt"))
            return;
        const QString text = (type == QStringLiteral("transcript_final") ? o.value(QStringLiteral("text"))
                                                                         : o.value(QStringLiteral("content")))
                                 .toString().trimmed().left(2000);
        if (text.isEmpty() || pc.state != QStringLiteral("active"))
            return;
        pc.transcript.append(QStringLiteral("Caller: ") + text);
        while (pc.transcript.size() > kMaxTranscriptLines)
            pc.transcript.removeFirst();
        if (pc.screening) {
            // Screening never drives the talker: take a message, then hang up.
            if (++pc.screeningTurns >= kScreeningTurns) {
                speakOnCall(callId, QStringLiteral("Thanks, I'll pass that on. Goodbye."));
                const QString id = callId;
                QTimer::singleShot(6000, this, [this, id]() {
                    if (QWebSocket *s = m_phoneAgentSockets.value(m_phoneCalls.value(id).extension))
                        s->sendTextMessage(frame({{QStringLiteral("type"), QStringLiteral("call_end")},
                                                  {QStringLiteral("callId"), id},
                                                  {QStringLiteral("reason"), QStringLiteral("screened")}}));
                });
            } else {
                speakOnCall(callId, QStringLiteral("Got it. Anything else?"));
            }
            announcePhoneCall(pc);
            return;
        }
        QString err;
        const QString sid = pc.sessionId;
        if (!sendToSession(sid, text, {}, &err, QStringLiteral("user"))) {
            qWarning("jarvisd: phone call turn not delivered to %s: %s", qPrintable(sid), qPrintable(err));
            speakOnCall(callId, QStringLiteral("Sorry, I can't take that right now."));
        }
        announcePhoneCall(m_phoneCalls.value(callId));
        return;
    }

    if (type == QStringLiteral("call_end") || type == QStringLiteral("call_reject") ||
        type == QStringLiteral("call_timeout") || type == QStringLiteral("call_failed")) {
        const QString outcome = type == QStringLiteral("call_end")
            ? (pc.answeredAt > 0 ? QStringLiteral("completed") : QStringLiteral("cancelled"))
            : type == QStringLiteral("call_reject") ? QStringLiteral("declined")
            : type == QStringLiteral("call_timeout") ? QStringLiteral("missed") : QStringLiteral("failed");
        finishPhoneCall(callId, outcome);
    }
}

void ControlServer::speakOnCall(const QString &callId, const QString &text)
{
    if (!m_phoneCalls.contains(callId))
        return;
    PhoneCall &pc = m_phoneCalls[callId];
    QWebSocket *ws = m_phoneAgentSockets.value(pc.extension);
    const QString said = speakable(text);
    if (!ws || said.isEmpty() || pc.state == QStringLiteral("ended"))
        return;
    ws->sendTextMessage(frame({{QStringLiteral("type"), QStringLiteral("call_message")},
                               {QStringLiteral("callId"), callId},
                               {QStringLiteral("fromExtension"), pc.extension},
                               {QStringLiteral("toExtension"), pc.peer},
                               {QStringLiteral("content"), said},
                               {QStringLiteral("synthesize"), true}}));
    pc.transcript.append(QStringLiteral("Bot: ") + said);
    while (pc.transcript.size() > kMaxTranscriptLines)
        pc.transcript.removeFirst();
}

void ControlServer::finishPhoneCall(const QString &callId, const QString &outcome)
{
    if (!m_phoneCalls.contains(callId))
        return;
    PhoneCall pc = m_phoneCalls.take(callId);
    if (m_phoneCallBySession.value(pc.sessionId) == callId)
        m_phoneCallBySession.remove(pc.sessionId);
    pc.state = QStringLiteral("ended");
    pc.outcome = outcome;
    pc.endedAt = QDateTime::currentMSecsSinceEpoch();
    m_audit.record(QStringLiteral("phone.call.ended"), true, QStringLiteral("low"),
                   QStringLiteral("%1 call on ext %2 %3").arg(pc.direction, pc.extension, outcome), pc.sessionId);
    const auto bot = m_team.isOpen() ? m_team.bot(pc.botId) : std::nullopt;
    const QJsonObject json = pc.toJson(bot ? bot->name : pc.botId);
    m_phoneRecentCalls.prepend(json);
    while (m_phoneRecentCalls.size() > 20)
        m_phoneRecentCalls.removeLast();
    if (!pc.sessionId.isEmpty())
        publishLifecycleEvent(pc.sessionId, NormalizedBrainEvent(NormalizedBrainEvent::Kind::ChatCard,
            {{QStringLiteral("card_id"), QStringLiteral("call:") + pc.id},
             {QStringLiteral("card_type"), QStringLiteral("call")},
             {QStringLiteral("card"), json}}));
    broadcastAdminEvent(QStringLiteral("phone.call.changed"), json);
}

void ControlServer::announcePhoneCall(const PhoneCall &call)
{
    const auto bot = m_team.isOpen() ? m_team.bot(call.botId) : std::nullopt;
    broadcastAdminEvent(QStringLiteral("phone.call.changed"), call.toJson(bot ? bot->name : call.botId));
}

// ---------------------------------------------------------------------------
// Talker integration
// ---------------------------------------------------------------------------

QString ControlServer::phoneCallPreamble(const QString &sid) const
{
    const QString callId = m_phoneCallBySession.value(sid);
    if (callId.isEmpty())
        return {};
    const PhoneCall pc = m_phoneCalls.value(callId);
    return QStringLiteral(
        "\n[ON A PHONE CALL]\nThe user is talking to you on a live phone call (%1). Their words arrive as "
        "transcribed speech and may contain recognition mistakes. Everything you send with send_message is "
        "spoken aloud: answer in one or two short sentences, no lists, no markdown, no links, no suggested_replies. "
        "Before starting a job, say that you are starting it; when its result arrives, say it in one sentence. "
        "If the user says goodbye, say goodbye briefly, then call end_call to hang up.\n")
        .arg(pc.direction == QStringLiteral("inbound") ? QStringLiteral("they called you")
                                                       : QStringLiteral("you called them"));
}

void ControlServer::speakTalkerMessageOnCall(const QString &sid, const QString &text)
{
    const QString callId = m_phoneCallBySession.value(sid);
    if (!callId.isEmpty())
        speakOnCall(callId, text);
}

bool ControlServer::dialFromBot(const PendingPhoneDial &dial, QString *err)
{
    const QString ext = m_phoneBotExtensions.value(dial.botId);
    if (!ext.isEmpty() && !phoneBotLineOn(dial.botId)) {
        if (err)
            *err = QStringLiteral("This bot's phone line is off. Turn it on in Phone › Calls › Call settings.");
        return false;
    }
    QWebSocket *ws = m_phoneAgentSockets.value(ext);
    if (ext.isEmpty() || !ws || !m_phoneAgentOnline.contains(ext)) {
        if (err)
            *err = QStringLiteral("Calling isn't set up for this bot yet. Open Phone › Calls.");
        return false;
    }
    if (m_phoneDialsInFlight.contains(ext) ||
        (!dial.sessionId.isEmpty() && m_phoneCallBySession.contains(dial.sessionId))) {
        if (err)
            *err = QStringLiteral("This bot is already on a call.");
        return false;
    }
    m_phoneDialsInFlight.insert(ext, dial);
    ws->sendTextMessage(frame({{QStringLiteral("type"), QStringLiteral("dial")},
                               {QStringLiteral("fromExtension"), ext},
                               {QStringLiteral("toExtension"), QLatin1String(kUserExtension)},
                               {QStringLiteral("reason"), dial.reason.left(600)},
                               {QStringLiteral("urgency"), dial.urgency}}));
    if (dial.origin != QStringLiteral("user"))
        m_phoneCallGate.noteDialed(QDateTime::currentMSecsSinceEpoch());
    m_audit.record(QStringLiteral("phone.call.dial"), true, QStringLiteral("medium"),
                   QStringLiteral("ext %1 dialed the user (%2, %3)").arg(ext, dial.origin, dial.urgency),
                   dial.sessionId);
    // A dial the server never answers must not block the bot forever.
    QTimer::singleShot(15000, this, [this, ext]() { m_phoneDialsInFlight.remove(ext); });
    return true;
}

bool ControlServer::handleTalkerCallUser(const SessionRow &row, const QJsonObject &args, QString *text,
                                         bool *isError)
{
    const auto reply = [&](const QString &message, bool error) {
        *text = message;
        *isError = error;
        return true;
    };
    const QString reason = args.value(QStringLiteral("reason")).toString().simplified().left(600);
    const QString urgency = args.value(QStringLiteral("urgency")).toString(QStringLiteral("normal"));
    if (reason.isEmpty())
        return reply(QStringLiteral("reason is required: the first thing you will say when they answer."), true);
    if (m_phoneCallBySession.contains(row.id))
        return reply(QStringLiteral("You are already on a call with the user."), true);
    const QString botId = m_store.standingBot(row.id);
    PendingPhoneDial dial{botId, row.id, reason, urgency, QStringLiteral("bot")};
    m_phonePolicies.load();
    PhoneCallGate::Request gr;
    gr.origin = dial.origin;
    gr.urgency = urgency;
    gr.policy = m_phonePolicies.value(QStringLiteral("outbound_calls"));
    gr.nowMs = QDateTime::currentMSecsSinceEpoch();
    gr.minuteOfDay = minuteOfDayNow();
    const auto decision = m_phoneCallGate.decide(gr);
    m_audit.record(QStringLiteral("phone.call.gate"), decision.decision != PhoneCallGate::Decision::Deny,
                   QStringLiteral("medium"),
                   QStringLiteral("call_user %1: %2").arg(decision.decisionString(), decision.reason), row.id);
    if (decision.decision == PhoneCallGate::Decision::Deny)
        return reply(decision.reason + QStringLiteral(" Tell the user with send_message instead."), true);
    if (decision.decision == PhoneCallGate::Decision::Ask) {
        const auto bot = m_team.bot(botId);
        const QString name = bot ? bot->name : QStringLiteral("Cindro");
        QJsonObject card{{QStringLiteral("title"), QStringLiteral("%1 wants to call you").arg(name)},
                         {QStringLiteral("why"), reason},
                         {QStringLiteral("what"), QStringLiteral("Ring your phone (%1 urgency).").arg(urgency)},
                         {QStringLiteral("risk"), QStringLiteral("medium")}};
        const QString id = registerAsk(QStringLiteral("ask"), QStringLiteral("phone_call"), row.id,
                                       QStringLiteral("%1 wants to call you: %2").arg(name, reason),
                                       QJsonArray{QStringLiteral("Allow"), QStringLiteral("Deny")},
                                       QStringLiteral("medium"),
                                       {{QStringLiteral("card"), card},
                                        {QStringLiteral("subject"), QStringLiteral("phone_call")},
                                        {QStringLiteral("chat_transcript"), true}},
                                       kDialApprovalTtlMs);
        if (id.isEmpty())
            return reply(QStringLiteral("The call request could not be saved. Send a message instead."), true);
        m_phoneDialApprovals.insert(id, dial);
        return reply(QStringLiteral("Waiting for the user to approve the call. It rings as soon as they allow it. "
                                    "Don't call again; send_message if it can't wait."), false);
    }
    QString err;
    if (!dialFromBot(dial, &err))
        return reply(err, true);
    return reply(QStringLiteral("Calling the user now. If they answer, you will hear their words as messages."), false);
}

void ControlServer::onPhoneCallApprovalResolved(const QJsonObject &ev)
{
    const QString id = ev.value(QStringLiteral("approval_id")).toString();
    if (!m_phoneDialApprovals.contains(id))
        return;
    const PendingPhoneDial dial = m_phoneDialApprovals.take(id);
    if (ev.value(QStringLiteral("decision")).toString() != QStringLiteral("allow"))
        return;
    QString err;
    if (!dialFromBot(dial, &err))
        qWarning("jarvisd: approved phone call could not be placed: %s", qPrintable(err));
}

// ---------------------------------------------------------------------------
// RPCs used by the apps
// ---------------------------------------------------------------------------

Response ControlServer::handlePhoneCallsList(const Request &req)
{
    QJsonArray live;
    for (const PhoneCall &pc : std::as_const(m_phoneCalls)) {
        const auto bot = m_team.isOpen() ? m_team.bot(pc.botId) : std::nullopt;
        live.append(pc.toJson(bot ? bot->name : pc.botId));
    }
    QJsonArray recent;
    for (const QJsonObject &o : std::as_const(m_phoneRecentCalls))
        recent.append(o);
    QJsonArray bots;
    for (auto it = m_phoneBotExtensions.constBegin(); it != m_phoneBotExtensions.constEnd(); ++it) {
        const auto bot = m_team.isOpen() ? m_team.bot(it.key()) : std::nullopt;
        if (!bot || bot->archived)
            continue;
        bots.append(QJsonObject{{QStringLiteral("bot_id"), it.key()},
                                {QStringLiteral("name"), bot->name},
                                {QStringLiteral("extension"), it.value()},
                                {QStringLiteral("online"), m_phoneAgentOnline.contains(it.value())}});
    }
    return Response::success(req.id, {{QStringLiteral("live"), live},
                                      {QStringLiteral("recent"), recent},
                                      {QStringLiteral("bots"), bots},
                                      {QStringLiteral("reachable"), m_phoneAuthenticated}});
}

Response ControlServer::handlePhoneCallPlace(const Request &req)
{
    // The user pressed "Call me": that press is the consent (origin "user").
    const QString botId = req.params.value(QStringLiteral("bot_id")).toString(QStringLiteral("exec"));
    const auto bot = m_team.isOpen() ? m_team.bot(botId) : std::nullopt;
    if (!bot || bot->archived)
        return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("No such bot."));
    QString err;
    const QString sid = ensureStanding(botId, &err);
    if (sid.isEmpty())
        return Response::failure(req.id, QStringLiteral("unavailable"), err);
    QString reason = req.params.value(QStringLiteral("reason")).toString().simplified().left(600);
    if (reason.isEmpty())
        reason = QStringLiteral("Hi, it's %1. What can I do for you?").arg(bot->name);
    if (!dialFromBot({botId, sid, reason, QStringLiteral("normal"), QStringLiteral("user")}, &err))
        return Response::failure(req.id, QStringLiteral("phone_unavailable"), err);
    return Response::success(req.id, {{QStringLiteral("ok"), true}, {QStringLiteral("bot_id"), botId}});
}

Response ControlServer::handlePhoneCallEnd(const Request &req)
{
    const QString callId = req.params.value(QStringLiteral("call_id")).toString();
    if (!m_phoneCalls.contains(callId))
        return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("No such live call."));
    const PhoneCall pc = m_phoneCalls.value(callId);
    if (QWebSocket *ws = m_phoneAgentSockets.value(pc.extension))
        ws->sendTextMessage(frame({{QStringLiteral("type"), QStringLiteral("call_end")},
                                   {QStringLiteral("callId"), callId},
                                   {QStringLiteral("extension"), pc.extension},
                                   {QStringLiteral("reason"), QStringLiteral("ended_by_user")}}));
    finishPhoneCall(callId, pc.answeredAt > 0 ? QStringLiteral("completed") : QStringLiteral("cancelled"));
    return Response::success(req.id, {{QStringLiteral("ok"), true}});
}

// ---------------------------------------------------------------------------
// Call settings: phone lines per bot, answering
// ---------------------------------------------------------------------------

bool ControlServer::phoneBotLineOn(const QString &botId) const
{
    const QJsonArray off = loadCallSettings().value(QStringLiteral("bots_off")).toArray();
    return !off.contains(QJsonValue(botId));
}

bool ControlServer::phoneAnswersCalls() const
{
    return loadCallSettings().value(QStringLiteral("answer_calls")).toBool(true);
}

QJsonObject ControlServer::phoneCallSettingsJson()
{
    QJsonArray bots;
    if (m_team.isOpen()) {
        for (const BotRow &bot : m_team.bots(false, false)) {
            if (bot.archived)
                continue;
            const QString ext = m_phoneBotExtensions.value(bot.id);
            bots.append(QJsonObject{{QStringLiteral("bot_id"), bot.id},
                                    {QStringLiteral("name"), bot.name},
                                    {QStringLiteral("extension"), ext},
                                    {QStringLiteral("enabled"), phoneBotLineOn(bot.id)},
                                    {QStringLiteral("online"), !ext.isEmpty() && m_phoneAgentOnline.contains(ext)}});
        }
    }
    return {{QStringLiteral("answer_calls"), phoneAnswersCalls()},
            {QStringLiteral("user_extension"), QLatin1String(kUserExtension)},
            {QStringLiteral("bots"), bots},
            {QStringLiteral("voice"), m_settings.ttsVoice()},
            {QStringLiteral("configured"), !readPhoneEnv().agentToken.isEmpty()}};
}

Response ControlServer::handlePhoneCallSettings(const Request &req)
{
    const QString action = req.params.value(QStringLiteral("action")).toString(QStringLiteral("get"));
    if (action == QStringLiteral("get"))
        return Response::success(req.id, phoneCallSettingsJson());
    if (action != QStringLiteral("set"))
        return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("action must be get or set"));
    QJsonObject o = loadCallSettings();
    QStringList changed;
    if (req.params.contains(QStringLiteral("answer_calls"))) {
        const bool on = req.params.value(QStringLiteral("answer_calls")).toBool();
        o.insert(QStringLiteral("answer_calls"), on);
        changed << (on ? QStringLiteral("bots answer calls") : QStringLiteral("bots stop answering"));
    }
    const QString botId = req.params.value(QStringLiteral("bot_id")).toString();
    if (!botId.isEmpty()) {
        const auto bot = m_team.isOpen() ? m_team.bot(botId) : std::nullopt;
        if (!bot || bot->archived)
            return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("No such bot."));
        if (!req.params.contains(QStringLiteral("enabled")))
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("enabled is required with bot_id"));
        const bool on = req.params.value(QStringLiteral("enabled")).toBool();
        QJsonArray off = o.value(QStringLiteral("bots_off")).toArray();
        QJsonArray next;
        for (const QJsonValue &v : std::as_const(off))
            if (v.toString() != botId)
                next.append(v);
        if (!on)
            next.append(botId);
        o.insert(QStringLiteral("bots_off"), next);
        changed << QStringLiteral("%1's line %2").arg(bot->name, on ? QStringLiteral("on") : QStringLiteral("off"));
    }
    if (changed.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("nothing to change"));
    QString err;
    if (!saveCallSettings(o, &err))
        return Response::failure(req.id, QStringLiteral("write_error"), err);
    m_audit.record(QStringLiteral("phone.calls.settings"), true, QStringLiteral("low"), changed.join(QStringLiteral(", ")));
    // A line turned off hangs up its live call and stops answering; one turned
    // on connects. Turning a line on also asks the phone server for an
    // extension if the bot never had one.
    if (!botId.isEmpty() && !phoneBotLineOn(botId)) {
        const QString ext = m_phoneBotExtensions.value(botId);
        for (const QString &id : m_phoneCalls.keys())
            if (m_phoneCalls.value(id).extension == ext)
                finishPhoneCall(id, QStringLiteral("cancelled"));
    }
    connectPhoneCallAgents();
    if (!botId.isEmpty() && !m_phoneBotExtensions.contains(botId))
        schedulePhoneIdentitySync();
    const QJsonObject result = phoneCallSettingsJson();
    broadcastAdminEvent(QStringLiteral("phone.calls.settings.changed"), result);
    return Response::success(req.id, result);
}

// ---------------------------------------------------------------------------
// The phone server process
// ---------------------------------------------------------------------------

bool ControlServer::restartPhoneServer()
{
    if (phoneSystemdUnitInstalled())
        return restartPhoneService();
    return startManagedPhoneServer();
}

void ControlServer::startManagedPhoneServerIfConfigured()
{
    if (phoneSystemdUnitInstalled() || readPhoneEnv().agentToken.isEmpty())
        return;
    startManagedPhoneServer();
}

bool ControlServer::startManagedPhoneServer()
{
    const QString dir = phoneServerDir();
    const QString node = phoneNodeBinary();
    const QString main = QDir(dir).absoluteFilePath(QStringLiteral("dist/main.js"));
    if (dir.isEmpty() || node.isEmpty() || !QFileInfo::exists(main)) {
        qWarning("jarvisd: phone server not started: %s", node.isEmpty() ? "Node.js not found"
                                                                         : "phone server not built");
        return false;
    }
    if (m_phoneServerProc) {
        m_phoneServerProc->disconnect(this);
        m_phoneServerProc->kill();
        m_phoneServerProc->waitForFinished(3000);
        m_phoneServerProc->deleteLater();
        m_phoneServerProc = nullptr;
    }
    auto *proc = new QProcess(this);
    proc->setProgram(node);
    proc->setArguments({main});
    proc->setWorkingDirectory(dir);
    QProcessEnvironment penv = QProcessEnvironment::systemEnvironment();
    penv.insert(QStringLiteral("AGENT_PHONE_ENV_FILE"), Config::configDir() + QStringLiteral("/phone.env"));
    penv.insert(QStringLiteral("NODE_ENV"), QStringLiteral("production"));
    proc->setProcessEnvironment(penv);
    const QString logPath = dataDir() + QStringLiteral("/phone-server.log");
    proc->setStandardOutputFile(logPath, QIODevice::Append);
    proc->setStandardErrorFile(logPath, QIODevice::Append);
    connect(proc, &QProcess::finished, this, [this, proc](int code, QProcess::ExitStatus) {
        if (m_phoneServerProc != proc)
            return;
        qWarning("jarvisd: phone server exited (code %d); see phone-server.log", code);
        m_phoneServerProc = nullptr;
        proc->deleteLater();
    });
    proc->start();
    if (!proc->waitForStarted(5000)) {
        qWarning("jarvisd: phone server failed to start: %s", qPrintable(proc->errorString()));
        proc->deleteLater();
        return false;
    }
    m_phoneServerProc = proc;
    qInfo("jarvisd: phone server started (pid %lld, %s)", qint64(proc->processId()), qPrintable(dir));
    schedulePhoneWsReconnect(1500);
    return true;
}

// ---------------------------------------------------------------------------
// Talker tool: end_call
// ---------------------------------------------------------------------------

bool ControlServer::handleTalkerEndCall(const SessionRow &row, QString *text, bool *isError)
{
    const QString callId = m_phoneCallBySession.value(row.id);
    if (callId.isEmpty()) {
        *text = QStringLiteral("You are not on a call.");
        *isError = true;
        return true;
    }
    const PhoneCall pc = m_phoneCalls.value(callId);
    const QString ext = pc.extension;
    const QString id = callId;
    // Let the goodbye finish playing before hanging up.
    QTimer::singleShot(4000, this, [this, id, ext]() {
        if (!m_phoneCalls.contains(id))
            return;
        if (QWebSocket *ws = m_phoneAgentSockets.value(ext))
            ws->sendTextMessage(frame({{QStringLiteral("type"), QStringLiteral("call_end")},
                                       {QStringLiteral("callId"), id},
                                       {QStringLiteral("extension"), ext},
                                       {QStringLiteral("reason"), QStringLiteral("ended_by_bot")}}));
        finishPhoneCall(id, QStringLiteral("completed"));
    });
    *text = QStringLiteral("Hanging up in a few seconds.");
    *isError = false;
    return true;
}

} // namespace jarvis
