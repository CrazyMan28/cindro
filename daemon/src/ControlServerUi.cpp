// M4 / E18.01: ui.prefs — the user's interface preferences, kept on the server
// and synced to every device (desktop admin event, phone device frame):
//   detail   "simple" | "detailed"           (the global Simple/Detailed)
//   screens  { "<screen>": "simple"|"detailed" } per-screen overrides
//   motion   "full" | "reduced"
//   boot     true | false                      (play the boot sequence)
//   track    true | false                      (faces follow the pointer, desktop)
//   pins     [ "<bot id>", ... ]               (pinned bots, in order)
#include "ControlServer.h"

#include <QSaveFile>
#include "jarvis/DataPaths.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>

namespace jarvis {

namespace {
QJsonObject defaultUiPrefs()
{
    return QJsonObject{{QStringLiteral("detail"), QStringLiteral("simple")},
                       {QStringLiteral("screens"), QJsonObject()},
                       {QStringLiteral("motion"), QStringLiteral("full")},
                       {QStringLiteral("theme"), QStringLiteral("dark")},
                       {QStringLiteral("accent"), QString()},
                       {QStringLiteral("density"), QStringLiteral("comfortable")},
                       {QStringLiteral("chat_scale"), 100},
                       {QStringLiteral("animation_intensity"), 100},
                       {QStringLiteral("ambient"), false},
                       {QStringLiteral("boot"), true},
                       {QStringLiteral("track"), true},
                       {QStringLiteral("pins"), QJsonArray()},
                       {QStringLiteral("rev"), 0}};
}
} // namespace

bool ControlServer::isUiMethod(const QString &m)
{
    return m == QStringLiteral("ui.prefs.get") || m == QStringLiteral("ui.prefs.set")
        || m == QStringLiteral("home.summary") || m == QStringLiteral("devices.status");
}

QJsonObject ControlServer::uiPrefs()
{
    if (m_uiPrefs.isEmpty()) {
        m_uiPrefs = defaultUiPrefs();
        QFile f(dataDir() + QStringLiteral("/ui_prefs.json"));
        if (f.open(QIODevice::ReadOnly)) {
            const QJsonObject saved = QJsonDocument::fromJson(f.readAll()).object();
            for (auto it = saved.constBegin(); it != saved.constEnd(); ++it)
                m_uiPrefs.insert(it.key(), it.value());
        }
    }
    return m_uiPrefs;
}

Response ControlServer::dispatchUi(const Request &req)
{
    const QJsonObject p = req.params;
    if (req.method == QStringLiteral("ui.prefs.get"))
        return Response::success(req.id, uiPrefs());
    // E19.03: devices.status is the phone's name for the devices overview.
    if (req.method == QStringLiteral("devices.status"))
        return Response::success(req.id, devicesOverview());
    // E19.03: everything the Home tab shows in one call, from real state — what
    // needs you, the executive and team faces, the latest briefing, the active
    // mode and the devices — so the phone's Home never invents a line.
    if (req.method == QStringLiteral("home.summary")) {
        Request sreq = req;
        sreq.params = QJsonObject{{QStringLiteral("boot"), true}};
        const QJsonObject boot = handleStatusGet(sreq).result.value(QStringLiteral("boot")).toObject();
        QJsonObject r = boot;   // executive, team, needs_you, bots_awake, sessions_live, memory_*, server, devices
        r.insert(QStringLiteral("devices"), devicesOverview());
        if (m_proactive.isOpen()) {
            const QJsonArray bs = m_proactive.briefings(1);
            if (!bs.isEmpty()) {
                const QJsonObject b0 = bs.first().toObject();
                const auto full = m_proactive.briefing(b0.value(QStringLiteral("id")).toInteger());
                r.insert(QStringLiteral("briefing"), full ? *full : b0);
            }
            QJsonArray props;
            for (const Proposal &x : m_proactive.proposals())
                props.append(x.toJson());
            r.insert(QStringLiteral("proposals"), props);
        }
        Request mreq = req;
        mreq.method = QStringLiteral("mode.get_active");
        mreq.params = {};
        const Response mr = dispatchModes(mreq);
        if (mr.ok)
            r.insert(QStringLiteral("mode"), mr.result);
        return Response::success(req.id, r);
    }
    // ui.prefs.set: a partial patch, validated field by field.
    const QString actor = currentActor();
    if (!(actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"))))
        return Response::failure(req.id, QStringLiteral("forbidden"), QStringLiteral("only the user changes the interface"));
    QJsonObject cur = uiPrefs();
    const QJsonObject patch = p.value(QStringLiteral("prefs")).isObject() ? p.value(QStringLiteral("prefs")).toObject() : p;
    auto bad = [&](const QString &why) { return Response::failure(req.id, QStringLiteral("bad_request"), why); };
    static const QStringList levels = {QStringLiteral("simple"), QStringLiteral("detailed")};
    if (patch.contains(QStringLiteral("detail"))) {
        if (!levels.contains(patch.value(QStringLiteral("detail")).toString()))
            return bad(QStringLiteral("detail must be simple | detailed"));
        cur.insert(QStringLiteral("detail"), patch.value(QStringLiteral("detail")));
    }
    if (patch.contains(QStringLiteral("screens"))) {
        QJsonObject screens = cur.value(QStringLiteral("screens")).toObject();
        const QJsonObject in = patch.value(QStringLiteral("screens")).toObject();
        for (auto it = in.constBegin(); it != in.constEnd(); ++it) {
            if (it.key().size() > 40)
                return bad(QStringLiteral("screen name too long"));
            if (it.value().isNull() || it.value().toString().isEmpty())
                screens.remove(it.key()); // back to the global level
            else if (!levels.contains(it.value().toString()))
                return bad(QStringLiteral("a screen override is simple | detailed (or null)"));
            else
                screens.insert(it.key(), it.value());
        }
        cur.insert(QStringLiteral("screens"), screens);
    }
    if (patch.contains(QStringLiteral("motion"))) {
        const QString mo = patch.value(QStringLiteral("motion")).toString();
        if (mo != QStringLiteral("full") && mo != QStringLiteral("reduced"))
            return bad(QStringLiteral("motion must be full | reduced"));
        cur.insert(QStringLiteral("motion"), mo);
    }
    if (patch.contains(QStringLiteral("theme"))) {
        const QString value = patch.value(QStringLiteral("theme")).toString();
        if (!QStringList{QStringLiteral("dark"), QStringLiteral("light"), QStringLiteral("system")}.contains(value))
            return bad(QStringLiteral("Choose Dark, Light or System."));
        cur.insert(QStringLiteral("theme"), value);
    }
    if (patch.contains(QStringLiteral("accent"))) {
        const auto value = patch.value(QStringLiteral("accent"));
        static const QRegularExpression rgb(QStringLiteral("^#[0-9a-fA-F]{6}$"));
        if (!value.isString() || (!value.toString().isEmpty() && !rgb.match(value.toString()).hasMatch()))
            return bad(QStringLiteral("Choose a valid accent color."));
        cur.insert(QStringLiteral("accent"), value.toString().toLower());
    }
    if (patch.contains(QStringLiteral("density"))) {
        const QString value = patch.value(QStringLiteral("density")).toString();
        if (!QStringList{QStringLiteral("compact"), QStringLiteral("comfortable"), QStringLiteral("spacious")}.contains(value))
            return bad(QStringLiteral("Choose Compact, Comfortable or Spacious."));
        cur.insert(QStringLiteral("density"), value);
    }
    for (const auto &key : {QStringLiteral("chat_scale"), QStringLiteral("animation_intensity")}) {
        if (!patch.contains(key))
            continue;
        const auto value = patch.value(key);
        const bool chat = key == QStringLiteral("chat_scale");
        const int percent = value.toInt();
        if (percent < (chat ? 85 : 50) || percent > (chat ? 140 : 100))
            return bad(QStringLiteral("Choose a percentage within the supported range."));
        cur.insert(key, percent);
    }
    if (patch.contains(QStringLiteral("ambient"))) {
        if (!patch.value(QStringLiteral("ambient")).isBool())
            return bad(QStringLiteral("Choose whether to show ambient effects."));
        cur.insert(QStringLiteral("ambient"), patch.value(QStringLiteral("ambient")));
    }
    if (patch.contains(QStringLiteral("boot"))) {
        if (!patch.value(QStringLiteral("boot")).isBool())
            return bad(QStringLiteral("boot must be true | false"));
        cur.insert(QStringLiteral("boot"), patch.value(QStringLiteral("boot")));
    }
    if (patch.contains(QStringLiteral("track"))) {
        if (!patch.value(QStringLiteral("track")).isBool())
            return bad(QStringLiteral("track must be true | false"));
        cur.insert(QStringLiteral("track"), patch.value(QStringLiteral("track")));
    }
    if (patch.contains(QStringLiteral("pins"))) {
        QJsonArray pins;
        QSet<QString> seen;
        for (const QJsonValue &v : patch.value(QStringLiteral("pins")).toArray()) {
            const QString id = v.toString().trimmed();
            if (!id.isEmpty() && !seen.contains(id) && pins.size() < 24) {
                seen.insert(id);
                pins.append(id);
            }
        }
        cur.insert(QStringLiteral("pins"), pins);
    }
    cur.insert(QStringLiteral("rev"), cur.value(QStringLiteral("rev")).toInt() + 1);
    QDir().mkpath(dataDir());
    QSaveFile f(dataDir() + QStringLiteral("/ui_prefs.json")); // atomic: a crash never loses prefs
    const QByteArray data = QJsonDocument(cur).toJson(QJsonDocument::Indented);
    if (!f.open(QIODevice::WriteOnly) || f.write(data) != data.size() || !f.commit())
        return Response::failure(req.id, QStringLiteral("store_error"), QStringLiteral("Cindro could not save your appearance settings."));
    m_uiPrefs = cur;
    broadcastAdminEvent(QStringLiteral("ui.prefs.changed"), cur);
    emit uiPrefsChanged(cur);
    return Response::success(req.id, cur);
}

} // namespace jarvis
