#include "DeviceServer.h"

#include "ControlServer.h"

#include "jarvis/DataPaths.h"
#include "jarvis/DeviceRegistry.h"
#include "jarvis/FcmSender.h"
#include "jarvis/PairingManager.h"
#include "jarvis/SessionStore.h"

#include <sodium.h>

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QHostAddress>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QJsonObject>
#include <QNetworkInterface>
#include <QPointer>
#include <QRandomGenerator>
#include <QStandardPaths>
#include <QTimer>
#include <QUrl>
#include <QWebSocket>
#include <QWebSocketServer>

namespace jarvis {

namespace {

const QSet<QString> &securitySettingsReads()
{
    static const QSet<QString> methods{
        QStringLiteral("security.overview"), QStringLiteral("security.diagnostics"),
        QStringLiteral("security.activity"), QStringLiteral("constitution.list"),
        QStringLiteral("constitution.preview"), QStringLiteral("judge.profile.get"),
        QStringLiteral("judge.eval.get"), QStringLiteral("policy.rules.list")};
    return methods;
}

const QSet<QString> &securitySettingsChanges()
{
    static const QSet<QString> methods{
        QStringLiteral("policy.mode.set"), QStringLiteral("constitution.set"),
        QStringLiteral("constitution.remove"), QStringLiteral("constitution.rollback"),
        QStringLiteral("judge.profile.set"), QStringLiteral("judge.eval.run"),
        QStringLiteral("judge.promote"), QStringLiteral("judge.demote")};
    return methods;
}

QString genTaskId()
{
    auto *rng = QRandomGenerator::system();
    QByteArray bytes(8, Qt::Uninitialized);
    for (int i = 0; i < bytes.size(); ++i)
        bytes[i] = char(rng->bounded(256));
    return QStringLiteral("task_") + QString::fromLatin1(bytes.toHex());
}

QByteArray makeNonce()
{
    unsigned char buf[32];
    randombytes_buf(buf, sizeof(buf));
    return QByteArray(reinterpret_cast<const char *>(buf), sizeof(buf));
}

} // namespace

DeviceServer::DeviceServer(Config config, ControlServer *control, QObject *parent)
    : QObject(parent), m_config(std::move(config)), m_control(control)
{
}

DeviceServer::~DeviceServer()
{
    if (m_local)
        m_local->close();
    if (m_tailnet)
        m_tailnet->close();
}

bool DeviceServer::start()
{
    const quint16 port = quint16(m_config.devicePort);

    m_local = new QWebSocketServer(QStringLiteral("jarvisd-device-local"),
                                   QWebSocketServer::NonSecureMode, this);
    connect(m_local, &QWebSocketServer::newConnection,
            this, &DeviceServer::onNewConnection);
    const bool localOk = m_local->listen(QHostAddress::LocalHost, port);
    if (!localOk) {
        m_lastError = QStringLiteral("device WS failed to bind 127.0.0.1:") +
                      QString::number(port) + QStringLiteral(": ") +
                      m_local->errorString();
    }

    // Best-effort bind on the tailnet IP so the phone can reach us off-host.
    const QString tailnet = ControlServer::tailnetHost();
    if (tailnet != QStringLiteral("127.0.0.1")) {
        m_tailnet = new QWebSocketServer(QStringLiteral("jarvisd-device-tailnet"),
                                         QWebSocketServer::NonSecureMode, this);
        connect(m_tailnet, &QWebSocketServer::newConnection,
                this, &DeviceServer::onNewConnection);
        if (!m_tailnet->listen(QHostAddress(tailnet), port)) {
            // Non-fatal: keep the loopback listener.
            m_tailnet->deleteLater();
            m_tailnet = nullptr;
        }
    }

    // If Tailscale wasn't connected yet at startup (common on Windows where the
    // WinTun adapter finishes authenticating seconds after the user session opens),
    // poll every 5 s for up to 60 s and bind the tailnet socket once it appears.
    if (!m_tailnet) {
        m_tailnetRetryTimer = new QTimer(this);
        m_tailnetRetryTimer->setInterval(5000);
        connect(m_tailnetRetryTimer, &QTimer::timeout, this, &DeviceServer::tryBindTailnet);
        m_tailnetRetryTimer->start();
    }

    // E04.02 offline sweep.
    m_sweepTimer = new QTimer(this);
    m_sweepTimer->setInterval(int(qMin<qint64>(10 * 1000, heartbeatMs() / 2)));
    connect(m_sweepTimer, &QTimer::timeout, this, &DeviceServer::sweepOffline);
    m_sweepTimer->start();

    // Fan brain events out to subscribed device sockets + push.
    if (m_control) {
        // E04.03: a revoked device loses its live sockets at once.
        connect(m_control, &ControlServer::deviceRevoked, this, [this](const QString &id) {
            closeDeviceSockets(id, QStringLiteral("device revoked"));
        });
        // E11.02: a stopped device is disconnected (it stays paired; the engine
        // denies its actions until the switch is turned back on).
        // E09.07: the Claude CLI judge runs on the user's laptop (a client device).
        connect(m_control, &ControlServer::judgeToLaptop, this,
                [this](const QString &device, const QString &rid, const QString &system, const QString &payload,
                       const QString &model, const QString &effort, int timeoutMs) {
            QJsonObject frame{{QStringLiteral("v"), 1}, {QStringLiteral("event"), QStringLiteral("judge.request")},
                              {QStringLiteral("data"), QJsonObject{{QStringLiteral("request_id"), rid},
                                                                   {QStringLiteral("system"), system},
                                                                   {QStringLiteral("model"), model},
                                                                   {QStringLiteral("effort"), effort},
                                                                   {QStringLiteral("timeout_ms"), timeoutMs},
                                                                   {QStringLiteral("payload"), payload}}}};
            const QString text = QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
            for (auto it = m_conns.cbegin(); it != m_conns.cend(); ++it) {
                if (!it.value().authed || it.value().deviceId != device)
                    continue;
                const auto row = m_control->devices().get(it.value().deviceId);
                if (row && row->role == QStringLiteral("client") &&
                    (row->kind == QStringLiteral("laptop") || row->kind == QStringLiteral("pc"))) {
                    it.key()->sendTextMessage(text);
                    return; // one laptop answers
                }
            }
        });
        connect(m_control, &ControlServer::deviceKilled, this, [this](const QString &id) {
            closeDeviceSockets(id, QStringLiteral("device stopped by a kill switch"));
        });
        // E43.01: admin-only cards (approval.requested/resolved, ...) also reach
        // remote desktop CLIENTS — the local app gets them on the control channel.
        connect(m_control, &ControlServer::adminEvent, this,
                [this](const QString &event, const QJsonObject &data) {
            if (event == QStringLiteral("devices.changed") || event == QStringLiteral("approval.resolved") ||
                event == QStringLiteral("notify.event"))
                return; // already fanned out to every authed device
            QJsonObject frame;
            frame.insert(QStringLiteral("v"), 1);
            frame.insert(QStringLiteral("event"), event);
            frame.insert(QStringLiteral("data"), data);
            const QString payload =
                QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
            for (auto it = m_conns.cbegin(); it != m_conns.cend(); ++it) {
                if (!it.value().authed)
                    continue;
                const auto row = m_control->devices().get(it.value().deviceId);
                // Paired phones receive only the admin events their UI consumes.
                const bool phoneEvent = event == QStringLiteral("approval.requested") || event == QStringLiteral("action.updated")
                    || event == QStringLiteral("policy.changed")
                    || event == QStringLiteral("profile.changed") || event == QStringLiteral("profile.test.result")
                    || event == QStringLiteral("models.changed") || event == QStringLiteral("bots.changed")
                    || event == QStringLiteral("auth.health") || event == QStringLiteral("auth.chatgpt.login") || event == QStringLiteral("auth.claude.login")
                    || event == QStringLiteral("usage.chatgpt.limits")
                    || event == QStringLiteral("job.changed") || event == QStringLiteral("notes.changed")
                    || event == QStringLiteral("coding.changed") || event == QStringLiteral("coding.install")
                    || event == QStringLiteral("question.asked") || event == QStringLiteral("question.resolved")
                    || event == QStringLiteral("phone.call.changed") || event == QStringLiteral("phone.calls.settings.changed");
                if (row && (row->role == QStringLiteral("client")
                            || (phoneEvent && row->role == QStringLiteral("phone"))))
                    it.key()->sendTextMessage(payload);
            }
        });
        connect(m_control, &ControlServer::devicesChanged, this, [this](const QJsonObject &d) {
            QJsonObject frame;
            frame.insert(QStringLiteral("v"), 1);
            frame.insert(QStringLiteral("event"), QStringLiteral("devices.changed"));
            frame.insert(QStringLiteral("data"), d);
            const QString payload =
                QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
            for (auto it = m_conns.cbegin(); it != m_conns.cend(); ++it)
                if (it.value().authed)
                    it.key()->sendTextMessage(payload);
        });
        connect(m_control, &ControlServer::sessionEvent,
                this, &DeviceServer::onSessionEvent);
        // E15.05: a routed notification -> notify.event to phones + laptops + FCM.
        connect(m_control, &ControlServer::notifyEvent, this, [this](const QJsonObject &n) {
            QJsonObject frame{{QStringLiteral("v"), 1}, {QStringLiteral("event"), QStringLiteral("notify.event")},
                              {QStringLiteral("data"), n}};
            const QString text = QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
            for (auto it = m_conns.cbegin(); it != m_conns.cend(); ++it)
                if (it.value().authed)
                    it.key()->sendTextMessage(text);
            if (m_control->fcm() && !n.value(QStringLiteral("title")).toString().isEmpty()) {
                PushMessage msg;
                msg.title = n.value(QStringLiteral("title")).toString();
                msg.body = n.value(QStringLiteral("body")).toString().left(300);
                msg.data.insert(QStringLiteral("kind"), QStringLiteral("notify"));
                msg.data.insert(QStringLiteral("notification_id"), QString::number(n.value(QStringLiteral("id")).toInteger()));
                if (n.value(QStringLiteral("kind")) == QStringLiteral("reminder"))
                    msg.data.insert(QStringLiteral("notification_created"), QString::number(n.value(QStringLiteral("created")).toInteger()));
                // E19.09: the phone picks the channel + face from these
                msg.data.insert(QStringLiteral("urgency"), n.value(QStringLiteral("urgency")).toString());
                msg.data.insert(QStringLiteral("agent"), n.value(QStringLiteral("agent")).toString());
                // E46: the phone picks Urgent / Important / Briefs and the
                // Later / Not important actions from these.
                msg.data.insert(QStringLiteral("notify_kind"), n.value(QStringLiteral("kind")).toString());
                {
                    const QJsonObject pl = n.value(QStringLiteral("payload")).toObject();
                    msg.data.insert(QStringLiteral("level"), pl.value(QStringLiteral("level")).toString());
                    QStringList ids;
                    for (const QJsonValue &v : pl.value(QStringLiteral("item_ids")).toArray())
                        ids << QString::number(v.toInteger());
                    msg.data.insert(QStringLiteral("item_ids"), ids.join(QLatin1Char(',')));
                }
                msg.data.insert(QStringLiteral("bot_id"), n.value(QStringLiteral("bot_id")).toString());
                const QJsonObject face = n.value(QStringLiteral("face")).toObject();
                msg.data.insert(QStringLiteral("face_body"), face.value(QStringLiteral("body")).toString());
                msg.data.insert(QStringLiteral("face_colour"), face.value(QStringLiteral("colour")).toString());
                msg.data.insert(QStringLiteral("session_id"), n.value(QStringLiteral("payload")).toObject().value(QStringLiteral("session_id")));
                for (const PushTokenRow &t : m_control->store().listPushTokens())
                    m_control->fcm()->send(t.fcmToken, msg);
            }
        });
        // E18.01: interface prefs follow the user to every device.
        connect(m_control, &ControlServer::uiPrefsChanged, this, [this](const QJsonObject &prefs) {
            const QString text = QString::fromUtf8(QJsonDocument(QJsonObject{{QStringLiteral("v"), 1},
                {QStringLiteral("event"), QStringLiteral("ui.prefs.changed")}, {QStringLiteral("data"), prefs}}).toJson(QJsonDocument::Compact));
            for (auto it = m_conns.cbegin(); it != m_conns.cend(); ++it)
                if (it.value().authed)
                    it.key()->sendTextMessage(text);
        });
        // E21.02: the first-run chat continues on whichever device you pick up.
        connect(m_control, &ControlServer::onboardingChanged, this, [this](const QJsonObject &st) {
            const QString text = QString::fromUtf8(QJsonDocument(QJsonObject{{QStringLiteral("v"), 1},
                {QStringLiteral("event"), QStringLiteral("onboarding.changed")}, {QStringLiteral("data"), st}}).toJson(QJsonDocument::Compact));
            for (auto it = m_conns.cbegin(); it != m_conns.cend(); ++it) {
                if (!it.value().authed)
                    continue;
                const auto device = m_control->devices().get(it.value().deviceId);
                if (device && (device->role == QStringLiteral("client") || device->role == QStringLiteral("phone")))
                    it.key()->sendTextMessage(text);
            }
        });
        // E05.03: approval.resolved{by_device} to EVERY authed device, so a
        // second phone/laptop showing the same prompt marks it stale at once.
        connect(m_control, &ControlServer::approvalResolved, this, [this](const QJsonObject &ev) {
            QJsonObject frame;
            frame.insert(QStringLiteral("v"), 1);
            frame.insert(QStringLiteral("event"), QStringLiteral("approval.resolved"));
            frame.insert(QStringLiteral("data"), ev);
            const QString payload =
                QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
            for (auto it = m_conns.cbegin(); it != m_conns.cend(); ++it)
                if (it.value().authed)
                    it.key()->sendTextMessage(payload);
        });
        // device->phone file push -> 'file.offer' event to phones.
        connect(m_control, &ControlServer::filePushed,
                this, &DeviceServer::onFilePushed);
        // new session (any surface) -> 'session.opened' event + FCM to phones.
        connect(m_control, &ControlServer::sessionOpened,
                this, &DeviceServer::onSessionOpened);
        // phone-server events (incoming_call/call_message/...) -> phone.event.
        connect(m_control, &ControlServer::phoneEvent,
                this, &DeviceServer::onPhoneEvent);
        // new unlock challenge -> 'auth.challenge' event to authed phones (no FCM).
        connect(m_control, &ControlServer::authChallengePush,
                this, &DeviceServer::onAuthChallengePush);
        // Let the unlock flow know whether a phone is actually connected + authed.
        m_control->setAuthedDeviceProbe([this]() { return hasAuthedDevice(); });
    }

    // Tail the widget bus so paired phones can see model-rendered widgets too.
    startWidgetWatch();

    return localOk || m_tailnet != nullptr;
}

QString DeviceServer::widgetsPath() const
{
    // Shared file bus with the engine — resolve identically on every OS (DataPaths.h).
    return jarvis::dataDir() + QStringLiteral("/widgets.jsonl");
}

void DeviceServer::tryBindTailnet()
{
    ++m_tailnetRetryCount;
    if (m_tailnetRetryCount > 12) { // 12 * 5 s = 60 s max
        m_tailnetRetryTimer->stop();
        m_tailnetRetryTimer->deleteLater();
        m_tailnetRetryTimer = nullptr;
        return;
    }
    const QString tailnet = ControlServer::tailnetHost();
    if (tailnet == QStringLiteral("127.0.0.1"))
        return; // Tailscale still not up
    m_tailnet = new QWebSocketServer(QStringLiteral("jarvisd-device-tailnet"),
                                     QWebSocketServer::NonSecureMode, this);
    connect(m_tailnet, &QWebSocketServer::newConnection,
            this, &DeviceServer::onNewConnection);
    if (!m_tailnet->listen(QHostAddress(tailnet), quint16(m_config.devicePort))) {
        m_tailnet->deleteLater();
        m_tailnet = nullptr;
        return;
    }
    m_tailnetRetryTimer->stop();
    m_tailnetRetryTimer->deleteLater();
    m_tailnetRetryTimer = nullptr;
}

void DeviceServer::startWidgetWatch()
{
    if (m_widgetTimer)
        return;
    // Start from the END so old widgets from a previous run don't replay to phones;
    // only widgets rendered while the daemon is up are forwarded.
    QFileInfo fi(widgetsPath());
    m_widgetOffset = fi.exists() ? fi.size() : 0;
    m_widgetTimer = new QTimer(this);
    m_widgetTimer->setInterval(500);
    connect(m_widgetTimer, &QTimer::timeout, this, &DeviceServer::readWidgetTail);
    m_widgetTimer->start();
}

void DeviceServer::readWidgetTail()
{
    QFile f(widgetsPath());
    // Open WITHOUT QIODevice::Text: m_widgetOffset is a RAW byte position (seeded
    // from f.size(), compared to f.size(), fed to f.seek()), so the bytes we
    // consume must be counted in raw file bytes too. Text mode strips '\r' on
    // read, which would make complete.size() below undercount vs. the on-disk
    // length and drift the offset on CRLF content. The per-line trimmed() already
    // discards any stray '\r', so dropping Text changes nothing on '\n'-only
    // content and only makes the arithmetic exact.
    if (!f.open(QIODevice::ReadOnly))
        return;
    // Rotation/truncation: the bus file shrank out from under us. widgets_bus's
    // truncate-and-keep-tail rewrites the file to its last ~2 MiB and THEN appends
    // the record that triggered the rotation, so the fresh tail holds both records
    // we already pushed AND genuinely-new ones. Jumping to EOF would drop the new
    // ones; re-reading from 0 would replay the old ones as duplicate renders. So
    // re-read from the start but DEDUP by each record's `ts`: skip anything at or
    // before the newest ts we've already pushed (m_lastWidgetTs), emit the rest.
    bool rotated = false;
    if (f.size() < m_widgetOffset) {
        m_widgetOffset = 0;
        rotated = true;
    }
    if (!f.seek(m_widgetOffset))
        return;
    const QByteArray chunk = f.readAll();
    // Consume only up to the LAST newline. A trailing partial line is a frame
    // still mid-write by the engine; advancing past it would parse the half
    // record (JSON error -> dropped) AND then read its completion as a fresh line
    // starting mid-JSON (also dropped), silently losing the whole record. Leaving
    // the offset before it lets the next poll re-read it once complete.
    const qsizetype lastNl = chunk.lastIndexOf('\n');
    if (lastNl < 0)
        return; // no complete line yet — wait for more
    const QByteArray complete = chunk.left(lastNl + 1);
    m_widgetOffset += complete.size();

    for (const QByteArray &lineRaw : complete.split('\n')) {
        const QByteArray line = lineRaw.trimmed();
        if (line.isEmpty())
            continue;
        QJsonParseError perr;
        const QJsonDocument d = QJsonDocument::fromJson(line, &perr);
        if (perr.error != QJsonParseError::NoError || !d.isObject())
            continue;
        const QJsonObject o = d.object();

        // On a rotation pass the retained tail re-presents records we already
        // pushed; skip anything at or before the newest ts we've sent so they
        // don't double-render on the phone. (Normal in-order tailing never skips.)
        const qint64 ts = o.value(QStringLiteral("ts")).toVariant().toLongLong();
        if (rotated && ts <= m_lastWidgetTs)
            continue;

        // Build the Contract C frame: remove/clear ops, else a render.
        const QString op = o.value(QStringLiteral("op")).toString();
        QJsonObject data;
        QString eventName;
        QString sessionId;
        if (op == QStringLiteral("remove")) {
            eventName = QStringLiteral("widget.remove");
            data.insert(QStringLiteral("id"), o.value(QStringLiteral("id")).toString());
        } else if (op == QStringLiteral("clear")) {
            eventName = QStringLiteral("widget.clear");
        } else {
            if (!o.contains(QStringLiteral("spec")))
                continue;
            eventName = QStringLiteral("widget.render");
            sessionId = o.value(QStringLiteral("session_id")).toString();
            data.insert(QStringLiteral("id"), o.value(QStringLiteral("id")).toString());
            data.insert(QStringLiteral("title"), o.value(QStringLiteral("title")).toString());
            data.insert(QStringLiteral("spec"), o.value(QStringLiteral("spec")));
            data.insert(QStringLiteral("target"), o.value(QStringLiteral("target")).toString());
            data.insert(QStringLiteral("session_id"), sessionId);
        }

        // Committed to processing this record for broadcast: advance the
        // rotation-dedup cursor (independent of the per-conn delivery filter below).
        if (ts > m_lastWidgetTs)
            m_lastWidgetTs = ts;

        QJsonObject frame;
        frame.insert(QStringLiteral("v"), 1);
        frame.insert(QStringLiteral("event"), eventName);
        frame.insert(QStringLiteral("data"), data);
        const QString payload =
            QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));

        // Render events go to phones subscribed to that session (full cadence) AND
        // to phones that have the widget PINNED to their home screen even without a
        // session subscription (throttled to a 60s floor). remove/clear (session-
        // less) go to every authed phone so stale cards clear anywhere.
        const bool isRender = (eventName == QStringLiteral("widget.render"));
        const QString widgetId = isRender ? data.value(QStringLiteral("id")).toString() : QString();
        const qint64 nowMs = QDateTime::currentMSecsSinceEpoch();
        for (auto it = m_conns.begin(); it != m_conns.end(); ++it) {
            Conn &c = it.value();
            if (!c.authed)
                continue;
            bool pinnedOnly = false;
            if (!isRender) {
                // remove/clear -> every authed phone (clears stale cards anywhere)
            } else if (sessionId.isEmpty() || c.subscribedSessions.contains(sessionId)) {
                // full cadence (a chat for this session is open, or it's global)
            } else if (!widgetId.isEmpty() && c.pinnedWidgets.contains(widgetId)) {
                pinnedOnly = true; // delivered only because it's pinned to home
            } else {
                continue;
            }
            if (pinnedOnly) {
                const QString key = c.deviceId + QStringLiteral("|") + widgetId;
                if (nowMs - m_pinPushMs.value(key, 0) < 60000)
                    continue; // 60s floor for a backgrounded pinned home widget
                m_pinPushMs.insert(key, nowMs);
            }
            it.key()->sendTextMessage(payload);
        }
    }
}

void DeviceServer::onNewConnection()
{
    auto *server = qobject_cast<QWebSocketServer *>(sender());
    if (!server)
        return;
    while (server->hasPendingConnections()) {
        QWebSocket *client = server->nextPendingConnection();
        if (client->requestUrl().path() != QStringLiteral("/device/ws")) {
            client->close(QWebSocketProtocol::CloseCodePolicyViolated,
                          QStringLiteral("bad path"));
            client->deleteLater();
            continue;
        }
        client->setMaxAllowedIncomingMessageSize(32 * 1024);
        client->setMaxAllowedIncomingFrameSize(32 * 1024);
        connect(client, &QWebSocket::textMessageReceived,
                this, &DeviceServer::onTextMessage);
        connect(client, &QWebSocket::disconnected,
                this, &DeviceServer::onSocketDisconnected);
        m_conns.insert(client, Conn{});
    }
}

void DeviceServer::onSocketDisconnected()
{
    auto *client = qobject_cast<QWebSocket *>(sender());
    if (!client)
        return;
    // Release live-widget leases and all video subscriptions on this socket.
    if (auto it = m_conns.find(client); it != m_conns.end()) {
        const QString deviceId = it.value().deviceId;
        if (m_control && !it->providerGeneration.isEmpty()) {
            m_control->disconnectDeviceProvider(deviceId, it->providerGeneration);
            m_conns.remove(client);
            client->deleteLater();
            return;
        }
        if (!deviceId.isEmpty() && m_control) {
            m_control->widgetLeases().clearSource(QStringLiteral("phone:") + deviceId);
            m_control->widgetLeases().clearSource(QStringLiteral("pin:") + deviceId);
        }
        // Remote desktop clients registered this socket in ControlServer's
        // sets through the shared dispatcher — drop those references too.
        if (m_control)
            m_control->forgetSocket(client);
        // E04.02: the device's last socket closed => offline.
        if (!deviceId.isEmpty() && m_control && it.value().authed) {
            bool other = false;
            for (auto o = m_conns.cbegin(); o != m_conns.cend(); ++o)
                other |= o.key() != client && o.value().authed && o.value().deviceId == deviceId;
            if (!other)
                m_control->noteDeviceOffline(deviceId);
        }
        // Drop this device's pin-throttle entries.
        if (!deviceId.isEmpty()) {
            const QString prefix = deviceId + QStringLiteral("|");
            for (auto k = m_pinPushMs.begin(); k != m_pinPushMs.end();) {
                if (k.key().startsWith(prefix))
                    k = m_pinPushMs.erase(k);
                else
                    ++k;
            }
        }
    }
    m_conns.remove(client);
    client->deleteLater();
}

void DeviceServer::onTextMessage(const QString &message)
{
    auto *client = qobject_cast<QWebSocket *>(sender());
    if (!client || !m_conns.contains(client))
        return;
    Conn &c = m_conns[client];

    QJsonParseError perr{};
    const QJsonDocument doc = QJsonDocument::fromJson(message.toUtf8(), &perr);
    if (perr.error != QJsonParseError::NoError || !doc.isObject()) {
        if (c.providerChannel) {
            m_control->disconnectDeviceProvider(c.deviceId, c.providerGeneration);
            client->close(QWebSocketProtocol::CloseCodePolicyViolated, QStringLiteral("invalid provider frame"));
            return;
        }
        sendResponse(client, Response::failure(0, QStringLiteral("bad_request"),
                                               QStringLiteral("malformed JSON frame")));
        return;
    }
    const QJsonObject obj = doc.object();

    if (!c.providerGeneration.isEmpty()) {
        const auto frame = c.providerChannel->open(obj);
        if (!frame || !m_control->deviceProviderFrame(c.deviceId, c.providerGeneration, *frame)) {
            m_control->disconnectDeviceProvider(c.deviceId, c.providerGeneration);
            client->close(QWebSocketProtocol::CloseCodePolicyViolated, QStringLiteral("invalid provider frame"));
            return;
        }
        c.providerSeen = QDateTime::currentMSecsSinceEpoch();
        return;
    }
    if (c.providerChannel) {
        handleProviderProof(client, c, obj);
        return;
    }
    if (!c.authed) {
        if (obj.contains(QStringLiteral("provider_protocol"))) {
            handleProviderHello(client, c, obj);
            return;
        }
        // Handshake frames are not Contract A requests; route by shape.
        if (obj.contains(QStringLiteral("hello"))) {
            handleHello(client, c, obj);
        } else if (obj.contains(QStringLiteral("sig"))) {
            handleChallengeResponse(client, c, obj);
        } else {
            sendResponse(client, Response::failure(
                0, QStringLiteral("unauthorized"),
                QStringLiteral("handshake required before requests")));
        }
        return;
    }

    auto req = Request::fromJson(obj);
    if (!req) {
        sendResponse(client, Response::failure(0, QStringLiteral("bad_request"),
                                               QStringLiteral("not a valid v1 request")));
        return;
    }
    dispatchAuthed(client, c, *req);
}

void DeviceServer::handleHello(QWebSocket *client, Conn &c, const QJsonObject &obj)
{
    const QByteArray pubkey = QByteArray::fromBase64(
        obj.value(QStringLiteral("device_pubkey")).toString().toLatin1());
    c.name = obj.value(QStringLiteral("name")).toString(QStringLiteral("device"));

    if (pubkey.size() != int(crypto_sign_PUBLICKEYBYTES)) {
        sendResponse(client, Response::failure(
            0, QStringLiteral("bad_pubkey"),
            QStringLiteral("device_pubkey must be a 32-byte ed25519 key")));
        client->close(QWebSocketProtocol::CloseCodePolicyViolated,
                      QStringLiteral("bad pubkey"));
        return;
    }
    c.pubkey = pubkey;
    QJsonObject info;
    for (const char *k : {"kind", "platform", "role", "machine_id"})
        if (obj.value(QLatin1String(k)).isString())
            info.insert(QLatin1String(k), obj.value(QLatin1String(k)).toString());
    c.helloInfo = info;

    const QString pairCode = obj.value(QStringLiteral("pair_code")).toString();
    const auto existing = m_control->devices().get(DeviceRegistry::fingerprintFor(pubkey));
    if ((existing && existing->role == QStringLiteral("provider")) ||
        (!existing && m_control->devices().keyInUse(pubkey))) {
        client->close(QWebSocketProtocol::CloseCodePolicyViolated, QStringLiteral("provider protocol required"));
        return;
    }
    if (!pairCode.isEmpty()) {
        // Pairing path: code must match an active devices.pair_start code.
        if (!m_control->pairing().consume(pairCode, !m_control->providerPairCode(pairCode))) {
            sendResponse(client, Response::failure(
                0, QStringLiteral("bad_pair_code"),
                QStringLiteral("invalid or expired pairing code")));
            client->close(QWebSocketProtocol::CloseCodePolicyViolated,
                          QStringLiteral("bad pair code"));
            return;
        }
        const DeviceRow row = m_control->devices().pair(pubkey, c.name);
        c.authed = true;
        client->setMaxAllowedIncomingMessageSize(QWebSocket::maxIncomingMessageSize());
        client->setMaxAllowedIncomingFrameSize(QWebSocket::maxIncomingFrameSize());
        c.deviceId = row.id;
        // E43.01: the role comes from the code the admin minted, never from hello.
        const QString pairedRole = m_control->takePairRole(pairCode);
        m_control->devices().describe(row.id, QString(), QString(),
                                      pairedRole.isEmpty() ? QStringLiteral("phone") : pairedRole,
                                      QString());
        // Leave a visible trail for every successful pairing (mirrors
        // auth.verify_pin / outpost.pair_start). remote=true: it came in over
        // the device channel.
        m_control->audit().record(QStringLiteral("devices.pair"), true,
                                  QStringLiteral("high"),
                                  QStringLiteral("paired device '") + c.name +
                                      QStringLiteral("' (") + row.id + QLatin1Char(')'),
                                  QString(), /*remote=*/true);

        QJsonObject ack;
        ack.insert(QStringLiteral("ok"), true);
        ack.insert(QStringLiteral("paired"), true);
        ack.insert(QStringLiteral("device_id"), row.id);
        ack.insert(QStringLiteral("fp"), m_control->devices().identityFingerprint());
        ack.insert(QStringLiteral("server_pk"), m_control->devices().identityPublicKeyB64());
        ack.insert(QStringLiteral("capabilities"), capabilityMap());
        sendJson(client, ack);
        onDeviceAuthed(client, c);
        return;
    }

    // Already-paired path: the device must be known and prove ownership of its
    // stored key by signing a fresh challenge.
    const QString deviceId = DeviceRegistry::fingerprintFor(pubkey);
    auto known = m_control->devices().get(deviceId);
    if (!known) {
        sendResponse(client, Response::failure(
            0, QStringLiteral("not_paired"),
            QStringLiteral("device not paired; include pair_code")));
        client->close(QWebSocketProtocol::CloseCodePolicyViolated,
                      QStringLiteral("not paired"));
        return;
    }
    c.deviceId = deviceId;
    c.challenge = makeNonce();

    QJsonObject ch;
    ch.insert(QStringLiteral("challenge"),
              QString::fromLatin1(c.challenge.toBase64()));
    // A client may ask the SERVER to prove its identity: sign its nonce + our
    // challenge with the daemon key it pinned at pairing (review fix).
    const QByteArray nonce = QByteArray::fromBase64(obj.value(QStringLiteral("client_nonce")).toString().toLatin1());
    c.previewNonce.clear();
    if (nonce.size() == 32) {
        c.previewNonce = nonce;
        const QByteArray msg = QByteArrayLiteral("cindro-server-auth-v1") + nonce + c.challenge;
        ch.insert(QStringLiteral("server_sig"),
                  QString::fromLatin1(m_control->devices().signWithIdentity(msg).toBase64()));
        ch.insert(QStringLiteral("server_pk"), m_control->devices().identityPublicKeyB64());
    }
    sendJson(client, ch);
}

void DeviceServer::handleChallengeResponse(QWebSocket *client, Conn &c, const QJsonObject &obj)
{
    if (c.challenge.isEmpty() || c.deviceId.isEmpty()) {
        sendResponse(client, Response::failure(
            0, QStringLiteral("no_challenge"),
            QStringLiteral("send hello first")));
        return;
    }
    const QByteArray sig = QByteArray::fromBase64(
        obj.value(QStringLiteral("sig")).toString().toLatin1());

    if (!m_control->devices().verify(c.deviceId, c.challenge, sig)) {
        sendResponse(client, Response::failure(
            0, QStringLiteral("bad_signature"),
            QStringLiteral("challenge signature did not verify")));
        client->close(QWebSocketProtocol::CloseCodePolicyViolated,
                      QStringLiteral("bad signature"));
        return;
    }

    c.authed = true;
    client->setMaxAllowedIncomingMessageSize(QWebSocket::maxIncomingMessageSize());
    client->setMaxAllowedIncomingFrameSize(QWebSocket::maxIncomingFrameSize());
    m_control->devices().touch(c.deviceId);

    QJsonObject ack;
    ack.insert(QStringLiteral("ok"), true);
    ack.insert(QStringLiteral("authed"), true);
    ack.insert(QStringLiteral("device_id"), c.deviceId);
    // Daemon identity fingerprint on EVERY reconnect (the pairing ack already
    // carries it): lets the phone verify it's still talking to the daemon it
    // pinned from the QR. Field name matches the pairing ack exactly ("fp").
    ack.insert(QStringLiteral("fp"), m_control->devices().identityFingerprint());
    ack.insert(QStringLiteral("capabilities"), capabilityMap());
    ack.insert(QStringLiteral("heartbeat_ms"), heartbeatMs()); // E04.02
    // Issue the positive grant only after validating the client's challenge
    // response and checking the current device stop policy.
    if (!c.previewNonce.isEmpty() && m_control->allowsLauncherPreview(c.deviceId)) {
        const QByteArray grant = QByteArrayLiteral("cindro-launcher-preview-v1")
            + c.previewNonce + c.challenge + c.deviceId.toLatin1();
        ack.insert(QStringLiteral("launcher_preview_sig"),
                   QString::fromLatin1(m_control->devices().signWithIdentity(grant).toBase64()));
    }
    c.previewNonce.clear();
    c.challenge.clear();
    sendJson(client, ack);
    onDeviceAuthed(client, c);
    // E15.05: an offline phone gets what it missed (sent, not yet acked) — the
    // briefing included — as soon as it is back.
    for (const QJsonValue &n : m_control->notificationsForReplay(c.deviceId)) {
        QJsonObject frame{{QStringLiteral("v"), 1}, {QStringLiteral("event"), QStringLiteral("notify.event")},
                          {QStringLiteral("data"), n}, {QStringLiteral("replay"), true}};
        client->sendTextMessage(QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact)));
    }
}

void DeviceServer::handleProviderHello(QWebSocket *client, Conn &c, const QJsonObject &obj)
{
    const auto decode = [&obj](const QString &key) { return QByteArray::fromBase64(obj.value(key).toString().toLatin1()); };
    const auto pk = decode(QStringLiteral("device_pubkey"));
    const auto requestedId = obj.value(QStringLiteral("device_id")).toString();
    const auto deviceId = requestedId.isEmpty() ? DeviceRegistry::fingerprintFor(pk) : requestedId;
    const auto row = m_control->devices().get(deviceId);
    const bool pair = obj.value(QStringLiteral("pair")).toBool();
    const bool rotate = obj.value(QStringLiteral("rotate")).toBool();
    const bool verify = obj.value(QStringLiteral("verify")).toBool();
    const bool enrolled = row && row->role == QStringLiteral("provider");
    const bool unusedKey = !m_control->devices().keyInUse(pk);
    if (obj.value(QStringLiteral("provider_protocol")).toInt() != 1 || pk.size() != crypto_sign_PUBLICKEYBYTES ||
        (pair && (rotate || verify || !requestedId.isEmpty() || row || !unusedKey)) ||
        (rotate && (verify || requestedId.isEmpty() || !enrolled || !unusedKey)) ||
        (verify && requestedId.isEmpty()) ||
        (!pair && !rotate && (!enrolled || row->pubkey != pk)) ||
        (!rotate && !verify && !m_control->allowsLauncherPreview(deviceId))) {
        client->close(QWebSocketProtocol::CloseCodePolicyViolated, QStringLiteral("provider enrollment required"));
        return;
    }
    const auto challenge = makeNonce();
    auto channel = DeviceProviderChannel::accept(decode(QStringLiteral("ephemeral")), decode(QStringLiteral("client_nonce")), challenge);
    if (!channel) {
        client->close(QWebSocketProtocol::CloseCodePolicyViolated, QStringLiteral("invalid provider key exchange"));
        return;
    }
    c.providerPair = pair;
    c.providerRotate = rotate;
    c.providerVerify = verify;
    if (!requestedId.isEmpty())
        c.providerBinding = (rotate ? QByteArrayLiteral("\0rotate\0") : verify ? QByteArrayLiteral("\0verify\0") :
            QByteArrayLiteral("\0reconnect\0")) + requestedId.toLatin1();
    c.deviceId = deviceId;
    c.pubkey = pk;
    c.providerChannel = std::move(channel);
    c.providerSeen = QDateTime::currentMSecsSinceEpoch();
    const QByteArray signature = m_control->devices().signWithIdentity(
        QByteArrayLiteral("cindro-provider-core-v1") + pk + c.providerChannel->transcript() + c.providerBinding);
    sendJson(client, {{QStringLiteral("challenge"), QString::fromLatin1(challenge.toBase64())},
                      {QStringLiteral("ephemeral"), QString::fromLatin1(c.providerChannel->publicKey().toBase64())},
                      {QStringLiteral("server_pk"), m_control->devices().identityPublicKeyB64()},
                      {QStringLiteral("server_sig"), QString::fromLatin1(signature.toBase64())}});
}

void DeviceServer::handleProviderProof(QWebSocket *client, Conn &c, const QJsonObject &obj)
{
    const auto proof = c.providerChannel->open(obj);
    const QByteArray sig = proof ? QByteArray::fromBase64(proof->value(QStringLiteral("sig")).toString().toLatin1()) : QByteArray();
    const QByteArray message = QByteArrayLiteral("cindro-provider-device-v1") + c.pubkey + c.providerChannel->transcript() + c.providerBinding;
    const auto reject = [client] {
        client->close(QWebSocketProtocol::CloseCodePolicyViolated, QStringLiteral("invalid provider proof"));
    };
    if (sig.size() != crypto_sign_BYTES || crypto_sign_verify_detached(
            reinterpret_cast<const unsigned char *>(sig.constData()), reinterpret_cast<const unsigned char *>(message.constData()),
            static_cast<unsigned long long>(message.size()), reinterpret_cast<const unsigned char *>(c.pubkey.constData())) != 0 ||
        (!c.providerRotate && !c.providerVerify && !m_control->allowsLauncherPreview(c.deviceId))) {
        reject();
        return;
    }
    if (c.providerRotate) {
        if (!m_control->rotateDeviceProvider(c.deviceId, proof->value(QStringLiteral("pair_code")).toString(), c.pubkey) ||
            !sendProvider(client, {{QStringLiteral("type"), QStringLiteral("rotated")}, {QStringLiteral("device_id"), c.deviceId}}))
            reject();
        else
            client->close(QWebSocketProtocol::CloseCodeNormal);
        return;
    }
    if (c.providerPair) {
        if (m_control->devices().get(c.deviceId) ||
            !m_control->consumeProviderPairCode(proof->value(QStringLiteral("pair_code")).toString())) {
            reject();
            return;
        }
        const auto name = proof->value(QStringLiteral("name")).toString().simplified().left(80);
        if (!m_control->devices().pairProvider(c.pubkey, name, proof->value(QStringLiteral("kind")).toString(),
                proof->value(QStringLiteral("platform")).toString())) {
            reject();
            return;
        }
        m_control->audit().record(QStringLiteral("devices.pair_provider"), true, QStringLiteral("high"), c.deviceId, {}, true);
    } else {
        const auto row = m_control->devices().get(c.deviceId);
        if (!row || row->role != QStringLiteral("provider") || row->pubkey != c.pubkey) {
            reject();
            return;
        }
    }
    if (c.providerVerify) {
        if (sendProvider(client, {{QStringLiteral("type"), QStringLiteral("verified")}, {QStringLiteral("device_id"), c.deviceId}}))
            client->close(QWebSocketProtocol::CloseCodeNormal);
        else
            reject();
        return;
    }
    const QPointer<QWebSocket> socket(client);
    const QString deviceId = c.deviceId;
    const auto generation = m_control->connectDeviceProvider(deviceId,
        [this, socket](const QJsonObject &frame) { return socket && sendProvider(socket, frame); },
        [socket] { if (socket) socket->close(QWebSocketProtocol::CloseCodePolicyViolated, QStringLiteral("provider superseded")); });
    if (!socket || !m_conns.contains(socket))
        return;
    m_conns[socket].providerGeneration = generation;
    socket->setMaxAllowedIncomingMessageSize(3 * 1024 * 1024);
    socket->setMaxAllowedIncomingFrameSize(3 * 1024 * 1024);
    const auto acceptedDevice = m_control->devices().get(deviceId);
    if (generation.isEmpty() || !acceptedDevice || !sendProvider(socket, {{QStringLiteral("type"), QStringLiteral("accepted")},
            {QStringLiteral("device_id"), deviceId}, {QStringLiteral("generation"), generation},
            {QStringLiteral("credential_revision"), acceptedDevice->credentialRevision},
            {QStringLiteral("heartbeat_ms"), heartbeatMs()},
            // Protocol 1.1 (docs/CODING_WORKERS.md): this Core accepts "event"
            // frames. A provider sends them only when it sees the feature.
            {QStringLiteral("features"), QJsonArray{QStringLiteral("events")}}}))
        reject();
}

bool DeviceServer::sendProvider(QWebSocket *client, const QJsonObject &obj)
{
    auto it = m_conns.find(client);
    if (it == m_conns.end() || !it->providerChannel || client->state() != QAbstractSocket::ConnectedState ||
        client->bytesToWrite() > 2 * 1024 * 1024)
        return false;
    const auto sealed = it->providerChannel->seal(obj);
    if (sealed.isEmpty())
        return false;
    return client->sendTextMessage(QString::fromUtf8(QJsonDocument(sealed).toJson(QJsonDocument::Compact))) > 0;
}

// --- E04.01 / E04.02 / E04.09 device liveness -------------------------------

void DeviceServer::onDeviceAuthed(QWebSocket *client, Conn &c)
{
    DeviceRegistry &reg = m_control->devices();
    const QJsonObject &h = c.helloInfo;
    // kind/platform/machine come from the device; its ROLE never does (E43.01).
    reg.describe(c.deviceId, h.value(QStringLiteral("kind")).toString(),
                 h.value(QStringLiteral("platform")).toString(), QString(),
                 h.value(QStringLiteral("machine_id")).toString());
    const auto row = reg.get(c.deviceId);
    if (!row)
        return;
    // E04.09: a dual-boot laptop is two identities on ONE machine — they are
    // never online together. The identity that just connected wins.
    if (!row->machineId.isEmpty()) {
        for (const DeviceRow &other : reg.list()) {
            if (other.id != row->id && other.role != QStringLiteral("provider") && other.machineId == row->machineId) {
                m_control->noteDeviceOffline(other.id);
                closeDeviceSockets(other.id, QStringLiteral("the same machine came online as another OS"));
            }
        }
    }
    ControlServer::DeviceLive live = m_control->deviceLive().value(c.deviceId);
    live.kind = row->kind;
    live.platform = row->platform;
    live.name = row->name;
    live.caps = row->caps;
    live.lastHeartbeat = QDateTime::currentMSecsSinceEpoch(); // connecting is a heartbeat
    live.online = true;
    live.heartbeats = false; // until this connection sends one
    m_control->noteDeviceLive(c.deviceId, live);
    // E10.04: a phone that was offline gets every still-pending approval once,
    // on reconnect (the app de-duplicates by approval_id).
    if (row->role != QStringLiteral("client") && client) {
        const QJsonArray pend = m_control->pendingApprovalsForDevices();
        if (!pend.isEmpty()) {
            QJsonObject frame{{QStringLiteral("v"), 1}, {QStringLiteral("event"), QStringLiteral("approval.pending")},
                              {QStringLiteral("data"), QJsonObject{{QStringLiteral("approvals"), pend}}}};
            client->sendTextMessage(QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact)));
        }
    }
}

Response DeviceServer::devHeartbeat(Conn &c, const Request &req)
{
    // device.heartbeat{caps?, resources?} / device.capabilities{caps}: the device
    // is alive and says what it can do right now (battery, network, lent tools).
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    ControlServer::DeviceLive live = m_control->deviceLive().value(c.deviceId);
    const auto row = m_control->devices().get(c.deviceId);
    if (req.params.contains(QStringLiteral("caps"))) {
        live.caps = req.params.value(QStringLiteral("caps")).toObject();
        m_control->devices().setCaps(c.deviceId, live.caps, now);
    }
    if (req.params.contains(QStringLiteral("resources")))
        live.resources = req.params.value(QStringLiteral("resources")).toObject();
    if (row) {
        live.kind = row->kind;
        live.platform = row->platform;
        live.name = row->name;
    }
    live.lastHeartbeat = now;
    live.online = true;
    live.heartbeats = true;
    m_control->noteDeviceLive(c.deviceId, live);
    QJsonObject r;
    r.insert(QStringLiteral("ok"), true);
    r.insert(QStringLiteral("next_heartbeat_ms"), heartbeatMs());
    return Response::success(req.id, r);
}

qint64 DeviceServer::heartbeatMs()
{
    static const qint64 ms = [] {
        bool ok = false;
        const qint64 v = qEnvironmentVariable("JARVIS_DEVICE_HEARTBEAT_MS").toLongLong(&ok);
        return ok && v >= 200 ? v : qint64(30 * 1000);
    }();
    return ms;
}

void DeviceServer::sweepOffline()
{
    // E04.02: three missed heartbeats => offline (and its tools are withdrawn).
    const qint64 cutoff = QDateTime::currentMSecsSinceEpoch() - heartbeatMs() * kMissedBeforeOffline;
    QList<QWebSocket *> staleProviders;
    for (auto it = m_conns.cbegin(); it != m_conns.cend(); ++it)
        if (it->providerChannel && it->providerSeen < cutoff)
            staleProviders.append(it.key());
    for (auto *socket : staleProviders) {
        const auto &conn = m_conns[socket];
        m_control->disconnectDeviceProvider(conn.deviceId, conn.providerGeneration);
        socket->close(QWebSocketProtocol::CloseCodeGoingAway, QStringLiteral("missed provider heartbeat"));
    }
    const auto live = m_control->deviceLive();
    for (auto it = live.cbegin(); it != live.cend(); ++it) {
        if (it.value().online && it.value().heartbeats && it.value().lastHeartbeat < cutoff) {
            m_control->noteDeviceOffline(it.key());
            closeDeviceSockets(it.key(), QStringLiteral("missed heartbeats"));
        }
    }
}

void DeviceServer::closeDeviceSockets(const QString &deviceId, const QString &why)
{
    QList<QWebSocket *> victims;
    for (auto it = m_conns.cbegin(); it != m_conns.cend(); ++it)
        if (it.value().deviceId == deviceId)
            victims << it.key();
    for (QWebSocket *ws : victims) {
        auto &conn = m_conns[ws];
        conn.authed = false; // nothing more is served on it, even before close lands
        if (!conn.providerGeneration.isEmpty())
            m_control->disconnectDeviceProvider(deviceId, conn.providerGeneration);
        ws->close(QWebSocketProtocol::CloseCodePolicyViolated, why.left(120));
    }
}

// --- capability tiers -------------------------------------------------------

QString DeviceServer::tierFor(const QString &method)
{
    if (securitySettingsReads().contains(method))
        return QStringLiteral("read");
    if (securitySettingsChanges().contains(method))
        return QStringLiteral("biometric");
    if (method == QStringLiteral("workspace.mobile.roots") || method == QStringLiteral("workspace.mobile.entries") ||
        method == QStringLiteral("workspace.mobile.read"))
        return QStringLiteral("read");
    if (method == QStringLiteral("workspace.mobile.upload"))
        return QStringLiteral("action");
    if (method == QStringLiteral("desktop.watch") || method == QStringLiteral("desktop.unwatch"))
        return QStringLiteral("read");

    if (method == QStringLiteral("session.list") ||
        method == QStringLiteral("session.history") || method == QStringLiteral("session.diagnostics") ||
        method == QStringLiteral("session.subscribe") ||
        method == QStringLiteral("events.since") ||
        method == QStringLiteral("phone.event.subscribe") ||
        method == QStringLiteral("device.heartbeat") ||
        method == QStringLiteral("device.capabilities") ||
        method == QStringLiteral("devices.overview") ||
        method == QStringLiteral("session.search") ||
        method == QStringLiteral("queue.list") ||
        method == QStringLiteral("queue.get") ||
        method == QStringLiteral("task.list") ||
        method == QStringLiteral("task.get") ||
        method == QStringLiteral("devices.lend.get") ||
        method == QStringLiteral("task.events") ||
        method == QStringLiteral("task.route") ||
        method == QStringLiteral("memory.list") ||
        method == QStringLiteral("memory.search") ||
        method == QStringLiteral("auth.chatgpt.status") ||
        method == QStringLiteral("auth.chatgpt.limits") ||
        method == QStringLiteral("ui.prefs.get") ||
        method == QStringLiteral("jobs.list") || method == QStringLiteral("jobs.get") || method == QStringLiteral("notes.list") ||
        method == QStringLiteral("question.list") ||
        method == QStringLiteral("home.summary") || method == QStringLiteral("devices.status") ||
        method == QStringLiteral("onboarding.get") ||
        method == QStringLiteral("action.list") || method == QStringLiteral("action.get") ||
        method == QStringLiteral("memory.get") ||
        method == QStringLiteral("memory.revisions") ||
        method == QStringLiteral("memory.timeline") ||
        method == QStringLiteral("memory.usage") ||
        method == QStringLiteral("memory.compactions") ||
        method == QStringLiteral("memory.expand") ||
        method == QStringLiteral("memory.life") ||
        method == QStringLiteral("memory.settings.get") ||
        method == QStringLiteral("memory.bots") ||
        method == QStringLiteral("history.expand") ||
        method == QStringLiteral("context.budget") ||
        method == QStringLiteral("memory.session_context") ||
        method == QStringLiteral("memory.project_instructions") ||
        method == QStringLiteral("skills.list") ||
        method == QStringLiteral("skills.get") ||
        method == QStringLiteral("skills.today") ||
        method == QStringLiteral("skills.list_archived") ||
        method == QStringLiteral("agents.list") ||
        method == QStringLiteral("agents.get") ||
        // E13 team reads.
        method == QStringLiteral("bots.list") || method == QStringLiteral("bots.get") ||
        method == QStringLiteral("bots.panel") || method == QStringLiteral("bots.propose") ||
        method == QStringLiteral("inbox.list") || method == QStringLiteral("inbox.threads") ||
        method == QStringLiteral("inbox.thread") || method == QStringLiteral("ledger.list") ||
        method == QStringLiteral("team.links.list") ||
        method == QStringLiteral("policy.mode.get") || method == QStringLiteral("judge.status") ||
        method == QStringLiteral("policy.decisions") || method == QStringLiteral("grants.list") ||
        method == QStringLiteral("intent.active") ||
        // E14 / E15 / E17 / E45 reads.
        method == QStringLiteral("notify.list") || method == QStringLiteral("notify.ack") ||
        method == QStringLiteral("briefing.list") || method == QStringLiteral("briefing.get") ||
        method == QStringLiteral("checkin.list") || method == QStringLiteral("proactive.get") ||
        method == QStringLiteral("mode.list") || method == QStringLiteral("mode.get_active") ||
        method == QStringLiteral("command.center") || method == QStringLiteral("connector.list") ||
        method == QStringLiteral("events.list") || method == QStringLiteral("review.list") ||
        method == QStringLiteral("auth.health") || method == QStringLiteral("usage.summary") ||
        method == QStringLiteral("usage.by_agent") || method == QStringLiteral("usage.by_task") ||
        method == QStringLiteral("profile.list") || method == QStringLiteral("profile.get") ||
        method == QStringLiteral("models.overview") || method == QStringLiteral("auth.chatgpt.status") ||
        method == QStringLiteral("auth.chatgpt.limits") || method == QStringLiteral("models.capabilities") || method == QStringLiteral("capacity.get") ||
        method == QStringLiteral("admission.queue") ||
        method == QStringLiteral("agents.running") ||
        method == QStringLiteral("agents.result") ||
        // Wave 8 ops reads.
        method == QStringLiteral("schedule.list") ||
        method == QStringLiteral("audit.list") ||
        // E07: audit chain check/export + emergency-stop state are reads.
        method == QStringLiteral("audit.verify") ||
        method == QStringLiteral("audit.export") ||
        method == QStringLiteral("emergency.status") ||
        // Trust-policy reads/previews (jarvis#71).
        method == QStringLiteral("policy.list") ||
        method == QStringLiteral("policy.test") ||
        // Phone Permissions reads/previews (mutations are biometric, below).
        method == QStringLiteral("phone.policy.list") ||
        method == QStringLiteral("phone.policy.test") ||
        // Live and recent calls (custom path). place/end are action tier.
        method == QStringLiteral("phone.calls.list") ||
        // Full config surface — reads are read tier.
        method == QStringLiteral("settings.get") ||
        method == QStringLiteral("model.list") ||
        method == QStringLiteral("mcp.list") ||
        method == QStringLiteral("mcp.studio.native") || method == QStringLiteral("mcp.studio.devices") ||
        method == QStringLiteral("plugins.catalog") ||
        method == QStringLiteral("devices.list") ||
        method == QStringLiteral("agent_desktop.info") ||
        method == QStringLiteral("desktop.list") || method == QStringLiteral("desktop.budget.get") ||
        method == QStringLiteral("file.get") || method == QStringLiteral("attachment.get") ||
        method == QStringLiteral("approval.pending") ||
        method == QStringLiteral("killswitch.list") || method == QStringLiteral("incidents.list") ||
        method == QStringLiteral("domains.list") || method == QStringLiteral("snapshot.list") ||
        method == QStringLiteral("device.approval_key.challenge") ||
        method == QStringLiteral("recovery_pin.status"))
        return QStringLiteral("read");
    // E10.01: proven by the keys' own signatures (+ pairing window / old key / PIN).
    if (method == QStringLiteral("device.approval_key.register") ||
        method == QStringLiteral("recovery_pin.set") || // E21.05 phone setup
        method == QStringLiteral("desktop.budget.set") ||
        method == QStringLiteral("killswitch.clear") || method == QStringLiteral("domains.set") ||
        method == QStringLiteral("domains.clear") || method == QStringLiteral("snapshot.restore"))
        return QStringLiteral("biometric");
    if (method == QStringLiteral("session.create") ||
        method == QStringLiteral("session.send") ||
        method == QStringLiteral("session.cancel") ||
        method == QStringLiteral("session.delete") ||
        method == QStringLiteral("session.set_goals") ||
        method == QStringLiteral("task.queue") ||
        // E06.10 task controls from the phone (create/hold/resume/retry/
        // reassign/cancel are deliberate user actions on the user's own work).
        method == QStringLiteral("task.create") ||
        method == QStringLiteral("task.hold") ||
        method == QStringLiteral("task.resume") ||
        method == QStringLiteral("task.retry") ||
        method == QStringLiteral("task.reassign") ||
        method == QStringLiteral("task.cancel") ||
        method == QStringLiteral("push.register") ||
        method == QStringLiteral("memory.add") ||
        method == QStringLiteral("memory.remove") ||
        method == QStringLiteral("memory.edit") ||
        method == QStringLiteral("memory.supersede") ||
        method == QStringLiteral("memory.pin") ||
        method == QStringLiteral("memory.capture") ||
        method == QStringLiteral("memory.life.set") ||
        method == QStringLiteral("skills.create") ||
        method == QStringLiteral("skills.invoke") ||
        method == QStringLiteral("skills.remove") ||
        // Skill lifecycle curation (jarvis#76 item 2): pin/unarchive are plain
        // config actions (archive list is read tier below).
        method == QStringLiteral("skills.pin") ||
        method == QStringLiteral("skills.unarchive") ||
        // Work queue actions (jarvis#76 item 7).
        method == QStringLiteral("queue.add") ||
        method == QStringLiteral("queue.cancel") ||
        method == QStringLiteral("queue.remove") ||
        method == QStringLiteral("queue.set_priority") ||
        // E07.05: stopping everything must be one tap -- never behind a
        // biometric prompt. RESUMING is biometric (below).
        method == QStringLiteral("emergency.stop") ||
        method == QStringLiteral("estop.trigger") ||
        method == QStringLiteral("killswitch.set") ||   // E11.07: stopping never needs a fingerprint
        // Wave 8 ops actions that aren't security-sensitive (toggling/removing a
        // schedule). schedule.create is biometric (below).
        method == QStringLiteral("schedule.set_enabled") ||
        method == QStringLiteral("schedule.remove") ||
        // Config actions that aren't security-sensitive.
        method == QStringLiteral("mcp.remove") ||
        method == QStringLiteral("mcp.set_enabled") ||
        method == QStringLiteral("mcp.test") ||
        method == QStringLiteral("plugins.install") ||
        method == QStringLiteral("plugins.set_enabled") ||
        method == QStringLiteral("plugins.remove") ||
        method == QStringLiteral("devices.pair_start") ||
        method == QStringLiteral("voice.stt") ||
        method == QStringLiteral("voice.tts") ||
        // Named cloned-voice library (record/upload, name, set-default, preview).
        // Managing your own voice clips is a config action, not security-sensitive.
        method == QStringLiteral("voice.create_clone") ||
        method == QStringLiteral("voice.delete_clone") ||
        method == QStringLiteral("voice.set_default") ||
        method == QStringLiteral("voice.rename_clone") ||
        method == QStringLiteral("voice.preview_clone") ||
        method == QStringLiteral("voice.list_voices") ||
        // Live-widget viewer leases / home-screen pins — not security-sensitive.
        method == QStringLiteral("widget.viewing") ||
        method == QStringLiteral("widget.pin") ||
        method == QStringLiteral("widget.unpin") ||
        method == QStringLiteral("file.push"))
        return QStringLiteral("action");
    if (method == QStringLiteral("approval.respond") ||
        method == QStringLiteral("mirror.start") ||
        method == QStringLiteral("mirror.stop") ||
        // Security-sensitive config: settings.set, mcp.add, devices.revoke,
        // and real-screen take-over require a biometric confirmation.
        method == QStringLiteral("settings.set") ||
        method == QStringLiteral("mcp.add") ||
        method == QStringLiteral("devices.revoke") ||
        // E04.04: what this device lends is a security setting.
        method == QStringLiteral("devices.lend.set") ||
        // Editing the permission guardrails is itself security-sensitive.
        method == QStringLiteral("policy.add") ||
        method == QStringLiteral("policy.update") ||
        method == QStringLiteral("policy.remove") ||
        method == QStringLiteral("policy.set_default") ||
        // Editing the PHONE permission guardrails is equally security-sensitive:
        // flipping Deny/Ask -> Allow before invoking a high-risk phone action
        // must require a fresh BiometricPrompt on the phone, same as policy.*.
        method == QStringLiteral("phone.policy.set") ||
        method == QStringLiteral("phone.policy.reset") ||
        method == QStringLiteral("take_over.request") ||
        // Wave 8: a scheduled job runs unattended — biometric-tier on the phone.
        // schedule.update is equivalent risk to schedule.create (it can rewrite
        // an existing job's prompt/target/brain to anything, same unattended
        // blast radius as authoring a brand new one) so it gets the same tier.
        method == QStringLiteral("schedule.create") ||
        method == QStringLiteral("schedule.update") ||
        // M3 review: authority / unattended / bulk-export changes need the fingerprint too.
        method == QStringLiteral("auth.chatgpt.login") ||
        method == QStringLiteral("auth.chatgpt.logout") ||
        method == QStringLiteral("auth.chatgpt.cancel") ||
        method == QStringLiteral("auth.claude.login") ||
        method == QStringLiteral("auth.claude.code") ||
        method == QStringLiteral("auth.claude.cancel") ||
        method == QStringLiteral("checkin.create") ||
        method == QStringLiteral("checkin.update") ||
        method == QStringLiteral("connector.google.oauth.begin") ||
        method == QStringLiteral("connector.github.app.set") ||
        method == QStringLiteral("connector.grant") ||
        method == QStringLiteral("connector.revoke") ||
        method == QStringLiteral("bots.identity.set") ||
        method == QStringLiteral("team.links.set") ||
        method == QStringLiteral("bots.hire") ||
        method == QStringLiteral("profile.set") || method == QStringLiteral("profile.remove") ||
        method == QStringLiteral("capacity.set") ||
        method == QStringLiteral("review.approve") ||
        method == QStringLiteral("mode.rules.set") ||
        method == QStringLiteral("memory.settings.set") ||
        method == QStringLiteral("memory.export") ||
        method == QStringLiteral("memory.share") ||
        method == QStringLiteral("session.switch_brain") ||
        method == QStringLiteral("bots.stage.set") ||
        method == QStringLiteral("proactive.set") ||
        // E46: a standing order starts work on its own; a triage rule decides
        // what the user is told. Both are biometric-tier from the phone.
        method == QStringLiteral("proactive.orders.put") || method == QStringLiteral("proactive.orders.approve") ||
        method == QStringLiteral("proactive.orders.resume") || method == QStringLiteral("proactive.orders.remove") ||
        method == QStringLiteral("proactive.orders.run_now") ||
        method == QStringLiteral("proactive.rules.set") || method == QStringLiteral("proactive.rules.remove") ||
        // Self-edited TUI layout + self-authored slash commands: mutations that
        // create/delete persistent state the phone routes through the ops path
        // (ControlServer::isOpsMethod) are biometric-tier, matching
        // schedule.create above. The non-mutating reads
        // (tui.layout.list / command.list) and command.invoke (runs
        // already-authored content) stay at the default action tier below.
        method == QStringLiteral("tui.layout.add") ||
        method == QStringLiteral("tui.layout.edit") ||
        method == QStringLiteral("tui.layout.remove") ||
        method == QStringLiteral("tui.layout.reorder") ||
        method == QStringLiteral("command.create") ||
        method == QStringLiteral("command.remove") ||
        // Custom agents: creating/removing a definition and dispatching one to
        // run unattended are biometric-tier on the phone.
        method == QStringLiteral("agents.create") ||
        method == QStringLiteral("agents.remove") ||
        method == QStringLiteral("agents.dispatch") ||
        // 2FA unlock: approving (or denying) a desktop sign-in REQUIRES a fresh
        // BiometricPrompt on the phone (the second factor) before it reaches here.
        method == QStringLiteral("auth.approve") ||
        method == QStringLiteral("auth.deny") ||
        // E07.05: re-enabling all automation after an emergency stop.
        method == QStringLiteral("emergency.resume"))
        return QStringLiteral("biometric");
    return QStringLiteral("action");
}

QJsonObject DeviceServer::capabilityMap()
{
    const QStringList methods = {
        QStringLiteral("session.list"),    QStringLiteral("session.create"),
        QStringLiteral("session.send"),    QStringLiteral("session.cancel"),
        QStringLiteral("session.delete"),
        QStringLiteral("session.history"), QStringLiteral("session.search"), QStringLiteral("session.diagnostics"),
        QStringLiteral("session.subscribe"), QStringLiteral("events.since"),
        QStringLiteral("phone.event.subscribe"),
        QStringLiteral("device.heartbeat"), QStringLiteral("device.capabilities"),
        QStringLiteral("devices.overview"),
        QStringLiteral("task.queue"),
        QStringLiteral("task.list"),       QStringLiteral("push.register"),
        QStringLiteral("task.get"),        QStringLiteral("task.events"),
        QStringLiteral("task.route"),      QStringLiteral("task.create"),
        QStringLiteral("task.hold"),       QStringLiteral("task.resume"),
        QStringLiteral("task.retry"),      QStringLiteral("task.reassign"),
        QStringLiteral("task.cancel"),
        QStringLiteral("devices.lend.get"), QStringLiteral("devices.lend.set"),
        QStringLiteral("approval.respond"), QStringLiteral("approval.pending"),
        QStringLiteral("action.list"), QStringLiteral("action.get"), QStringLiteral("action.cancel"),
        QStringLiteral("device.approval_key.challenge"), QStringLiteral("device.approval_key.register"),
        QStringLiteral("desktop.watch"), QStringLiteral("desktop.unwatch"),
        QStringLiteral("desktop.browser"), QStringLiteral("desktop.input"), QStringLiteral("desktop.apps"),
        QStringLiteral("desktop.takeover.begin"), QStringLiteral("desktop.takeover.end"), QStringLiteral("desktop.takeover.status"),
        QStringLiteral("mirror.start"),    QStringLiteral("mirror.stop"),
        // Contract A v3 mirrored to the phone: memory + self-authored skills.
        QStringLiteral("workspace.mobile.roots"), QStringLiteral("workspace.mobile.entries"),
        QStringLiteral("workspace.mobile.read"), QStringLiteral("workspace.mobile.upload"),
        QStringLiteral("memory.list"),     QStringLiteral("memory.search"),
        QStringLiteral("ui.prefs.get"),    QStringLiteral("ui.prefs.set"),
        QStringLiteral("jobs.respond"), QStringLiteral("jobs.message"), QStringLiteral("coding.agents"),
        QStringLiteral("jobs.list"), QStringLiteral("jobs.get"), QStringLiteral("jobs.cancel"),
        QStringLiteral("question.list"), QStringLiteral("question.answer"),
        QStringLiteral("notes.list"), QStringLiteral("notes.put"), QStringLiteral("notes.remove"),
        QStringLiteral("home.summary"),    QStringLiteral("devices.status"),
        QStringLiteral("onboarding.get"), QStringLiteral("onboarding.start"), QStringLiteral("onboarding.finish"),
        QStringLiteral("onboarding.suspend"), QStringLiteral("onboarding.reset"), QStringLiteral("onboarding.retry"),
        QStringLiteral("onboarding.select_model"), QStringLiteral("onboarding.card"), QStringLiteral("onboarding.objective"),
        QStringLiteral("recovery_pin.status"), QStringLiteral("recovery_pin.set"),
        QStringLiteral("memory.add"),      QStringLiteral("memory.remove"),
        QStringLiteral("auth.chatgpt.status"), QStringLiteral("auth.chatgpt.login"), QStringLiteral("auth.chatgpt.cancel"),
        QStringLiteral("auth.chatgpt.logout"), QStringLiteral("auth.chatgpt.limits"),
        QStringLiteral("auth.claude.status"), QStringLiteral("auth.claude.login"), QStringLiteral("auth.claude.code"),
        QStringLiteral("auth.claude.cancel"),
        // E16 layered memory on the phone (parity).
        QStringLiteral("memory.get"),
        QStringLiteral("memory.revisions"),
        QStringLiteral("memory.timeline"),
        QStringLiteral("memory.usage"),
        QStringLiteral("memory.compactions"),
        QStringLiteral("memory.expand"),
        QStringLiteral("memory.life"),
        QStringLiteral("memory.settings.get"),
        QStringLiteral("memory.bots"),
        QStringLiteral("history.expand"),
        QStringLiteral("context.budget"),
        QStringLiteral("memory.session_context"),
        QStringLiteral("memory.project_instructions"),
        QStringLiteral("memory.export"),
        QStringLiteral("memory.edit"),
        QStringLiteral("memory.supersede"),
        QStringLiteral("memory.pin"),
        QStringLiteral("memory.share"),
        QStringLiteral("memory.capture"),
        QStringLiteral("memory.life.set"),
        QStringLiteral("memory.settings.set"),
        QStringLiteral("session.switch_brain"),
        QStringLiteral("skills.list"),     QStringLiteral("skills.get"),
        QStringLiteral("skills.create"),   QStringLiteral("skills.invoke"),
        QStringLiteral("skills.remove"),   QStringLiteral("skills.today"),
        // Custom agents (subagents) mirrored to the phone.
        QStringLiteral("agents.list"),     QStringLiteral("agents.get"),
        QStringLiteral("agents.create"),   QStringLiteral("agents.remove"),
        QStringLiteral("agents.dispatch"), QStringLiteral("agents.running"),
        QStringLiteral("agents.result"),
        // E13 the team: roster, panel, standing chats, inbox, stages (raising a
        // stage is itself a fingerprint approval), links, priority holds.
        QStringLiteral("bots.list"), QStringLiteral("bots.get"), QStringLiteral("bots.panel"),
        QStringLiteral("bots.propose"), QStringLiteral("bots.hire"), QStringLiteral("bots.identity.set"),
        QStringLiteral("bots.archive"), QStringLiteral("bots.restore"), QStringLiteral("bots.stage.set"),
        QStringLiteral("bots.standing"), QStringLiteral("bots.suggestion.hide"), QStringLiteral("bots.voice.set"),
        QStringLiteral("inbox.send"), QStringLiteral("inbox.list"), QStringLiteral("inbox.ack"),
        QStringLiteral("inbox.threads"), QStringLiteral("inbox.thread"),
        QStringLiteral("policy.mode.get"), QStringLiteral("judge.status"), QStringLiteral("judge.profile.test"),
        QStringLiteral("policy.decisions"), QStringLiteral("grants.list"), QStringLiteral("grants.revoke"),
        QStringLiteral("intent.active"),
        QStringLiteral("team.links.set"), QStringLiteral("team.links.list"),
        QStringLiteral("ledger.hold"), QStringLiteral("ledger.list"), QStringLiteral("ledger.release"),
        // E14 brains: usage, capacity, sign-in health, model profiles (the judge's
        // profile change is itself a fingerprint approval).
        QStringLiteral("auth.health"), QStringLiteral("usage.summary"), QStringLiteral("usage.by_agent"),
        QStringLiteral("usage.by_task"), QStringLiteral("profile.list"), QStringLiteral("profile.get"),
        QStringLiteral("profile.set"), QStringLiteral("profile.remove"), QStringLiteral("profile.test"),
        QStringLiteral("models.overview"), QStringLiteral("models.capabilities"),
        QStringLiteral("auth.chatgpt.status"), QStringLiteral("auth.chatgpt.login"), QStringLiteral("auth.chatgpt.cancel"),
        QStringLiteral("auth.chatgpt.logout"), QStringLiteral("auth.chatgpt.limits"),
        QStringLiteral("auth.claude.status"), QStringLiteral("auth.claude.login"), QStringLiteral("auth.claude.code"),
        QStringLiteral("auth.claude.cancel"),
        QStringLiteral("capacity.get"), QStringLiteral("capacity.set"),
        QStringLiteral("admission.queue"),
        // E15 proactive: briefings, check-ins, notifications (acked from the
        // phone), every rule pausable from the phone; E17 modes; E45 connections.
        QStringLiteral("notify.list"), QStringLiteral("notify.ack"), QStringLiteral("briefing.list"),
        QStringLiteral("briefing.get"), QStringLiteral("briefing.run_now"), QStringLiteral("checkin.create"),
        QStringLiteral("checkin.list"), QStringLiteral("checkin.update"), QStringLiteral("checkin.remove"),
        QStringLiteral("proactive.get"), QStringLiteral("proactive.set"), QStringLiteral("command.center"),
        // E46 chief of staff: what Cindro noticed, open loops, rules, standing orders.
        QStringLiteral("proactive.items.list"), QStringLiteral("proactive.items.get"), QStringLiteral("proactive.items.act"),
        QStringLiteral("proactive.loops.list"), QStringLiteral("proactive.loops.add"), QStringLiteral("proactive.loops.close"),
        QStringLiteral("proactive.rules.list"), QStringLiteral("proactive.rules.set"), QStringLiteral("proactive.rules.remove"),
        QStringLiteral("proactive.orders.list"), QStringLiteral("proactive.orders.put"), QStringLiteral("proactive.orders.approve"),
        QStringLiteral("proactive.orders.pause"), QStringLiteral("proactive.orders.resume"), QStringLiteral("proactive.orders.remove"),
        QStringLiteral("proactive.orders.run_now"), QStringLiteral("proactive.usage"), QStringLiteral("proactive.checkin_now"),
        QStringLiteral("connector.google.watch.status"),
        QStringLiteral("review.list"), QStringLiteral("review.approve"), QStringLiteral("review.reject"),
        QStringLiteral("events.list"),
        QStringLiteral("mode.list"), QStringLiteral("mode.get_active"), QStringLiteral("mode.set_override"),
        QStringLiteral("mode.clear_override"), QStringLiteral("mode.signal"), QStringLiteral("mode.rules.set"),
        QStringLiteral("mode.rules.remove"), QStringLiteral("mode.define"),
        QStringLiteral("connector.list"), QStringLiteral("connector.grant"), QStringLiteral("connector.ungrant"),
        QStringLiteral("connector.revoke"), QStringLiteral("connector.query"),
        // Wave 8 co-worker ops mirrored to the phone: scheduler and the audit
        // log. schedule.create/schedule.update are biometric (editing a job is
        // equivalent risk to creating one — see tierFor() above).
        QStringLiteral("schedule.create"), QStringLiteral("schedule.update"),
        QStringLiteral("schedule.list"),
        QStringLiteral("schedule.set_enabled"), QStringLiteral("schedule.remove"),
        QStringLiteral("audit.list"),
        QStringLiteral("audit.verify"),    QStringLiteral("audit.export"),
        // E07.05 emergency stop (stop = action tier, resume = biometric).
        QStringLiteral("emergency.stop"),  QStringLiteral("emergency.resume"),
        QStringLiteral("estop.trigger"),
        QStringLiteral("killswitch.set"), QStringLiteral("killswitch.clear"), QStringLiteral("killswitch.list"),
        QStringLiteral("incidents.list"), QStringLiteral("domains.list"),
        QStringLiteral("emergency.status"),
        // FULL Contract-C config surface: the phone can configure everything.
        QStringLiteral("settings.get"),    QStringLiteral("settings.set"),
        QStringLiteral("model.list"),
        QStringLiteral("mcp.list"),        QStringLiteral("mcp.add"),
        QStringLiteral("mcp.studio.native"), QStringLiteral("mcp.studio.devices"),
        QStringLiteral("mcp.remove"),      QStringLiteral("mcp.set_enabled"),
        QStringLiteral("mcp.test"),
        QStringLiteral("plugins.catalog"), QStringLiteral("plugins.install"),
        QStringLiteral("plugins.set_enabled"), QStringLiteral("plugins.remove"),
        QStringLiteral("devices.pair_start"), QStringLiteral("devices.list"),
        QStringLiteral("devices.revoke"),  QStringLiteral("agent_desktop.info"),
        QStringLiteral("desktop.list"), QStringLiteral("desktop.budget.get"), QStringLiteral("desktop.budget.set"),
        QStringLiteral("take_over.request"),
        // 2FA + fingerprint cross-device unlock: the phone approves/denies a
        // desktop sign-in after a fresh BiometricPrompt (biometric tier).
        QStringLiteral("auth.approve"),    QStringLiteral("auth.deny"),
        // Voice (Mistral Voxtral, laptop-proxied) + device->phone file push.
        QStringLiteral("voice.stt"),       QStringLiteral("voice.tts"),
        QStringLiteral("voice.list_voices"),
        // Named cloned-voice library: record/upload, name, set-default, preview.
        QStringLiteral("voice.create_clone"), QStringLiteral("voice.delete_clone"),
        QStringLiteral("voice.set_default"),  QStringLiteral("voice.rename_clone"),
        QStringLiteral("voice.preview_clone"),
        // Trust policies (jarvis#71): the phone edits the same guardrails.
        QStringLiteral("policy.list"),     QStringLiteral("policy.add"),
        QStringLiteral("policy.update"),   QStringLiteral("policy.remove"),
        QStringLiteral("policy.set_default"), QStringLiteral("policy.test"),
        // Phone Permissions (Phone -> Permissions on the phone). set/reset are
        // biometric-tier per tierFor(); list/test are read tier.
        QStringLiteral("phone.policy.list"),  QStringLiteral("phone.policy.set"),
        QStringLiteral("phone.policy.reset"), QStringLiteral("phone.policy.test"),
        // Calls (custom path, docs/PHONE_CALLS_PLAN.md).
        QStringLiteral("phone.calls.list"), QStringLiteral("phone.call.place"),
        QStringLiteral("phone.call.end"), QStringLiteral("phone.calls.settings"),
        QStringLiteral("file.push"),       QStringLiteral("file.get"), QStringLiteral("attachment.get"),
        // Live-widget viewer leases + home-screen widget pin/unpin.
        QStringLiteral("widget.viewing"),  QStringLiteral("widget.pin"),
        QStringLiteral("widget.unpin"),
    };
    QJsonObject map;
    for (const QString &m : methods)
        map.insert(m, tierFor(m));
    for (const auto &m : securitySettingsReads())
        map.insert(m, tierFor(m));
    for (const auto &m : securitySettingsChanges())
        map.insert(m, tierFor(m));
    return map;
}

// --- authed dispatch --------------------------------------------------------

void DeviceServer::dispatchAuthed(QWebSocket *client, Conn &c, const Request &req)
{
    // USE-AFTER-FREE guard (mirrors ControlServer::handleRequest). Several methods
    // below spin a NESTED QEventLoop that reentrantly pumps this tailnet socket's
    // events — phone.mcp -> handlePhoneMcp, phone.http, phone.policy.test,
    // model.list, voice.stt/tts/preview_clone, all via
    // m_control->dispatchConfigMethod(req, /*remote=*/true). If the phone's WS
    // drops during that loop, onSocketDisconnected() runs m_conns.remove(client) +
    // client->deleteLater(), and the same nested loop reaps the deferred delete —
    // FREEING `client` (and invalidating the `Conn &c` reference held by our
    // caller onTextMessage) before we return here to send. Track the socket via a
    // QPointer so the final sendResponse() sees nullptr (and no-ops) instead of
    // writing to a dangling QWebSocket. NOTE: every branch below reads `c` only
    // BEFORE its (possibly loop-spinning) dispatch call — the sole post-dispatch
    // statement is the guarded send, which never touches `c`. Keep it that way: do
    // not add any use of `c` after a dispatch without re-validating clientGuard
    // and re-looking-up m_conns.find(client) first.
    QPointer<QWebSocket> clientGuard(client);
    const QString &m = req.method;
    Response resp;
    // E44.02: every action on this channel is attributed to the paired device
    // (audit actor "device:<id>"); captured now because `c` must not be read
    // after a (possibly loop-spinning) dispatch below.
    const QString actor = QStringLiteral("device:") + c.deviceId;
    ControlServer::ActorScope actorScope(m_control, actor);

    // E05.02: a retried request (same request_id) returns the first answer.
    const bool mobileWorkspace = m.startsWith(QStringLiteral("workspace.mobile."));
    // File reads and listings must check the current root scope every time.
    // Uploads are create-only and compare against the actual file on retries.
    if (auto replay = mobileWorkspace ? std::optional<Response>{} : m_control->idempotentReplay(actor, req)) {
        sendResponse(clientGuard, *replay);
        return;
    }

    // E43.01: a desktop app paired as a CLIENT (Linux laptop / Windows PC) drives
    // the full Contract A surface over this authenticated device socket — routed
    // into the same dispatcher as the local admin app (E43.02), minus host-only
    // methods. Device-native verbs (subscribe/resume, heartbeat, mirror, auth,
    // approvals) keep their device-channel handling below.
    static const QSet<QString> deviceNative = {
        QStringLiteral("workspace.mobile.roots"), QStringLiteral("workspace.mobile.entries"),
        QStringLiteral("workspace.mobile.read"), QStringLiteral("workspace.mobile.upload"),
        QStringLiteral("desktop.watch"), QStringLiteral("desktop.unwatch"),
        QStringLiteral("desktop.browser"), QStringLiteral("desktop.input"), QStringLiteral("desktop.apps"),
        QStringLiteral("desktop.takeover.begin"), QStringLiteral("desktop.takeover.end"), QStringLiteral("desktop.takeover.status"),
        QStringLiteral("ping"), QStringLiteral("session.subscribe"),
        QStringLiteral("events.since"), QStringLiteral("phone.event.subscribe"),
        QStringLiteral("device.heartbeat"),
        QStringLiteral("device.capabilities"), QStringLiteral("mirror.start"),
        QStringLiteral("mirror.stop"), QStringLiteral("auth.approve"), QStringLiteral("auth.deny"),
        QStringLiteral("approval.respond"), QStringLiteral("push.register"),
        QStringLiteral("devices.overview"), QStringLiteral("approval.pending"),
        QStringLiteral("device.approval_key.challenge"), QStringLiteral("device.approval_key.register"),
    };
    const auto selfRow = m_control->devices().get(c.deviceId);
    if ((m == QStringLiteral("action.list") || m == QStringLiteral("action.get") || m == QStringLiteral("action.cancel")) &&
        (!selfRow || (selfRow->role != QStringLiteral("client") && selfRow->role != QStringLiteral("phone")))) {
        sendResponse(clientGuard, Response::failure(req.id, QStringLiteral("forbidden"),
                                                    QStringLiteral("Action history is available on your paired apps.")));
        return;
    }
    if (m == QStringLiteral("attachment.get") &&
        (!selfRow || (selfRow->role != QStringLiteral("client") && selfRow->role != QStringLiteral("phone")))) {
        sendResponse(clientGuard, Response::failure(req.id, QStringLiteral("forbidden"),
                                                    QStringLiteral("Chat attachments are available on your paired apps.")));
        return;
    }
    if (selfRow && selfRow->role == QStringLiteral("client")
        && (m == QStringLiteral("auth.approve") || m == QStringLiteral("auth.deny")
            || m == QStringLiteral("emergency.resume"))) {
        // The phone is the second factor: a desktop cannot approve its own unlock.
        sendResponse(clientGuard, Response::failure(req.id, QStringLiteral("forbidden"),
                                                    QStringLiteral("only your phone can approve this")));
        return;
    }
    if (const auto &row = selfRow;
        row && row->role == QStringLiteral("client") && !deviceNative.contains(m)) {
        QString why;
        if (!ControlServer::clientMayCall(m, &why)) {
            resp = Response::failure(req.id, QStringLiteral("forbidden"), QStringLiteral("forbidden: ") + why);
        } else {
            // session.create from a client: subscribe this socket to the new chat.
            m_control->setReplyCtx(client, req, actor);
            resp = m_control->dispatchRequest(client, req);
            if (resp.deferred)
                return; // E43.04: answered later by completeDeferred()
            if (resp.ok && !clientGuard.isNull() && m_conns.contains(client)) {
                const QString sid = resp.result.value(QStringLiteral("session_id")).toString();
                if (!sid.isEmpty())
                    m_conns[client].subscribedSessions.insert(sid);
            }
        }
        if (ControlServer::isAuthorityMutation(m))
            m_control->auditRpc(req, resp, actor);
        m_control->idempotentStore(actor, req, resp);
        sendResponse(clientGuard, resp);
        return;
    }

    if (m == QStringLiteral("ping")) {
        QJsonObject r;
        r.insert(QStringLiteral("pong"), true);
        resp = Response::success(req.id, r);
    } else if (m == QStringLiteral("session.list")) {
        resp = devSessionList(req);
    } else if (m == QStringLiteral("session.create")) {
        resp = devSessionCreate(c, req);
    } else if (m == QStringLiteral("session.send")) {
        resp = devSessionSend(c, req);
    } else if (m == QStringLiteral("session.cancel")) {
        resp = devSessionCancel(req);
    } else if (m == QStringLiteral("session.delete")) {
        resp = devSessionDelete(req);
    } else if (m == QStringLiteral("session.history")) {
        resp = devSessionHistory(req);
    } else if (m == QStringLiteral("session.diagnostics")) {
        resp = m_control->dispatchRequest(nullptr, req);
    } else if (m == QStringLiteral("session.subscribe")) {
        resp = devSessionSubscribe(client, c, req);
    } else if (m == QStringLiteral("events.since")) {
        resp = m_control->eventsSinceResponse(req);
    } else if (m == QStringLiteral("phone.event.subscribe")) {
        c.phoneEvents = req.params.value(QStringLiteral("on")).toBool(true);
        resp = m_control->phoneEventSubscriptionResponse(req, c.phoneEvents);
    } else if (m == QStringLiteral("device.heartbeat") || m == QStringLiteral("device.capabilities")) {
        resp = devHeartbeat(c, req);
    } else if (m == QStringLiteral("devices.overview")) {
        resp = m_control->devicesOverviewResponse(req);
    } else if (m == QStringLiteral("devices.lend.get") || m == QStringLiteral("devices.lend.set")) {
        resp = m_control->lendResponse(req);
    } else if (m == QStringLiteral("recovery_pin.status") || m == QStringLiteral("recovery_pin.set")) {
        // E21.05: never auth.pin — the phone is the second factor, not the PIN.
        resp = m_control->recoveryPinResponse(req);
    } else if (m == QStringLiteral("session.search")) {
        resp = devSessionSearch(req);
    } else if (m == QStringLiteral("session.set_goals")) {
        // Same semantics as the control channel (jarvis#76 item 9). Distinguish
        // the three failure causes SessionStore::setGoals() otherwise collapses
        // into one false: empty id (bad_request), no such session (no_session),
        // and an actual store write error (store_error) — the last is a server
        // fault the phone should surface differently from "that session is gone".
        const QString sid = req.params.value(QStringLiteral("session_id")).toString();
        const QString goals = req.params.value(QStringLiteral("goals")).toString();
        if (sid.isEmpty()) {
            resp = Response::failure(req.id, QStringLiteral("bad_request"),
                                     QStringLiteral("session_id is required"));
        } else if (!m_control->store().get(sid)) {
            resp = Response::failure(req.id, QStringLiteral("no_session"),
                                     QStringLiteral("unknown session: ") + sid);
        } else if (!m_control->store().setGoals(sid, goals)) {
            resp = Response::failure(req.id, QStringLiteral("store_error"),
                                     m_control->store().lastError());
        } else {
            m_control->store().setContinuationCount(sid, 0);
            QJsonObject r;
            r.insert(QStringLiteral("ok"), true);
            resp = Response::success(req.id, r);
        }
    } else if (m == QStringLiteral("task.queue")) {
        resp = devTaskQueue(c, req);
    } else if (m == QStringLiteral("task.list")) {
        resp = devTaskList(c, req);
    } else if (ControlServer::isTaskMethod(m)) {
        // E06.10: the same task fabric API as the control channel.
        resp = m_control->dispatchTaskMethod(req, /*remote=*/true);
    } else if (m == QStringLiteral("push.register")) {
        resp = devPushRegister(c, req);
    } else if (m == QStringLiteral("approval.respond")) {
        resp = devApprovalRespond(req);
    } else if (m == QStringLiteral("policy.mode.get") || m == QStringLiteral("judge.status") ||
               m == QStringLiteral("judge.profile.test") || m == QStringLiteral("policy.decisions") ||
               m == QStringLiteral("grants.list") || m == QStringLiteral("grants.revoke") ||
               m == QStringLiteral("intent.active") || securitySettingsReads().contains(m) ||
               securitySettingsChanges().contains(m)) {
        if (selfRow && selfRow->role == QStringLiteral("phone")) {
            m_control->setReplyCtx(client, req, actor);
            resp = m_control->dispatchRequest(client, req);
            if (resp.deferred)
                return;
        } else {
            resp = Response::failure(req.id, QStringLiteral("forbidden"),
                                     QStringLiteral("Security activity and authorization controls require a paired user app."));
        }
    } else if (m == QStringLiteral("action.list") || m == QStringLiteral("action.get") || m == QStringLiteral("action.cancel")) {
        resp = m_control->dispatchRequest(nullptr, req);
    } else if (m == QStringLiteral("approval.pending")) {
        resp = m_control->dispatchRequest(nullptr, req);
    } else if (m == QStringLiteral("mcp.studio.matrix")) {
        // Paired desktop clients reach this read through Contract A above.
        // The device channel exposes its scoped companion and provider views.
        resp = Response::failure(req.id, QStringLiteral("forbidden"),
                                 QStringLiteral("Tools & access requires a desktop client pairing or the Core administrator."));
    } else if (m == QStringLiteral("mcp.studio.native") || m == QStringLiteral("mcp.studio.devices")) {
        resp = selfRow && (selfRow->role == QStringLiteral("phone") || selfRow->role == QStringLiteral("client"))
            ? m_control->dispatchRequest(nullptr, req)
            : Response::failure(req.id, QStringLiteral("forbidden"),
                                QStringLiteral("Tool access is available on your paired apps."));
    } else if (m == QStringLiteral("device.approval_key.challenge")) {
        resp = m_control->approvalKeyChallenge(req, c.deviceId);
    } else if (m == QStringLiteral("device.approval_key.register")) {
        resp = m_control->approvalKeyRegister(req, c.deviceId);
    } else if (m == QStringLiteral("auth.approve")) {
        // 2FA unlock: the phone passed BiometricPrompt (biometric tier) and is
        // authed over the device WS (possession). Approve the unlock challenge.
        resp = devAuthApprove(c, req);
    } else if (m == QStringLiteral("auth.deny")) {
        resp = devAuthDeny(req);
    } else if (m == QStringLiteral("mirror.start")) {
        resp = devMirrorStart(c, client, req);
    } else if (m == QStringLiteral("mirror.stop")) {
        resp = devMirrorStop(c, client, req);
    } else if (m == QStringLiteral("widget.viewing")) {
        resp = devWidgetViewing(c, req);
    } else if (m == QStringLiteral("widget.pin")) {
        resp = devWidgetPin(c, req);
    } else if (m == QStringLiteral("widget.unpin")) {
        resp = devWidgetUnpin(c, req);
    } else if (mobileWorkspace) {
        resp = m_control->dispatchMobileWorkspace(req);
    } else if (ControlServer::isPersonalDesktopMethod(m)) {
        resp = m_control->dispatchPersonalDesktop(client, req);
        if (resp.deferred) return;
    } else if (m == QStringLiteral("desktop.watch") || m == QStringLiteral("desktop.unwatch")) {
        resp = m_control->dispatchDesktopRelay(client, req);
    } else if (ControlServer::isJobsMethod(m)) {
        resp = m_control->dispatchJobs(req);
    } else if (ControlServer::isUiMethod(m)) {
        resp = m_control->dispatchUi(req);
    } else if (ControlServer::isOnboardingMethod(m)) {
        resp = m_control->dispatchOnboarding(req); // E21.02: the phone continues the first-run chat
    } else if (ControlServer::isMemoryOrSkillMethod(m) || ControlServer::isMemoryV2Method(m)) {
        // Contract A v3 mirror: memory + skills share the SAME store as the
        // desktop, so the phone curates one coherent memory/skill world.
        resp = m_control->dispatchMemoryOrSkill(req);
    } else if (ControlServer::isTeamMethod(m) || ControlServer::isIntelMethod(m) || ControlServer::isProactiveMethod(m)
               || ControlServer::isModeMethod(m) || ControlServer::isConnectorMethod(m)) {
        // M3: the team, brains, proactive settings, modes, connections — the same
        // dispatchers (and their own agent / human checks) as the desktop; the
        // device is a human actor. Connector queries answer later (deferred).
        m_control->setReplyCtx(client, req, actor);
        resp = m_control->dispatchRequest(client, req);
        if (resp.deferred)
            return;
    } else if (ControlServer::isSecurityMethod(m)) {
        // E11: stop switches / incidents / domains from the phone (tiers above).
        resp = m_control->dispatchRequest(nullptr, req);
    } else if (ControlServer::isEmergencyMethod(m)) {
        // E07.05: the phone's "stop everything" works over this channel too, with
        // the device id recorded in the audit line. Needs no model or provider.
        resp = m_control->dispatchEmergencyMethod(req, QStringLiteral("device:") + c.deviceId);
    } else if (ControlServer::isQueueMethod(m)) {
        // Durable work queue (jarvis#76 item 7) — same handlers as the control
        // channel; tierFor gates reads vs actions.
        resp = m_control->dispatchQueueMethod(req);
    } else if (ControlServer::isOpsMethod(m)) {
        // Wave 8 co-worker ops mirror: schedule.* / audit.list share the same
        // SQLite tables as the desktop. `remote=true` so the audit log records
        // that the action originated from a paired device, and schedule.create
        // was biometric-gated on the phone.
        //
        // outpost.* is explicitly OUT OF SCOPE for the phone/device channel
        // (v1 design: desktop/web/TUI only, narrower blast radius for a
        // feature that can pair with and execute on other machines).
        // capabilityMap() above already doesn't advertise outpost.* to the
        // phone UI, but that's advisory only — isOpsMethod() still matches
        // outpost.* (it must, for the desktop control channel), so without
        // this explicit reject a phone-paired device could dispatch
        // outpost.exec/screenshot/pair_start/pair_status/list/revoke
        // directly over this WebSocket. Reject it here, at the channel
        // boundary, rather than narrowing isOpsMethod() itself.
        if (m.startsWith(QStringLiteral("outpost.")) ||
            m.startsWith(QStringLiteral("proxmox.")) ||
            m.startsWith(QStringLiteral("proxmoxop."))) {
            // proxmox.* shares outpost.*'s rationale exactly (it IS an
            // outpost.exec proxy under the hood) — same narrower blast
            // radius, desktop/TUI/web only. proxmoxop.* (the Cindro dashboard's
            // operator: policy_set, layout/tasks writes, the tool proxy) is a
            // host-local, dashboard-only surface — NOT "proxmox." (that prefix
            // needs a trailing dot, so "proxmoxop." isn't caught above), so it
            // gets its own explicit reject here rather than leaking to the phone.
            resp = Response::failure(req.id, QStringLiteral("channel_not_allowed"),
                                     QStringLiteral("outpost.*/proxmox.*/proxmoxop.* is not "
                                                    "available over the phone/device channel"));
        } else if (m.startsWith(QStringLiteral("diff."))) {
            // diff.* (stage/revert/commit/open_pr) runs real `git commit` /
            // `git push` / `gh pr create` against the session's workdir (and
            // falls back to the daemon's own cwd when session_id is empty) —
            // exactly the loopback-only-write-to-host class kept off this
            // channel for outpost.*/hooks.*. Diff review is a desktop/web/TUI
            // feature; the phone app never calls diff.*, so rejecting it here
            // removes no phone capability. (isOpsMethod() still matches diff.*
            // for the loopback control channel, which is why the reject lives
            // at the channel boundary rather than in isOpsMethod().)
            resp = Response::failure(req.id, QStringLiteral("channel_not_allowed"),
                                     QStringLiteral("diff.* is not available over the "
                                                    "phone/device channel"));
        } else if (m == QStringLiteral("schedule.webhook_token")) {
            // schedule.webhook_token returns the raw, cleartext per-workflow
            // webhook bearer secret (see handleScheduleWebhookToken) — a
            // durable, portable credential that isn't tied to the device
            // session and isn't revoked by unpairing the phone. It exists
            // solely for the daemon-local webhook ingestion path
            // (fire_webhook() in tools_workflows.py) to hmac-compare the
            // presented bearer; it must never be handed to a paired device.
            // Every OTHER schedule.* method (list/create/remove/set_enabled/
            // run_now) is legitimately used by the phone app's Bridge/UI to
            // manage schedules, so this exclusion is scoped to this single
            // token-disclosure method, not the whole schedule.* family.
            resp = Response::failure(req.id, QStringLiteral("channel_not_allowed"),
                                     QStringLiteral("schedule.webhook_token is not "
                                                    "available over the phone/device "
                                                    "channel"));
        } else {
            resp = m_control->dispatchOpsMethod(req, /*remote=*/true);
        }
    } else if (ControlServer::isConfigMethod(m)) {
        // FULL Contract-C exposure: settings/model/mcp/plugins/voice/devices/
        // take_over/file.* all mirror to the phone via the SAME ControlServer
        // machinery, so the phone configures one coherent world. Biometric-tier
        // methods are gated on the phone before they're sent.
        if (m.startsWith(QStringLiteral("hooks."))) {
            // hooks.* runs arbitrary shell on the daemon host (unconfined RCE) —
            // mirror the outpost.*/proxmox.* reject above. It's a loopback-only
            // surface (desktop Settings -> Hooks); no phone client advertises it
            // (absent from tierFor()/capabilityMap()), so this only closes the
            // raw-dispatch hole.
            resp = Response::failure(req.id, QStringLiteral("channel_not_allowed"),
                                     QStringLiteral("hooks.* is not available over the "
                                                    "phone/device channel"));
        } else if (m == QStringLiteral("devices.revoke") &&
                   req.params.value(QStringLiteral("id")).toString() != c.deviceId) {
            // A device may only unpair ITSELF over this channel; revoking ANY
            // OTHER paired device stays a loopback-only (desktop/web/TUI) power.
            resp = Response::failure(req.id, QStringLiteral("channel_not_allowed"),
                                     QStringLiteral("a device may only revoke itself over "
                                                    "the phone/device channel"));
        } else {
            // A device that pushes a session-scoped file should also RECEIVE the
            // resulting file.offer event, so subscribe it to that session first.
            if (m == QStringLiteral("file.push")) {
                const QString sid = req.params.value(QStringLiteral("session_id")).toString();
                if (!sid.isEmpty())
                    c.subscribedSessions.insert(sid);
            }
            // remote=true: a device-channel file.push{path} (arbitrary local-file
            // read) is refused inside dispatchConfigMethod.
            resp = m_control->dispatchConfigMethod(req, /*remote=*/true);
        }
    } else {
        resp = Response::failure(req.id, QStringLiteral("unknown_method"),
                                 QStringLiteral("unknown method: ") + m);
    }
    // E44.02: audit every authority/config mutation from the phone, with actor.
    if (ControlServer::isAuthorityMutation(m))
        m_control->auditRpc(req, resp, actor);
    if (!mobileWorkspace)
        m_control->idempotentStore(actor, req, resp);
    // clientGuard is nullptr if a nested-event-loop handler above let this
    // socket's disconnect free it; sendResponse() no-ops on nullptr.
    sendResponse(clientGuard, resp);
}

Response DeviceServer::devSessionList(const Request &req)
{
    QJsonArray arr;
    for (const SessionRow &row : m_control->store().list())
        arr.append(row.toJson());
    QJsonObject result;
    result.insert(QStringLiteral("sessions"), arr);
    return Response::success(req.id, result);
}

Response DeviceServer::devSessionCreate(Conn &c, const Request &req)
{
    const QJsonObject p = req.params;
    QString err;
    const QString sessionId = m_control->createSession(
        p.value(QStringLiteral("profile")).toString(),
        p.value(QStringLiteral("brain")).toString(),
        p.value(QStringLiteral("model")).toString(),
        p.value(QStringLiteral("cwd")).toString(),
        p.value(QStringLiteral("title")).toString(),
        &err);
    if (sessionId.isEmpty())
        return Response::failure(req.id, QStringLiteral("session_create_failed"), err);

    // Subscribe this device socket to the new session's event stream.
    c.subscribedSessions.insert(sessionId);

    // A deliberate action from the authed phone app: the user is present at an
    // unlocked phone, so let the desktop "start unlocked" for a short grace window
    // (it won't re-prompt for a fingerprint just to view this new chat).
    m_control->grantDeviceAuthGrace();

    QJsonObject result;
    result.insert(QStringLiteral("session_id"), sessionId);
    // Surface the nested agent desktop (coworker+agent) so the phone knows it
    // can mirror.start this session's live video.
    if (const AgentDesktopInfo desk = m_control->agentDesktopFor(sessionId); desk.up)
        result.insert(QStringLiteral("agent_desktop"), desk.toJson());
    return Response::success(req.id, result);
}

QStringList DeviceServer::storeImages(const QString &sessionId, const QJsonArray &images)
{
    QStringList paths;
    if (images.isEmpty())
        return paths;

    const QString dir = jarvis::dataDir() +
                        QStringLiteral("/inbox/") + sessionId;
    QDir().mkpath(dir);

    int idx = 0;
    for (const QJsonValue &v : images) {
        const QJsonObject img = v.toObject();
        const QString mime = img.value(QStringLiteral("mime")).toString(QStringLiteral("image/png"));
        const QByteArray bytes = QByteArray::fromBase64(
            img.value(QStringLiteral("b64")).toString().toLatin1());
        if (bytes.isEmpty())
            continue;
        QString ext = QStringLiteral("png");
        if (mime.contains(QStringLiteral("jpeg")) || mime.contains(QStringLiteral("jpg")))
            ext = QStringLiteral("jpg");
        else if (mime.contains(QStringLiteral("webp")))
            ext = QStringLiteral("webp");
        const QString path = QStringLiteral("%1/%2_%3.%4")
                                 .arg(dir)
                                 .arg(QDateTime::currentMSecsSinceEpoch())
                                 .arg(idx++)
                                 .arg(ext);
        QFile f(path);
        if (f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
            f.write(bytes);
            f.close();
            paths << path;
        }
    }
    return paths;
}

Response DeviceServer::devSessionSend(Conn &c, const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    const QString text = req.params.value(QStringLiteral("text")).toString();

    if (sessionId.isEmpty() || !m_control->store().get(sessionId))
        return Response::failure(req.id, QStringLiteral("no_session"), QStringLiteral("unknown session"));

    const QString requestedId = req.params.value(QStringLiteral("client_message_id")).toString();
    static const QRegularExpression uuid(QStringLiteral("^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$"));
    const QString messageId = requestedId == req.params.value(QStringLiteral("request_id")).toString() &&
        uuid.match(requestedId).hasMatch() ? requestedId : QString();
    QJsonObject result{{QStringLiteral("accepted"), true}};
    if (!messageId.isEmpty())
        result.insert(QStringLiteral("message_id"), messageId);
    // The transcript may have committed before the separate ACK cache, for
    // example when the daemon restarted while replying to an Android outbox send.
    if (m_control->store().hasUserMessage(sessionId, messageId))
        return Response::success(req.id, result);

    // images: [{mime,b64}] -> store + forward as on-disk paths.
    const QStringList images =
        storeImages(sessionId, req.params.value(QStringLiteral("images")).toArray());

    QString err;
    if (m_control->emergencyEngaged())
        return Response::failure(req.id, QStringLiteral("emergency_stop"),
                                 QStringLiteral("emergency stop is engaged; call "
                                                "emergency.resume first"));
    // Subscribe before sending because canonical user messages are broadcast
    // synchronously. Do not use the connection reference after dispatch.
    c.subscribedSessions.insert(sessionId);
    if (!m_control->sendToSession(sessionId, text, images, &err, QStringLiteral("user"), {}, false, messageId,
                                  req.params.value(QStringLiteral("time_zone")).toString()))
        return Response::failure(req.id, QStringLiteral("no_session"), err);

    return Response::success(req.id, result);
}

Response DeviceServer::devSessionCancel(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    QString err;
    if (!m_control->cancelSession(sessionId, &err))
        return Response::failure(req.id, QStringLiteral("no_session"), err);
    return Response::success(req.id);
}

Response DeviceServer::devSessionDelete(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    if (sessionId.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("session_id required"));
    QString err;
    if (!m_control->deleteSession(sessionId, &err))
        return Response::failure(req.id, QStringLiteral("session_delete_failed"), err);
    QJsonObject result;
    result.insert(QStringLiteral("deleted"), true);
    result.insert(QStringLiteral("session_id"), sessionId);
    return Response::success(req.id, result);
}

Response DeviceServer::devSessionHistory(const Request &req)
{
    // Same wire shape as the control channel (incl. the windowed compact mode the
    // phone uses to open long chats fast) — by construction, one shared helper.
    return ControlServer::sessionHistoryResponse(m_control->store(), req);
}

// E05.01: watch a session started elsewhere (phone starts, laptop watches) and
// resume after a drop. Additive by default on the device channel (a phone has
// one socket for many screens): mode add|remove|replace. since_seq{sid: n}
// replays every stored event after n, seq-stamped, then session.replayed.
Response DeviceServer::devSessionSubscribe(QWebSocket *client, Conn &c, const Request &req)
{
    const QString mode =
        req.params.value(QStringLiteral("mode")).toString(QStringLiteral("add"));
    if (mode != QStringLiteral("add") && mode != QStringLiteral("remove")
        && mode != QStringLiteral("replace"))
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("mode must be add, remove or replace"));
    QSet<QString> ids;
    for (const QJsonValue &v : req.params.value(QStringLiteral("session_ids")).toArray()) {
        const QString sid = v.toString();
        if (!sid.isEmpty() && m_control->store().get(sid))
            ids.insert(sid);
    }
    if (mode == QStringLiteral("replace"))
        c.subscribedSessions = ids;
    else if (mode == QStringLiteral("add"))
        c.subscribedSessions.unite(ids);
    else
        c.subscribedSessions.subtract(ids);

    const QJsonObject since = req.params.value(QStringLiteral("since_seq")).toObject();
    QJsonObject replaying;
    for (auto it = since.constBegin(); it != since.constEnd(); ++it)
        if (c.subscribedSessions.contains(it.key()))
            replaying.insert(it.key(), it.value().toInt(-1));
    // Replay synchronously so no live frame overtakes the replay (review fix).
    for (auto it = replaying.constBegin(); it != replaying.constEnd(); ++it)
        m_control->replaySessionTo(client, it.key(), it.value().toInt(-1));
    QJsonObject result;
    result.insert(QStringLiteral("subscribed"),
                  QJsonArray::fromStringList(
                      QStringList(c.subscribedSessions.cbegin(), c.subscribedSessions.cend())));
    if (!replaying.isEmpty())
        result.insert(QStringLiteral("replaying"), replaying);
    return Response::success(req.id, result);
}

Response DeviceServer::devSessionSearch(const Request &req)
{
    // Same shape as the control-channel session.search (jarvis#76 item 1) —
    // by construction: both serialize via ControlServer::searchHitsToJson.
    const QString q = req.params.value(QStringLiteral("q")).toString();
    if (q.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("q is required"));
    const int limit = req.params.value(QStringLiteral("limit")).toInt(20);
    const int ctxWin = req.params.value(QStringLiteral("context_window")).toInt(2);
    const QString sessionFilter =
        req.params.value(QStringLiteral("session_id")).toString();
    QJsonObject result;
    result.insert(QStringLiteral("hits"),
                  ControlServer::searchHitsToJson(
                      m_control->store().searchEvents(q, limit, ctxWin, sessionFilter)));
    return Response::success(req.id, result);
}

Response DeviceServer::devTaskQueue(Conn &c, const Request &req)
{
    // E06.06: the phone's "queue a task" goes into the ONE task fabric and is
    // executed by the dispatcher (the old Contract C tasks table was written
    // but never run). A user task; `when` (unix ms) becomes spec.not_before.
    const QString text = req.params.value(QStringLiteral("text")).toString();
    if (text.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("text is required"));
    TaskSpec ts;
    ts.title = text.left(60);
    ts.prompt = text;
    ts.type = QStringLiteral("user");
    const qint64 when = qint64(req.params.value(QStringLiteral("when")).toDouble(0));
    if (when > 0)
        ts.spec.insert(QStringLiteral("not_before"), double(when));
    ts.spec.insert(QStringLiteral("origin"), QStringLiteral("device:") + c.deviceId);
    bool existed = false;
    const QString id = m_control->kanban().create(ts, &existed);
    if (id.isEmpty())
        return Response::failure(req.id, QStringLiteral("store_error"),
                                 m_control->kanban().lastError());
    m_control->kanban().logEvent(id, QStringLiteral("device:") + c.deviceId,
                                 QStringLiteral("queued_from_phone"));
    QJsonObject result;
    result.insert(QStringLiteral("task_id"), id);
    result.insert(QStringLiteral("state"), QStringLiteral("queued"));
    return Response::success(req.id, result);
}

Response DeviceServer::devTaskList(Conn &c, const Request &req)
{
    // The phone sees the whole task fabric (its own queued tasks included),
    // in the legacy row shape {id, text, state, ...} plus the full task.
    Q_UNUSED(c);
    QJsonArray arr;
    for (const WorkItem &w : m_control->kanban().list(QString(),
                                                      req.params.value(QStringLiteral("limit")).toInt(200))) {
        QJsonObject o = w.toJson();
        o.insert(QStringLiteral("text"), w.prompt);
        o.insert(QStringLiteral("state"), w.status == QStringLiteral("pending")
                                              ? QStringLiteral("queued") : w.status);
        arr.append(o);
    }
    QJsonObject result;
    result.insert(QStringLiteral("tasks"), arr);
    return Response::success(req.id, result);
}

Response DeviceServer::devPushRegister(Conn &c, const Request &req)
{
    const QString token = req.params.value(QStringLiteral("fcm_token")).toString();
    if (token.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("fcm_token is required"));
    PushTokenRow row;
    row.deviceId = c.deviceId;
    row.fcmToken = token;
    row.updated = QDateTime::currentMSecsSinceEpoch();
    if (!m_control->store().upsertPushToken(row))
        return Response::failure(req.id, QStringLiteral("store_error"),
                                 m_control->store().lastError());

    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("backend"),
                  m_control->fcm() ? m_control->fcm()->backendName() : QString());
    return Response::success(req.id, result);
}

Response DeviceServer::devApprovalRespond(const Request &req)
{
    // Use the shared responder so a signed scope is recorded identically
    // whether the approval reaches Core from Android or a desktop.
    return m_control->dispatchRequest(nullptr, req);
}

Response DeviceServer::devAuthApprove(Conn &c, const Request &req)
{
    // The phone MUST have cleared BiometricPrompt before sending this (biometric
    // tier, matching approval.respond). The device WS auth (ed25519) is the
    // possession factor; c.deviceId identifies the approving phone.
    const QString challengeId = req.params.value(QStringLiteral("challenge_id")).toString();
    QString err;
    if (!m_control->approveAuthChallenge(challengeId, c.deviceId, &err))
        return Response::failure(req.id, QStringLiteral("challenge_not_found"), err);
    QJsonObject r;
    r.insert(QStringLiteral("ok"), true);
    r.insert(QStringLiteral("state"), QStringLiteral("approved"));
    return Response::success(req.id, r);
}

Response DeviceServer::devAuthDeny(const Request &req)
{
    const QString challengeId = req.params.value(QStringLiteral("challenge_id")).toString();
    QString err;
    m_control->denyAuthChallenge(challengeId, &err); // harmless if unknown/expired
    QJsonObject r;
    r.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, r);
}

// --- Contract C video mirror (biometric) ------------------------------------

Response DeviceServer::devMirrorStart(Conn &c, QWebSocket *client, const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    if (sessionId.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("session_id is required"));

    // Keep the existing biometric RPC and phone frame envelope. A paired
    // desktop and a phone on the same desk share the relay's capture budget.
    if (const auto existing = c.mirroring.constFind(sessionId); existing != c.mirroring.cend())
        return Response::success(req.id, existing->response);

    QPointer<QWebSocket> guard(client);
    auto response = m_control->dispatchDesktopRelay(client, req);
    if (response.ok && guard) {
        const QString watch = response.result.take(QStringLiteral("watch_id")).toString();
        if (auto conn = m_conns.find(guard); conn != m_conns.end())
            conn->mirroring.insert(sessionId, {watch, response.result});
    }
    return response;
}

Response DeviceServer::devMirrorStop(Conn &c, QWebSocket *client, const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    const auto stopped = c.mirroring.take(sessionId);
    if (!stopped.watch.isEmpty())
        m_control->dispatchDesktopRelay(client, {req.id, QStringLiteral("desktop.unwatch"),
                                                 {{QStringLiteral("watch_id"), stopped.watch}}});
    return Response::success(req.id, {{QStringLiteral("ok"), true}});
}

Response DeviceServer::devWidgetViewing(Conn &c, const Request &req)
{
    // The phone holds a viewer lease for the chat scope it is showing so that
    // session's live widgets keep updating; dropped (active=false) when it leaves
    // the chat, and on disconnect. Also subscribe the socket to that session so its
    // widget.render frames reach the phone while the chat is open.
    const QString scope = req.params.value(QStringLiteral("scope")).toString();
    if (scope.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("widget.viewing needs a scope"));
    const QString kind = req.params.value(QStringLiteral("kind")).toString(QStringLiteral("chat"));
    const bool active = req.params.value(QStringLiteral("active")).toBool(true);
    const QString source = QStringLiteral("phone:") + c.deviceId;
    if (active) {
        m_control->widgetLeases().touch(scope, kind, source);
        if (scope != QStringLiteral("all") && !scope.startsWith(QStringLiteral("widget:")))
            c.subscribedSessions.insert(scope); // a session scope == a session id
        if (kind == QStringLiteral("chat"))
            m_control->observeChatWidgets(scope);
    } else {
        m_control->widgetLeases().clear(scope, source);
    }
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response DeviceServer::devWidgetPin(Conn &c, const Request &req)
{
    // A widget pinned to the phone home screen keeps a "pin" lease alive (60s
    // cadence floor) so the engine keeps refreshing it, and is marked on the conn
    // so its renders relay even with no chat open. The phone only heartbeats
    // active=true while it is unlocked/recently used (aggressive battery policy).
    const QString id = req.params.value(QStringLiteral("id")).toString();
    if (id.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("widget.pin needs an id"));
    const bool active = req.params.value(QStringLiteral("active")).toBool(true);
    const QString scope = QStringLiteral("widget:") + id;
    const QString source = QStringLiteral("pin:") + c.deviceId;
    if (active) {
        m_control->widgetLeases().touch(scope, QStringLiteral("pin"), source);
        c.pinnedWidgets.insert(id);
    } else {
        m_control->widgetLeases().clear(scope, source);
    }
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response DeviceServer::devWidgetUnpin(Conn &c, const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    if (!id.isEmpty()) {
        m_control->widgetLeases().clear(QStringLiteral("widget:") + id,
                                        QStringLiteral("pin:") + c.deviceId);
        c.pinnedWidgets.remove(id);
    }
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

// --- event fan-out + push ---------------------------------------------------

void DeviceServer::onSessionEvent(const QString &sessionId, const NormalizedBrainEvent &ev)
{
    // Stream to every authed device subscribed to this session.
    const QJsonObject frame = makeSessionEventFrame(sessionId, ev);
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
    for (auto it = m_conns.begin(); it != m_conns.end(); ++it) {
        Conn &c = it.value();
        if (!c.authed || !c.subscribedSessions.contains(sessionId))
            continue;
        if (ev.kind == NormalizedBrainEvent::Kind::Attachment || ev.kind == NormalizedBrainEvent::Kind::WidgetState) {
            const auto device = m_control->devices().get(c.deviceId);
            if (!device || (device->role != QStringLiteral("client") && device->role != QStringLiteral("phone")))
                continue;
        }
        it.key()->sendTextMessage(payload);
    }

    // Push on attention-needing events: an approval is required, a turn
    // finished, or the brain produced a diff (file ready). FCM goes to every
    // registered token (the phone routes on data.kind).
    PushMessage msg;
    bool wantPush = false;
    if (ev.kind == NormalizedBrainEvent::Kind::Approval) {
        wantPush = true;
        msg.title = QStringLiteral("Approval needed");
        msg.body = ev.fields.value(QStringLiteral("summary")).toString(
            QStringLiteral("Cindro needs your approval"));
        msg.data.insert(QStringLiteral("kind"), QStringLiteral("approval"));
        msg.data.insert(QStringLiteral("approval_id"),
                        ev.fields.value(QStringLiteral("approval_id")));
    } else if (ev.kind == NormalizedBrainEvent::Kind::Final) {
        // E15.01: no per-final "Task done" push. The user's own chats notify
        // through the NotificationRouter (ControlServer::noteTurnDone); child,
        // queue, schedule and bot sessions never push a final.
    } else if (ev.kind == NormalizedBrainEvent::Kind::Diff && false) {
        wantPush = true;
        msg.title = QStringLiteral("File ready");
        msg.body = ev.fields.value(QStringLiteral("path")).toString(
            QStringLiteral("A file was produced."));
        msg.data.insert(QStringLiteral("kind"), QStringLiteral("file"));
        msg.data.insert(QStringLiteral("path"), ev.fields.value(QStringLiteral("path")));
    }

    if (wantPush && m_control && m_control->fcm()) {
        msg.data.insert(QStringLiteral("session_id"), sessionId);
        for (const PushTokenRow &t : m_control->store().listPushTokens())
            m_control->fcm()->send(t.fcmToken, msg);
    }
}

void DeviceServer::onFilePushed(const QJsonObject &descriptor)
{
    // Emit a Contract C 'file.offer' event so phones know a file is downloadable
    // via file.get{file_id, session_id?}. The local path is NOT sent.
    QJsonObject data = descriptor;
    const QString srcPath = data.value(QStringLiteral("path")).toString();
    data.remove(QStringLiteral("path"));
    // Inline the bytes (b64) for reasonably-sized files so the phone renders + saves
    // them directly from the chat (the download button) without a follow-up file.get
    // round-trip. Files over the cap are left as a file_id-only offer.
    constexpr qint64 kMaxInlineFileBytes = 12LL * 1024 * 1024;
    if (!data.contains(QStringLiteral("b64")) && !srcPath.isEmpty()
        && data.value(QStringLiteral("size")).toVariant().toLongLong() <= kMaxInlineFileBytes) {
        QFile f(srcPath);
        if (f.open(QIODevice::ReadOnly)) {
            data.insert(QStringLiteral("b64"),
                        QString::fromLatin1(f.readAll().toBase64()));
        }
    }

    QJsonObject frame;
    frame.insert(QStringLiteral("v"), kProtocolVersion);
    frame.insert(QStringLiteral("event"), QStringLiteral("file.offer"));
    frame.insert(QStringLiteral("data"), data);
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));

    const QString sessionId = descriptor.value(QStringLiteral("session_id")).toString();
    for (auto it = m_conns.begin(); it != m_conns.end(); ++it) {
        Conn &c = it.value();
        if (!c.authed)
            continue;
        // Deliver to phones subscribed to this session, or to all when the file
        // isn't tied to a session.
        if (sessionId.isEmpty() || c.subscribedSessions.contains(sessionId))
            it.key()->sendTextMessage(payload);
    }

    // Also push a notification so the phone surfaces the new file when backgrounded.
    if (m_control && m_control->fcm()) {
        PushMessage msg;
        msg.title = QStringLiteral("File ready");
        msg.body = descriptor.value(QStringLiteral("name"))
                       .toString(QStringLiteral("A file is ready to download."));
        msg.data.insert(QStringLiteral("kind"), QStringLiteral("file_offer"));
        msg.data.insert(QStringLiteral("file_id"),
                        descriptor.value(QStringLiteral("file_id")));
        if (!sessionId.isEmpty())
            msg.data.insert(QStringLiteral("session_id"), sessionId);
        for (const PushTokenRow &t : m_control->store().listPushTokens())
            m_control->fcm()->send(t.fcmToken, msg);
    }
}

void DeviceServer::onPhoneEvent(const QJsonObject &data)
{
    // Call events are session-independent. Deliver them once per subscribed socket.
    QJsonObject frame;
    frame.insert(QStringLiteral("v"), kProtocolVersion);
    frame.insert(QStringLiteral("event"), QStringLiteral("phone.event"));
    frame.insert(QStringLiteral("data"), data);
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
    for (auto it = m_conns.begin(); it != m_conns.end(); ++it) {
        if (it.value().authed && it.value().phoneEvents)
            it.key()->sendTextMessage(payload);
    }
}

void DeviceServer::onSessionOpened(const QString &sessionId, const QString &title)
{
    // Emit a 'session.opened' event so phones can OPEN/FOCUS the new chat. Unlike
    // file.offer this is NOT gated on subscribedSessions: a brand-new session id
    // can't be subscribed yet, so deliver to EVERY authed device.
    QJsonObject data;
    data.insert(QStringLiteral("session_id"), sessionId);
    data.insert(QStringLiteral("title"), title);

    QJsonObject frame;
    frame.insert(QStringLiteral("v"), kProtocolVersion);
    frame.insert(QStringLiteral("event"), QStringLiteral("session.opened"));
    frame.insert(QStringLiteral("data"), data);
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));

    for (auto it = m_conns.begin(); it != m_conns.end(); ++it) {
        Conn &c = it.value();
        if (c.authed)
            it.key()->sendTextMessage(payload);
    }

    // Also push a notification so a backgrounded phone surfaces the new chat.
    if (m_control && m_control->fcm()) {
        PushMessage msg;
        msg.title = QStringLiteral("New session");
        msg.body = title.isEmpty() ? QStringLiteral("A Cindro chat opened") : title;
        msg.data.insert(QStringLiteral("kind"), QStringLiteral("session_opened"));
        msg.data.insert(QStringLiteral("session_id"), sessionId);
        for (const PushTokenRow &t : m_control->store().listPushTokens())
            m_control->fcm()->send(t.fcmToken, msg);
    }
}

bool DeviceServer::hasAuthedDevice() const
{
    for (auto it = m_conns.begin(); it != m_conns.end(); ++it)
        if (it.value().authed)
            return true;
    return false;
}

void DeviceServer::onAuthChallengePush(const QString &challengeId,
                                       const QString &origin, qint64 expiresAt)
{
    // The no-Firebase delivery of an unlock challenge: every authed phone gets an
    // 'auth.challenge' event over its socket; the app's background service posts an
    // "Unlock Jarvis" notification that deep-links into the Approve screen.
    QJsonObject data;
    data.insert(QStringLiteral("challenge_id"), challengeId);
    data.insert(QStringLiteral("origin"), origin);
    data.insert(QStringLiteral("expires_at"), expiresAt);

    QJsonObject frame;
    frame.insert(QStringLiteral("v"), kProtocolVersion);
    frame.insert(QStringLiteral("event"), QStringLiteral("auth.challenge"));
    frame.insert(QStringLiteral("data"), data);
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));

    for (auto it = m_conns.begin(); it != m_conns.end(); ++it) {
        if (it.value().authed)
            it.key()->sendTextMessage(payload);
    }
}

// --- helpers ----------------------------------------------------------------

void DeviceServer::sendJson(QWebSocket *client, const QJsonObject &obj)
{
    if (!client)
        return;
    client->sendTextMessage(
        QString::fromUtf8(QJsonDocument(obj).toJson(QJsonDocument::Compact)));
}

void DeviceServer::sendResponse(QWebSocket *client, const Response &resp)
{
    sendJson(client, resp.toJson());
}

} // namespace jarvis
