// Windows entry point for the shared Qt Quick desktop interface.

#include <QCryptographicHash>
#include <QDeadlineTimer>
#include <QFont>
#include <QGuiApplication>
#include <QIcon>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickWindow>
#include <QLocalServer>
#include <QLocalSocket>
#include <QCommandLineParser>
#include <QSettings>
#include <QStandardPaths>
#include <QThread>
#include <QObject>
#include <QTimer>
#include <QUrl>
#include <QtQml>
#include <memory>
#include <shobjidl.h>

#include "Bridge.h"
#include "FrameProvider.h"
#include "WindowController.h"

namespace {

constexpr wchar_t kAppUserModelId[] = L"Cindro.Desktop";

QString instanceName()
{
    DWORD session = 0;
    ::ProcessIdToSessionId(::GetCurrentProcessId(), &session);
    const QByteArray profile = QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation).toUtf8();
    const QByteArray fingerprint = QCryptographicHash::hash(profile, QCryptographicHash::Sha256).toHex();
    return QStringLiteral("cindro-sidebar-%1-%2").arg(session).arg(QString::fromLatin1(fingerprint));
}

bool forwardLaunch(const QString &endpoint, const QByteArray &command)
{
    // A simultaneous launch may find the first instance before its pipe is ready.
    QDeadlineTimer deadline(5000);
    do {
        QLocalSocket socket;
        socket.connectToServer(endpoint);
        if (socket.waitForConnected(100)) {
            ULONG serverPid = 0;
            if (::GetNamedPipeServerProcessId(reinterpret_cast<HANDLE>(socket.socketDescriptor()), &serverPid))
                ::AllowSetForegroundWindow(serverPid);

            socket.write(command + '\n');
            socket.flush();
            if (!socket.canReadLine())
                socket.waitForReadyRead(5000);
            return socket.readLine() == "ok\n";
        }
        QThread::msleep(30);
    } while (!deadline.hasExpired());
    return false;
}

} // namespace

int main(int argc, char **argv)
{
    ::SetCurrentProcessExplicitAppUserModelID(kAppUserModelId);
    QGuiApplication app(argc, argv);
    app.setApplicationName(QStringLiteral("cindro-sidebar"));
    app.setApplicationDisplayName(QStringLiteral("Cindro"));
    app.setOrganizationName(QStringLiteral("cindro"));
    app.setOrganizationDomain(QStringLiteral("cindro.local"));
    app.setWindowIcon(QIcon(QStringLiteral(":/jarvis.ico")));

    QCommandLineParser parser;
    parser.setApplicationDescription(QStringLiteral("Cindro desktop app"));
    parser.addHelpOption();
    QCommandLineOption toggleOpt(QStringLiteral("toggle"),
                                 QStringLiteral("Show or hide a running instance, else show."));
    parser.addOption(toggleOpt);
    QCommandLineOption presentIfRunningOpt(QStringLiteral("present-if-running"),
        QStringLiteral("Bring an existing Cindro window forward. Exit with 1 if Cindro is closed."));
    parser.addOption(presentIfRunningOpt);
    // Design preview: seeds a sample transcript in QML (read via Qt.application.arguments).
    QCommandLineOption demoOpt(QStringLiteral("demo"),
                               QStringLiteral("Seed sample transcript content (design preview)."));
    parser.addOption(demoOpt);
    parser.addOption(QCommandLineOption(QStringLiteral("log-ui"), QStringLiteral("Log UI milestones for diagnostics.")));
    // Take-over overlay preview: boot straight into the driving overlay with a
    // FAKE agent pointer looping, for screenshot / visual verification.
    QCommandLineOption drivingDemoOpt(QStringLiteral("driving-demo"),
                                      QStringLiteral("Show the take-over overlay with a fake agent pointer."));
    parser.addOption(drivingDemoOpt);
    // Start straight on the Voice Mode page (the plasmoid's "Voice Mode" button
    // launches `cindro-sidebar --voice`).
    QCommandLineOption voiceOpt(QStringLiteral("voice"),
                                QStringLiteral("Open the app on the Voice Mode page."));
    parser.addOption(voiceOpt);
    // E22.06: the global hotkey (saved; default Win+Space, e.g. "Ctrl+Alt+Space").
    QCommandLineOption hotkeyOpt(QStringLiteral("hotkey"),
                                 QStringLiteral("Set the global hotkey that opens Voice Mode (saved)."),
                                 QStringLiteral("combo"));
    parser.addOption(hotkeyOpt);
    // CI/integration test: load the full UI (offscreen), verify it renders, then
    // exit 0. The QML load failing already exits non-zero (rootObjects empty); a
    // crash within the settle window also fails. Used by the `gui_selftest` ctest.
    QCommandLineOption selftestOpt(QStringLiteral("selftest"),
                                   QStringLiteral("Load the UI, verify it renders, then exit."));
    parser.addOption(selftestOpt);
    QCommandLineOption syncOnceOpt(QStringLiteral("sync-once"),
        QStringLiteral("Sync one bot folder, print the result, then exit."), QStringLiteral("bot=directory"));
    parser.addOption(syncOnceOpt);
    // --shot <path>: render the UI, grab the window to a PNG, then exit. Works under
    // QT_QPA_PLATFORM=offscreen (like --selftest) so it can capture the GUI even on a
    // locked/headless screen where wlr screencopy isn't available.
    QCommandLineOption shotOpt(QStringLiteral("shot"),
                               QStringLiteral("Render the UI, save a PNG to <path>, then exit."),
                               QStringLiteral("path"));
    parser.addOption(shotOpt);
    // --page <n>: start on a specific NavRail page index (for screenshots/testing).
    QCommandLineOption pageOpt(QStringLiteral("page"),
                               QStringLiteral("Start on page index <n>."),
                               QStringLiteral("n"), QStringLiteral("-1"));
    parser.addOption(pageOpt);
    parser.addOption(QCommandLineOption(QStringLiteral("settings"),
        QStringLiteral("Open a Settings section."), QStringLiteral("section")));
    QCommandLineOption peekOpt(QStringLiteral("peek"),
                               QStringLiteral("Open the chat agent-peek panel (screenshots)."));
    parser.addOption(peekOpt);
    parser.process(app);

    const bool diagnostics = parser.isSet(selftestOpt) || parser.isSet(shotOpt) || parser.isSet(syncOnceOpt);
    const QString endpoint = instanceName();
    const QString mutexName = QStringLiteral("Local\\") + endpoint;
    using MutexHandle = std::unique_ptr<void, decltype(&::CloseHandle)>;
    MutexHandle instance(nullptr, &::CloseHandle);
    QLocalServer server;
    if (parser.isSet(presentIfRunningOpt)) {
        instance.reset(::OpenMutexW(SYNCHRONIZE, FALSE, reinterpret_cast<LPCWSTR>(mutexName.utf16())));
        if (!instance)
            return ::GetLastError() == ERROR_FILE_NOT_FOUND ? 1 : 2;
        return forwardLaunch(endpoint, "present") ? 0 : 2;
    }
    if (!diagnostics) {
        HANDLE mutex = ::CreateMutexW(nullptr, FALSE, reinterpret_cast<LPCWSTR>(mutexName.utf16()));
        const DWORD mutexStatus = ::GetLastError();
        instance.reset(mutex);
        if (!instance) {
            qWarning("Cindro could not open the desktop instance lock (%lu)", mutexStatus);
            return 2;
        }
        if (mutexStatus == ERROR_ALREADY_EXISTS) {
            QByteArray command = "present";
            if (parser.isSet(voiceOpt))
                command = "voice";
            else if (parser.isSet(toggleOpt))
                command = "toggle";
            else if (parser.isSet(hotkeyOpt))
                command = "hotkey " + parser.value(hotkeyOpt).toUtf8();
            return forwardLaunch(endpoint, command) ? 0 : 2;
        }
        server.setSocketOptions(QLocalServer::UserAccessOption);
        if (!server.listen(endpoint)) {
            qWarning("Cindro could not listen for desktop launches: %s", qPrintable(server.errorString()));
            return 2;
        }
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
    if (parser.isSet(syncOnceOpt)) {
        const QString spec = parser.value(syncOnceOpt);
        const QString bot = spec.section(QLatin1Char('='), 0, 0), dir = spec.section(QLatin1Char('='), 1);
        QObject::connect(bridge, &Bridge::connectedChanged, bridge, [bridge, bot, dir] {
            if (!bridge->isConnected()) return;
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
    bool pageIsIndex = false;
    const int pageIndex = parser.value(pageOpt).toInt(&pageIsIndex);
    engine.rootContext()->setContextProperty(QStringLiteral("shotMode"), parser.isSet(shotOpt));
    engine.rootContext()->setContextProperty(QStringLiteral("startPage"),
                                              pageIsIndex ? pageIndex : -1);
    engine.rootContext()->setContextProperty(QStringLiteral("startPageName"),
                                              pageIsIndex ? QString() : parser.value(pageOpt));
    engine.rootContext()->setContextProperty(QStringLiteral("startPeek"),
                                              parser.isSet(peekOpt));

    // Same look as the Linux app: Geist (bundled with the shared QML, loaded by
    // Theme.qml) is the default family for text that names none, and reduced motion
    // for the bot faces follows CINDRO_REDUCED_MOTION=1 (Theme.reducedMotion).
    {
        QFont appFont = QGuiApplication::font();
        appFont.setFamilies({QStringLiteral("Geist"), appFont.family()});
        QGuiApplication::setFont(appFont);
    }
    BOOL animationsEnabled = TRUE;
    ::SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &animationsEnabled, 0);
    engine.rootContext()->setContextProperty(QStringLiteral("reducedMotionDefault"),
        !animationsEnabled || qEnvironmentVariableIntValue("CINDRO_REDUCED_MOTION") == 1);

    // WindowController is QML_SINGLETON; register the concrete instance so C++
    // and QML share one object that survives engine teardown order.
    if (!diagnostics && parser.isSet(hotkeyOpt)) {
        unsigned mods = 0, vk = 0;
        if (WindowController::parseHotkey(parser.value(hotkeyOpt), &mods, &vk))
            QSettings().setValue(QStringLiteral("hotkey"), parser.value(hotkeyOpt));
    }
    auto *windowController = new WindowController(&app, !diagnostics);
    bridge->setReminderPresenter([windowController](const QString &title, const QString &body) {
        return windowController->showNotification(title, body);
    });
    qmlRegisterSingletonInstance("CindroSidebar", 1, 0, "WindowController", windowController);

    engine.loadFromModule(QStringLiteral("CindroSidebar"), QStringLiteral("Main"));
    if (engine.rootObjects().isEmpty()) {
        // Windows: a silent exit looks like "nothing happened". Surface it.
        // (windows.h / MessageBoxW come from the force-included posix_compat.h.)
        if (!parser.isSet(selftestOpt) && !parser.isSet(shotOpt)) {
            ::MessageBoxW(nullptr,
                L"Cindro UI failed to load (QML).\n\nThis usually means a missing Qt "
                L"plugin/DLL next to cindro-sidebar.exe. Please report it.",
                L"Cindro", MB_OK | MB_ICONERROR);
        }
        return -1;
    }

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
                win->resize(1180, 760);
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
        QTimer::singleShot(0, bridge, &Bridge::connectToDaemon);
        return app.exec();
    }

    QObject::connect(&server, &QLocalServer::newConnection, &app,
                     [&server, windowController]() {
        QLocalSocket *conn = server.nextPendingConnection();
        if (!conn)
            return;
        constexpr int kMaxCommandBytes = 128;
        conn->setReadBufferSize(kMaxCommandBytes + 1);
        auto *idle = new QTimer(conn);
        idle->setSingleShot(true);
        QObject::connect(idle, &QTimer::timeout, conn, [conn]() {
            conn->abort();
            conn->deleteLater();
        });
        idle->start(3000);
        QObject::connect(conn, &QLocalSocket::disconnected, conn, &QLocalSocket::deleteLater);
        const auto processCommand = [conn, idle, windowController]() {
            if (conn->bytesAvailable() > kMaxCommandBytes) {
                conn->abort();
                return;
            }
            if (!conn->canReadLine() || conn->property("launchAcknowledged").toBool())
                return;

            conn->setProperty("launchAcknowledged", true);
            const QByteArray command = conn->readLine().trimmed();
            bool ok = true;
            if (command == "present")
                windowController->present();
            else if (command == "voice") {
                windowController->present();
                windowController->openVoice();
            } else if (command == "toggle")
                windowController->toggleVisibility();
            else if (command.startsWith("hotkey "))
                ok = windowController->setHotkey(QString::fromUtf8(command.mid(7)));
            else
                ok = false;

            conn->write(ok ? "ok\n" : "invalid\n");
            // Let the client close after it reads the acknowledgement: disconnecting
            // a Windows named pipe here can discard a response it has yet to read.
            idle->start();
        };
        QObject::connect(conn, &QLocalSocket::readyRead, conn, processCommand);
        processCommand();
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
