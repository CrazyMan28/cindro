#include "jarvis/TaskRouter.h"

#include <QRegularExpression>

namespace jarvis {

QJsonObject RouteResult::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("where"), where);
    o.insert(QStringLiteral("ok"), ok);
    if (!needs.isEmpty())
        o.insert(QStringLiteral("needs"), needs);
    o.insert(QStringLiteral("reason"), reason);
    o.insert(QStringLiteral("label"), label);
    return o;
}

LendSettings TaskRouter::lendFromJson(const QJsonObject &o)
{
    LendSettings l;
    l.files = o.value(QStringLiteral("files")).toBool(true);
    l.desktop = o.value(QStringLiteral("desktop")).toBool(true);
    l.claude = o.value(QStringLiteral("claude")).toBool(true);
    l.real = o.value(QStringLiteral("real")).toString(QStringLiteral("ask"));
    l.exec = o.value(QStringLiteral("exec")).toBool(false);
    return l;
}

namespace {
bool has(const QString &t, const char *re)
{
    return QRegularExpression(QString::fromLatin1(re)).match(t).hasMatch();
}

RouteResult make(const char *where, bool ok, const QString &reason, const QString &label,
                 const QString &needs = QString())
{
    RouteResult r;
    r.where = QString::fromLatin1(where);
    r.ok = ok;
    r.reason = reason;
    r.label = label;
    r.needs = needs;
    return r;
}

RouteResult queued(const QString &needs, const QString &why)
{
    return make("queue_until_online", false, why, QStringLiteral("Queued for your laptop"), needs);
}
} // namespace

RouteResult TaskRouter::route(const RouteSpec &spec, const RouteDevices &dev,
                              const LendSettings &lend)
{
    const QString t = spec.text.toLower();
    static const QRegularExpression namedOs(QStringLiteral(
        "\\b(?:my|the) (windows|linux|fedora) (?:laptop|pc)\\b"));
    const auto namedLaptop = namedOs.match(t);
    QString requestedOs = spec.os.toLower();
    if (requestedOs.isEmpty())
        requestedOs = namedLaptop.captured(1);
    if (requestedOs == QStringLiteral("fedora"))
        requestedOs = QStringLiteral("linux");
    // Is the OS the work needs the one that is up? (dual boot: never both)
    const bool osMatches = requestedOs.isEmpty() || dev.laptopOs == requestedOs;
    const bool laptopUsable = dev.laptopOnline && osMatches;
    auto laptopDown = [&](const QString &needs, const QString &what) {
        if (dev.laptopOnline && !osMatches)
            return queued(needs, QStringLiteral("waits for the laptop booted into ") + requestedOs
                                     + QStringLiteral(" (it is in ") + dev.laptopOs
                                     + QStringLiteral(" now) — ") + what);
        return queued(needs, QStringLiteral("waits for your laptop, which is offline — ") + what);
    };

    static const char *kFileWords =
        "\\b(files?|pdf|docx?|documents?|slides|notes|folder|outline|photo|spreadsheets?|workbooks?|presentations?)\\b|"
        "\\.\\w{2,4}\\b";
    const bool onLaptop =
        spec.placement == QStringLiteral("laptop")
        || has(t, "\\b(on|from|in) (my|the) (laptop|pc)\\b|\\b(my|the) (laptop|pc)'?s\\b|"
                  "\\blaptop (downloads|documents|files?|folder)\\b|~/")
        || namedLaptop.hasMatch();
    const bool deskFile = has(t, "\\bon my desktop\\b") && has(t, kFileWords);
    const bool wantsReal =
        spec.needs == QStringLiteral("real-screen") || spec.placement == QStringLiteral("real")
        || has(t, "\\bmy ((windows |linux |fedora )?(laptop|pc)('?s)? )?(real |actual )?screen\\b")
        || (!deskFile && has(t, "\\btake over my (laptop|desktop)\\b"));
    const bool fileTransfer = spec.needs == QStringLiteral("laptop-files") ||
        (has(t, "\\b(copy|transfer|attach|upload|download|send|fetch)\\b") && has(t, kFileWords));
    const bool explicitShell = spec.needs == QStringLiteral("laptop-exec") ||
        (spec.needs.isEmpty() && !fileTransfer && onLaptop && has(t, "\\b(run|execute|invoke|convert)\\b") &&
         has(t, "\\b(headless|shell|command[ -]line|powershell|terminal|command|cmd\\.exe)\\b"));
    const bool namedApp = has(t,
        "\\b(?:open|start|launch|activate|use|switch to|in|with) (?:the )?(?:microsoft )?"
        "(?:excel|word|powerpoint|libreoffice|calc|writer|impress|chrome|chromium|firefox|edge)\\b(?!\\.\\w)|"
        "\\blibreoffice (?:calc|writer|impress|draw|base)\\b(?!\\.\\w)");
    const bool laptopApp = spec.needs == QStringLiteral("laptop-app") ||
        (onLaptop && !fileTransfer && !explicitShell && (namedApp ||
         has(t, "\\b(app|application|browser|figma|photoshop|game|click|drag|scroll)\\b|"
                "\\b(take|capture) (a )?screenshot\\b|"
                "\\b(activate|close|maximize|minimize|resize|restore|switch) (the |a )?window\\b")));
    const bool laptopFiles = spec.needs == QStringLiteral("laptop-files") || onLaptop || deskFile;

    // An explicit GUI target stays a GUI target even when the user names
    // Claude Code as the app visible on that screen.
    const bool wantsClaude = !wantsReal && !explicitShell && !fileTransfer && spec.needs != QStringLiteral("laptop-app") &&
        (spec.needs == QStringLiteral("claude-code") || has(t, "\\bclaude code\\b"));
    if (wantsClaude) {
        if (!lend.claude)
            return make("none", false, QStringLiteral("you turned Claude Code lending off"),
                        QStringLiteral("Claude Code not lent (Settings → Devices)"));
        if (!laptopUsable)
            return laptopDown(QStringLiteral("claude-code"), QStringLiteral("Claude Code runs only there"));
        return make("laptop", true, QStringLiteral("Claude Code runs only on your laptop"),
                    QStringLiteral("Claude Code on your laptop"));
    }

    if (wantsReal) {
        if (lend.real == QStringLiteral("never"))
            return make("none", false, QStringLiteral("you set real-screen use to Never"),
                        QStringLiteral("Your real screen is off-limits (Settings → Devices)"));
        if (!laptopUsable)
            return laptopDown(QStringLiteral("real-screen"), QStringLiteral("you asked for your real screen"));
        return make("real_screen", true, QStringLiteral("you asked for your screen in words"),
                    QStringLiteral("Your real laptop screen (asks you first)"));
    }
    if (explicitShell) {
        if (!lend.exec)
            return make("none", false, QStringLiteral("you turned laptop shell lending off"),
                        QStringLiteral("Laptop shell execution is unavailable (Settings → Devices)"));
        if (!laptopUsable)
            return laptopDown(QStringLiteral("laptop-exec"), QStringLiteral("you requested a shell command there"));
        return make("laptop", true, QStringLiteral("you requested a shell command on your laptop"),
                    QStringLiteral("Outpost shell on your laptop"), QStringLiteral("laptop-exec"));
    }
    if (laptopApp) {
        if (!lend.desktop)
            return make("none", false, QStringLiteral("you turned the isolated laptop desktop off"),
                        QStringLiteral("Isolated laptop desktop not lent (Settings → Devices)"));
        if (!laptopUsable)
            return laptopDown(QStringLiteral("laptop-desktop"), QStringLiteral("that app is only on the laptop"));
        return make("laptop_desktop", true, QStringLiteral("that app only exists on the laptop"),
                    QStringLiteral("Isolated desktop on your laptop (not your screen)"));
    }
    if (laptopFiles) {
        if (!lend.files)
            return make("none", false, QStringLiteral("you turned laptop file access off"),
                        QStringLiteral("Laptop files not shared with bots (Settings → Devices)"));
        if (!laptopUsable) {
            for (const QString &root : spec.syncedRoots)
                if (!root.isEmpty() && t.contains(root.toLower()))
                    return make("server_desktop", true,
                                QStringLiteral("laptop is offline; the ") + root
                                    + QStringLiteral(" folder is synced"),
                                QStringLiteral("Synced copy on cindro-core (laptop offline)"));
            return laptopDown(QStringLiteral("laptop-files"), QStringLiteral("those files are on the laptop"));
        }
        return make("laptop", true, QStringLiteral("the files you named live on the laptop"),
                    QStringLiteral("Your laptop’s files, via Outpost (read-only)"));
    }
    if (!requestedOs.isEmpty()) {
        // OS-specific work that is not files/app/screen (e.g. a Windows build).
        if (!laptopUsable)
            return laptopDown(QStringLiteral("laptop-") + requestedOs, QStringLiteral("it needs ") + requestedOs);
        return make("laptop", true, QStringLiteral("it needs ") + requestedOs,
                    QStringLiteral("Your laptop (") + requestedOs + QStringLiteral(")"));
    }
    return make("server_desktop", true, QStringLiteral("server is the default"),
                QStringLiteral("cindro-core · the bot’s own desktop"));
}

} // namespace jarvis
