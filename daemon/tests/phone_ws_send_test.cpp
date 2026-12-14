// F13 daemon ctest: spawns the REAL jarvisd with an isolated HOME whose
// phone.env points at a fake agent-phone server run by this test (one port:
// the /ws WebSocket plus plain HTTP for /mcp and /api/*), then drives Core over
// the Contract A control WebSocket.
//
// Proves:
//   phone.ws.send   writes the allow-listed frame on Core's ext-100 socket
//                   (exactly the JSON given); refuses auth/agent_hello/
//                   webrtc_offer/presence_update, unknown fields and another
//                   extension (bad_request, nothing written); answers
//                   phone_not_connected before the server's hello and
//                   phone_unreachable while the socket is down.
//   phone.event     forwards the server's error frames for the frames Core
//                   wrote, and a bridge_state {connected} when Core's socket
//                   comes up or drops; phone.event.subscribe says bridge_ready.
//   phone.http      forwards an allowed path; refuses admin routes and /mcp.
//   phone.mcp       a tool the server refuses (HTTP 400, JSON-RPC error) is
//                   phone_tool_error with the server's message.

#include <QCoreApplication>
#include <QDir>
#include <QElapsedTimer>
#include <QEventLoop>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QPointer>
#include <QProcess>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include <QTimer>
#include <QWebSocket>
#include <QWebSocketServer>

#include <cstdio>
#include <functional>

#ifndef JARVISD_BIN
#error "JARVISD_BIN must point at the built jarvisd"
#endif

static int g_failures = 0;

static void check(bool cond, const char *what, const QJsonObject &evidence = {})
{
    std::fprintf(stderr, "  %s %s\n", cond ? "ok:  " : "FAIL:", what);
    if (!cond) {
        ++g_failures;
        if (!evidence.isEmpty())
            std::fprintf(stderr, "        %s\n", QJsonDocument(evidence).toJson(QJsonDocument::Compact).constData());
    }
}

static void spin(int ms)
{
    QEventLoop l;
    QTimer::singleShot(ms, &l, &QEventLoop::quit);
    l.exec();
}

static bool waitFor(const std::function<bool()> &done, int ms)
{
    QElapsedTimer t;
    t.start();
    while (!done()) {
        if (t.elapsed() > ms)
            return false;
        spin(20);
    }
    return true;
}

static int freePort()
{
    QTcpServer s;
    s.listen(QHostAddress::LocalHost, 0);
    return s.serverPort();
}

static QJsonObject parse(const QString &t)
{
    return QJsonDocument::fromJson(t.toUtf8()).object();
}

// The fake agent-phone server: one TCP port; a WebSocket upgrade goes to the
// /ws hub, anything else is answered as HTTP.
class FakePhone : public QObject {
public:
    QString deviceToken;
    bool sendHello = false;     // hold the hello until the test says so
    QList<QJsonObject> frames;  // what Core wrote after auth (auth itself excluded)
    QList<QJsonObject> auths;
    QList<QPair<QString, QString>> httpSeen; // method, path
    QPointer<QWebSocket> socket;

    bool listen(int port)
    {
        connect(&m_tcp, &QTcpServer::newConnection, this, [this] {
            while (QTcpSocket *s = m_tcp.nextPendingConnection())
                route(s);
        });
        connect(&m_ws, &QWebSocketServer::newConnection, this, [this] {
            while (QWebSocket *ws = m_ws.nextPendingConnection())
                hub(ws);
        });
        return m_tcp.listen(QHostAddress::LocalHost, quint16(port));
    }
    void hello()
    {
        sendHello = true;
        if (socket && !auths.isEmpty())
            send(QJsonObject{{QStringLiteral("type"), QStringLiteral("hello")},
                             {QStringLiteral("extension"), QStringLiteral("100")},
                             {QStringLiteral("role"), QStringLiteral("device")},
                             {QStringLiteral("protocol"), QStringLiteral("agent-phone-ws-v1")}});
    }
    void send(const QJsonObject &o)
    {
        if (socket)
            socket->sendTextMessage(QString::fromUtf8(QJsonDocument(o).toJson(QJsonDocument::Compact)));
    }
    void dropSocket()
    {
        if (socket)
            socket->close();
    }

private:
    QTcpServer m_tcp;
    QWebSocketServer m_ws{QStringLiteral("fake-phone"), QWebSocketServer::NonSecureMode};

    void route(QTcpSocket *s)
    {
        connect(s, &QTcpSocket::readyRead, this, [this, s] {
            const QByteArray head = s->peek(s->bytesAvailable());
            const int end = head.indexOf("\r\n\r\n");
            if (end < 0)
                return;
            if (head.toLower().contains("upgrade: websocket")) {
                disconnect(s, &QTcpSocket::readyRead, this, nullptr);
                m_ws.handleConnection(s);
                return;
            }
            const QList<QByteArray> lines = head.left(end).split('\n');
            const QList<QByteArray> first = lines.value(0).trimmed().split(' ');
            int length = 0;
            for (const QByteArray &l : lines)
                if (l.toLower().startsWith("content-length:"))
                    length = l.mid(15).trimmed().toInt();
            if (head.size() < end + 4 + length)
                return;
            s->read(end + 4 + length);
            const QString method = QString::fromLatin1(first.value(0));
            const QString path = QString::fromLatin1(first.value(1));
            httpSeen.append({method, path});
            QByteArray status = "200 OK";
            QByteArray body = R"({"ok":true,"service":"agent-phone"})";
            if (path == QStringLiteral("/mcp")) {
                status = "400 Bad Request";
                body = R"({"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"no active screening session"}})";
            }
            s->write("HTTP/1.1 " + status + "\r\nContent-Type: application/json\r\nContent-Length: "
                     + QByteArray::number(body.size()) + "\r\nConnection: close\r\n\r\n" + body);
            s->flush();
            s->disconnectFromHost();
        });
    }

    void hub(QWebSocket *ws)
    {
        socket = ws;
        connect(ws, &QWebSocket::textMessageReceived, this, [this, ws](const QString &t) {
            const QJsonObject o = parse(t);
            const QString type = o.value(QStringLiteral("type")).toString();
            if (type == QStringLiteral("auth")) {
                auths.append(o);
                if (o.value(QStringLiteral("token")).toString() != deviceToken) {
                    ws->sendTextMessage(QStringLiteral(R"({"type":"error","code":"auth_failed","message":"unauthorized"})"));
                    return;
                }
                if (sendHello)
                    hello();
                return;
            }
            frames.append(o);
            if (type == QStringLiteral("call_accept") && o.value(QStringLiteral("callId")).toString() == QStringLiteral("c-ended"))
                send(QJsonObject{{QStringLiteral("type"), QStringLiteral("error")},
                                 {QStringLiteral("message"), QStringLiteral("call cannot be accepted from state ended")}});
        });
        connect(ws, &QWebSocket::disconnected, ws, &QObject::deleteLater);
    }
};

class Client {
public:
    QStringList inbox;

    bool open(int port, const QString &token)
    {
        QEventLoop loop;
        bool ok = false;
        QObject::connect(&m_ws, &QWebSocket::connected, &loop, [&] { ok = true; loop.quit(); });
        QObject::connect(&m_ws, &QWebSocket::textMessageReceived, [this](const QString &t) { inbox << t; });
        QTimer::singleShot(5000, &loop, &QEventLoop::quit);
        m_ws.open(QUrl(QStringLiteral("ws://127.0.0.1:%1/control/ws?token=%2").arg(port).arg(token)));
        loop.exec();
        return ok && call(QStringLiteral("ping")).value(QStringLiteral("ok")).toBool();
    }
    QJsonObject call(const QString &method, const QJsonObject &params = {}, int timeoutMs = 20000)
    {
        const int id = ++m_id;
        m_ws.sendTextMessage(QString::fromUtf8(QJsonDocument(QJsonObject{{QStringLiteral("v"), 1},
                                                                         {QStringLiteral("id"), id},
                                                                         {QStringLiteral("method"), method},
                                                                         {QStringLiteral("params"), params}})
                                                   .toJson(QJsonDocument::Compact)));
        QJsonObject got;
        waitFor([&] {
            for (int i = 0; i < inbox.size(); ++i) {
                const QJsonObject o = parse(inbox[i]);
                if (o.value(QStringLiteral("id")).toInt() == id) {
                    inbox.removeAt(i);
                    got = o;
                    return true;
                }
            }
            return false;
        }, timeoutMs);
        return got;
    }
    // The data of the first phone.event matching `pred`, removed from the inbox.
    QJsonObject phoneEvent(const std::function<bool(const QJsonObject &)> &pred, int timeoutMs)
    {
        QJsonObject got;
        waitFor([&] {
            for (int i = 0; i < inbox.size(); ++i) {
                const QJsonObject o = parse(inbox[i]);
                if (o.value(QStringLiteral("event")).toString() == QStringLiteral("phone.event")
                    && pred(o.value(QStringLiteral("data")).toObject())) {
                    inbox.removeAt(i);
                    got = o.value(QStringLiteral("data")).toObject();
                    return true;
                }
            }
            return false;
        }, timeoutMs);
        return got;
    }

private:
    QWebSocket m_ws;
    int m_id = 0;
};

static QString errorCode(const QJsonObject &r)
{
    return r.value(QStringLiteral("error")).toObject().value(QStringLiteral("code")).toString();
}

static QJsonObject send(Client &c, const QJsonObject &frame)
{
    return c.call(QStringLiteral("phone.ws.send"), {{QStringLiteral("frame"), frame}});
}

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir home;
    if (!home.isValid())
        return 1;
    const QString cfg = home.path() + QStringLiteral("/.config/jarvis");
    QDir().mkpath(cfg);
    const int port = freePort();
    const int dport = freePort();
    const int phonePort = freePort();
    auto write = [](const QString &path, const QByteArray &data) {
        QFile f(path);
        f.open(QIODevice::WriteOnly);
        f.write(data);
    };
    write(cfg + QStringLiteral("/config.toml"),
          QStringLiteral("let_jarvis_use_computer = false\n[ports]\ncontrol = %1\ndevice = %2\n").arg(port).arg(dport).toUtf8());
    const QString deviceToken = QStringLiteral("device-token-f13-test-0123456789abcdef");
    write(cfg + QStringLiteral("/phone.env"),
          QStringLiteral("ADMIN_TOKEN=admin-token-f13-test-0123456789abcdef\nDEVICE_TOKEN=%1\n"
                         "AGENT_TOKEN=agent-token-f13-test-0123456789abcdef\nSERVER_PORT=%2\n")
              .arg(deviceToken)
              .arg(phonePort)
              .toUtf8());
    // A systemd unit on disk means "the phone server runs elsewhere": Core does
    // not start the repo's real phone server on this port.
    QDir().mkpath(home.path() + QStringLiteral("/.config/systemd/user"));
    write(home.path() + QStringLiteral("/.config/systemd/user/jarvis-phone.service"),
          "[Service]\nWorkingDirectory=/nonexistent\n");

    FakePhone phone;
    phone.deviceToken = deviceToken;
    if (!phone.listen(phonePort)) {
        std::fprintf(stderr, "FAIL: fake phone server cannot listen\n");
        return 1;
    }

    QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
    for (const char *k : {"JARVIS_CONFIG_DIR", "JARVIS_DATA_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "PYTHONPATH",
                          "JARVIS_CONTROL_TOKEN", "JARVIS_PHONE_SERVER_DIR"})
        env.remove(QString::fromLatin1(k));
    env.insert(QStringLiteral("HOME"), home.path());
    env.insert(QStringLiteral("QT_QPA_PLATFORM"), QStringLiteral("offscreen"));
    QProcess d;
    d.setProcessEnvironment(env);
    d.setProcessChannelMode(QProcess::MergedChannels);
    d.start(QStringLiteral(JARVISD_BIN), {});
    if (!d.waitForStarted(5000)) {
        std::fprintf(stderr, "FAIL: cannot start %s\n", JARVISD_BIN);
        return 1;
    }
    QFile adminFile(cfg + QStringLiteral("/admin/admin_token"));
    waitFor([&] {
        QTcpSocket s;
        s.connectToHost(QHostAddress::LocalHost, quint16(port));
        return QFile::exists(adminFile.fileName()) && s.waitForConnected(100);
    }, 30000);
    adminFile.open(QIODevice::ReadOnly);
    const QString admin = QString::fromLatin1(adminFile.readAll()).trimmed();

    Client c;
    check(c.open(port, admin), "admin client connects");
    const QJsonObject sub = c.call(QStringLiteral("phone.event.subscribe"), {{QStringLiteral("on"), true}});
    check(sub.value(QStringLiteral("ok")).toBool(), "phone.event.subscribe answers", sub);

    std::fprintf(stderr, "[before the server's hello]\n");
    check(waitFor([&] { return !phone.auths.isEmpty(); }, 15000), "Core opens its ext-100 socket and sends auth");
    check(phone.auths.value(0).value(QStringLiteral("extension")).toString() == QStringLiteral("100"),
          "Core authenticates as 100 with the device token");
    {
        const QJsonObject r = c.call(QStringLiteral("phone.event.subscribe"), {{QStringLiteral("on"), true}});
        check(r.value(QStringLiteral("result")).toObject().value(QStringLiteral("bridge_ready")) == QJsonValue(false),
              "bridge_ready is false until the server says hello", r);
    }
    {
        const QJsonObject r = send(c, {{QStringLiteral("type"), QStringLiteral("dial")},
                                       {QStringLiteral("fromExtension"), QStringLiteral("100")},
                                       {QStringLiteral("toExtension"), QStringLiteral("101")}});
        check(errorCode(r) == QStringLiteral("phone_not_connected"), "phone.ws.send before hello is phone_not_connected", r);
    }

    phone.hello();
    {
        const QJsonObject up = c.phoneEvent([](const QJsonObject &o) {
            return o.value(QStringLiteral("type")).toString() == QStringLiteral("bridge_state");
        }, 5000);
        check(up.value(QStringLiteral("connected")) == QJsonValue(true), "bridge_state connected:true once Core is authed", up);
        const QJsonObject r = c.call(QStringLiteral("phone.event.subscribe"), {{QStringLiteral("on"), true}});
        const QJsonObject res = r.value(QStringLiteral("result")).toObject();
        check(res.value(QStringLiteral("bridge_ready")) == QJsonValue(true)
                  && res.value(QStringLiteral("bridge_connected")) == QJsonValue(true),
              "bridge_ready and bridge_connected after hello", r);
    }

    std::fprintf(stderr, "[phone.ws.send writes allowed frames]\n");
    const QList<QJsonObject> good = {
        parse(QStringLiteral(R"({"type":"dial","fromExtension":"100","toExtension":"101","reason":"From the app"})")),
        parse(QStringLiteral(R"({"type":"call_accept","callId":"c1","extension":"100"})")),
        parse(QStringLiteral(R"({"type":"call_reject","callId":"c1","extension":"100","reason":"busy"})")),
        parse(QStringLiteral(R"({"type":"call_end","callId":"c1","extension":"100"})")),
        parse(QStringLiteral(R"({"type":"call_message","callId":"c1","fromExtension":"100","content":"hello"})")),
        parse(QStringLiteral(R"({"type":"screening_take_over","callId":"c9","extension":"100"})")),
        parse(QStringLiteral(R"({"type":"screening_end","callId":"c9","extension":"100"})")),
        parse(QStringLiteral(R"({"type":"device_message_ack","messageId":"m1"})")),
        parse(QStringLiteral(R"({"type":"device_message_read","messageId":"m1"})")),
        parse(QStringLiteral(R"({"type":"device_message_reply","messageId":"m1","responseText":"on my way"})")),
    };
    for (const QJsonObject &f : good) {
        const QJsonObject r = send(c, f);
        const QString what = QStringLiteral("phone.ws.send %1 is written as given").arg(f.value(QStringLiteral("type")).toString());
        const bool arrived = waitFor([&] { return !phone.frames.isEmpty() && phone.frames.last() == f; }, 3000);
        check(r.value(QStringLiteral("ok")).toBool() && arrived, qPrintable(what), r);
    }
    const qsizetype written = phone.frames.size();

    std::fprintf(stderr, "[phone.ws.send refusals]\n");
    const QList<QJsonObject> bad = {
        parse(QStringLiteral(R"({"type":"auth","token":"t","extension":"100","clientType":"device"})")),
        parse(QStringLiteral(R"({"type":"agent_hello","agentId":"a"})")),
        parse(QStringLiteral(R"({"type":"webrtc_offer"})")),
        parse(QStringLiteral(R"({"type":"presence_update","extension":"100","online":true})")),
        parse(QStringLiteral(R"({"type":"dial","fromExtension":"101","toExtension":"100"})")),
        parse(QStringLiteral(R"({"type":"dial","fromExtension":"100","toExtension":"101","token":"t"})")),
        parse(QStringLiteral(R"({"type":"call_message","callId":"c1","fromExtension":"100","content":""})")),
    };
    for (const QJsonObject &f : bad) {
        const QJsonObject r = send(c, f);
        check(errorCode(r) == QStringLiteral("bad_request"),
              qPrintable(QStringLiteral("phone.ws.send %1 is bad_request")
                             .arg(QString::fromUtf8(QJsonDocument(f).toJson(QJsonDocument::Compact)))),
              r);
    }
    check(errorCode(c.call(QStringLiteral("phone.ws.send"), {})) == QStringLiteral("bad_request"), "no frame is bad_request");
    spin(300);
    check(phone.frames.size() == written, "nothing refused reached the phone server");

    std::fprintf(stderr, "[the server's refusal comes back as phone.event]\n");
    send(c, parse(QStringLiteral(R"({"type":"call_accept","callId":"c-ended","extension":"100"})")));
    {
        const QJsonObject e = c.phoneEvent([](const QJsonObject &o) {
            return o.value(QStringLiteral("type")).toString() == QStringLiteral("error");
        }, 5000);
        check(e.value(QStringLiteral("message")).toString().contains(QStringLiteral("cannot be accepted")),
              "the hub's error frame is forwarded to subscribers", e);
    }

    std::fprintf(stderr, "[phone.http allow-list]\n");
    {
        const QJsonObject ok = c.call(QStringLiteral("phone.http"), {{QStringLiteral("method"), QStringLiteral("GET")},
                                                                    {QStringLiteral("path"), QStringLiteral("/health")}});
        check(ok.value(QStringLiteral("result")).toObject().value(QStringLiteral("status")).toInt() == 200,
              "GET /health is forwarded", ok);
        for (const auto &[method, path] : QList<QPair<QString, QString>>{
                 {QStringLiteral("GET"), QStringLiteral("/api/audit")},
                 {QStringLiteral("GET"), QStringLiteral("/api/agents/a1/tokens")},
                 {QStringLiteral("POST"), QStringLiteral("/mcp")},
                 {QStringLiteral("GET"), QStringLiteral("/api/calls/../audit")}}) {
            const qsizetype before = phone.httpSeen.size();
            const QJsonObject r = c.call(QStringLiteral("phone.http"), {{QStringLiteral("method"), method},
                                                                       {QStringLiteral("path"), path}});
            check(errorCode(r) == QStringLiteral("forbidden") && phone.httpSeen.size() == before,
                  qPrintable(QStringLiteral("phone.http %1 %2 is forbidden and never sent").arg(method, path)), r);
        }
    }

    std::fprintf(stderr, "[phone.mcp refusal]\n");
    {
        const QJsonObject r = c.call(QStringLiteral("phone.mcp"), {{QStringLiteral("name"), QStringLiteral("twilio_screening_end")},
                                                                  {QStringLiteral("arguments"), QJsonObject{{QStringLiteral("call_id"), QStringLiteral("c9")}}}});
        check(errorCode(r) == QStringLiteral("phone_tool_error")
                  && r.value(QStringLiteral("error")).toObject().value(QStringLiteral("message")).toString()
                         == QStringLiteral("no active screening session"),
              "a 400 tool error is phone_tool_error with the server's message", r);
    }

    std::fprintf(stderr, "[the socket drops]\n");
    phone.dropSocket();
    {
        const QJsonObject down = c.phoneEvent([](const QJsonObject &o) {
            return o.value(QStringLiteral("type")).toString() == QStringLiteral("bridge_state");
        }, 5000);
        check(down.value(QStringLiteral("connected")) == QJsonValue(false), "bridge_state connected:false when it drops", down);
        const QJsonObject r = send(c, good.value(0));
        check(errorCode(r) == QStringLiteral("phone_unreachable"), "phone.ws.send while down is phone_unreachable", r);
        const QJsonObject up = c.phoneEvent([](const QJsonObject &o) {
            return o.value(QStringLiteral("type")).toString() == QStringLiteral("bridge_state");
        }, 15000);
        check(up.value(QStringLiteral("connected")) == QJsonValue(true), "and connected:true when Core is back", up);
        const QJsonObject again = send(c, good.value(1));
        check(again.value(QStringLiteral("ok")).toBool(), "phone.ws.send works again after the reconnect", again);
    }

    d.terminate();
    if (!d.waitForFinished(5000))
        d.kill();
    if (g_failures) {
        std::fprintf(stderr, "%d failure(s)\n--- jarvisd log tail ---\n%s\n", g_failures,
                     d.readAll().right(3000).constData());
        return 1;
    }
    std::fprintf(stderr, "all ok\n");
    return 0;
}
