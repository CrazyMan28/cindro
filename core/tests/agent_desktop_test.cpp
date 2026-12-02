#include "jarvis/AgentDesktop.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QTcpServer>
#include <QTemporaryDir>
#include <QEventLoop>
#include <QTimer>
#include <QElapsedTimer>

#include <cstdio>

using namespace jarvis;

namespace {
int failures = 0;

void check(bool success, const char *message)
{
    if (!success) {
        std::fprintf(stderr, "FAIL: %s\n", message);
        ++failures;
    }
}

bool write(const QString &path, const QByteArray &contents, bool executable = false)
{
    QFile file(path);
    if (!file.open(QIODevice::WriteOnly) || file.write(contents) != contents.size())
        return false;
    return !executable || file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner |
                                               QFileDevice::ExeOwner);
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir tmp(QStringLiteral("/tmp/cindro-desk-XXXXXX"));
    if (!tmp.isValid())
        return 1;
    qputenv("XDG_RUNTIME_DIR", tmp.path().toLocal8Bit());
    qputenv("JARVIS_DATA_DIR", tmp.filePath("data").toLocal8Bit());
    qputenv("PATH", tmp.path().toLocal8Bit() + ':' + qgetenv("PATH"));
    QTcpServer port;
    if (!port.listen(QHostAddress::LocalHost))
        return 1;
    AgentDesktop::Options options;
    options.basePort = port.serverPort();
    port.close();
    options.swayProgram = tmp.filePath("sway-fixture");
    options.engineBinary = tmp.filePath("engine-fixture");
    options.engineDir = tmp.path();
    options.startupTimeoutMs = 3000;

    if (!write(options.swayProgram, R"PY(#!/usr/bin/env python3
import os
import socket
import signal
from pathlib import Path

root = Path(os.environ["XDG_RUNTIME_DIR"])
sockets = []
for name in ("wayland-1", f"sway-ipc.{os.getuid()}.{os.getpid()}.sock"):
    listener = socket.socket(socket.AF_UNIX)
    listener.bind(str(root / name))
    listener.listen()
    sockets.append(listener)
signal.pause()
)PY", true) || !write(tmp.filePath("swaymsg"),
                       "#!/bin/sh\nprintf '%s\\n' '[{\"name\":\"HEADLESS-1\"}]'\n", true) ||
        !write(options.engineBinary, R"PY(#!/usr/bin/env python3
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

profile = os.environ.get("JARVIS_DESKTOP_PROFILE_DIR")
if profile:
    Path(profile, os.environ["JARVIS_AGENT_SESSION"]).touch()

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/ready" and self.headers.get("Authorization") != ("Bearer " + os.environ["COMPUTER_USE_BEARER"]):
            self.send_error(401)
            return
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps({"ready": True, "session_id": os.environ["JARVIS_AGENT_SESSION"]}).encode())

HTTPServer(("127.0.0.1", int(os.environ["COMPUTER_USE_PORT"])), Handler).serve_forever()
)PY", true))
        return 1;

    AgentDesktop manager(options);
    QString error;
    {
        QEventLoop wait;
        QTimer heartbeat;
        heartbeat.setInterval(10);
        int ticks = 0, completed = 0;
        qint64 engine = 0;
        QObject::connect(&heartbeat, &QTimer::timeout, &wait, [&] { ++ticks; });
        heartbeat.start();
        const auto done = [&](AgentDesktopInfo info, QString failure) {
            check(info.up && failure.isEmpty(), "asynchronous subscribers both receive readiness");
            check(!engine || engine == info.enginePid, "concurrent subscribers share one engine startup");
            engine = info.enginePid;
            if (++completed == 2) wait.quit();
        };
        manager.ensureForBotAsync("async-shared", "bot-async", "personal", done);
        manager.ensureForBotAsync("async-shared", "bot-async", "personal", done);
        QTimer::singleShot(5000, &wait, &QEventLoop::quit);
        wait.exec();
        check(completed == 2 && ticks > 0, "startup leaves the main event loop responsive");
        manager.releaseSession("async-shared");
    }
    {
        QEventLoop wait;
        bool canceled = false;
        manager.ensureForBotAsync("async-cancel", "bot-cancel", "personal",
            [&](AgentDesktopInfo info, QString failure) {
                canceled = !info.up && failure.contains(QStringLiteral("cancel"));
                wait.quit();
            });
        QTimer::singleShot(0, &manager, [&] {
            check(manager.stopOwner("async-cancel"), "stopOwner cancels startup before its compositor exists");
        });
        QTimer::singleShot(5000, &wait, &QEventLoop::quit);
        wait.exec();
        check(canceled && !manager.has("async-cancel"), "cancellation interrupts pending startup");
        manager.releaseSession("async-cancel");
    }
    {
        QEventLoop wait;
        int completed = 0;
        bool followerCanceled = false;
        manager.ensureForBotAsync("async-owner-leader", "bot-follow", "personal",
            [&](AgentDesktopInfo info, QString failure) {
                check(info.up && failure.isEmpty(), "owner leader completes while follower is canceled");
                if (++completed == 2) wait.quit();
            });
        manager.ensureForBotAsync("async-owner-follower", "bot-follow", "personal",
            [&](AgentDesktopInfo info, QString failure) {
                followerCanceled = !info.up && failure.contains(QStringLiteral("cancel"));
                if (++completed == 2) wait.quit();
            });
        manager.releaseSession("async-owner-follower");
        QTimer::singleShot(5000, &wait, &QEventLoop::quit);
        wait.exec();
        check(completed == 2 && followerCanceled && !manager.has("async-owner-follower"),
              "canceled same-owner follower cannot create an engine after leader readiness");
        manager.releaseSession("async-owner-leader");
    }
    {
        QEventLoop wait;
        int canceled = 0;
        const auto done = [&](AgentDesktopInfo info, QString failure) {
            check(!info.up && failure.contains(QStringLiteral("cancel")), "owner stop cancels every pending engine");
            if (++canceled == 2) wait.quit();
        };
        manager.ensureForBotAsync("owner-stop-leader", "bot-stop", "personal", done);
        manager.ensureForBotAsync("owner-stop-follower", "bot-stop", "personal", done);
        QTimer::singleShot(0, &manager, [&] { manager.stopOwner("owner-stop-leader"); });
        QTimer::singleShot(5000, &wait, &QEventLoop::quit);
        wait.exec();
        check(canceled == 2 && manager.info("owner-stop-follower").state != QStringLiteral("starting"),
              "canceled owner follower cannot retain a stale starting status");
        manager.releaseSession("owner-stop-leader");
        manager.releaseSession("owner-stop-follower");
    }
    const auto first = manager.ensureForBot("session-first", "bot-a", "personal", &error);
    check(first.up, "first session provisions a desktop");
    const auto second = manager.ensureForBot("session-second", "bot-a", "personal", &error);
    check(second.up && second.swaysock == first.swaysock,
          "another session of the same bot reuses the compositor");
    check(second.port != first.port && second.bearer != first.bearer,
          "each engine retains its own session identity and bearer");
    const auto other = manager.ensureForBot("session-other", "bot-b", "personal", &error);
    check(other.up && other.swaysock != first.swaysock,
          "another bot gets an isolated compositor");
    const auto separate = manager.ensureForBot("session-separate", "bot-a", "work", &error);
    check(separate.up && separate.swaysock != first.swaysock,
          "another trust domain cannot share the compositor");

    const QString root = tmp.filePath("data/desktops/bot-a");
    check(QFileInfo::exists(root + "/profile/personal/session-first") &&
          QFileInfo::exists(root + "/profile/personal/session-second"),
          "the engines use the same bot profile path");
    check(QFileInfo::exists(root + "/profile/work/session-separate"),
          "the other trust domain has its own profile path");
    check(write(root + "/downloads/personal/downloaded.txt", "download"), "write a download");

    manager.releaseSession("session-first");
    check(QFileInfo::exists(second.swaysock) && manager.info("session-second").up,
          "releasing one engine keeps the shared display alive");
    manager.teardownAll();
    check(!QFileInfo::exists(second.swaysock), "teardown stops the compositor");
    AgentDesktop restarted(options);
    check(restarted.ensureForBot("session-restarted", "bot-a", "personal", &error).up,
          "restart provisions the bot desktop again");
    check(QFileInfo::exists(root + "/profile/personal/session-first") &&
          QFileInfo::exists(root + "/downloads/personal/downloaded.txt"),
          "bot profile and downloads survive daemon teardown and restart");
    check(!restarted.ensureForBot("session-invalid", "../bot", "personal", &error).up,
          "invalid owner cannot create a directory outside the desktops root");
    const QString legacy = tmp.filePath("data/agent/session-ephemeral/chrome");
    check(QDir().mkpath(legacy) && write(legacy + "/old", "ephemeral"),
          "seed an ephemeral browser profile");
    check(restarted.ensure("session-ephemeral", &error).up, "ephemeral desktop starts");
    restarted.releaseSession("session-ephemeral");
    check(QFileInfo::exists(legacy + "/old"), "stopping a retained session preserves its older browser profile");
    const QString orphan = tmp.filePath("data/agent/cu-sess_orphan");
    check(QDir().mkpath(orphan) && write(orphan + "/config.yaml", "stale"), "seed an orphaned engine config");
    restarted.sweepOrphans();
    check(!QFileInfo::exists(orphan), "orphan sweep removes engine configs without depending on sway filenames");
    restarted.teardownAll();
    restarted.setActiveLimit(2);
    const auto a = restarted.ensureForBot("test-a", "test-bot-a", "personal", &error);
    const auto b = restarted.ensureForBot("test-b", "test-bot-b", "personal", &error);
    check(a.up && b.up, "two desktops fit in the active pool");
    restarted.setProtectedSessions({"test-a", "test-b"});
    check(!restarted.ensureForBot("test-c", "test-bot-c", "personal", &error).up && error.startsWith("desktop_busy:"),
          "a third desktop cannot evict a protected one");
    restarted.setProtectedSessions({"test-b"});
    check(restarted.ensureForBot("test-c", "test-bot-c", "personal", &error).up && restarted.info("test-a").suspended,
          "admission suspends the eligible least recently used desktop");
    const auto resumed = restarted.ensureForBot("test-a", "test-bot-a", "personal", &error);
    check(resumed.up && resumed.swaysock == a.swaysock && resumed.swayPid == a.swayPid,
          "resume keeps the original compositor and its windows");
    check(restarted.info("test-c").suspended && restarted.info("test-b").up,
          "resuming takes a slot and leaves protected desktops awake");
    restarted.teardownAll();
    manager.teardownAll();
    QElapsedTimer shutdown; shutdown.start();
    bool running = false;
    do {
        QEventLoop drain;
        QTimer::singleShot(20, &drain, &QEventLoop::quit);
        drain.exec();
        running = false;
        for (auto *process : app.findChildren<QProcess *>())
            running |= process->state() != QProcess::NotRunning;
    } while (running && shutdown.elapsed() < 2000);
    check(!running, "all fixture process groups terminate without blocking the event loop");
    return failures != 0;
}
