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
        // MCP runs through the configured server. Keep the Codex sandbox in place.
        bool driveMcp = false;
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
    // Disable provider tools that run outside Cindro policy.
    static QStringList nativeExecOverrides(const Options &o);

    explicit CodexBrain(Options opts, QObject *parent = nullptr);
    ~CodexBrain() override;

    void send(const QString &text, const QStringList &images = {}) override;
    void cancel() override;
    bool isBusy() const override;

    // Build the `codex exec` argv for a one-shot turn.
    QStringList buildArgs(const QString &prompt, const QStringList &images = {}) const;

    // Share credentials across isolated Codex runtimes without loading user MCPs.
    static QString prepareIsolatedHome(const QString &home, bool copyConfig = true);

private slots:
    void onReadyReadStdout();
    void onReadyReadStderr();
    void onFinished(int exitCode, QProcess::ExitStatus status);
    void onErrorOccurred(QProcess::ProcessError error);

private:
    void emitEvent(const NormalizedBrainEvent &ev);
    void drainBuffer(bool flushIncomplete);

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
