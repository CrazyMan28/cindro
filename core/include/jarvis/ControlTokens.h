#pragma once

// ControlTokens — the two control-channel credentials (E44.01).
//
// Before E44 one `control_token` authenticated EVERYTHING on the loopback
// control WebSocket and was read by the computer-use engine, so any model
// shell (Codex runs danger-full-access, Claude bypassPermissions) could read
// it and call policy.set_default / approval.respond / plan.approve /
// settings.set / hooks.add. Now there are two:
//
//   admin token   <configDir>/admin/admin_token   (dir 0700, file 0600)
//                 The desktop app, the Chrome extension (via /control/pair),
//                 and other human-facing clients. Full Contract A.
//   engine token  <configDir>/control_token        (0600, the LEGACY path)
//                 The computer-use engine and anything a model can reach.
//                 Restricted scope — see ControlServer::engineMayCall().
//
// The legacy path deliberately holds the LOW-privilege token: anything that
// still reads `control_token` (old scripts, cindro-mcp, a model that learned
// the path) gets engine scope and a clear "forbidden" on admin methods.
//
// Threat model (honest): brains run as the same Unix user, so a native shell
// that deliberately opens <configDir>/admin/admin_token can still read it.
// What this DOES stop: the engine/MCP tools carrying authority, the
// well-known path granting it, admin secrets leaking through child
// environments (scrubChildEnvironment), and hooks reading it (the hook
// sandbox masks the admin dir). Hiding the admin dir from brain processes
// needs the brain sandbox (E08) / separate identity (E10).

#include <QProcessEnvironment>
#include <QString>
#include <QStringList>

namespace jarvis {

struct ControlTokens {
    QString admin;
    QString engine;
    // True when this call created the admin token while a pre-E44 single
    // control_token already existed: that old full-power value was rotated
    // out (it may have been read by a model shell) and control_token now
    // holds a fresh engine-scoped token.
    bool rotatedLegacy = false;

    // <configDir>/admin (configDir empty => Config::configDir()).
    static QString adminDir(const QString &configDir = QString());
    static QString adminTokenPath(const QString &configDir = QString());
    // <configDir>/control_token — the legacy path, now engine scope.
    static QString engineTokenPath(const QString &configDir = QString());

    // Load or create both tokens. Creates the admin dir (0700) and both files
    // (0600, permissions set BEFORE the secret is written). Returns false and
    // sets *err on an unrecoverable I/O error.
    static bool ensure(ControlTokens *out, QString *err,
                       const QString &configDir = QString());

    // Read the admin token ("" when missing). Clients use this.
    static QString readAdminToken(const QString &configDir = QString());

    // Environment variables that may carry an admin credential. Never passed
    // to a brain, engine, hook or plugin child process.
    static QStringList secretEnvNames()
    {
        return {QStringLiteral("JARVIS_ADMIN_TOKEN"), QStringLiteral("JARVIS_ADMIN_TOKEN_FILE"),
                QStringLiteral("JARVIS_CONTROL_TOKEN"), QStringLiteral("CINDRO_ADMIN_TOKEN"),
                QStringLiteral("CINDRO_CORE_CONTROL_TOKEN"), QStringLiteral("JARVIS_CONTROL_URL")};
    }
    static void scrubChildEnvironment(QProcessEnvironment &env)
    {
        for (const QString &key : secretEnvNames())
            env.remove(key);
    }

    // Constant-time equality for token checks (empty never matches).
    static bool equals(const QString &a, const QString &b);
};

} // namespace jarvis
