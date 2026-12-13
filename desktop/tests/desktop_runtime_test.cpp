#include "Bridge.h"
#include "DesktopRelay.h"
#include "FrameProvider.h"
#include <QBuffer>
#include <QDir>
#include <QElapsedTimer>
#include <QFile>
#include <QGuiApplication>
#include <QJsonDocument>
#include <QJsonArray>
#include <QJsonObject>
#include <QPainter>
#include <QQmlApplicationEngine>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQuickItem>
#include <QQuickWindow>
#include <QSettings>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include <QThread>
#include <QUrlQuery>
#include <QWebSocket>
#include <QWebSocketServer>
#include <algorithm>
#include <cstdio>
#include <memory>

static bool until(const std::function<bool()> &condition, int timeout = 8000)
{
    QElapsedTimer clock;
    clock.start();
    while (!condition() && clock.elapsed() < timeout) {
        QCoreApplication::processEvents(QEventLoop::AllEvents, 10);
        QThread::msleep(5);
    }
    return condition();
}
#define REQUIRE(c) do { if (!(c)) { std::fprintf(stderr, "FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (false)

static QObject *stream(QObject *root)
{
    if (root->metaObject()->indexOfProperty("watched") >= 0) return root;
    for (auto *child : root->children()) if (auto *found = stream(child)) return found;
    return nullptr;
}

int main(int argc, char **argv)
{
    QTemporaryDir home;
    qputenv("JARVIS_CONFIG_DIR", home.path().toUtf8());
    qputenv("JARVIS_DATA_DIR", (home.path() + "/data").toUtf8());
    qputenv("XDG_DATA_HOME", (home.path() + "/data").toUtf8());
    QGuiApplication app(argc, argv);
    QCoreApplication::setOrganizationName("CindroRuntimeTest");

    // Settings → Coding agents' Connect hands Core's pairing code to the local
    // helper; only that exact command shape may run, never anything else.
    const QString fp(64, QLatin1Char('a'));
    REQUIRE(Bridge::codingProviderArgsAllowed({"pair", "--url", "ws://100.64.0.7:8796/device/ws", "--code", "123456",
                                               "--fingerprint", fp}));
    REQUIRE(Bridge::codingProviderArgsAllowed({"status", "--json"}));
    REQUIRE(Bridge::codingProviderArgsAllowed({"sharing", "off"}));
    REQUIRE(!Bridge::codingProviderArgsAllowed({"pair", "--url", "ws://evil/x", "--code", "1", "--fingerprint", fp}));
    REQUIRE(!Bridge::codingProviderArgsAllowed({"pair", "--url", "ws://h:1/device/ws", "--code", "1 2",
                                                "--fingerprint", fp}));
    REQUIRE(!Bridge::codingProviderArgsAllowed({"pair", "--url", "ws://h:1/device/ws", "--code", "123456",
                                                "--fingerprint", "zz"}));
    REQUIRE(!Bridge::codingProviderArgsAllowed({"pair", "--url", "ws://h:1/device/ws", "--code", "123456",
                                                "--fingerprint", fp, "--name", "x"}));
    REQUIRE(!Bridge::codingProviderArgsAllowed({"serve"}));
    QSettings::setDefaultFormat(QSettings::IniFormat);
    QSettings::setPath(QSettings::IniFormat, QSettings::UserScope, home.path());

    QTcpServer capture;
    REQUIRE(capture.listen(QHostAddress::LocalHost));
    int captures = 0, liveCaptures = 0, requestedWidth = 0, requestedQuality = 0, minimumLiveQuality = 100;
    QObject::connect(&capture, &QTcpServer::newConnection, &capture, [&] {
        auto *socket = capture.nextPendingConnection();
        QObject::connect(socket, &QTcpSocket::disconnected, socket, &QObject::deleteLater);
        QObject::connect(socket, &QTcpSocket::readyRead, socket, [&, socket] {
            auto request = socket->property("request").toByteArray() + socket->readAll();
            socket->setProperty("request", request);
            if (!request.contains("\r\n\r\n") || socket->property("answered").toBool()) return;
            socket->setProperty("answered", true);
            const QUrlQuery query(QUrl(QString::fromLatin1(request.split(' ').value(1))));
            requestedWidth = query.queryItemValue("width").toInt();
            requestedQuality = query.queryItemValue("quality").toInt();
            if (requestedWidth >= 1400) {
                ++liveCaptures;
                minimumLiveQuality = qMin(minimumLiveQuality, requestedQuality);
            }
            QImage image(1600, 1000, QImage::Format_RGB32);
            image.fill(Qt::white);
            QPainter painter(&image);
            painter.setPen(Qt::black);
            painter.drawText(30, 50, "Readable desktop fixture: ABC 0123456789");
            painter.end();
            if (requestedWidth < image.width()) image = image.scaledToWidth(requestedWidth, Qt::SmoothTransformation);
            QByteArray jpeg;
            QBuffer buffer(&jpeg);
            buffer.open(QIODevice::WriteOnly);
            image.save(&buffer, "JPEG", requestedQuality);
            socket->write("HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: " +
                QByteArray::number(jpeg.size()) + "\r\nConnection: close\r\n\r\n" + jpeg);
            socket->disconnectFromHost();
            ++captures;
        });
    });
    jarvis::DesktopRelay relay;
    QWebSocketServer server("Runtime fixture", QWebSocketServer::NonSecureMode);
    REQUIRE(server.listen(QHostAddress::LocalHost));
    QFile config(home.filePath("config.toml"));
    REQUIRE(config.open(QIODevice::WriteOnly));
    config.write("[ports]\ncontrol = " + QByteArray::number(server.serverPort()) + "\n");
    config.close();
    QFile token(home.filePath("control_token"));
    REQUIRE(token.open(QIODevice::WriteOnly)); token.write("fixture"); token.close();
    QPointer<QWebSocket> peer;
    int watches = 0, removes = 0, liveWatches = 0, cap = 1920;
    bool proofCreate = false;
    QString createProof;
    int sessionSends = 0;
    QJsonObject lastSessionSend;
    QJsonObject createReceipt;
    QObject::connect(&server, &QWebSocketServer::newConnection, &server, [&] {
        auto *socket = server.nextPendingConnection();
        peer = socket;
        QObject::connect(socket, &QWebSocket::disconnected, &relay, [&, socket] { relay.forget(socket); socket->deleteLater(); });
        QObject::connect(socket, &QWebSocket::textMessageReceived, &relay, [&, socket](const QString &text) {
            const auto req = QJsonDocument::fromJson(text.toUtf8()).object();
            const auto method = req.value("method").toString();
            const auto params = req.value("params").toObject();
            QJsonObject result;
            int delay = 0;
            if (method == "desktop.watch") {
                const bool live = params.value("mode") == "live";
                auto policy = jarvis::DesktopRelay::limit(live, params.value("width").toInt(), params.value("fps").toInt());
                policy.width = qMin(policy.width, cap);
                const QString id = relay.watch(socket, policy, [&] {
                    jarvis::AgentDesktopInfo info;
                    info.up = true; info.ownerKey = "fixture-desk"; info.swaysock = "fixture-socket";
                    info.port = capture.serverPort(); info.bearer = "fixture-capture-token";
                    return info;
                }, [&] { ++removes; }, {});
                result = {{"watch_id", id}, {"mode", live ? "live" : "thumb"}, {"width", policy.width}, {"fps", policy.fps}};
                ++watches; if (live) ++liveWatches;
                delay = 100; // Exercise close/reopen while watch creation is in flight.
            } else if (method == "desktop.unwatch") {
                result.insert("removed", relay.unwatch(socket, params.value("watch_id").toString()));
            } else if (method == "agent_desktop.info") {
                result = {{"up", true}, {"session_id", "fixture-session"}, {"width", 1600}, {"height", 1000}};
            } else if (method == "session.create" && proofCreate) {
                result = {{"pending_approval", true}, {"needs_approval", true},
                          {"applied", false}, {"approval_id", createProof}};
            } else if (method == "session.send") {
                ++sessionSends;
                lastSessionSend = params;
            } else if (method == "approval.status") {
                result = createReceipt;
            }
            const QJsonObject reply{{"v", 1}, {"id", req.value("id")}, {"ok", true}, {"result", result}};
            QTimer::singleShot(delay, socket, [socket, reply] {
                socket->sendTextMessage(QString::fromUtf8(QJsonDocument(reply).toJson(QJsonDocument::Compact)));
            });
        });
    });
    QQmlApplicationEngine engine;
    auto *provider = new FrameProvider;
    engine.addImageProvider("jarvisframe", provider);
    Bridge bridge;
    bridge.setFrameProvider(provider);
    engine.rootContext()->setContextProperty("bridge", &bridge);
    engine.rootContext()->setContextProperty("reducedMotionDefault", false);
    bridge.connectToDaemon();
    REQUIRE(until([&] { return bridge.isConnected(); }));
    QQuickWindow window;
    window.setColor(Qt::black); // An empty window must not pass the white-frame pixel assertion.
    window.resize(1500, 950);
    window.show();

    QQmlComponent thumbComponent(&engine);
    thumbComponent.loadFromModule("CindroSidebar", "BotDeskThumb");
    std::unique_ptr<QObject> thumb(thumbComponent.createWithInitialProperties({{"botId", "exec"}, {"width", 112}, {"height", 70}}));
    if (!thumb) std::fprintf(stderr, "%s\n", qPrintable(thumbComponent.errorString()));
    REQUIRE(thumb);
    qobject_cast<QQuickItem *>(thumb.get())->setParentItem(window.contentItem());
    REQUIRE(until([&] { return thumb->property("live").toBool(); }));
    REQUIRE(thumb->property("imageWidth").toInt() == 320);

    QQmlComponent bigComponent(&engine);
    bigComponent.loadFromModule("CindroSidebar", "BigView");
    std::unique_ptr<QObject> big(bigComponent.createWithInitialProperties({{"botId", "exec"}, {"width", 1500}, {"height", 950}}));
    if (!big) std::fprintf(stderr, "%s\n", qPrintable(bigComponent.errorString()));
    REQUIRE(big);
    qobject_cast<QQuickItem *>(big.get())->setParentItem(window.contentItem());
    auto *expanded = stream(big.get());
    REQUIRE(expanded);
    const auto showExpanded = [&] {
        return QMetaObject::invokeMethod(big.get(), "show",
            Q_ARG(QVariant, QVariant(QStringLiteral("exec"))),
            Q_ARG(QVariant, QVariant(QStringLiteral("Runtime desktop"))),
            Q_ARG(QVariant, QVariant(QStringLiteral("blob"))),
            Q_ARG(QVariant, QVariant(QStringLiteral("#f4f4f5"))),
            Q_ARG(QVariant, QVariant(QStringLiteral("idle"))),
            Q_ARG(QVariant, QVariant(QStringLiteral("desk"))));
    };
    for (int cycle = 0; cycle < 8; ++cycle) {
        const int beforeLive = liveCaptures, beforeSequence = bridge.botDesktopSeq("exec");
        REQUIRE(showExpanded());
        if (cycle == 0) { // Reopen before close's fade and watch reply finish.
            REQUIRE(QMetaObject::invokeMethod(big.get(), "close"));
            REQUIRE(showExpanded());
        }
        REQUIRE(until([&] { return liveCaptures > beforeLive && bridge.botDesktopSeq("exec") > beforeSequence &&
            expanded->property("live").toBool() && expanded->property("imageWidth").toInt() >= 1400; }));
        REQUIRE(until([&] {
            const QImage rendered = window.grabWindow();
            return !rendered.isNull() && qGray(rendered.pixel(rendered.width() / 2, rendered.height() / 2)) > 230;
        }));
        REQUIRE(minimumLiveQuality >= 80);
        const int before = captures;
        REQUIRE(QMetaObject::invokeMethod(big.get(), "close"));
        REQUIRE(until([&] { return requestedWidth == 320 && captures > before; }));
        REQUIRE(thumb->property("live").toBool());
    }
    // Recreate the provider slot: image sequence URLs must not alias an old slot.
    const int oldSequence = bridge.botDesktopSeq("exec");
    thumb->setProperty("active", false);
    big->setProperty("open", true);
    big->setProperty("open", false);
    big->setProperty("open", true);
    REQUIRE(until([&] { return expanded->property("live").toBool(); }));
    REQUIRE(bridge.botDesktopSeq("exec") > oldSequence);
    // A packaged client accepts an older Core's negotiated cap instead of
    // throwing every successful watch away and remaining blank forever.
    cap = 960;
    big->setProperty("open", false);
    big->setProperty("open", true);
    REQUIRE(until([&] { return expanded->property("live").toBool() && expanded->property("imageWidth").toInt() == 960; }));
    big->setProperty("open", false);
    REQUIRE(until([&] { return removes == watches; }));
    REQUIRE(!bridge.botDesktopUp("exec"));

    // A legacy expanded view borrows the mirror while the thumbnail already
    // owns it. Hiding/destroying either view must release only its own lease.
    bridge.openSession("fixture-session");
    REQUIRE(until([&] { return bridge.hasAgentDesktop(); }));
    QQmlComponent peekComponent(&engine);
    peekComponent.loadFromModule("CindroSidebar", "AgentPeek");
    std::unique_ptr<QObject> preview(peekComponent.createWithInitialProperties({{"width", 300}, {"height", 200}}));
    if (!preview) std::fprintf(stderr, "%s\n", qPrintable(peekComponent.errorString()));
    REQUIRE(preview);
    qobject_cast<QQuickItem *>(preview.get())->setParentItem(window.contentItem());
    REQUIRE(until([&] { return bridge.mirroring() && bridge.frameSeq() > 0; }));
    big->setProperty("botId", "");
    big->setProperty("open", true);
    REQUIRE(until([&] { return bridge.frameSeq() > 0; }));
    preview->setProperty("visible", false);
    REQUIRE(bridge.mirroring());
    int seq = bridge.frameSeq();
    REQUIRE(until([&] { return bridge.frameSeq() > seq; }));
    preview.reset(); // Destruction cannot stop the expanded view either.
    REQUIRE(bridge.mirroring());
    big->setProperty("open", false);
    REQUIRE(!bridge.mirroring());

    // A disconnect invalidates socket-owned watches and all QML render state.
    cap = 1920;
    big->setProperty("botId", "exec");
    big->setProperty("open", true);
    REQUIRE(until([&] { return expanded->property("live").toBool(); }));
    peer->close();
    REQUIRE(until([&] { return !expanded->property("live").toBool(); }));
    REQUIRE(until([&] { return bridge.isConnected() && expanded->property("live").toBool(); }, 12000));
    big.reset(); thumb.reset();
    REQUIRE(until([&] { return removes == watches; }));

    // The real Bridge must finish a locally proof-gated create only after the
    // exact initiating approval applies. This also exercises the queued first
    // message, images and task-scope replacement through the real socket/outbox.
    int proofReplies = 0, appliedEvents = 0, startErrors = 0;
    QObject::connect(&bridge, &Bridge::policyResult, &bridge,
        [&](const QString &method, const QVariantMap &result, const QString &) {
            if (method == "session.create" && result.value("pending_approval").toBool()) ++proofReplies;
        });
    QObject::connect(&bridge, &Bridge::securityConfigurationApplied, &bridge,
        [&](const QString &, bool, const QString &) { ++appliedEvents; });
    QObject::connect(&bridge, &Bridge::errorOccurred, &bridge, [&](const QString &) { ++startErrors; });
    const auto event = [&](const QString &name, const QJsonObject &data) {
        peer->sendTextMessage(QString::fromUtf8(QJsonDocument(QJsonObject{{"event", name}, {"data", data}})
                                               .toJson(QJsonDocument::Compact)));
    };
    const auto applied = [&](const QString &approval, const QString &session) {
        event("security.configuration_applied", {{"approval_id", approval}, {"method", "session.create"},
            {"ok", true}, {"result", QJsonObject{{"session_id", session}}}});
    };
    proofCreate = true;
    createProof = "create-proof-1";
    bridge.newSession();
    bridge.createSession("coder", "codex", "fixture-model");
    bridge.sendMessageWithTaskScope("Fix this project's CI.",
        QVariantList{QVariantMap{{"mime", "image/png"}, {"b64", "ZmFrZQ=="}}}, true);
    REQUIRE(until([&] { return proofReplies == 1; }));
    REQUIRE(bridge.sessionId().isEmpty() && sessionSends == 0);
    applied("another-desktop-proof", "foreign-session");
    REQUIRE(until([&] { return appliedEvents == 1; }));
    REQUIRE(bridge.sessionId().isEmpty() && sessionSends == 0);
    applied(createProof, "authorized-session");
    REQUIRE(until([&] { return bridge.sessionId() == "authorized-session" && sessionSends == 1; }));
    REQUIRE(lastSessionSend.value("session_id") == "authorized-session");
    REQUIRE(lastSessionSend.value("text") == "Fix this project's CI.");
    REQUIRE(lastSessionSend.value("replace_task_scope").toBool());
    REQUIRE(lastSessionSend.value("images").toArray().size() == 1);

    createProof = "create-proof-2";
    bridge.newSession();
    bridge.createSession("coder", "codex", "fixture-model");
    bridge.sendMessage("This message must not be sent after rejection.");
    REQUIRE(until([&] { return proofReplies == 2; }));
    const int previousErrors = startErrors;
    event("approval.resolved", {{"approval_id", createProof}, {"decision", "deny"}});
    REQUIRE(until([&] { return startErrors > previousErrors; }));
    const int previousEvents = appliedEvents;
    applied(createProof, "rejected-session");
    REQUIRE(until([&] { return appliedEvents > previousEvents; }));
    REQUIRE(bridge.sessionId().isEmpty() && sessionSends == 1);

    createProof = "create-proof-3";
    bridge.createSession("coder", "codex", "fixture-model");
    bridge.sendMessage("Do not send this to a different conversation.");
    REQUIRE(until([&] { return proofReplies == 3; }));
    bridge.openSession("user-selected-session");
    const int switchedEvents = appliedEvents;
    applied(createProof, "old-approved-session");
    REQUIRE(until([&] { return appliedEvents > switchedEvents; }));
    REQUIRE(bridge.sessionId() == "user-selected-session" && sessionSends == 1);

    createProof = "create-proof-reconnect";
    bridge.newSession();
    bridge.createSession("coder", "codex", "fixture-model");
    bridge.sendMessage("Recover this exact message after reconnect.");
    REQUIRE(until([&] { return proofReplies == 4; }));
    createReceipt = {{"state", "allow"}, {"action_state", "completed"},
        {"action_result", QJsonObject{{"approval_id", createProof}, {"method", "session.create"},
            {"ok", true}, {"result", QJsonObject{{"session_id", "recovered-session"}}}}}};
    peer->close(); // the applied event is deliberately never delivered
    REQUIRE(until([&] { return bridge.isConnected() && bridge.sessionId() == "recovered-session" && sessionSends == 2; }, 12000));
    REQUIRE(proofReplies == 4); // reconnect did not create a duplicate session
    REQUIRE(lastSessionSend.value("text") == "Recover this exact message after reconnect.");

    // A job worker's or subagent's approval belongs to the bot's chat
    // (chat_session_id): it shows there, never in another open chat, and the
    // job title rides along ("For <job>") like on worker question cards.
    REQUIRE(Bridge::askBelongsToChat("worker-a", "chat-a", "chat-a"));
    REQUIRE(Bridge::askBelongsToChat("chat-a", "", "chat-a"));
    REQUIRE(!Bridge::askBelongsToChat("worker-b", "chat-b", "chat-a"));
    REQUIRE(!Bridge::askBelongsToChat("", "", ""));
    struct Surfaced { QString id, kind, title, chat; QStringList options; };
    QList<Surfaced> surfaced;
    QObject::connect(&bridge, &Bridge::agentQuestion, &bridge,
        [&](const QString &id, const QString &, const QStringList &options, const QString &kind, const QString &title) {
            surfaced.append({id, kind, title, bridge.sessionId(), options});
        });
    const auto shown = [&](const QString &id, const QString &chat = {}) {
        return std::any_of(surfaced.cbegin(), surfaced.cend(), [&](const Surfaced &s) {
            return s.id == id && (chat.isEmpty() || s.chat == chat);
        });
    };
    const auto workerAsk = [&](const QString &id, const QString &worker, const QString &chat, bool transcript) {
        QJsonObject data{{"approval_id", id}, {"session_id", worker}, {"kind", "mcp"}, {"question", "Post it?"},
            {"options", QJsonArray{"Allow", "Deny"}}, {"chat_session_id", chat}, {"job_id", "job_1"},
            {"job_title", "Post the update"}, {"created_at", 1},
            {"card", QJsonObject{{"title", "Post the update"}, {"choices", QJsonArray{"once", "deny"}}}}};
        if (transcript)
            data.insert("chat_transcript", true);
        event("approval.requested", data);
    };
    bridge.openSession("chat-a");
    workerAsk("ask-chat-a", "worker-a", "chat-a", false);
    workerAsk("ask-chat-b", "worker-b", "chat-b", false);
    workerAsk("ask-in-transcript", "worker-a", "chat-a", true);
    // A card-less worker ask with its own options keeps them when it is shown later.
    event("approval.requested", {{"approval_id", "ask-plain-b"}, {"session_id", "worker-b"}, {"kind", "mcp"},
        {"question", "Use the shared drive?"}, {"options", QJsonArray{"Allow", "Deny", "Ask me later"}},
        {"chat_session_id", "chat-b"}, {"job_title", "Tidy files"}, {"created_at", 3}});
    REQUIRE(until([&] { return bridge.pendingApprovals().size() >= 4; }));
    const auto pendingAsk = [&](const QString &id) {
        for (const auto &v : bridge.pendingApprovals())
            if (v.toMap().value("id") == id)
                return v.toMap();
        return QVariantMap{};
    };
    REQUIRE(pendingAsk("ask-chat-a").value("chat_session_id") == "chat-a");
    REQUIRE(pendingAsk("ask-chat-a").value("job_title") == "Post the update");
    REQUIRE(until([&] { return shown("ask-chat-a", "chat-a"); }));
    REQUIRE(std::any_of(surfaced.cbegin(), surfaced.cend(), [](const Surfaced &s) {
        return s.id == "ask-chat-a" && s.kind == "approval" && s.title == "Post the update"; }));
    REQUIRE(!shown("ask-chat-b"));        // another bot's chat: not in this one
    REQUIRE(!shown("ask-in-transcript")); // the chat's transcript carries that card
    event("question.asked", {{"question_id", "q-worker"}, {"session_id", "chat-a"}, {"job_id", "job_1"},
        {"title", "Pick a colour"}, {"question", "Red or blue?"}, {"options", QJsonArray{"Red", "Blue"}},
        {"created_at", 2}});
    REQUIRE(until([&] { return shown("q-worker", "chat-a"); }));
    REQUIRE(std::any_of(surfaced.cbegin(), surfaced.cend(), [](const Surfaced &s) {
        return s.id == "q-worker" && s.title == "Pick a colour"; }));
    bridge.openSession("chat-b");
    bridge.surfaceQuestions(); // the panel calls this after every history load
    REQUIRE(until([&] { return shown("ask-chat-b", "chat-b"); }));
    REQUIRE(until([&] { return shown("ask-plain-b", "chat-b"); }));
    REQUIRE(std::any_of(surfaced.cbegin(), surfaced.cend(), [](const Surfaced &s) {
        return s.id == "ask-plain-b" && s.title == "Tidy files" &&
               s.options == QStringList{"Allow", "Deny", "Ask me later"}; }));
    REQUIRE(!shown("ask-chat-a", "chat-b"));
    std::printf("desktop_runtime_test: PASS (%d watches, %d releases, %d captures, %d live watches)\n", watches, removes, captures, liveWatches);
    return 0;
}
