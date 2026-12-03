#include "jarvis/CodexBrain.h"

#include <QJsonArray>
#include <QJsonDocument>

#include "jarvis/CliResolve.h"
#include "jarvis/CodexParser.h"
#include "jarvis/ControlTokens.h"
#include "jarvis/Redactor.h"

#include <QProcessEnvironment>
#include <QStringList>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QSaveFile>

#ifdef Q_OS_WIN
#include <filesystem>
#include <system_error>
#endif

namespace jarvis {

QString CodexBrain::prepareIsolatedHome(const QString &home, bool copyConfig, bool copyAuth)
{
    if (home.isEmpty())
        return QString();

    QDir().mkpath(home);
    const QString realCodex = qEnvironmentVariable("CODEX_HOME", QDir::homePath() + QStringLiteral("/.codex"));

    // Mirror auth so the logged-in account still works. POSIX: a symlink, so
    // token refresh writes through to the real file. Windows: QFile::link()
    // does NOT symlink — it saves a binary IShellLink (.lnk) payload into the
    // destination file itself, and codex reading that as auth.json dies with
    // "stream did not contain valid UTF-8" (exit 1). There we hard-link (same
    // write-through when codex updates the file in place) and fall back to a
    // plain copy, re-mirroring every launch so a .lnk-corrupted file left by
    // an earlier build self-heals and the token stays fresh.
    for (const QString &f : { QStringLiteral("auth.json"), QStringLiteral("version.json") }) {
        const QString src = realCodex + QStringLiteral("/") + f;
        const QString dst = home + QStringLiteral("/") + f;
#ifdef Q_OS_WIN
        QFile::remove(dst);
        if (QFile::exists(src)) {
            std::error_code ec;
            std::filesystem::create_hard_link(
                std::filesystem::path(src.toStdWString()),
                std::filesystem::path(dst.toStdWString()), ec);
            if (ec) {
                // Cross-volume/odd-FS fallback: a snapshot copy. No write-through,
                // so a token codex refreshes in the isolated copy is NOT written
                // back to ~/.codex — log it so a stale-token drift is diagnosable.
                QFile::copy(src, dst);
                qWarning("codex: hard-link of %s failed (%s); using a snapshot copy "
                         "(token refresh won't write through)",
                         qPrintable(f), ec.message().c_str());
            }
        }
#else
        if (copyAuth) {
            // The worker cannot see the host login directory. Give its CLI
            // process a private provider snapshot; refresh cannot edit host auth.
            QFile input(src);
            QSaveFile output(dst);
            if (input.open(QIODevice::ReadOnly) && output.open(QIODevice::WriteOnly) &&
                output.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner)) {
                const QByteArray bytes = input.readAll();
                if (output.write(bytes) == bytes.size())
                    output.commit();
            }
        } else if (QFile::exists(src) && !QFileInfo::exists(dst)) {
            QFile::link(src, dst);
        }
#endif
    }

    // Copy the user's config.toml but STRIP every [mcp_servers.*] table, so codex
    // sees ONLY the daemon-injected computer-use server (added via -c overrides) —
    // never hand-desktop / desktop-use / vm-* (which drive the user's REAL screen).
    // Preserve all non-MCP settings (model provider, base instructions, etc.).
    QString out;
    QFile in(realCodex + QStringLiteral("/config.toml"));
    if (copyConfig && in.open(QIODevice::ReadOnly | QIODevice::Text)) {
        bool inMcpTable = false;
        const QByteArray raw = in.readAll();
        in.close();
        const QList<QByteArray> lines = raw.split('\n');
        for (const QByteArray &lineRaw : lines) {
            const QString line = QString::fromUtf8(lineRaw);
            const QString trimmed = line.trimmed();
            if (trimmed.startsWith(QLatin1Char('['))) {
                // A new table header — does it belong to mcp_servers?
                inMcpTable = trimmed.startsWith(QStringLiteral("[mcp_servers"));
            }
            if (!inMcpTable)
                out += line + QLatin1Char('\n');
        }
    }
    out = QStringLiteral("# Cindro-isolated CODEX_HOME — user [mcp_servers.*] stripped so the\n"
                         "# co-work brain can ONLY use the injected nested computer-use engine.\n")
          + out;
    QFile cfg(home + QStringLiteral("/config.toml"));
    if (cfg.open(QIODevice::WriteOnly | QIODevice::Text))
        cfg.write(out.toUtf8());

    return home;
}

QString CodexBrain::sandboxForProfile(const QString &profile)
{
    // Both profiles use workspace-write per BUILD_SPEC; coworker additionally
    // loads the computer-use MCP (config injected by the daemon), but the
    // sandbox mode itself is the same.
    Q_UNUSED(profile);
    return QStringLiteral("workspace-write");
}

QStringList CodexBrain::nativeExecOverrides(const Options &o)
{
    QStringList overrides{QStringLiteral("features.apps=false"),
                          QStringLiteral("features.plugins=false"),
                          QStringLiteral("features.plugin_hooks=false"),
                          QStringLiteral("features.hooks=false"),
                          QStringLiteral("features.browser_use=false"),
                          QStringLiteral("features.browser_use_external=false"),
                          QStringLiteral("features.in_app_browser=false"),
                          QStringLiteral("features.computer_use=false"),
                          QStringLiteral("features.image_generation=false"),
                          QStringLiteral("features.multi_agent=false"),
                          QStringLiteral("features.goals=false"),
                          QStringLiteral("features.skill_mcp_dependency_install=false"),
                          QStringLiteral("web_search=\"disabled\"")};
    // Compatibility flags for older exec versions. Modern Codex exec may
    // ignore the apply_patch/view_image switches; Core therefore uses the
    // app-server with useLocalEnvironment=false, not these flags as a boundary.
    if (!o.nativeExec || o.sandboxMode == QStringLiteral("read-only"))
        overrides << QStringLiteral("features.shell_tool=false")
                  << QStringLiteral("include_apply_patch_tool=false")
                  << QStringLiteral("features.unified_exec=false")
                  << QStringLiteral("features.view_image=false");
    return overrides;
}

CodexBrain::CodexBrain(Options opts, QObject *parent)
    : Brain(parent), m_opts(std::move(opts))
{
    if (m_opts.sandboxMode.isEmpty())
        m_opts.sandboxMode = sandboxForProfile(m_opts.profile);
    // Resume an existing conversation (e.g. after a daemon restart re-spawned
    // this brain for a session that already has a codex thread) instead of
    // starting cold — the resume branch in buildArgs() fires as soon as
    // m_threadId is non-empty.
    if (!m_opts.resumeThreadId.isEmpty())
        m_threadId = m_opts.resumeThreadId;
}

CodexBrain::~CodexBrain()
{
    if (m_proc) {
        m_proc->disconnect(this);
        if (m_proc->state() != QProcess::NotRunning) {
            jarvis::killProcessTree(m_proc);
            m_proc->waitForFinished(2000);
        }
    }
}

bool CodexBrain::isBusy() const
{
    return m_busy;
}

void CodexBrain::setSystemPromptAppend(const QString &text)
{
    if (!text.isEmpty())
        m_systemGuidance += (m_systemGuidance.isEmpty() ? QString() : QStringLiteral("\n\n")) + text;
}

QStringList CodexBrain::buildArgs(const QString &prompt, const QStringList &images) const
{
    QStringList args;
    args << QStringLiteral("exec");
    // Continue the SAME conversation across turns: after the first turn we have a
    // thread id, so resume it (codex exec resume <id>) — otherwise codex starts
    // fresh every message and "forgets" what was said.
    const bool resuming = !m_threadId.isEmpty();
    if (resuming)
        args << QStringLiteral("resume") << m_threadId;
    args << QStringLiteral("--json")
         // Run even when cwd is not a git repo / trusted dir (e.g. $HOME).
         << QStringLiteral("--skip-git-repo-check");
    // ALWAYS fully ignore the user's codex config — NOT just the global
    // ~/.codex/config.toml (also handled by the isolated CODEX_HOME) but also the
    // PROJECT-LOCAL config codex discovers from the cwd (e.g. cwd=$HOME finds
    // ~/.codex/config.toml again). Without this a Jarvis session inherits the
    // user's hand-desktop/desktop-use/vm-* mcp_servers. Injected Jarvis servers
    // arrive via `-c mcp_servers.*` overrides, which apply regardless of this flag.
    // Verified gpt-5.5 still resolves via auth.json under the isolated home.
    args << QStringLiteral("--ignore-user-config");
    if (resuming) {
        // The resume subcommand takes sandbox_mode through configuration.
        args << QStringLiteral("-c") << QStringLiteral("sandbox_mode=\"%1\"").arg(m_opts.sandboxMode);
    } else {
        args << QStringLiteral("--sandbox") << m_opts.sandboxMode;
        if (!m_opts.cwd.isEmpty())
            args << QStringLiteral("-C") << m_opts.cwd;
    }
    if (m_opts.driveMcp)
        args << QStringLiteral("-c") << QStringLiteral("approval_policy=\"never\"");
    for (const QString &o : nativeExecOverrides(m_opts))
        args << QStringLiteral("-c") << o;
    if (!m_opts.codexHome.isEmpty() && (!m_botInstructions.isEmpty() || !m_systemGuidance.isEmpty())) {
        const QString path = QDir(m_opts.codexHome).filePath(QStringLiteral("cindro-instructions.md"));
        const QByteArray encoded = QJsonDocument(QJsonArray{path}).toJson(QJsonDocument::Compact);
        args << QStringLiteral("-c") << QStringLiteral("model_instructions_file=") +
            QString::fromUtf8(encoded.mid(1, encoded.size() - 2));
    }
    if (!m_opts.model.isEmpty())
        args << QStringLiteral("-m") << m_opts.model;
    // Default to the deepest reasoning effort Codex's config schema supports.
    // Placed BEFORE m_opts.configOverrides so an explicit user override of the
    // same key (unlikely, but possible via Settings) still wins.
    if (!m_opts.effort.isEmpty())
        args << QStringLiteral("-c") << QStringLiteral("model_reasoning_effort=\"%1\"").arg(m_opts.effort);
    for (const QString &override : m_opts.configOverrides)
        args << QStringLiteral("-c") << override;
    // Multimodal: attach each image file so the vision model SEES it. `codex exec`
    // takes `-i/--image <FILE>` (repeatable). Paths come from the daemon, which
    // decoded the phone's {mime,b64} attachments to files.
    for (const QString &img : images) {
        if (!img.isEmpty())
            args << QStringLiteral("--image") << img;
    }
    // The prompt is fed on STDIN, not the command line. On Windows a global `codex`
    // is a `.cmd` shim and cmd.exe drops/mangles a multi-word quoted positional, so
    // codex would receive NO prompt (and, since the first turn never really ran, no
    // thread id to resume -> NO memory either) and just answer from nothing — the
    // exact bug ClaudeBrain had before it was switched to stdin. `-` is codex's
    // sentinel for "read the PROMPT from stdin" and it works for BOTH `exec` and
    // `exec resume <id>` (verified: `codex exec [resume <id>] ... -`); send() writes
    // the text then EOFs the pipe. `-` is a single ASCII char, so cmd.exe cannot
    // mangle it. `-i/--image <FILE>...` is VARIADIC, so when images are attached we
    // must terminate option parsing with `--` first, else the `-` is swallowed as
    // another image path.
    Q_UNUSED(prompt);
    if (!images.isEmpty())
        args << QStringLiteral("--");
    args << QStringLiteral("-");
    return args;
}

void CodexBrain::send(const QString &text, const QStringList &images)
{
    if (m_busy) {
        emitEvent(NormalizedBrainEvent::error(
            QStringLiteral("brain is busy; cancel the current turn first")));
        return;
    }

    // `codex exec` is single-turn; (re)spawn a fresh process per turn.
    if (m_proc) {
        m_proc->disconnect(this);
        if (m_proc->state() != QProcess::NotRunning) {
            jarvis::killProcessTree(m_proc);
            m_proc->waitForFinished(2000);
        }
        m_proc->deleteLater();
        m_proc = nullptr;
    }

    const QString isoHome = prepareIsolatedHome(m_opts.codexHome, false, m_opts.workspace.enabled());
    if (!isoHome.isEmpty() && (!m_botInstructions.isEmpty() || !m_systemGuidance.isEmpty())) {
        QSaveFile file(QDir(isoHome).filePath(QStringLiteral("cindro-instructions.md")));
        const QByteArray instructions = (m_botInstructions + QStringLiteral("\n\n") + m_systemGuidance).trimmed().toUtf8();
        if (!file.open(QIODevice::WriteOnly) || !file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner) ||
            file.write(instructions) != instructions.size() || !file.commit()) {
            emitEvent(NormalizedBrainEvent::error(QStringLiteral("Could not prepare the Cindro bot instructions.")));
            emit turnFinished(sessionId());
            return;
        }
    }

    m_stdoutBuf.clear();
    m_stderrTail.clear();
    m_protocolFailed = false;
    m_busy = true;

    m_proc = new QProcess(this);
    QString program = m_opts.program;
    QStringList args = buildArgs(text, images);
    jarvis::resolveCliLaunch(program, args);
    QString scopeError;
    if (!m_opts.workspace.wrap(*m_proc, program, args, m_opts.workspace.attachments(images, m_sessionId), &scopeError)) {
        m_proc->deleteLater();
        m_proc = nullptr;
        m_busy = false;
        emitEvent(NormalizedBrainEvent::error(scopeError));
        emit turnFinished(m_sessionId);
        return;
    }
    m_proc->setProgram(program);
    m_proc->setArguments(args);
    m_proc->setProcessChannelMode(QProcess::SeparateChannels);
    // Export MCP bearer tokens that the `-c ...bearer_token_env_var=<NAME>`
    // overrides reference, plus an isolated CODEX_HOME when set (so codex can't
    // reach the user's global MCP servers / real desktop). Without the bearers,
    // codex starts the HTTP MCP server with no Authorization header and the engine
    // rejects every tool call.
    {
        // E44.01: a brain never inherits an admin control credential.
        QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
        ControlTokens::scrubChildEnvironment(env);
        for (auto it = m_opts.extraEnv.constBegin(); it != m_opts.extraEnv.constEnd(); ++it)
            env.insert(it.key(), it.value());
        if (!isoHome.isEmpty())
            env.insert(QStringLiteral("CODEX_HOME"), isoHome);
        m_proc->setProcessEnvironment(env);
    }
    // stdin is intentionally left OPEN: the prompt is written to it after start()
    // (see below). buildArgs() passes `-` as the PROMPT positional so codex reads
    // the prompt from stdin — command-line-safe on every platform (a global `codex`
    // on Windows is a `.cmd` shim and cmd.exe would mangle a multi-word quoted
    // positional; stdin is quoting-safe).

    connect(m_proc, &QProcess::readyReadStandardOutput, this, &CodexBrain::onReadyReadStdout);
    connect(m_proc, &QProcess::readyReadStandardError, this, &CodexBrain::onReadyReadStderr);
    connect(m_proc, &QProcess::finished, this, &CodexBrain::onFinished);
    connect(m_proc, &QProcess::errorOccurred, this, &CodexBrain::onErrorOccurred);

    m_proc->start();
    if (!m_proc->waitForStarted(5000)) {
        m_busy = false;
        emitEvent(NormalizedBrainEvent::error(
            QStringLiteral("failed to start codex: ") + m_proc->errorString()));
        emit turnFinished(m_sessionId);
        return;
    }
    // Feed the prompt via stdin (codex reads it because the PROMPT positional is
    // `-`), then EOF so the one-shot turn runs. Command-line-safe on every platform
    // — no cmd.exe / `.cmd` mangling of a multi-word prompt (on Windows codex was
    // getting NO message and NO memory). Mirrors ClaudeBrain.
    m_proc->write(text.toUtf8());
    m_proc->closeWriteChannel();
}

void CodexBrain::cancel()
{
    jarvis::killProcessTree(m_proc);
    if (m_busy && (!m_proc || m_proc->state() == QProcess::NotRunning)) {
        m_busy = false;
        emit turnFinished(m_sessionId);
    }
}

void CodexBrain::onReadyReadStdout()
{
    if (!m_proc)
        return;
    m_stdoutBuf += m_proc->readAllStandardOutput();
    drainBuffer(/*flushIncomplete=*/false);
}

void CodexBrain::onReadyReadStderr()
{
    if (!m_proc)
        return;
    const QByteArray chunk = m_proc->readAllStandardError();
    constexpr qsizetype maxBytes = 8192;
    // Codex also writes routine logs here, including after turn.completed.
    // Keep a bounded tail to explain a failed process exit.
    m_stderrTail += chunk.right(maxBytes);
    if (m_stderrTail.size() > maxBytes)
        m_stderrTail = m_stderrTail.right(maxBytes);
}

void CodexBrain::drainBuffer(bool flushIncomplete)
{
    if (flushIncomplete && !m_stdoutBuf.isEmpty() && !m_stdoutBuf.endsWith('\n'))
        m_stdoutBuf.append('\n');
    int nl;
    while ((nl = m_stdoutBuf.indexOf('\n')) >= 0) {
        const QByteArray line = m_stdoutBuf.left(nl);
        m_stdoutBuf.remove(0, nl + 1);
        if (auto ev = parseCodexLine(line)) {
            // Remember the conversation id so the NEXT turn can `resume` it.
            if (ev->kind == NormalizedBrainEvent::Kind::ThreadStarted) {
                const QString tid = ev->threadId();
                if (!tid.isEmpty())
                    m_threadId = tid;
            }
            if (ev->kind == NormalizedBrainEvent::Kind::Error)
                m_protocolFailed = true;
            else if (ev->kind == NormalizedBrainEvent::Kind::Usage)
                m_protocolFailed = false;
            emitEvent(*ev);
        }
    }
}

void CodexBrain::onFinished(int exitCode, QProcess::ExitStatus status)
{
    // Wait for process completion before publishing a successful turn.
    if (m_proc)
        m_stdoutBuf += m_proc->readAllStandardOutput();
    onReadyReadStderr();
    drainBuffer(/*flushIncomplete=*/true);

    if (status == QProcess::CrashExit || exitCode != 0) {
        QString message = (status == QProcess::CrashExit ? QStringLiteral("codex crashed (exit %1)")
                                                         : QStringLiteral("codex exited with code %1")).arg(exitCode);
        QStringList diagnostics;
        for (const QByteArray &rawLine : m_stderrTail.split('\n')) {
            const QByteArray line = rawLine.trimmed();
            if (line.isEmpty() || line.contains("Reading additional input from stdin") ||
                line.startsWith("WARNING: proceeding, even though we could not update PATH:") ||
                line.contains("rmcp::transport") || line.contains("worker quit with fatal"))
                continue;
            diagnostics.append(Redactor::redact(QString::fromUtf8(line)));
        }
        if (!diagnostics.isEmpty())
            message += QLatin1Char('\n') + diagnostics.join(QLatin1Char('\n')).right(4000);
        emitEvent(NormalizedBrainEvent::error(message));
    } else if (!m_protocolFailed) {
        emitEvent(NormalizedBrainEvent::final_());
    }

    m_busy = false;
    emit turnFinished(m_sessionId);
}

void CodexBrain::onErrorOccurred(QProcess::ProcessError error)
{
    if (error == QProcess::FailedToStart) {
        m_busy = false;
        emitEvent(NormalizedBrainEvent::error(
            QStringLiteral("codex failed to start: ") +
            (m_proc ? m_proc->errorString() : QStringLiteral("unknown"))));
        emit turnFinished(m_sessionId);
    }
}

void CodexBrain::emitEvent(const NormalizedBrainEvent &ev)
{
    emit event(m_sessionId, ev);
}

} // namespace jarvis
