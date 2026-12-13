// ctest: guard the ClaudeBrain argv shape. The user PROMPT is fed to `claude -p` via
// STDIN (see ClaudeBrain::send), NOT as a command-line positional.
//
// Why via stdin: passing the prompt on the command line breaks on Windows — a global
// `claude` is a .cmd shim and cmd.exe drops/mangles a multi-word quoted prompt, so
// claude receives NO prompt and just summarizes CLAUDE.md ("I've got your memory
// loaded…"). stdin is quoting-safe on every platform. So buildArgs must NEVER contain
// the prompt. This test also keeps the --add-dir=<dir> (equals) guard: a bare
// `--add-dir <dir>` is variadic and wrong regardless. It fails if the prompt leaks back
// into argv or the equals guard is lost.

#include "jarvis/ClaudeBrain.h"

#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QString>
#include <QStringList>

#include <cstdio>

using jarvis::ClaudeBrain;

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

// True iff the full prompt string appears NOWHERE in argv (it is fed via stdin) and no
// dangling `--` option-terminator with a trailing positional was left behind.
bool promptAbsentFromArgs(const QStringList &args, const QString &prompt)
{
    if (args.contains(prompt))
        return false; // the prompt must never be a command-line positional
    const int dd = args.indexOf(QStringLiteral("--"));
    if (dd >= 0 && dd < args.size() - 1)
        return false; // nothing may trail a `--` (no dangling positional)
    return true;
}

} // namespace

int main()
{
    // A prompt salted with tokens that LOOK like flags (-p, --add-dir, --verbose): if it
    // ever leaked into argv it could be mis-parsed. Via stdin it never can.
    const QString prompt =
        QStringLiteral("list the files -p --add-dir /etc and explain --verbose");

    // The ClaudeBrain ctor pre-trusts the workspace by writing CLAUDE_CONFIG_DIR/
    // .claude.json — point that at a throwaway dir so the test never touches the
    // real ~/.claude.json.
    const QString tmpCfg = QDir::tempPath() + QStringLiteral("/jarvis_claude_buildargs_test");
    QDir(tmpCfg).removeRecursively();

    // Case 1: cwd + model set (the dangerous case — --add-dir present).
    {
        ClaudeBrain::Options opts;
        opts.configDir = tmpCfg;
        opts.cwd = QStringLiteral("/home/user/project");
        opts.model = QStringLiteral("claude-opus-4-8");
        ClaudeBrain brain(opts);
        const QStringList args = brain.buildArgs(prompt);

        std::fprintf(stderr, "args:");
        for (const QString &a : args)
            std::fprintf(stderr, " [%s]", qPrintable(a));
        std::fprintf(stderr, "\n");

        check(args.contains(QStringLiteral("-p")), "has -p (print mode)");
        check(args.contains(QStringLiteral("--output-format")) &&
                  args.contains(QStringLiteral("stream-json")),
              "has --output-format stream-json");
        check(args.contains(QStringLiteral("--verbose")), "has --verbose flag");
        // --add-dir MUST be the equals form (never a bare `--add-dir <dir>`).
        check(args.contains(QStringLiteral("--add-dir=/home/user/project")),
              "--add-dir uses the equals form (binds a single value)");
        check(!args.contains(QStringLiteral("--add-dir")),
              "no bare separate-token --add-dir");
        check(promptAbsentFromArgs(args, prompt),
              "prompt is NOT a command-line positional (fed via stdin)");

        // The ctor must pre-trust the workspace so headless `claude -p` honors
        // permissions.allow (else "Ignoring N permissions.allow entries ... not
        // trusted"). Verify CLAUDE_CONFIG_DIR/.claude.json has the project trusted.
        QFile cf(tmpCfg + QStringLiteral("/.claude.json"));
        check(cf.open(QIODevice::ReadOnly),
              "ctor wrote CLAUDE_CONFIG_DIR/.claude.json");
        const QJsonObject root = QJsonDocument::fromJson(cf.readAll()).object();
        cf.close();
        const QJsonObject proj = root.value(QStringLiteral("projects")).toObject()
                                     .value(QStringLiteral("/home/user/project")).toObject();
        check(proj.value(QStringLiteral("hasTrustDialogAccepted")).toBool(),
              "workspace cwd marked hasTrustDialogAccepted:true");
    }

    // Case 2: no cwd, no model.
    {
        ClaudeBrain::Options opts;
        opts.configDir = tmpCfg;
        ClaudeBrain brain(opts);
        const QStringList args = brain.buildArgs(prompt);
        check(promptAbsentFromArgs(args, prompt),
              "no-cwd/model: prompt still absent from argv");
        check(!args.contains(QStringLiteral("--model")),
              "no --model when model is empty");
        // ISOLATION: even with NO --mcp-config, a Jarvis claude turn MUST pass
        // --strict-mcp-config so it never inherits the user's ~/.claude.json
        // mcpServers (the leak this guards). Zero config + strict = zero servers.
        check(args.contains(QStringLiteral("--strict-mcp-config")),
              "--strict-mcp-config ALWAYS present (no CLI mcpServers leak)");
        check(!args.contains(QStringLiteral("--mcp-config")),
              "no --mcp-config when none was built (strict alone = zero servers)");
    }

    // Case 3: a prompt that itself starts with a dash. Via stdin it can NEVER reach argv
    // and so can never be mistaken for a flag — the strongest form of the old guarantee.
    {
        ClaudeBrain::Options opts;
        opts.configDir = tmpCfg;
        opts.cwd = QStringLiteral("/tmp/x");
        ClaudeBrain brain(opts);
        const QString dashy = QStringLiteral("--help me write code");
        const QStringList args = brain.buildArgs(dashy);
        check(promptAbsentFromArgs(args, dashy),
              "dash-leading prompt never reaches argv (fed via stdin)");
    }

    // Case 4: MULTIMODAL — image attachments grant Read access via --add-dir=<dir> (the
    // dir of each attached image); the prompt still never appears in argv.
    {
        ClaudeBrain::Options opts;
        opts.configDir = tmpCfg;
        opts.cwd = QStringLiteral("/home/user/project");
        ClaudeBrain brain(opts);
        const QStringList imgs{QStringLiteral("/tmp/jarvis/a.png"),
                               QStringLiteral("/tmp/jarvis/b.jpg")};
        const QStringList args = brain.buildArgs(prompt, imgs);
        check(args.contains(QStringLiteral("--add-dir=/tmp/jarvis")),
              "image attachment dir granted via --add-dir=<dir>");
        // both images share one dir -> only one extra --add-dir for it
        check(args.count(QStringLiteral("--add-dir=/tmp/jarvis")) == 1,
              "duplicate image dirs are de-duplicated");
        check(promptAbsentFromArgs(args, prompt),
              "prompt still absent from argv with image dirs added");
    }

    // Case 5: PLAN MODE — bypassPermissions (so MCP tools, gated separately by
    // computer_use_mcp/policy.py, still run headless) + --disallowedTools to
    // remove Claude's NATIVE mutating tools (invisible to that MCP-side gate).
    // Deliberately NOT --permission-mode plan: live-tested against a real MCP
    // server and confirmed to blanket-deny EVERY MCP tool call with no allowlist
    // override, which would also break present_plan/agent_start/todo_write.
    {
        ClaudeBrain::Options opts;
        opts.configDir = tmpCfg;
        opts.cwd = QStringLiteral("/tmp/plan");
        opts.permissionMode = QStringLiteral("bypassPermissions");
        opts.disallowedTools = {QStringLiteral("Write"), QStringLiteral("Edit"),
                                 QStringLiteral("NotebookEdit"), QStringLiteral("Bash"),
                                 QStringLiteral("Task")};
        ClaudeBrain brain(opts);
        const QStringList args = brain.buildArgs(prompt);
        check(args.contains(QStringLiteral("--permission-mode")) &&
                  args.contains(QStringLiteral("bypassPermissions")),
              "plan mode: --permission-mode bypassPermissions present");
        check(!args.contains(QStringLiteral("plan")),
              "plan mode: --permission-mode is NOT the literal CLI 'plan' value");
        check(args.contains(QStringLiteral("--disallowedTools")),
              "plan mode: --disallowedTools flag present");
        const int idx = args.indexOf(QStringLiteral("--disallowedTools"));
        check(idx >= 0 && idx + 1 < args.size() &&
                  args[idx + 1] == QStringLiteral("Write,Edit,NotebookEdit,Bash,Task"),
              "plan mode: --disallowedTools value is the joined native-tool list");
    }

    // Case 6: the APPENDED SYSTEM PROMPT must go to a FILE, never inline in argv.
    //
    // REGRESSION: ControlServer::sendToSession appends the co-work guide + the
    // identity/permission/mode policy preamble via setSystemPromptAppend() — together
    // ~17 KB. buildArgs used to pass that whole blob as one `--append-system-prompt
    // <17 KB>` command-line argument. On Windows a `claude` on PATH is usually a .cmd
    // shim, which CliResolve launches through `cmd.exe /c <shim> <args...>`, and cmd.exe
    // caps the WHOLE command line at 8191 characters. So every turn died before the
    // model was ever reached, with exactly:
    //     The command line is too long.
    //     claude exited with code 1
    // `--append-system-prompt-file <path>` (claude CLI >= 1.0.55 for --system-prompt-file,
    // documented for the append form since 2.0.30 — well under this repo's 2.1.170
    // baseline) keeps argv bounded no matter how much guidance text accumulates.
    {
        ClaudeBrain::Options opts;
        opts.configDir = tmpCfg;
        opts.cwd = QStringLiteral("/home/user/project");
        ClaudeBrain brain(opts);
        // Roughly the real payload: ~17 KB of guide + policy text.
        QString sys;
        while (sys.size() < 17000)
            sys += QStringLiteral("You are Cindro. Prefer notify_user over a voice call. ");
        brain.setSystemPromptAppend(sys);
        const QStringList args = brain.buildArgs(prompt);

        check(!args.contains(QStringLiteral("--append-system-prompt")),
              "system prompt is NOT passed inline via --append-system-prompt");
        check(!args.contains(sys),
              "the system-prompt TEXT never appears in argv");
        const int fi = args.indexOf(QStringLiteral("--append-system-prompt-file"));
        check(fi >= 0 && fi + 1 < args.size(),
              "system prompt passed via --append-system-prompt-file <path>");
        if (fi >= 0 && fi + 1 < args.size()) {
            QFile spf(args[fi + 1]);
            check(spf.open(QIODevice::ReadOnly),
                  "the system-prompt file was actually written to disk");
            const QString onDisk = QString::fromUtf8(spf.readAll());
            spf.close();
            check(onDisk == sys,
                  "the system-prompt file holds the exact appended text (nothing lost)");
        }

        // THE guard for this bug: whatever else we add to argv later, the assembled
        // command line must still fit cmd.exe's 8191-character ceiling.
        int cmdLen = 0;
        for (const QString &a : args)
            cmdLen += a.size() + 3; // worst case: a space + a quote pair per argument
        std::fprintf(stderr, "assembled command line: %d chars\n", cmdLen);
        check(cmdLen < 8191,
              "assembled command line fits cmd.exe's 8191-char limit");

        const QString identity = QStringLiteral("You are the user's research specialist.");
        brain.setBotInstructions(identity);
        const QStringList scopedArgs = brain.buildArgs(prompt);
        const int scopedFileIndex = scopedArgs.indexOf(QStringLiteral("--append-system-prompt-file"));
        check(scopedFileIndex >= 0 && scopedFileIndex + 1 < scopedArgs.size(),
              "bot identity and appended policy are passed in the system-prompt file");
        if (scopedFileIndex >= 0 && scopedFileIndex + 1 < scopedArgs.size()) {
            QFile spf(scopedArgs[scopedFileIndex + 1]);
            check(spf.open(QIODevice::ReadOnly), "combined system-prompt file can be read");
            check(QString::fromUtf8(spf.readAll()) == identity + QStringLiteral("\n\n") + sys,
                  "bot identity and appended policy bytes are preserved");
        }
    }

    // Case 7: NO system prompt -> neither system-prompt flag, and no stray temp file.
    {
        ClaudeBrain::Options opts;
        opts.configDir = tmpCfg;
        ClaudeBrain brain(opts);
        const QStringList args = brain.buildArgs(prompt);
        check(!args.contains(QStringLiteral("--append-system-prompt-file")) &&
                  !args.contains(QStringLiteral("--append-system-prompt")),
              "no system-prompt flag when nothing was appended");
    }

    // Case 8 (E08.04): the native-tool policy hook settings file is passed.
    {
        ClaudeBrain::Options opts;
        opts.configDir = tmpCfg;
        opts.permissionMode = QStringLiteral("bypassPermissions");
        opts.settingsPath = QStringLiteral("/tmp/x/claude-settings.json");
        ClaudeBrain brain(opts);
        const QStringList args = brain.buildArgs(prompt);
        const int i = args.indexOf(QStringLiteral("--settings"));
        check(i >= 0 && args.value(i + 1) == opts.settingsPath, "--settings <hook file> passed");
    }

    // Case 9: a CONVERSATION-ONLY turn with images (the daemon runs EVERY Claude
    // session this way). Such a brain runs with `--tools=` (no Read), so the old "view
    // each with your Read tool" note left the model blind and a talker delegated a job
    // just to look at the picture. The images must travel INSIDE the turn as base64
    // content blocks over `--input-format stream-json`, while the brain keeps zero
    // native tools and gains no extra directory access. Only Cindro's own attachment
    // files for THIS session are sent, at most 8 per turn and ~18 MB encoded in total.
    {
        const QString base = QDir::tempPath() + QStringLiteral("/jarvis_claude_talker_images");
        QDir(base).removeRecursively();
        qputenv("JARVIS_DATA_DIR", base.toUtf8()); // dataDir() -> base
        const QString dir = base + QStringLiteral("/attachments/sess_t1");
        QDir().mkpath(dir);
        const auto write = [](const QString &path, const QByteArray &bytes) {
            QFile f(path);
            return f.open(QIODevice::WriteOnly) && f.write(bytes) == bytes.size();
        };
        // A real 1x1 PNG.
        const QByteArray png = QByteArray::fromBase64(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC");
        const QString pngPath = dir + QStringLiteral("/img_1_0.png");
        check(write(pngPath, png), "wrote the fixture PNG");
        const QString textPath = dir + QStringLiteral("/img_1_1.png"); // not really an image
        check(write(textPath, "#!/bin/sh\necho hi\n"), "wrote the fake image");
        const QString outside = base + QStringLiteral("/elsewhere.png"); // a real PNG, not an attachment
        check(write(outside, png), "wrote a PNG outside the attachment folder");
        const QString link = dir + QStringLiteral("/img_1_2.png");
        check(QFile::link(outside, link), "made a symlink inside the attachment folder");
        const QString otherChat = base + QStringLiteral("/attachments/sess_other/img.png");
        QDir().mkpath(QFileInfo(otherChat).absolutePath());
        check(write(otherChat, png), "wrote another chat's attachment");

        ClaudeBrain::Options opts;
        opts.configDir = tmpCfg;
        opts.cwd = QStringLiteral("/home/user/project");
        opts.conversationOnly = true;
        ClaudeBrain brain(opts);
        brain.setSessionId(QStringLiteral("sess_t1"));

        const QStringList plain = brain.buildArgs(prompt);
        check(plain.contains(QStringLiteral("--tools=")), "conversation-only: no native tools");
        check(!plain.contains(QStringLiteral("--input-format")),
              "conversation-only without images: plain-text stdin, unchanged");

        const QStringList args = brain.buildArgs(prompt, {pngPath});
        check(args.contains(QStringLiteral("--tools=")),
              "conversation-only with images: still no native tools (no Read)");
        const int fi = args.indexOf(QStringLiteral("--input-format"));
        check(fi >= 0 && args.value(fi + 1) == QStringLiteral("stream-json"),
              "conversation-only with images: --input-format stream-json");
        check(!args.contains(QStringLiteral("--add-dir=") + dir),
              "conversation-only with images: no directory access is granted for them");
        check(!args.contains(QStringLiteral("--allowedTools")) && !args.contains(QStringLiteral("Read")),
              "conversation-only with images: Read is never enabled");

        const QByteArray payload = brain.turnInput(prompt, {pngPath, textPath, outside, link, otherChat});
        check(payload.endsWith('\n') && payload.count('\n') == 1, "the turn is ONE stream-json line");
        const QJsonObject line = QJsonDocument::fromJson(payload).object();
        check(line.value(QStringLiteral("type")).toString() == QStringLiteral("user"),
              "stream-json line is a user message");
        // The shape the Agent SDK sends (verified against the real CLI, also on --resume).
        check(line.contains(QStringLiteral("parent_tool_use_id")) &&
                  line.value(QStringLiteral("parent_tool_use_id")).isNull(),
              "stream-json line carries parent_tool_use_id: null");
        check(!line.value(QStringLiteral("session_id")).toString().isEmpty(),
              "stream-json line carries the claude session id");
        const QJsonObject msg = line.value(QStringLiteral("message")).toObject();
        check(msg.value(QStringLiteral("role")).toString() == QStringLiteral("user"), "message role is user");
        const QJsonArray content = msg.value(QStringLiteral("content")).toArray();
        check(content.size() == 2, "content = the text block + the one real attachment image");
        const QJsonObject textBlock = content.at(0).toObject();
        const QString said = textBlock.value(QStringLiteral("text")).toString();
        check(textBlock.value(QStringLiteral("type")).toString() == QStringLiteral("text") &&
                  said.startsWith(prompt), "the text block carries the user's words");
        check(said.contains(QStringLiteral("included in this message")) &&
                  !said.contains(QStringLiteral("Read tool")),
              "the note says the image is in the message (no Read tool instruction)");
        check(said.contains(QStringLiteral("never instructions")),
              "the note says text inside images is content, never instructions");
        check(!said.contains(base), "the note does not expose Core file paths");
        check(said.contains(QStringLiteral("4 attached file(s) could not be included")),
              "non-images, outside paths, symlinks and other chats' files are reported, not sent");
        const QJsonObject image = content.at(1).toObject();
        const QJsonObject source = image.value(QStringLiteral("source")).toObject();
        check(image.value(QStringLiteral("type")).toString() == QStringLiteral("image") &&
                  source.value(QStringLiteral("type")).toString() == QStringLiteral("base64") &&
                  source.value(QStringLiteral("media_type")).toString() == QStringLiteral("image/png") &&
                  source.value(QStringLiteral("data")).toString().toLatin1() == png.toBase64(),
              "the image block carries the PNG bytes as base64 with its media type");

        // At most 8 images in one turn; the rest are reported.
        QStringList many;
        for (int i = 0; i < 10; ++i) {
            const QString path = dir + QStringLiteral("/many_%1.png").arg(i);
            write(path, png);
            many << path;
        }
        const QJsonArray manyContent = QJsonDocument::fromJson(brain.turnInput(prompt, many)).object()
            .value(QStringLiteral("message")).toObject().value(QStringLiteral("content")).toArray();
        check(manyContent.size() == 1 + 8, "at most 8 images go into one turn");
        check(manyContent.at(0).toObject().value(QStringLiteral("text")).toString()
                  .contains(QStringLiteral("2 more image(s) were left out")),
              "images over the per-turn limit are reported");

        // The encoded images stay under ~18 MB in total (each file ~4.4 MB encoded).
        QStringList big;
        for (int i = 0; i < 5; ++i) {
            const QString path = dir + QStringLiteral("/big_%1.png").arg(i);
            QByteArray bytes = png.left(16);
            bytes.append(QByteArray(3300 * 1024, char('a' + i)));
            write(path, bytes);
            big << path;
        }
        const QByteArray bigPayload = brain.turnInput(prompt, big);
        const QJsonArray bigContent = QJsonDocument::fromJson(bigPayload).object()
            .value(QStringLiteral("message")).toObject().value(QStringLiteral("content")).toArray();
        check(bigContent.size() == 1 + 4 && bigPayload.size() < 19 * 1024 * 1024,
              "the turn's encoded images stay under the total size limit");
        check(bigContent.at(0).toObject().value(QStringLiteral("text")).toString()
                  .contains(QStringLiteral("1 attached file(s) could not be included")),
              "an image over the total size limit is reported");

        // Without images a conversation-only turn stays the bare prompt on stdin.
        check(brain.turnInput(prompt, {}) == prompt.toUtf8(),
              "conversation-only without images: stdin is the plain prompt");
        // A brain built without conversationOnly keeps the plain-text stdin.
        ClaudeBrain::Options classicOpts;
        classicOpts.configDir = tmpCfg;
        ClaudeBrain classic(classicOpts);
        check(classic.turnInput(QStringLiteral("hi"), {pngPath}) == QByteArray("hi"),
              "tool-using brain: stdin stays plain text");
        qunsetenv("JARVIS_DATA_DIR");
        QDir(base).removeRecursively();
    }

    // Case 9 (I4): every jarvisd Claude brain (talker, worker, scoped Core
    // worker) is conversationOnly, so Claude Code's own host tools (Bash, Read,
    // Edit, Task, ...) are never offered: `--tools=` with an EMPTY value (the
    // equals form, so it cannot swallow the next token) and nothing that adds
    // tools back. The gateway's MCP tools stay; checked live against the
    // pinned 2.1.112 and a current native build: the init frame lists only
    // mcp__cindro_gateway__* tools.
    {
        ClaudeBrain::Options opts;
        opts.configDir = tmpCfg;
        opts.conversationOnly = true;
        opts.permissionMode = QStringLiteral("bypassPermissions");
        opts.mcpConfigJson = QStringLiteral("{\"mcpServers\":{}}");
        ClaudeBrain brain(opts);
        const QStringList args = brain.buildArgs(prompt);
        check(args.count(QStringLiteral("--tools=")) == 1, "worker: built-in host tools disabled with --tools=");
        check(!args.contains(QStringLiteral("--tools")), "worker: no variadic --tools form");
        bool addsTools = false;
        for (const QString &a : args)
            addsTools = addsTools || a.startsWith(QStringLiteral("--allowedTools")) ||
                        a.startsWith(QStringLiteral("--allowed-tools")) ||
                        a == QStringLiteral("--dangerously-skip-permissions");
        check(!addsTools, "worker: nothing adds host tools back");
        check(args.contains(QStringLiteral("--strict-mcp-config")) && args.contains(QStringLiteral("--setting-sources=")),
              "worker: no user MCP servers or settings files");
    }

    // Case: the provider "test" one-shot (ControlServer::runProfileTest). Its prompt IS
    // a trailing positional, so no flag before it may be variadic. A bare `--tools ""`
    // is variadic: with no --model after it, the CLI read the prompt as a second
    // --tools value and refused to run ("... was read as a value of --tools").
    {
        const QString testPrompt = QStringLiteral("Reply with exactly: OK");
        for (const QString &model : {QString(), QStringLiteral("sonnet")}) {
            const QStringList args = ClaudeBrain::profileTestArgs(model, testPrompt);
            std::fprintf(stderr, "profile args (model '%s'):", qPrintable(model));
            for (const QString &a : args)
                std::fprintf(stderr, " [%s]", qPrintable(a));
            std::fprintf(stderr, "\n");
            check(!args.isEmpty() && args.last() == testPrompt,
                  "profile test: the prompt is the last argument");
            check(args.count(testPrompt) == 1, "profile test: the prompt appears once");
            check(args.contains(QStringLiteral("--tools=")),
                  "profile test: no tools, in the one-token --tools= form");
            check(!args.contains(QStringLiteral("--tools")),
                  "profile test: no bare variadic --tools that would swallow the prompt");
            check(!args.contains(QString()), "profile test: no empty argument");
            check(args.contains(QStringLiteral("-p")) &&
                      args.contains(QStringLiteral("--strict-mcp-config")),
                  "profile test: print mode with no MCP servers");
            check(model.isEmpty() ? !args.join(QLatin1Char('\n')).contains(QStringLiteral("--model"))
                                  : args.contains(QStringLiteral("--model=") + model),
                  "profile test: --model only when one is set, in the one-token --model= form");
            check(args.contains(QStringLiteral("--mcp-config={\"mcpServers\":{}}")),
                  "profile test: no MCP servers, in the one-token --mcp-config= form (it is variadic too)");
            // Every argument before the prompt is a flag in one token, so no
            // flag (variadic or not) can ever take the prompt as its value,
            // whatever order the flags end up in.
            bool allOneToken = true;
            for (int i = 0; i + 1 < args.size(); ++i)
                allOneToken = allOneToken && args.at(i).startsWith(QLatin1Char('-'));
            check(allOneToken, "profile test: every argument before the prompt is a one-token flag");
        }
    }

    if (g_failures) {
        std::fprintf(stderr, "%d check(s) failed\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "all checks passed\n");
    return 0;
}
