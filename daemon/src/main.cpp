// jarvisd — the headless Jarvis daemon.
//
// Responsibilities (Workflow #1):
//   - ensure ~/.config/jarvis exists,
//   - load config.toml (or defaults),
//   - ensure a 0600 control_token (32 random bytes hex via libsodium),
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
#include "jarvis/Redactor.h"
#include "jarvis/SdNotify.h"

#include <sodium.h>

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QLoggingCategory>

#include <cstdio>

namespace {

// Read an existing control token, or generate + persist a fresh one (0600).
// Returns the token, or an empty string on unrecoverable I/O error.
QString ensureControlToken()
{
    const QString path = jarvis::Config::controlTokenPath();
    const QFileInfo fi(path);

    // Make sure ~/.config/jarvis exists.
    QDir dir = fi.absoluteDir();
    if (!dir.exists())
        dir.mkpath(QStringLiteral("."));

    // Reuse an existing non-empty token.
    if (QFile::exists(path)) {
        QFile f(path);
        if (f.open(QIODevice::ReadOnly)) {
            const QByteArray existing = f.readAll().trimmed();
            f.close();
            if (!existing.isEmpty())
                return QString::fromLatin1(existing);
        }
    }

    // Generate 32 random bytes, hex-encode.
    unsigned char buf[32];
    randombytes_buf(buf, sizeof(buf));
    const QByteArray token = QByteArray(reinterpret_cast<const char *>(buf), sizeof(buf)).toHex();

    QFile f(path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        std::fprintf(stderr, "jarvisd: cannot write control token to %s\n", qPrintable(path));
        return QString();
    }
    f.write(token);
    f.close();
    // Restrict to owner read/write (0600).
    QFile::setPermissions(path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);

    return QString::fromLatin1(token);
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
    QCoreApplication app(argc, argv);
    QCoreApplication::setApplicationName(QStringLiteral("jarvisd"));
    QCoreApplication::setOrganizationName(QStringLiteral("jarvis"));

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

    const QString token = ensureControlToken();
    if (token.isEmpty()) {
        std::fprintf(stderr, "jarvisd: failed to obtain control token\n");
        return 1;
    }

    // E07.01: the control token must never reach the audit log verbatim.
    jarvis::Redactor::registerSecret(token);

    auto *server = new jarvis::ControlServer(config, token, &app);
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

    return app.exec();
}
