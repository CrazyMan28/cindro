#pragma once

// CodexBrain drives `codex exec --json` as a child process and normalizes its
// JSONL stdout into NormalizedBrainEvents via the pure parseCodexLine().
//
// Spawn shape (verified, see spikes/RESULTS.md & BUILD_SPEC Contract B):
//   codex exec --json --sandbox <mode> -C <cwd> -m <model> [--cd ...] "<prompt>"
// with stdin closed immediately (EOF) so codex never blocks reading stdin.

#include "jarvis/Brain.h"
#include "jarvis/Protocol.h"

#include <QByteArray>
#include <QMap>
#include <QProcess>
#include <QString>

namespace jarvis {

class CodexBrain : public Brain {
    Q_OBJECT
public:
    struct Options {
        QString cwd;                                  // -C <cwd>
        QString model;                                // -m <model>
        QString sandboxMode = QStringLiteral("workspace-write"); // --sandbox
        QString profile = QStringLiteral("coder");    // "coder" | "coworker"
        QString program = QStringLiteral("codex");     // executable name/path
        // E14.01: model_reasoning_effort from the bot's profile (default = the old "high").
        QString effort = QStringLiteral("high");
        // When true, the brain is expected to DRIVE the computer-use MCP (i.e.
        // call MCP tools) headless. codex 0.135 AUTO-CANCELS MCP tool calls
        // ("user cancelled MCP tool call") under any sandbox other than
        // danger-full-access when running non-interactively (no human to approve
        // the per-call escalation) — empirically verified. So when driving we
        // force `--sandbox danger-full-access` + `-c approval_policy="never"`.
        // This is safe ONLY because the driving session targets the agent's OWN
        // isolated nested desktop (never the user's real screen) — the daemon
        // gates this on coworker+agent, exactly as ClaudeBrain uses
        // bypassPermissions for the same case.
        bool driveMcp = false;
        // E08.04: Codex's NATIVE shell / apply_patch never pass through the
        // policy engine, and danger-full-access leaves them unconfined. So a
        // brain that runs danger-full-access (driveMcp) gets them switched OFF
        // unless this is explicitly true (only the user's own laptop sessions
        // may set it; never on cindro-core). Everything the agent does then goes
        // through gated MCP tools.
        bool nativeExec = false;
        // When non-empty, run codex under an ISOLATED CODEX_HOME at this path so it
        // sees ONLY the daemon-injected computer-use MCP — NOT the user's global
        // ~/.codex/config.toml servers (hand-desktop / desktop-use / vm-*), which
        // would let the model drive the user's REAL desktop instead of the nested
        // agent desktop. Auth (auth.json) is symlinked so the logged-in account
        // still works; the user's non-MCP settings are preserved (only
        // [mcp_servers.*] tables are stripped).
        QString codexHome;
        // Extra config overrides passed as `-c key=value` (e.g. MCP injection).
        QStringList configOverrides;
        // Extra environment variables set on the codex child process. Used to
        // export MCP bearer tokens that `configOverrides` reference via
        // `bearer_token_env_var=<NAME>` (codex 0.135 rejects inline bearers for
        // streamable_http). Merged on top of the inherited environment.
        QMap<QString, QString> extraEnv;
        // When non-empty, seeds m_threadId so the FIRST send() of a re-spawned
        // brain (e.g. after a daemon restart) resumes this existing codex
        // conversation (`codex exec resume <id>`) instead of starting fresh and
        // losing all prior context. Set by the daemon from the session's
        // persisted thread id.
        QString resumeThreadId;
    };

    // Map a session profile to the codex sandbox mode.
    // coder -> workspace-write, coworker -> workspace-write.
    static QString sandboxForProfile(const QString &profile);
    // E08.04: `-c` overrides that remove the native shell/apply_patch when the
    // brain would otherwise run them unconfined.
    static QStringList nativeExecOverrides(const Options &o);

    explicit CodexBrain(Options opts, QObject *parent = nullptr);
    ~CodexBrain() override;

    void send(const QString &text, const QStringList &images = {}) override;
    void cancel() override;
    bool isBusy() const override;

    // Build the `codex exec` argv for a one-shot turn. Public so a ctest can
    // assert the DRIVE-mode contract: when Options.driveMcp is set the args must
    // force `--sandbox danger-full-access` and `-c approval_policy="never"`
    // (codex auto-cancels MCP tool calls under any narrower sandbox headless).
    QStringList buildArgs(const QString &prompt, const QStringList &images = {}) const;

    static QString prepareIsolatedHome(const QString &home, bool copyConfig = true);

private slots:
    void onReadyReadStdout();
    void onReadyReadStderr();
    void onFinished(int exitCode, QProcess::ExitStatus status);
    void onErrorOccurred(QProcess::ProcessError error);

private:
    void emitEvent(const NormalizedBrainEvent &ev);
    void drainBuffer(bool flushIncomplete);
    // Build the isolated CODEX_HOME (symlink auth, copy config.toml minus
    // [mcp_servers.*]); returns the path, or empty if m_opts.codexHome is unset.

    Options m_opts;
    QProcess *m_proc = nullptr;
    QByteArray m_stdoutBuf;
    bool m_busy = false;
    bool m_sawUsage = false; // ensure we synthesize final after usage exactly once
    // The codex conversation/thread id from the first turn's `thread.started`.
    // Subsequent turns spawn `codex exec resume <id>` so the model KEEPS the
    // conversation context instead of starting fresh every message.
    QString m_threadId;
};

} // namespace jarvis
