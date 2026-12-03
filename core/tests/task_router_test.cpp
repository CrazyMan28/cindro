// ctest: E06.04 / E06.11 / E04.09 TaskRouter — the prototype routeWork cases
// (docs/redesign/prototype/engine.js) plus the Claude-only-on-laptop and
// dual-boot rules.

#include "jarvis/TaskRouter.h"

#include <QCoreApplication>
#include <cstdio>

using namespace jarvis;

namespace {
int g_failures = 0;
void expect(const RouteResult &r, const char *where, bool ok, const char *msg)
{
    const bool good = r.where == QLatin1String(where) && r.ok == ok;
    if (!good)
        std::fprintf(stderr, "FAIL: %s (got where=%s ok=%d reason=%s)\n", msg,
                     qPrintable(r.where), int(r.ok), qPrintable(r.reason));
    else
        std::fprintf(stderr, "ok: %s\n", msg);
    if (!good)
        ++g_failures;
}
RouteSpec words(const char *t)
{
    RouteSpec s;
    s.text = QString::fromUtf8(t);
    s.syncedRoots = {QStringLiteral("school")};
    return s;
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    RouteDevices up{true, QStringLiteral("linux")};
    RouteDevices down{false, QString()};
    RouteDevices windows{true, QStringLiteral("windows")};
    LendSettings lend;

    // server is the default
    expect(TaskRouter::route(words("Check the Canvas due dates"), up, lend), "server_desktop", true,
           "default: the bot's own desktop on the server");
    expect(TaskRouter::route(words("Open the browser and read the news"), down, lend), "server_desktop",
           true, "laptop offline does not matter for server work");

    // laptop files
    expect(TaskRouter::route(words("Open notes.md on my laptop and fix the typo"), up, lend), "laptop",
           true, "laptop files -> laptop via Outpost");
    {
        const RouteResult r =
            TaskRouter::route(words("Open notes.md on my laptop and fix the typo"), down, lend);
        expect(r, "queue_until_online", false, "laptop files, laptop offline -> queued");
        if (r.needs != QStringLiteral("laptop-files")) {
            std::fprintf(stderr, "FAIL: queued work says what it waits for\n");
            ++g_failures;
        }
    }
    expect(TaskRouter::route(words("Finish the school essay outline in my laptop's documents"), down, lend),
           "server_desktop", true, "synced school folder -> server copy while the laptop is off");
    expect(TaskRouter::route(words("Summarise the pdf on my desktop"), up, lend), "laptop", true,
           "\"on my desktop\" + a file word is a laptop file, not the real screen");
    {
        LendSettings noFiles = lend;
        noFiles.files = false;
        expect(TaskRouter::route(words("Read ~/notes.txt"), up, noFiles), "none", false,
               "file lending off -> none");
    }

    // laptop apps
    expect(TaskRouter::route(words("Open Figma on my laptop app"), up, lend), "laptop_desktop", true,
           "laptop app -> isolated laptop desktop");
    expect(TaskRouter::route(words("Open Figma on my laptop app"), down, lend), "queue_until_online",
           false, "laptop app, offline -> queued");
    expect(TaskRouter::route(words("Click Next on my Fedora laptop"), windows, lend), "queue_until_online",
           false, "an explicit Fedora GUI task waits for the Fedora boot");
    expect(TaskRouter::route(words("Click Next on my Fedora laptop"), up, lend), "laptop_desktop",
           true, "an explicit Fedora GUI task selects the isolated desktop");
    expect(TaskRouter::route(words("Open Excel on my Windows laptop"), windows, lend), "laptop_desktop",
           true, "a named Office app selects the isolated Windows desktop");
    expect(TaskRouter::route(words("LibreOffice Writer on my Fedora laptop"), up, lend), "laptop_desktop",
           true, "a named LibreOffice app selects the isolated Fedora desktop");
    expect(TaskRouter::route(words("Open Chromium on the laptop"), up, lend), "laptop_desktop",
           true, "a named browser selects the isolated laptop desktop");
    expect(TaskRouter::route(words("Copy the LibreOffice Writer document from my Fedora laptop"), up, lend),
           "laptop", true, "a document transfer still uses the file route");
    expect(TaskRouter::route(words("Open excel.xlsx on my Windows laptop"), windows, lend),
           "laptop", true, "an app name in a filename still uses the file route");
    {
        const auto command = words("Run the LibreOffice Writer conversion headless on my Fedora laptop");
        expect(TaskRouter::route(command, up, lend), "none", false, "a shell command needs the shell lend");
        LendSettings withShell = lend;
        withShell.exec = true;
        const auto shell = TaskRouter::route(command, up, withShell);
        expect(shell, "laptop", true, "a headless conversion uses the laptop shell route");
        if (shell.needs != QStringLiteral("laptop-exec"))
            ++g_failures;
    }

    // real screen: words only
    expect(TaskRouter::route(words("Use my real screen to click the dialog"), up, lend), "real_screen",
           true, "explicit words -> real screen (asks first)");
    expect(TaskRouter::route(words("Use my Windows laptop's actual screen"), windows, lend), "real_screen",
           true, "an explicitly named laptop screen selects real-screen placement");
    expect(TaskRouter::route(words("Use my real screen to open Claude Code"), up, lend), "real_screen",
           true, "an explicit real-screen request takes precedence over an application name");
    {
        LendSettings never = lend;
        never.real = QStringLiteral("never");
        expect(TaskRouter::route(words("take over my laptop"), up, never), "none", false,
               "real screen set to Never -> none");
    }
    expect(TaskRouter::route(words("take over my laptop"), down, lend), "queue_until_online", false,
           "real screen, offline -> queued");
    expect(TaskRouter::route(words("Make a screen recording tutorial"), up, lend), "server_desktop", true,
           "\"screen\" alone is not a request for the real screen");

    // explicit spec placement (E06.11): spec, not a picker
    {
        RouteSpec s = words("Summarise this");
        s.placement = QStringLiteral("laptop");
        expect(TaskRouter::route(s, up, lend), "laptop", true, "spec placement=laptop honoured");
        s.placement = QStringLiteral("real");
        expect(TaskRouter::route(s, up, lend), "real_screen", true, "spec placement=real honoured");
    }

    // Claude Code: laptop only (global rule 2)
    {
        RouteSpec s = words("Refactor the parser");
        s.needs = QStringLiteral("claude-code");
        expect(TaskRouter::route(s, up, lend), "laptop", true, "Claude Code -> laptop");
        const RouteResult off = TaskRouter::route(s, down, lend);
        expect(off, "queue_until_online", false, "Claude Code, laptop offline -> queued, NEVER server");
        LendSettings noClaude = lend;
        noClaude.claude = false;
        expect(TaskRouter::route(s, up, noClaude), "none", false, "Claude Code not lent -> none");
        expect(TaskRouter::route(words("ask claude code to fix the tests"), down, lend),
               "queue_until_online", false, "Claude Code named in words -> laptop rule applies");
    }

    // Dual-boot Victus (E04.09)
    {
        RouteSpec s = words("Run the Linux packaging build");
        s.os = QStringLiteral("linux");
        expect(TaskRouter::route(s, windows, lend), "queue_until_online", false,
               "Linux-only work waits while the laptop is booted into Windows");
        expect(TaskRouter::route(s, up, lend), "laptop", true, "Linux-only work runs once Fedora is up");
        RouteSpec w = words("Build the Windows installer");
        w.os = QStringLiteral("windows");
        expect(TaskRouter::route(w, windows, lend), "laptop", true,
               "booting into Windows lends Windows work");
        expect(TaskRouter::route(words("Open notes.md on my laptop"), windows, lend), "laptop", true,
               "work any OS can do runs on whichever OS is up");
    }

    if (g_failures == 0)
        std::fprintf(stderr, "task_router_test: all checks passed\n");
    return g_failures == 0 ? 0 : 1;
}
