// E03.11: on role=server, Claude Code is launched only through the pinned-version
// guard; a missing guard refuses (fail closed); clients are unchanged.
#include "jarvis/Config.h"
#include "jarvis/ServerClaudePolicy.h"

#include <QFile>
#include <QTemporaryDir>
#include <QtGlobal>

#include <cstdio>

using namespace jarvis;

static int failures = 0;
#define CHECK(cond)                                                                    \
    do {                                                                               \
        if (!(cond)) {                                                                 \
            std::fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);       \
            ++failures;                                                                \
        }                                                                              \
    } while (0)

int main()
{
    // --- role parsing ---------------------------------------------------------
    CHECK(Config::parseToml(QString()).role == QStringLiteral("client"));
    CHECK(!Config::parseToml(QString()).isServer());
    CHECK(Config::parseToml(QStringLiteral("role = \"server\"\n")).isServer());
    CHECK(Config::parseToml(QStringLiteral("role = 'SERVER'\n")).isServer());
    CHECK(!Config::parseToml(QStringLiteral("role = \"servers\"\n")).isServer()); // exact only
    CHECK(!Config::parseToml(QStringLiteral("role = \"laptop\"\n")).isServer());
    {
        const Config c = Config::parseToml(QStringLiteral(
            "role = \"server\"\nserver_claude_guard = \"/x/guard\"\nserver_claude_config_dir = \"/x/claude\"\n"));
        CHECK(c.serverClaudeGuard == QStringLiteral("/x/guard"));
        CHECK(c.serverClaudeConfigDir == QStringLiteral("/x/claude"));
    }
    CHECK(Config{}.serverClaudeGuard == QStringLiteral("/opt/cindro/bin/claude-guard"));

    // JARVIS_ROLE (set by cindro-jarvisd.service) wins over the file
    {
        QTemporaryDir dir;
        QFile f(dir.path() + QStringLiteral("/config.toml"));
        CHECK(f.open(QIODevice::WriteOnly));
        f.write("role = \"client\"\n");
        f.close();
        qputenv("JARVIS_CONFIG_DIR", dir.path().toUtf8());
        qputenv("JARVIS_ROLE", "server");
        CHECK(Config::load().isServer());
        qputenv("JARVIS_ROLE", "bogus");
        CHECK(!Config::load().isServer()); // unknown value: the file decides
        qunsetenv("JARVIS_ROLE");
        qunsetenv("JARVIS_CONFIG_DIR");
    }

    // --- client: nothing changes -----------------------------------------------
    {
        Config c;
        const ServerClaudeLaunch l = resolveServerClaudeLaunch(c, QStringLiteral("claude"));
        CHECK(l.allowed);
        CHECK(l.program == QStringLiteral("claude"));
        CHECK(l.configDir.isEmpty());
    }

    // --- server without the guard: refused, never falls back to PATH ----------
    {
        Config c;
        c.role = QStringLiteral("server");
        c.serverClaudeGuard = QStringLiteral("/nonexistent/cindro/claude-guard");
        const ServerClaudeLaunch l = resolveServerClaudeLaunch(c, QStringLiteral("claude"));
        CHECK(!l.allowed);
        CHECK(l.reason.startsWith(QStringLiteral("server_claude_guard_missing")));
        c.serverClaudeGuard = QStringLiteral("relative/guard");
        CHECK(!resolveServerClaudeLaunch(c, QStringLiteral("claude")).allowed);
    }

    // --- server with a non-executable guard: refused ---------------------------
    QTemporaryDir dir;
    const QString guard = dir.path() + QStringLiteral("/claude-guard");
    {
        QFile g(guard);
        CHECK(g.open(QIODevice::WriteOnly));
        g.write("#!/bin/sh\nexit 126\n");
        g.close();
        QFile::setPermissions(guard, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
        Config c;
        c.role = QStringLiteral("server");
        c.serverClaudeGuard = guard;
        CHECK(!resolveServerClaudeLaunch(c, QStringLiteral("claude")).allowed);
    }

    // --- server with the guard: ClaudeBrain execs the guard, server login dir ---
    {
        QFile::setPermissions(guard, QFileDevice::ReadOwner | QFileDevice::WriteOwner |
                                         QFileDevice::ExeOwner);
        Config c;
        c.role = QStringLiteral("server");
        c.serverClaudeGuard = guard;
        const ServerClaudeLaunch l = resolveServerClaudeLaunch(c, QStringLiteral("claude"));
        CHECK(l.allowed);
        CHECK(l.program == guard);
        CHECK(l.configDir == QStringLiteral("/srv/cindro/state/claude"));
        // even an explicit other program is replaced by the guard
        CHECK(resolveServerClaudeLaunch(c, QStringLiteral("/usr/local/bin/claude")).program == guard);
    }

    if (failures)
        std::fprintf(stderr, "server_claude_policy_test: %d failure(s)\n", failures);
    else
        std::printf("server_claude_policy_test: all checks passed\n");
    return failures ? 1 : 0;
}
