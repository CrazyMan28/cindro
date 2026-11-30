#pragma once

// PluginSandbox — launch a kind=mcp/both stdio plugin under a constrained
// sandbox, derived from the plugin's DECLARED permissions, and tear it down by
// PID (never pkill-by-name).
//
// Preferred backend: a TRANSIENT systemd `.service` via
// `systemd-run --user --unit=jarvis-plugin-<id> --service-type=exec --collect`
// with (these are exec/service-only properties — a .scope would reject them):
//   - ProtectHome=read-only            (home is hidden unless a fs perm opens it)
//   - ProtectSystem=strict
//   - ReadWritePaths=<p> per filesystem:<p> permission
//   - PrivateNetwork=yes               UNLESS a network:<host> permission exists
//   - a scrubbed environment, re-exporting only the declared env_keys
// After launch we POLL `systemctl --user show` and require the unit to be
// active/activating with a non-zero MainPID before reporting success — the
// systemd-run wrapper exiting 0 does NOT mean the unit came up.
// Fallback (when systemd-run is unavailable): a plain QProcess with the env
// scrubbed to the declared env_keys (best-effort; weaker isolation).
//
// HTTP-MCP plugins are NOT launched here — they are just URLs the daemon adds to
// the brains' MCP config with a bearer (handled in ControlServer).

#include "jarvis/PluginRegistry.h"

#include <QObject>
#include <QProcess>
#include <QString>
#include <QStringList>
#include <cstdint>
#include <map>
#include <memory>

namespace jarvis {

// The argv + environment + working dir a sandboxed launch resolves to. Exposed
// so it can be unit-tested without actually spawning anything.
struct SandboxPlan {
    QString program;          // "systemd-run" or the plugin's own program
    QStringList arguments;    // full argv after `program`
    QStringList allowedEnv;   // env_keys re-exported into the unit
    bool usesSystemdRun = false;
    bool networkAllowed = false;
    QStringList readWritePaths;
    // Which confinement backend the plan uses: "bwrap", "systemd-run", or ""
    // (no sandbox — the caller must decide whether running unconfined is OK).
    QString backend;
};

// E44.05 — confinement for a one-shot shell command (lifecycle hooks). The
// command sees the whole filesystem READ-ONLY except `readWritePaths`, a
// private /tmp, no network unless `network`, `maskPaths` hidden behind an
// empty tmpfs (the admin-token dir), and a scrubbed environment.
struct CommandSandboxOptions {
    QStringList readWritePaths; // the ONLY host paths the command may write
    bool network = false;
    QStringList maskPaths;      // dirs replaced by an empty tmpfs inside the sandbox
    QString workDir;            // cwd inside the sandbox ("" = leave as is)
    QStringList passEnv = {QStringLiteral("PATH"), QStringLiteral("HOME"),
                           QStringLiteral("LANG"), QStringLiteral("LC_ALL"),
                           QStringLiteral("TZ")};
};

enum class SandboxBackend { Auto, Bwrap, SystemdRun, None };

// A running sandboxed plugin process. Owns the QProcess; teardown() kills it by
// PID (terminate, then kill after a grace period) — scoped to THIS process only.
struct RunningPlugin {
    QString id;
    qint64 pid = 0;          // the MainPID of the sandboxed child (systemd) or
                             // the QProcess pid (fallback)
    bool usesSystemdRun = false;
    QString unitName;        // "jarvis-plugin-<id>.service" when systemd-run
    std::unique_ptr<QProcess> process; // the systemd-run wrapper, or (fallback)
                                       // the plugin process itself
};

class PluginSandbox : public QObject {
    Q_OBJECT
public:
    explicit PluginSandbox(QObject *parent = nullptr);
    ~PluginSandbox() override;

    // True iff `systemd-run --user` is usable (binary on PATH + a user manager).
    static bool systemdRunAvailable();
    // True iff bubblewrap (`bwrap`) is on PATH AND can actually create a sandbox
    // here (probed once with a trivial confined run, then cached).
    static bool bwrapAvailable();

    // Resolve (without spawning) the confinement plan for a one-shot shell
    // command (`sh -c <shellCommand>`), run synchronously with stdin/stdout
    // piped. Auto prefers bwrap (no user manager needed), then a transient
    // `systemd-run --user --pipe --wait` service. When no backend is usable
    // the plan has an EMPTY program and backend "" — callers fail closed.
    // Windows: always the empty plan (no sandbox backend there).
    static SandboxPlan commandPlan(const QString &shellCommand,
                                   const CommandSandboxOptions &opts,
                                   const QProcessEnvironment &baseEnv,
                                   SandboxBackend backend = SandboxBackend::Auto);

    // Resolve (without spawning) the sandbox plan for a plugin manifest given a
    // base environment. `permissions` is the GRANTED set (filesystem:<p> /
    // network:<host> / computer-use). Pure function — used by tests.
    static SandboxPlan plan(const PluginManifest &m,
                            const QStringList &permissions,
                            const QProcessEnvironment &baseEnv,
                            bool forceSystemdRun, bool forceFallback);

    // Launch the plugin's stdio MCP server under the sandbox. Returns false (and
    // sets lastError) if the manifest isn't a stdio mcp/both plugin or spawn
    // failed. Idempotent: a second start for the same id is a no-op success.
    bool start(const PluginManifest &m, const QStringList &grantedPermissions);

    // Tear down the plugin's process BY PID (scoped). No-op if not running.
    bool stop(const QString &id);

    bool isRunning(const QString &id) const;
    qint64 pidOf(const QString &id) const;
    // True iff the running plugin `id` is confined by the systemd-run sandbox
    // (RunningPlugin::usesSystemdRun) rather than the unconfined plain-QProcess
    // fallback. False if not running. Visibility only — callers should NOT gate
    // the launch on this; the fallback is a documented, intentional degrade.
    bool isSandboxed(const QString &id) const;

    QString lastError() const { return m_lastError; }

    // The transient unit name a plugin id maps to ("jarvis-plugin-<id>.service").
    static QString unitNameFor(const QString &id);

private:
    // Poll `systemctl --user show <unit>` (busy-loop, no foreground sleep) until
    // the unit is active/activating with a non-zero MainPID, or `timeoutMs`
    // elapses. On success sets *mainPid. Returns false on timeout/failure.
    static bool waitForUnitActive(const QString &unit, int timeoutMs,
                                  qint64 *mainPid, QString *err);
    // std::map (not QHash) because the values are move-only unique_ptrs —
    // QHash's copy-on-write detach would require a copyable value type.
    std::map<QString, std::unique_ptr<RunningPlugin>> m_running;
    QString m_lastError;
};

} // namespace jarvis
