// ctest: Codex uses its sandbox while calling Cindro MCP.

#include "jarvis/CodexBrain.h"

#include <QString>
#include <QStringList>

#include <cstdio>

using jarvis::CodexBrain;

namespace {

int g_failures = 0;

void check(bool cond, const char *msg)
{
    if (!cond) {
        std::fprintf(stderr, "FAIL: %s\n", msg);
        ++g_failures;
    } else {
        std::fprintf(stderr, "ok: %s\n", msg);
    }
}

// True iff `args` contains the consecutive pair {flag, value}.
bool hasPair(const QStringList &args, const QString &flag, const QString &value)
{
    for (int i = 0; i + 1 < args.size(); ++i)
        if (args.at(i) == flag && args.at(i + 1) == value)
            return true;
    return false;
}

} // namespace

int main()
{
    const QString prompt = QStringLiteral("open foot and type echo CODEX_DRIVES");

    {
        CodexBrain::Options opts;
        opts.profile = QStringLiteral("coworker");
        opts.driveMcp = true;
        opts.sandboxMode = QStringLiteral("read-only");
        const QStringList args = CodexBrain(opts).buildArgs(prompt);
        check(hasPair(args, QStringLiteral("--sandbox"), QStringLiteral("read-only")),
              "MCP keeps the requested read-only sandbox");
        check(hasPair(args, QStringLiteral("-c"), QStringLiteral("approval_policy=\"never\"")),
              "headless tool approvals are handled by Cindro");
        opts.resumeThreadId = QStringLiteral("prior-thread");
        const QStringList resumed = CodexBrain(opts).buildArgs(prompt);
        check(hasPair(resumed, QStringLiteral("-c"), QStringLiteral("sandbox_mode=\"read-only\"")),
              "resuming also keeps the requested sandbox");
        check(!resumed.contains(QStringLiteral("--dangerously-bypass-approvals-and-sandbox")),
              "resume does not disable the sandbox");
    }

    // --- NON-drive (default coder): stays workspace-write, no approval flag ---
    {
        CodexBrain::Options opts;
        opts.profile = QStringLiteral("coder");
        // driveMcp defaults false
        CodexBrain brain(opts);
        const QStringList args = brain.buildArgs(prompt);

        check(hasPair(args, QStringLiteral("--sandbox"),
                      QStringLiteral("workspace-write")),
              "non-drive coder stays --sandbox workspace-write");
        check(!hasPair(args, QStringLiteral("-c"),
                       QStringLiteral("approval_policy=\"never\"")),
              "non-drive coder does NOT force approval_policy=never");
        // ISOLATION: even a non-drive coder turn MUST --ignore-user-config so it
        // never inherits the user's ~/.codex mcp_servers (hand-desktop/desktop-use).
        check(args.contains(QStringLiteral("--ignore-user-config")),
              "--ignore-user-config ALWAYS present (no CLI mcp_servers leak)");
    }

    // --- MULTIMODAL: each attached image becomes `--image <path>` ---
    {
        CodexBrain::Options opts;
        opts.profile = QStringLiteral("coworker");
        CodexBrain brain(opts);
        const QStringList imgs{QStringLiteral("/tmp/a.png"), QStringLiteral("/tmp/b.jpg")};
        const QStringList args = brain.buildArgs(prompt, imgs);
        check(hasPair(args, QStringLiteral("--image"), QStringLiteral("/tmp/a.png")),
              "image 1 passed as --image <path>");
        check(hasPair(args, QStringLiteral("--image"), QStringLiteral("/tmp/b.jpg")),
              "image 2 passed as --image <path>");
        check(args.last() == QStringLiteral("-"),
              "stdin sentinel `-` still trailing after images");
        check(!args.contains(prompt),
              "prompt still off the command line with images attached");
        // `-i/--image <FILE>...` is variadic, so without a `--` terminator codex
        // swallows the `-` stdin sentinel as another image path. The `-` MUST be
        // preceded by `--` whenever images are attached.
        const int dashIdx = args.lastIndexOf(QStringLiteral("-"));
        check(dashIdx > 0 && args.at(dashIdx - 1) == QStringLiteral("--"),
              "stdin `-` is separated from variadic --image by a `--` terminator");
        // no spurious --image / `--` when there are no attachments
        const QStringList none = brain.buildArgs(prompt);
        check(none.last() == QStringLiteral("-"),
              "stdin sentinel `-` trailing with no images");
        check(!none.contains(QStringLiteral("--image")),
              "no --image when no attachments");
        check(!none.contains(QStringLiteral("--")),
              "no `--` terminator when there are no images");
    }

    // --- Native provider tools stay off for Cindro-managed sessions ---
    {
        CodexBrain::Options opts;
        opts.driveMcp = true;
        CodexBrain brain(opts);
        const QStringList args = brain.buildArgs(prompt);
        check(hasPair(args, QStringLiteral("-c"), QStringLiteral("features.shell_tool=false")),
              "drive mode switches the native shell off");
        check(hasPair(args, QStringLiteral("-c"), QStringLiteral("include_apply_patch_tool=false")),
              "drive mode switches native apply_patch off");
        CodexBrain resumed([&] { auto o = opts; o.resumeThreadId = QStringLiteral("t1"); return o; }());
        check(hasPair(resumed.buildArgs(prompt), QStringLiteral("-c"),
                      QStringLiteral("features.shell_tool=false")),
              "resume also switches the native shell off");
        CodexBrain::Options lap = opts;
        lap.nativeExec = true;
        check(!CodexBrain::nativeExecOverrides(lap).contains(QStringLiteral("features.shell_tool=false")),
              "explicit laptop opt-in keeps the sandboxed shell");
        check(hasPair(args, QStringLiteral("-c"), QStringLiteral("features.apps=false")),
              "ChatGPT apps are disabled");
    }

    if (g_failures == 0)
        std::fprintf(stderr, "codex_buildargs_test: ALL PASS\n");
    return g_failures == 0 ? 0 : 1;
}
