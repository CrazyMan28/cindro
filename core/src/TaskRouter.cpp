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
    // Is the OS the work needs the one that is up? (dual boot: never both)
    const bool osMatches = spec.os.isEmpty() || dev.laptopOs == spec.os;
    const bool laptopUsable = dev.laptopOnline && osMatches;
    auto laptopDown = [&](const QString &needs, const QString &what) {
        if (dev.laptopOnline && !osMatches)
            return queued(needs, QStringLiteral("waits for the laptop booted into ") + spec.os
                                     + QStringLiteral(" (it is in ") + dev.laptopOs
                                     + QStringLiteral(" now) — ") + what);
        return queued(needs, QStringLiteral("waits for your laptop, which is offline — ") + what);
    };

    // --- Claude Code: laptop only, never the server (global rule 2) ---------
    const bool wantsClaude = spec.needs == QStringLiteral("claude-code")
                             || has(t, "\\bclaude code\\b");
    if (wantsClaude) {
        if (!lend.claude)
            return make("none", false, QStringLiteral("you turned Claude Code lending off"),
                        QStringLiteral("Claude Code not lent (Settings → Devices)"));
        if (!laptopUsable)
            return laptopDown(QStringLiteral("claude-code"), QStringLiteral("Claude Code runs only there"));
        return make("laptop", true, QStringLiteral("Claude Code runs only on your laptop"),
                    QStringLiteral("Claude Code on your laptop"));
    }

    static const char *kFileWords =
        "\\b(file|files|pdf|doc|docx|slides|notes|folder|outline|photo|spreadsheet)\\b|\\.\\w{2,4}\\b";
    const bool onLaptop =
        spec.placement == QStringLiteral("laptop")
        || has(t, "\\b(on|from|in) my laptop\\b|\\bmy laptop'?s\\b|\\blaptop (downloads|documents|files?|folder)\\b|~/");
    const bool deskFile = has(t, "\\bon my desktop\\b") && has(t, kFileWords);
    const bool wantsReal =
        spec.needs == QStringLiteral("real-screen") || spec.placement == QStringLiteral("real")
        || ((has(t, "\\bmy (real |actual )?screen\\b")
             || has(t, "\\btake over my (laptop|desktop)\\b"))
            && !deskFile);
    const bool laptopApp =
        spec.needs == QStringLiteral("laptop-app")
        || (onLaptop && has(t, "\\b(app|application|browser|figma|photoshop|game)\\b"));
    const bool laptopFiles = spec.needs == QStringLiteral("laptop-files") || onLaptop || deskFile;

    if (wantsReal) {
        if (lend.real == QStringLiteral("never"))
            return make("none", false, QStringLiteral("you set real-screen use to Never"),
                        QStringLiteral("Your real screen is off-limits (Settings → Devices)"));
        if (!laptopUsable)
            return laptopDown(QStringLiteral("real-screen"), QStringLiteral("you asked for your real screen"));
        return make("real_screen", true, QStringLiteral("you asked for your screen in words"),
                    QStringLiteral("Your real laptop screen (asks you first)"));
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
    if (!spec.os.isEmpty()) {
        // OS-specific work that is not files/app/screen (e.g. a Windows build).
        if (!laptopUsable)
            return laptopDown(QStringLiteral("laptop-") + spec.os, QStringLiteral("it needs ") + spec.os);
        return make("laptop", true, QStringLiteral("it needs ") + spec.os,
                    QStringLiteral("Your laptop (") + spec.os + QStringLiteral(")"));
    }
    return make("server_desktop", true, QStringLiteral("server is the default"),
                QStringLiteral("cindro-core · the bot’s own desktop"));
}

} // namespace jarvis
