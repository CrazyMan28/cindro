// I4: "claude exited with code 139" told the user nothing. A CLI killed by a
// signal must read as a plain sentence with the signal number and a hint,
// whether Qt sees the signal itself or a wrapper (bubblewrap, the server
// guard) reports it as exit 128 + N.
#include "jarvis/ClaudeBrain.h"

#include <QCoreApplication>
#include <QFile>
#include <QTemporaryDir>
#include <QThread>

#include <cstdio>

using namespace jarvis;

namespace {
int failures = 0;

void check(bool condition, const QString &what)
{
    if (!condition) {
        ++failures;
        std::fprintf(stderr, "FAIL: %s\n", qPrintable(what));
    }
}

// One real ClaudeBrain turn against a fake `claude` that ends the given way.
QStringList turnErrors(const QTemporaryDir &dir, const QString &name, const QByteArray &body)
{
    const QString program = dir.filePath(name);
    QFile script(program);
    if (!script.open(QIODevice::WriteOnly) || script.write("#!/bin/sh\ncat >/dev/null\n" + body + "\n") < 0)
        return {QStringLiteral("cannot write fake claude")};
    script.close();
    script.setPermissions(script.permissions() | QFileDevice::ExeOwner);

    ClaudeBrain::Options opts;
    opts.program = program;
    opts.configDir = dir.filePath(QStringLiteral("config-") + name);
    ClaudeBrain brain(opts);
    QStringList errors;
    bool done = false;
    QObject::connect(&brain, &Brain::event, [&errors](const QString &, const NormalizedBrainEvent &ev) {
        if (ev.kind == NormalizedBrainEvent::Kind::Error)
            errors << ev.fields.value(QStringLiteral("message")).toString();
    });
    QObject::connect(&brain, &Brain::turnFinished, [&done] { done = true; });
    brain.send(QStringLiteral("hello"));
    for (int i = 0; i < 500 && !done; ++i) {
        QCoreApplication::processEvents(QEventLoop::AllEvents, 10);
        if (!done)
            QThread::msleep(10);
    }
    if (!done)
        errors << QStringLiteral("turn never finished");
    return errors;
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);

    // Pure mapping.
    const QString wrapped = ClaudeBrain::exitMessage(139, QProcess::NormalExit, true);
    check(wrapped.startsWith(QStringLiteral("Claude crashed (signal 11).")), "exit 139 -> signal 11: " + wrapped);
    check(!wrapped.contains(QStringLiteral("139")), "no raw exit code: " + wrapped);
    check(wrapped.contains(QStringLiteral("claude --version")), "a crash names a next step: " + wrapped);
    // Plain words: chat rows are plain text, so no Markdown backticks, and the
    // diagnostic comes after the plain advice.
    check(!wrapped.contains(QLatin1Char('`')), "no backticks in a plain-text row: " + wrapped);
    check(!wrapped.contains(QStringLiteral("Node.js")) && !wrapped.contains(QStringLiteral("sandbox")),
          "no runtime jargon: " + wrapped);
    check(wrapped.indexOf(QStringLiteral("Try again")) >= 0 &&
              wrapped.indexOf(QStringLiteral("Try again")) < wrapped.indexOf(QStringLiteral("claude --version")),
          "the plain advice comes before the diagnostic: " + wrapped);
    const QString direct = ClaudeBrain::exitMessage(11, QProcess::CrashExit, true);
    check(direct.startsWith(QStringLiteral("Claude crashed (signal 11).")), "CrashExit 11 -> signal 11: " + direct);
    const QString illegal = ClaudeBrain::exitMessage(132, QProcess::NormalExit, true);
    check(illegal.startsWith(QStringLiteral("Claude crashed (signal 4).")), "exit 132 -> signal 4: " + illegal);
    const QString stopped = ClaudeBrain::exitMessage(143, QProcess::NormalExit, true);
    check(stopped.startsWith(QStringLiteral("Claude was stopped (signal 15)")), "exit 143 is a stop, not a crash: " + stopped);
    const QString killed = ClaudeBrain::exitMessage(9, QProcess::CrashExit, true);
    check(killed.startsWith(QStringLiteral("Claude was stopped (signal 9)")) && killed.contains(QStringLiteral("memory")),
          "SIGKILL mentions memory: " + killed);
    const QString ordinary = ClaudeBrain::exitMessage(1, QProcess::NormalExit, true);
    check(ordinary == QStringLiteral("Claude stopped with an error (code 1). Try again."),
          "an ordinary failure keeps its exit code, in plain words: " + ordinary);
    const QString notFound = ClaudeBrain::exitMessage(127, QProcess::NormalExit, true);
    check(notFound == QStringLiteral("Claude stopped with an error (code 127). Try again."),
          "127 (command not found) is not a signal: " + notFound);
    const QString huge = ClaudeBrain::exitMessage(200, QProcess::CrashExit, true);
    check(huge.startsWith(QStringLiteral("Claude crashed.")) && !huge.contains(QStringLiteral("signal")),
          "a crash code outside 1..64 is not a signal: " + huge);

    // Windows: Qt reports QProcess::kill() as CrashExit 0xF291 (62097), and
    // exit codes there are never 128 + a signal.
    const QString windowsKill = ClaudeBrain::exitMessage(0xF291, QProcess::CrashExit, false);
    check(windowsKill.startsWith(QStringLiteral("Claude crashed.")) && !windowsKill.contains(QStringLiteral("signal")) &&
              !windowsKill.contains(QStringLiteral("62097")) && !windowsKill.contains(QStringLiteral("claude-guard")),
          "Windows kill code is no signal and has no Linux hint: " + windowsKill);
    const QString windowsExit = ClaudeBrain::exitMessage(139, QProcess::NormalExit, false);
    check(windowsExit == QStringLiteral("Claude stopped with an error (code 139). Try again."),
          "Windows exit 139 is an exit code, not 128 + 11: " + windowsExit);

    // Real processes through the real onFinished path.
    QTemporaryDir dir;
    const QStringList viaWrapper = turnErrors(dir, QStringLiteral("wrapper"), "exit 139");
    check(viaWrapper.size() == 1 && viaWrapper.value(0).startsWith(QStringLiteral("Claude crashed (signal 11).")),
          "a wrapper's exit 139 reads as a crash: " + viaWrapper.join(QStringLiteral(" | ")));
    const QStringList viaSignal = turnErrors(dir, QStringLiteral("segv"), "kill -SEGV $$");
    check(viaSignal.size() == 1 && viaSignal.value(0).startsWith(QStringLiteral("Claude crashed (signal 11).")),
          "a real SIGSEGV reads as a crash: " + viaSignal.join(QStringLiteral(" | ")));
    const QStringList plain = turnErrors(dir, QStringLiteral("fails"), "exit 3");
    check(plain == QStringList{QStringLiteral("Claude stopped with an error (code 3). Try again.")},
          "a plain failure is unchanged: " + plain.join(QStringLiteral(" | ")));

    if (failures == 0)
        std::printf("claude_crash_message_test: all checks passed\n");
    return failures == 0 ? 0 : 1;
}
