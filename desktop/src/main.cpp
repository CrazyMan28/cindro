#include <QGuiApplication>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickWindow>
#include <QLocalServer>
#include <QLocalSocket>
#include <QCommandLineParser>
#include <QFont>
#include <QObject>
#include <QProcess>
#include <QSettings>
#include <QStandardPaths>
#include <QTimer>
#include <QUrl>
#include <QtQml>

#include "Bridge.h"
#include "FrameProvider.h"
#include "WindowController.h"

namespace {

constexpr auto kIpcName = "cindro-sidebar";

// Best-effort single-instance toggle: if an instance is already listening on the
// local socket, send it a "toggle" line and return true (caller should exit).
bool sendToggleToRunningInstance()
{
    QLocalSocket socket;
    socket.connectToServer(QString::fromLatin1(kIpcName));
    if (!socket.waitForConnected(300))
        return false;
    socket.write("toggle\n");
    socket.flush();
    socket.waitForBytesWritten(300);
    socket.disconnectFromServer();
    return true;
}

bool systemRequestsReducedMotion()
{
    const QString desktop = qEnvironmentVariable("XDG_CURRENT_DESKTOP").toLower();
    if (desktop.contains(QStringLiteral("kde"))) {
        const QString path = QStandardPaths::locate(QStandardPaths::GenericConfigLocation, QStringLiteral("kdeglobals"));
        if (!path.isEmpty()) {
            const QSettings settings(path, QSettings::IniFormat);
            return settings.value(QStringLiteral("KDE/AnimationDurationFactor"), 1.0).toDouble() <= 0;
        }
    }
    if (desktop.contains(QStringLiteral("gnome")) || desktop.contains(QStringLiteral("cinnamon"))) {
        const QString program = QStandardPaths::findExecutable(QStringLiteral("gsettings"));
        if (!program.isEmpty()) {
            QProcess process;
            process.start(program, {QStringLiteral("get"), QStringLiteral("org.gnome.desktop.interface"),
                                    QStringLiteral("enable-animations")});
            if (process.waitForFinished(150))
                return process.readAllStandardOutput().trimmed() == "false";
            process.kill();
            process.waitForFinished(50);
        }
    }
    return false;
}

} // namespace

int main(int argc, char **argv)
{
    QGuiApplication app(argc, argv);
    app.setApplicationName(QStringLiteral("cindro-sidebar"));
    app.setOrganizationName(QStringLiteral("cindro"));
    app.setOrganizationDomain(QStringLiteral("cindro.local"));

    QCommandLineParser parser;
    parser.setApplicationDescription(QStringLiteral("Cindro desktop app"));
    parser.addHelpOption();
    QCommandLineOption toggleOpt(QStringLiteral("toggle"),
                                 QStringLiteral("Toggle a running instance, else show."));
    parser.addOption(toggleOpt);
    // Design preview: seeds a sample transcript in QML (read via Qt.application.arguments).
    QCommandLineOption demoOpt(QStringLiteral("demo"),
                               QStringLiteral("Seed sample transcript content (design preview)."));
    parser.addOption(demoOpt);
    // Design QA: the demo chat has a running helper (a child session) instead of a job.
    QCommandLineOption demoHelperOpt(QStringLiteral("demo-helper"),
                                     QStringLiteral("Seed a running helper in the demo chat (design preview)."));
    parser.addOption(demoHelperOpt);
    // Take-over overlay preview: boot straight into the driving overlay with a
    // FAKE agent pointer looping, for screenshot / visual verification.
    QCommandLineOption drivingDemoOpt(QStringLiteral("driving-demo"),
                                      QStringLiteral("Show the take-over overlay with a fake agent pointer."));
    parser.addOption(drivingDemoOpt);
    // Design QA: open the Bots page's BigView (read via Qt.application.arguments).
    QCommandLineOption bigviewOpt(QStringLiteral("bigview"),
                                  QStringLiteral("Open the bot BigView (design preview)."));
    parser.addOption(bigviewOpt);
    // Design QA: open the bot's first CLI coding job full size (CodingBigView).
    QCommandLineOption codingBigOpt(QStringLiteral("coding-big"),
                                    QStringLiteral("Open a CLI coding job's big view (design preview)."));
    parser.addOption(codingBigOpt);
    // Design QA: open Settings on a given panel (read via Qt.application.arguments).
    QCommandLineOption settingsOpt(QStringLiteral("settings"),
                                   QStringLiteral("Open Settings on a panel (design preview)."),
                                   QStringLiteral("panel"));
    parser.addOption(settingsOpt);
    // Design QA: open the ⌘K palette with a query (read via Qt.application.arguments).
    QCommandLineOption paletteOpt(QStringLiteral("palette"),
                                  QStringLiteral("Open the command palette with a query (design preview)."),
                                  QStringLiteral("query"));
    parser.addOption(paletteOpt);
    // Design QA (8i/8j): open the Bots page's overlay panel, pick its tab, and
    // show Detailed mode without a server (read via Qt.application.arguments).
    QCommandLineOption botPanelOpt(QStringLiteral("bot-panel"),
                                   QStringLiteral("Open the bot panel overlay (design preview)."));
    parser.addOption(botPanelOpt);
    QCommandLineOption botTabOpt(QStringLiteral("bot-tab"),
                                 QStringLiteral("Open the bot panel on a tab (design preview)."), QStringLiteral("tab"));
    parser.addOption(botTabOpt);
    QCommandLineOption detailedOpt(QStringLiteral("detailed"),
                                   QStringLiteral("Start in Detailed mode (design preview)."));
    parser.addOption(detailedOpt);
    QCommandLineOption onbStageOpt(QStringLiteral("onb-stage"),
                                   QStringLiteral("Start the connect-setup demo at a stage."), QStringLiteral("stage"));
    parser.addOption(onbStageOpt);
    // Live smoke (E21.09): sync one bot's server workspace with a folder, print, exit.
    QCommandLineOption syncOnceOpt(QStringLiteral("sync-once"),
                                   QStringLiteral("Sync <bot>=<folder> once with the server, then exit."),
                                   QStringLiteral("bot=folder"));
    parser.addOption(syncOnceOpt);
    // Live smoke (E21.06): pair with a server as a client, save this computer's
    // lend answers (the installer's lend-defaults.ini), print, exit.
    QCommandLineOption pairOnceOpt(QStringLiteral("pair-once"),
                                   QStringLiteral("Pair <server>=<code>, save what bots may use here, then exit."),
                                   QStringLiteral("server=code"));
    parser.addOption(pairOnceOpt);
    // Live smokes: pages print one "uistate:" line when their data lands.
    QCommandLineOption logUiOpt(QStringLiteral("log-ui"),
                                QStringLiteral("Print uistate lines for live smokes."));
    parser.addOption(logUiOpt);
    // Start straight on the Voice Mode page (the plasmoid's "Voice Mode" button
    // launches `cindro-sidebar --voice`).
    QCommandLineOption voiceOpt(QStringLiteral("voice"),
                                QStringLiteral("Open the app on the Voice Mode page."));
    parser.addOption(voiceOpt);
    // CI/integration test: load the full UI (offscreen), verify it renders, then
    // exit 0. The QML load failing already exits non-zero (rootObjects empty); a
    // crash within the settle window also fails. Used by the `gui_selftest` ctest.
    QCommandLineOption selftestOpt(QStringLiteral("selftest"),
                                   QStringLiteral("Load the UI, verify it renders, then exit."));
    parser.addOption(selftestOpt);
    // --shot <path>: render the UI, grab the window to a PNG, then exit. Works under
    // QT_QPA_PLATFORM=offscreen (like --selftest) so it can capture the GUI even on a
    // locked/headless screen where wlr screencopy isn't available.
    QCommandLineOption shotOpt(QStringLiteral("shot"),
                               QStringLiteral("Render the UI, save a PNG to <path>, then exit."),
                               QStringLiteral("path"));
    parser.addOption(shotOpt);
    // --page <n>: start on a specific NavRail page index (for screenshots/testing).
    // `--page faces` opens the bot-face gallery (design QA; not in the NavRail).
    QCommandLineOption pageOpt(QStringLiteral("page"),
                               QStringLiteral("Start on page index <n> (or \"faces\" for the face gallery)."),
                               QStringLiteral("n"), QStringLiteral("-1"));
    parser.addOption(pageOpt);
    parser.addOption(QCommandLineOption(QStringLiteral("settings"),
        QStringLiteral("Open a Settings section."), QStringLiteral("section")));
    QCommandLineOption peekOpt(QStringLiteral("peek"),
                               QStringLiteral("Open the chat agent-peek panel (screenshots)."));
    parser.addOption(peekOpt);
    // Reduced motion: bot faces stop looping / doing tricks (Theme.reducedMotion).
    QCommandLineOption reducedMotionOpt(QStringLiteral("reduced-motion"),
                                        QStringLiteral("Honour reduced motion (also CINDRO_REDUCED_MOTION=1)."));
    parser.addOption(reducedMotionOpt);
    parser.process(app);

    // Black-first type: Geist is bundled in the QML module (desktop/fonts) and
    // registered by Theme.qml's FontLoaders; make it the default family too so text
    // that never names a family matches the rest of the UI.
    {
        QFont appFont = QGuiApplication::font();
        appFont.setFamilies({QStringLiteral("Geist"), QStringLiteral("Inter"), appFont.family()});
        QGuiApplication::setFont(appFont);
    }

    if (parser.isSet(toggleOpt)) {
        // If another instance is up, toggle it and quit. Otherwise fall through and show.
        if (sendToggleToRunningInstance())
            return 0;
    }

    // Become the singleton instance owner. Remove any stale socket first.
    auto *server = new QLocalServer(&app);
    if (!parser.isSet(selftestOpt)) {
        // A --selftest run must NOT hijack a running instance's singleton socket.
        QLocalServer::removeServer(QString::fromLatin1(kIpcName));
        server->listen(QString::fromLatin1(kIpcName));
    }

    QQmlApplicationEngine engine;

    // FrameProvider: serves the latest agent-desktop video frame to QML via the
    // "jarvisframe" image provider (COMPUTER page live preview). The engine takes
    // ownership of the provider, so the Bridge only borrows the pointer.
    auto *frameProvider = new FrameProvider();
    engine.addImageProvider(QStringLiteral("jarvisframe"), frameProvider);

    // Bridge (Contract A WS client) — context property + QML_ELEMENT registered.
    auto *bridge = new Bridge(&app);
    bridge->setFrameProvider(frameProvider);
    if (parser.isSet(pairOnceOpt)) {
        const QString spec = parser.value(pairOnceOpt);
        const QString url = spec.section(QLatin1Char('='), 0, -2), code = spec.section(QLatin1Char('='), -1);
        auto *saving = new bool(false);
        QObject::connect(bridge, &Bridge::pairingResult, bridge, [](bool ok, const QString &msg) {
            qInfo("pair-once: pairing %s %s", ok ? "ok" : "failed", qPrintable(msg));
            if (!ok)
                QCoreApplication::exit(3);
        });
        QObject::connect(bridge, &Bridge::connectedChanged, bridge, [bridge, saving] {
            if (bridge->isConnected() && bridge->remoteConfigured() && !*saving) {
                *saving = true;
                bridge->setThisLend(bridge->lendDefaults());
            }
        });
        QObject::connect(bridge, &Bridge::lendSaved, bridge, [](bool ok, const QString &err) {
            qInfo("pair-once: lend %s %s", ok ? "ok" : "failed", qPrintable(err));
            QCoreApplication::exit(ok ? 0 : 3);
        });
        QTimer::singleShot(0, bridge, [bridge, url, code] { bridge->pairWithServer(url, code); });
        QTimer::singleShot(45000, [] { qInfo("pair-once: timeout"); QCoreApplication::exit(4); });
    }
    if (parser.isSet(syncOnceOpt)) {
        const QString spec = parser.value(syncOnceOpt);
        const QString bot = spec.section(QLatin1Char('='), 0, 0), dir = spec.section(QLatin1Char('='), 1);
        QObject::connect(bridge, &Bridge::connectedChanged, bridge, [bridge, bot, dir] {
            if (!bridge->isConnected())
                return;
            bridge->syncFolderNow(bot, dir, [](bool ok, const QString &summary) {
                qInfo("folder-sync: %s %s", ok ? "ok" : "failed", qPrintable(summary));
                QCoreApplication::exit(ok ? 0 : 3);
            });
        });
        QTimer::singleShot(45000, [] { qInfo("folder-sync: timeout"); QCoreApplication::exit(4); });
    }
    engine.rootContext()->setContextProperty(QStringLiteral("bridge"), bridge);

    // --voice: AppShell reads this context property in Component.onCompleted to
    // boot onto the Voice Mode page.
    engine.rootContext()->setContextProperty(QStringLiteral("startOnVoice"),
                                              parser.isSet(voiceOpt));
    // --page <n>: AppShell reads this and jumps there on load (-1 = leave default).
    // A non-numeric value (e.g. "faces") is passed as startPageName instead.
    bool pageIsIndex = false;
    const int pageIndex = parser.value(pageOpt).toInt(&pageIsIndex);
    // --shot (design QA): pages render without the first-run wizard on top.
    engine.rootContext()->setContextProperty(QStringLiteral("shotMode"), parser.isSet(shotOpt));
    engine.rootContext()->setContextProperty(QStringLiteral("startPage"),
                                              pageIsIndex ? pageIndex : -1);
    engine.rootContext()->setContextProperty(QStringLiteral("startPageName"),
                                              pageIsIndex ? QString() : parser.value(pageOpt));
    // Reduced-motion default for Theme.reducedMotion (bot faces).
    engine.rootContext()->setContextProperty(
        QStringLiteral("reducedMotionDefault"),
        parser.isSet(reducedMotionOpt) || qEnvironmentVariableIntValue("CINDRO_REDUCED_MOTION") == 1 ||
        systemRequestsReducedMotion());
    engine.rootContext()->setContextProperty(QStringLiteral("startPeek"),
                                              parser.isSet(peekOpt));

    // WindowController is QML_SINGLETON; register the concrete instance so C++
    // and QML share one object that survives engine teardown order.
    auto *windowController = new WindowController(&app);
    qmlRegisterSingletonInstance("CindroSidebar", 1, 0, "WindowController", windowController);

    engine.loadFromModule(QStringLiteral("CindroSidebar"), QStringLiteral("Main"));
    if (engine.rootObjects().isEmpty())
        return -1;

    // --selftest: the UI loaded with a non-empty root tree. Let it settle (so
    // Component.onCompleted across all pages runs and any load-time error surfaces),
    // then exit 0. A crash in that window fails the test.
    if (parser.isSet(selftestOpt)) {
        QTimer::singleShot(2000, &app, []() {
            qInfo("cindro-sidebar selftest: UI rendered OK");
            QCoreApplication::exit(0);
        });
        return app.exec();
    }

    // --shot: float the panel, let it settle, grab the float window to a PNG, exit.
    if (parser.isSet(shotOpt)) {
        const QString shotPath = parser.value(shotOpt);
        // CINDRO_SHOT_DELAY_MS: live smokes give the real daemon time to answer.
        const int shotDelay = qEnvironmentVariableIsSet("CINDRO_SHOT_DELAY_MS")
                                  ? qEnvironmentVariableIntValue("CINDRO_SHOT_DELAY_MS") : 2600;
        QTimer::singleShot(shotDelay, &app, [&engine, windowController, shotPath]() {
            // Force the shared panel into the FLOAT window (otherwise it may be in
            // the dock window, which is unmapped offscreen → an empty grab).
            QMetaObject::invokeMethod(windowController, "undock");
            QQuickWindow *win = nullptr;
            for (QObject *o : engine.rootObjects()) {
                if (auto *w = qobject_cast<QQuickWindow *>(o)) {
                    if (o->objectName() == QStringLiteral("floatWin")) { win = w; break; }
                    if (!win) win = w;
                }
            }
            if (win) {
                // Render at a desktop width so screenshots represent the docked/wide
                // app (the float window is a narrow sidebar).
                win->resize(1280, 800); // the prototype laptop app size (M4)
                win->setVisible(true);
            }
            QTimer::singleShot(900, qApp, [win, shotPath]() {
                if (win) {
                    const QImage img = win->grabWindow();
                    if (!img.isNull() && img.save(shotPath))
                        qInfo("cindro-sidebar shot saved: %s (%dx%d)",
                              qPrintable(shotPath), img.width(), img.height());
                    else
                        qWarning("cindro-sidebar shot: grab/save failed");
                } else {
                    qWarning("cindro-sidebar shot: no window found");
                }
                QCoreApplication::exit(0);
            });
        });
        // Connect like a normal launch so the shot shows the LIVE app (a daemon
        // reachable via ~/.config/jarvis); without one it shows the offline state.
        QTimer::singleShot(0, bridge, &Bridge::connectToDaemon);
        return app.exec();
    }

    // IPC toggle: hide the active surface if it's visible; otherwise re-show the
    // current mode via the controller (which knows float vs dock).
    QObject::connect(server, &QLocalServer::newConnection, &app,
                     [server, windowController, bridge]() {
        QLocalSocket *conn = server->nextPendingConnection();
        if (!conn)
            return;
        QObject::connect(conn, &QLocalSocket::readyRead, conn, [conn, windowController, bridge]() {
            const QByteArray cmd = conn->readAll().trimmed();
            if (cmd == "toggle") {
                if (windowController->mode() == QStringLiteral("hidden")) {
                    windowController->dock();
                    bridge->requestNewChat();   // opening Cindro -> fresh chat
                } else if (windowController->docked()) {
                    windowController->hideDock();
                } else {
                    windowController->undock(); // re-show floating
                    bridge->requestNewChat();   // opening Cindro -> fresh chat
                }
            }
            conn->disconnectFromServer();
        });
        QObject::connect(conn, &QLocalSocket::disconnected, conn, &QLocalSocket::deleteLater);
    });

    // Kick off the control connection once the event loop is running.
    QTimer::singleShot(0, bridge, &Bridge::connectToDaemon);

    // --driving-demo: arm the take-over overlay with a fake agent pointer so the
    // overlay can be rendered/verified without a live take-over. Deferred until
    // after the QML tree is up so Main.qml's onDrivingChanged maps the overlay.
    if (parser.isSet(drivingDemoOpt))
        QTimer::singleShot(0, bridge, &Bridge::startDrivingDemo);

    return app.exec();
}
