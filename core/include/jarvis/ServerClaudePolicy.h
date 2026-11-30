#pragma once

// E03.07 / E03.11: which Claude Code a daemon may launch.
//
// On a laptop (role "client") nothing changes: ClaudeBrain runs `claude` as before.
// On cindro-core (role "server") Claude Code may run ONLY through the server
// guard (packaging/cindro-core/claude-guard.sh, installed at
// /opt/cindro/bin/claude-guard). The guard checks it is the pinned 2.1.112,
// forces auto-update off, uses the server's own setup-token login and runs it
// in a bubblewrap sandbox; it refuses and audits anything else. If the guard
// is missing, the daemon refuses to start a Claude brain at all (fail closed)
// instead of falling back to whatever `claude` is on PATH.

#include "jarvis/Config.h"

#include <QFileInfo>
#include <QString>

namespace jarvis {

struct ServerClaudeLaunch {
    bool allowed = true;
    QString program;    // what ClaudeBrain should exec
    QString configDir;  // CLAUDE_CONFIG_DIR to pass (empty => keep the caller's)
    QString reason;     // why it was refused (empty when allowed)
};

// Pure: decides from the config and the filesystem; never launches anything.
// Header-only so the Windows build (windows/CMakeLists.txt lists core sources
// itself) needs no change. Only cindro-core sets role = "server".
inline ServerClaudeLaunch resolveServerClaudeLaunch(const Config &cfg, const QString &requestedProgram)
{
    ServerClaudeLaunch out;
    out.program = requestedProgram;
    if (!cfg.isServer())
        return out; // laptop / client: unchanged behaviour

    const QString guard = cfg.serverClaudeGuard;
    const QFileInfo gi(guard);
    if (guard.isEmpty() || !gi.isAbsolute()) {
        out.allowed = false;
        out.reason = QStringLiteral("server_claude_guard_not_absolute: ") + guard;
        return out;
    }
    if (!gi.exists() || !gi.isFile() || !gi.isExecutable()) {
        out.allowed = false;
        out.reason = QStringLiteral("server_claude_guard_missing: ") + guard +
                     QStringLiteral(" (run cindro-core-install.sh; Claude Code may run on the server only through it)");
        return out;
    }
    out.program = guard;
    out.configDir = cfg.serverClaudeConfigDir;
    return out;
}

} // namespace jarvis
