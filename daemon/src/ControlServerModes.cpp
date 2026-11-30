// E17 — personal modes on the daemon. The resolved mode feeds ONLY the
// NotificationRouter (holds), the AdmissionController (background work) and
// the UI (indicator with reason, next transition and override). Returning to
// normal flushes ONE consolidated backlog.

#include "ControlServer.h"

#include "jarvis/Config.h"

#include <QDateTime>
#include <QJsonDocument>
#include <QTimer>

namespace jarvis {

namespace {
bool isHuman(const QString &a) { return a == QStringLiteral("admin") || a.startsWith(QStringLiteral("device:")); }
QString str(const QJsonObject &o, const char *k) { return o.value(QString::fromLatin1(k)).toString(); }
int hhmm(const QString &s)
{
    const QStringList p = s.split(QLatin1Char(':'));
    return p.size() == 2 ? p[0].toInt() * 60 + p[1].toInt() : -1;
}
}

bool ControlServer::isModeMethod(const QString &m) { return m.startsWith(QStringLiteral("mode.")); }

void ControlServer::initModes()
{
    m_modes.setPath(Config::configDir() + QStringLiteral("/modes.json"));
    auto *t = new QTimer(this);
    t->setInterval(30000);
    connect(t, &QTimer::timeout, this, [this] { activeModeJson(QDateTime::currentMSecsSinceEpoch()); });
    t->start();
}

ResolvedMode ControlServer::resolveMode(qint64 nowMs)
{
    ResolverInput in;
    in.nowMs = nowMs;
    in.tz = m_proactiveCfg.value(QStringLiteral("tz")).toString();
    in.manual = m_modes.manual();
    in.rules = m_modes.rules();
    for (const QJsonValue &v : m_calendarCache) {
        const QJsonObject e = v.toObject();
        if (qint64(e.value(QStringLiteral("start")).toDouble()) <= nowMs && qint64(e.value(QStringLiteral("end")).toDouble()) > nowMs)
            in.calendarNow.append(e);
    }
    for (auto it = m_modeSignals.cbegin(); it != m_modeSignals.cend(); ++it)
        if (it.value() > nowMs)
            in.activeSignals << it.key();
    in.lastMode = m_modes.lastMode();
    in.lastSwitchMs = m_modes.lastSwitch();
    return ModeResolver::resolve(in);
}

// The active mode as JSON (empty when "normal"); notes switches + flushes.
QJsonObject ControlServer::activeModeJson(qint64 nowMs)
{
    const ResolvedMode r = resolveMode(nowMs);
    if (r.mode != m_modes.lastMode() && r.source != QStringLiteral("hysteresis")) {
        const QString was = m_modes.lastMode();
        m_modes.noteSwitch(r.mode, nowMs);
        broadcastAdminEvent(QStringLiteral("mode.changed"), r.toJson());
        emit notifyEvent(QJsonObject{{QStringLiteral("kind"), QStringLiteral("mode")}, {QStringLiteral("mode"), r.toJson()}});
        m_audit.record(QStringLiteral("mode.changed"), true, QStringLiteral("low"), QStringLiteral("%1 -> %2 (%3)").arg(was, r.mode, r.reason));
        if (r.mode == QStringLiteral("normal")) {
            // E17.03: back to normal = ONE consolidated backlog, not a flood
            const auto pm = m_modes.mode(was);
            Notification b = m_proactive.foldBacklog(nowMs, pm ? pm->label : was);
            if (!b.title.isEmpty())
                m_proactive.route(b, deliveryPolicy(), nowMs); // quiet hours still apply
            QTimer::singleShot(0, this, [this] { deliverNotifications(); });
        }
    }
    if (r.mode == QStringLiteral("normal"))
        return QJsonObject();
    QJsonObject o = r.toJson();
    if (const auto pm = m_modes.mode(r.mode)) {
        o.insert(QStringLiteral("allow_from"), pm->allowFrom);
        o.insert(QStringLiteral("hold_background"), pm->holdBackground);
        o.insert(QStringLiteral("label"), pm->label);
        o.insert(QStringLiteral("layout_preset"), pm->layoutPreset);
    }
    return o;
}

Response ControlServer::dispatchModes(const Request &req)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    const bool human = isHuman(currentActor());
    auto ok = [&](const QJsonObject &o) { return Response::success(req.id, o); };
    auto fail = [&](const QString &c, const QString &w) { return Response::failure(req.id, c, w); };
    bool attended = false;
    if (!human && (m == QStringLiteral("mode.set_override") || m == QStringLiteral("mode.clear_override")))
        if (auto it = m_intents.constFind(str(p, "session_id")); it != m_intents.constEnd())
            attended = !it->unattended();
    if (!human && !attended && m != QStringLiteral("mode.get_active") && m != QStringLiteral("mode.list"))
        return fail(QStringLiteral("forbidden"), QStringLiteral("forbidden: only you change your modes"));
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (m == QStringLiteral("mode.list")) {
        QJsonArray modes, rules;
        for (const PersonalMode &x : m_modes.modes())
            modes.append(x.toJson());
        for (const ModeRule &r : m_modes.rules())
            rules.append(r.toJson());
        return ok(QJsonObject{{QStringLiteral("modes"), modes}, {QStringLiteral("rules"), rules}});
    }
    if (m == QStringLiteral("mode.get_active")) {
        QJsonObject a = activeModeJson(now);
        if (a.isEmpty())
            a = resolveMode(now).toJson();
        if (const auto pm = m_modes.mode(a.value(QStringLiteral("mode")).toString()))
            a.insert(QStringLiteral("label"), pm->label);
        return ok(a);
    }
    if (m == QStringLiteral("mode.set_override")) {
        const QString mode = str(p, "mode").toLower();
        if (!m_modes.mode(mode))
            return fail(QStringLiteral("bad_request"), QStringLiteral("no such mode"));
        const int minutes = p.value(QStringLiteral("minutes")).toInt();
        // an override is a new decision: it applies at once (no hysteresis)
        m_modes.setManual(ModeOverride{mode, minutes > 0 ? now + qint64(minutes) * 60000 : 0, currentActor(), str(p, "reason")});
        m_modes.noteSwitch(m_modes.lastMode(), 0);
        return ok(activeModeJson(now).isEmpty() ? resolveMode(now).toJson() : activeModeJson(now));
    }
    if (m == QStringLiteral("mode.clear_override")) {
        m_modes.setManual(std::nullopt);
        m_modes.noteSwitch(m_modes.lastMode(), 0);
        const QJsonObject a = activeModeJson(now);
        return ok(a.isEmpty() ? resolveMode(now).toJson() : a);
    }
    if (m == QStringLiteral("mode.define")) {
        QString err;
        if (!m_modes.define(PersonalMode::fromJson(p.value(QStringLiteral("mode")).toObject()), &err))
            return fail(QStringLiteral("bad_request"), err);
        return ok(QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("mode.rules.set")) {
        QJsonObject ro = p.value(QStringLiteral("rule")).toObject();
        if (ro.contains(QStringLiteral("start")))
            ro.insert(QStringLiteral("start_min"), hhmm(str(ro, "start")));
        if (ro.contains(QStringLiteral("end")))
            ro.insert(QStringLiteral("end_min"), hhmm(str(ro, "end")));
        QString err;
        if (!m_modes.setRule(ModeRule::fromJson(ro), &err))
            return fail(QStringLiteral("bad_request"), err);
        return ok(QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("mode.rules.remove"))
        return ok(QJsonObject{{QStringLiteral("ok"), m_modes.removeRule(str(p, "id"))}});
    if (m == QStringLiteral("mode.signal")) {
        // the phone reports e.g. "driving" for N minutes
        const QString sig = str(p, "signal");
        if (sig.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("signal required"));
        if (p.value(QStringLiteral("on")).toBool(true))
            m_modeSignals.insert(sig, now + qint64(qBound(1, p.value(QStringLiteral("minutes")).toInt(30), 720)) * 60000);
        else
            m_modeSignals.remove(sig);
        const QJsonObject a = activeModeJson(now);
        return ok(a.isEmpty() ? resolveMode(now).toJson() : a);
    }
    return fail(QStringLiteral("unknown_method"), m);
}

} // namespace jarvis
