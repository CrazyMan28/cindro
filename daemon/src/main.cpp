// jarvisd — the headless Jarvis daemon.
//
// Responsibilities (Workflow #1):
//   - ensure ~/.config/jarvis exists,
//   - load config.toml (or defaults),
//   - ensure the admin + engine control tokens (E44.01, ControlTokens),
//   - serve the Contract A control WebSocket on 127.0.0.1:<control_port>,
//   - tell systemd READY=1 and ping WATCHDOG=1 from the event loop (E07.02).
//
// Offline audit tools (E07.01), no servers started:
//   jarvisd --audit-verify [--db PATH] [--anchor-id N --anchor-hash H]
//   jarvisd --audit-export OUT.jsonl [--db PATH]

#include "ControlServer.h"
#include "DeviceServer.h"

#include "jarvis/AuditLog.h"
#include "jarvis/Config.h"
#include "jarvis/ControlTokens.h"
#include "jarvis/Redactor.h"
#include "jarvis/SdNotify.h"

#include <sodium.h>

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QLoggingCategory>
#include <QRegularExpression>

#include <cstdio>
#ifdef Q_OS_LINUX
#include <QSocketNotifier>
#include <csignal>
#include <fcntl.h>
#include <cerrno>
#include <unistd.h>
#endif

namespace {

#ifdef Q_OS_LINUX
volatile sig_atomic_t shutdownWriteFd = -1;
void requestShutdown(int number)
{
    const int savedErrno = errno;
    const unsigned char value = static_cast<unsigned char>(number);
    if (shutdownWriteFd >= 0) { const auto ignored = ::write(shutdownWriteFd, &value, 1); (void)ignored; }
    errno = savedErrno;
}

void removeBundledLibraryPath()
{
    const QDir appDir(QCoreApplication::applicationDirPath() + QStringLiteral("/../.."));
    if (!QFileInfo::exists(appDir.filePath(QStringLiteral("AppRun"))))
        return;

    // AppRun and the Cindro Core unit set LD_LIBRARY_PATH for packaged Qt.
    // glibc saves that search path at exec, including for later dlopen calls.
    // Drop the bundle from the environment that new processes inherit so host
    // tools such as npm's Codex launcher load their own OpenSSL and other libs.
    const QString bundlePath = QDir(appDir.filePath(QStringLiteral("usr/lib"))).canonicalPath();
    if (bundlePath.isEmpty())
        return;
    QStringList paths = qEnvironmentVariable("LD_LIBRARY_PATH")
                            .split(QRegularExpression(QStringLiteral("[:;]")));
    const auto removed = paths.removeIf([&bundlePath](const QString &path) {
        return !path.isEmpty() && QDir(path).canonicalPath() == bundlePath;
    });
    if (!removed)
        return;
    if (paths.isEmpty())
        qunsetenv("LD_LIBRARY_PATH");
    else
        qputenv("LD_LIBRARY_PATH", QFile::encodeName(paths.join(QLatin1Char(':'))));
}
#endif

// E44.01: two control credentials (see core ControlTokens.h): the ADMIN token
// (<configDir>/admin/admin_token, dir 0700) for the desktop and other human
// clients, and the restricted ENGINE token at the legacy control_token path
// for the computer-use engine / anything a model can reach. The first start
// after the split ROTATES the old single token (it may have been read by a
// model shell). Recovery: the desktop app reads the new admin token by itself;
// the Chrome extension re-pairs (Settings -> Extension -> pair code); scripts
// read admin/admin_token (or JARVIS_CONTROL_TOKEN) for admin calls.
bool ensureControlTokens(jarvis::ControlTokens *out)
{
    QString err;
    if (!jarvis::ControlTokens::ensure(out, &err)) {
        std::fprintf(stderr, "jarvisd: control tokens: %s\n", qPrintable(err));
        return false;
    }
    if (out->rotatedLegacy)
        std::fprintf(stderr,
                     "jarvisd: E44 token split: the old single control_token was rotated. "
                     "Admin clients now use %s; control_token is the restricted engine "
                     "token.\n",
                     qPrintable(jarvis::ControlTokens::adminTokenPath()));
    return true;
}

QString argValue(const QStringList &args, const QString &flag)
{
    const int i = args.indexOf(flag);
    return (i >= 0 && i + 1 < args.size()) ? args.at(i + 1) : QString();
}

// --audit-verify / --audit-export: print a JSON verdict, exit 0 when the chain
// verifies, 1 when it does not, 2 on usage/open errors.
int runAuditCli(const QStringList &args)
{
    jarvis::AuditLog log;
    if (!log.open(argValue(args, QStringLiteral("--db")), QStringLiteral("jarvisd-audit-cli"))) {
        std::fprintf(stderr, "jarvisd: cannot open audit log: %s\n", qPrintable(log.lastError()));
        return 2;
    }
    jarvis::AuditVerifyResult v;
    if (args.contains(QStringLiteral("--audit-export"))) {
        const QString out = argValue(args, QStringLiteral("--audit-export"));
        if (out.isEmpty() || out.startsWith(QStringLiteral("--"))) {
            std::fprintf(stderr, "usage: jarvisd --audit-export OUT.jsonl [--db PATH]\n");
            return 2;
        }
        v = log.exportJsonlFile(out);
    } else {
        v = log.verify(argValue(args, QStringLiteral("--anchor-id")).toLongLong(),
                       argValue(args, QStringLiteral("--anchor-hash")));
    }
    std::printf("%s\n", QJsonDocument(v.toJson()).toJson(QJsonDocument::Compact).constData());
    return v.ok ? 0 : 1;
}

} // namespace

int main(int argc, char **argv)
{
#ifdef Q_OS_LINUX
    // A self-pipe turns async POSIX signals into an event-loop operation.
    // Signal masks remain normal in spawned provider/application processes.
    int shutdownPipe[2] = {-1, -1};
    if (::pipe2(shutdownPipe, O_CLOEXEC | O_NONBLOCK) == 0) {
        shutdownWriteFd = shutdownPipe[1];
        struct sigaction action{};
        action.sa_handler = requestShutdown;
        sigemptyset(&action.sa_mask);
        action.sa_flags = SA_RESTART;
        ::sigaction(SIGTERM, &action, nullptr);
        ::sigaction(SIGINT, &action, nullptr);
    }
#endif
    QCoreApplication app(argc, argv);
    QCoreApplication::setApplicationName(QStringLiteral("jarvisd"));
    QCoreApplication::setOrganizationName(QStringLiteral("jarvis"));

#ifdef Q_OS_LINUX
    removeBundledLibraryPath();
#endif

    const QStringList args = app.arguments();
    if (args.contains(QStringLiteral("--audit-verify")) ||
        args.contains(QStringLiteral("--audit-export")))
        return runAuditCli(args);

    if (sodium_init() < 0) {
        std::fprintf(stderr, "jarvisd: libsodium init failed\n");
        return 1;
    }

    // Ensure config dir + load config.
    QDir().mkpath(jarvis::Config::configDir());
    const jarvis::Config config = jarvis::Config::load();

    jarvis::ControlTokens tokens;
    if (!ensureControlTokens(&tokens)) {
        std::fprintf(stderr, "jarvisd: failed to obtain control tokens\n");
        return 1;
    }

    // E07.01: neither control token may ever reach the audit log verbatim.
    jarvis::Redactor::registerSecret(tokens.admin);
    jarvis::Redactor::registerSecret(tokens.engine);

    auto *server = new jarvis::ControlServer(config, tokens.admin, &app);
    server->setEngineToken(tokens.engine);
    if (!server->start()) {
        std::fprintf(stderr, "jarvisd: %s\n", qPrintable(server->lastError()));
        return 1;
    }

    std::fprintf(stderr,
                 "jarvisd: control WS listening on ws://127.0.0.1:%d/control/ws\n",
                 config.controlPort);

    // Contract C: the device channel (phone). Reuses the ControlServer's shared
    // session/store/registry machinery. A bind failure here is non-fatal — the
    // control WS (desktop) keeps working — but is logged.
    auto *deviceServer = new jarvis::DeviceServer(config, server, &app);
    if (!deviceServer->start()) {
        std::fprintf(stderr, "jarvisd: device WS not started: %s\n",
                     qPrintable(deviceServer->lastError()));
    } else {
        std::fprintf(stderr,
                     "jarvisd: device WS listening on ws://%s:%d/device/ws\n",
                     qPrintable(jarvis::ControlServer::tailnetHost()),
                     config.devicePort);
    }

    // E07.02: Type=notify readiness + WatchdogSec pings. The timer lives on
    // this (main) thread, so a wedged event loop stops the pings and systemd
    // restarts the daemon. No-op when not started by systemd.
    auto *notifier = new jarvis::SdNotifier(&app);
    notifier->ready(QStringLiteral("control WS on 127.0.0.1:%1").arg(config.controlPort));
    if (notifier->intervalMs() > 0)
        std::fprintf(stderr, "jarvisd: systemd watchdog ping every %lld ms\n",
                     static_cast<long long>(notifier->intervalMs()));
    QObject::connect(&app, &QCoreApplication::aboutToQuit, notifier,
                     [notifier] { notifier->stopping(); });

#ifdef Q_OS_LINUX
    if (shutdownPipe[0] >= 0) {
        const int signalFd = shutdownPipe[0];
        auto *terminationNotifier = new QSocketNotifier(signalFd, QSocketNotifier::Read, &app);
        QObject::connect(terminationNotifier, &QSocketNotifier::activated, server, [&, server, notifier, signalFd, terminationNotifier] {
            unsigned char event;
            if (::read(signalFd, &event, sizeof(event)) != sizeof(event)) return;
            terminationNotifier->setEnabled(false);
            notifier->stopping();
            server->beginShutdown([&app] { app.quit(); });
        });
        QObject::connect(&app, &QCoreApplication::aboutToQuit, &app, [signalFd, writeFd = shutdownPipe[1]] {
            shutdownWriteFd = -1;
            ::close(signalFd);
            ::close(writeFd);
        });
    }
#endif

    return app.exec();
}
