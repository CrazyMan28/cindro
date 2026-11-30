#include "jarvis/Modes.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QSaveFile>
#include <QTimeZone>

#include <algorithm>

namespace jarvis {

namespace {
QString s(const QJsonObject &o, const char *k) { return o.value(QString::fromLatin1(k)).toString(); }
QTimeZone zoneOf(const QString &tz)
{
    if (!tz.isEmpty()) {
        const QTimeZone z(tz.toUtf8());
        if (z.isValid())
            return z;
    }
    return QTimeZone::systemTimeZone();
}
} // namespace

QJsonObject PersonalMode::toJson() const
{
    return QJsonObject{{QStringLiteral("name"), name},         {QStringLiteral("label"), label},
                       {QStringLiteral("channels"), QJsonArray::fromStringList(channels)},
                       {QStringLiteral("allow_from"), allowFrom}, {QStringLiteral("hold_background"), holdBackground},
                       {QStringLiteral("digest_every_min"), digestEveryMin},
                       {QStringLiteral("background_budget_tokens"), backgroundBudgetTokens},
                       {QStringLiteral("layout_preset"), layoutPreset}, {QStringLiteral("cadence"), cadence}};
}

PersonalMode PersonalMode::fromJson(const QJsonObject &o)
{
    PersonalMode m;
    m.name = s(o, "name").trimmed().toLower();
    m.label = s(o, "label").isEmpty() ? m.name : s(o, "label");
    if (o.value(QStringLiteral("channels")).isArray()) {
        m.channels.clear();
        for (const QJsonValue &v : o.value(QStringLiteral("channels")).toArray())
            m.channels << v.toString();
    }
    m.allowFrom = s(o, "allow_from").isEmpty() ? QStringLiteral("high") : s(o, "allow_from");
    m.holdBackground = o.value(QStringLiteral("hold_background")).toBool();
    m.digestEveryMin = o.value(QStringLiteral("digest_every_min")).toInt();
    m.backgroundBudgetTokens = o.value(QStringLiteral("background_budget_tokens")).toInt();
    m.layoutPreset = s(o, "layout_preset");
    m.cadence = s(o, "cadence");
    return m;
}

QJsonObject ModeRule::toJson() const
{
    QJsonArray d;
    for (int x : days)
        d.append(x);
    return QJsonObject{{QStringLiteral("id"), id},         {QStringLiteral("mode"), mode},
                       {QStringLiteral("kind"), kind},     {QStringLiteral("priority"), priority},
                       {QStringLiteral("days"), d},        {QStringLiteral("start_min"), startMin},
                       {QStringLiteral("end_min"), endMin}, {QStringLiteral("calendar_match"), calendarMatch},
                       {QStringLiteral("signal"), signal}, {QStringLiteral("enabled"), enabled}};
}

ModeRule ModeRule::fromJson(const QJsonObject &o)
{
    ModeRule r;
    r.id = s(o, "id");
    r.mode = s(o, "mode").toLower();
    r.kind = s(o, "kind").isEmpty() ? QStringLiteral("schedule") : s(o, "kind");
    r.priority = o.value(QStringLiteral("priority")).toInt();
    for (const QJsonValue &v : o.value(QStringLiteral("days")).toArray())
        r.days << v.toInt();
    r.startMin = o.value(QStringLiteral("start_min")).toInt(-1);
    r.endMin = o.value(QStringLiteral("end_min")).toInt(-1);
    r.calendarMatch = s(o, "calendar_match");
    r.signal = s(o, "signal");
    r.enabled = o.value(QStringLiteral("enabled")).toBool(true);
    return r;
}

QJsonObject ResolvedMode::toJson() const
{
    return QJsonObject{{QStringLiteral("mode"), mode},           {QStringLiteral("source"), source},
                       {QStringLiteral("reason"), reason},       {QStringLiteral("rule_id"), ruleId},
                       {QStringLiteral("until"), until},         {QStringLiteral("next_transition"), nextTransition},
                       {QStringLiteral("next_mode"), nextMode}};
}

namespace {
// Is a schedule rule active at `local`, and when does it end / next start?
bool scheduleActive(const ModeRule &r, const QDateTime &local, qint64 *endsMs)
{
    if (r.startMin < 0 || r.endMin < 0 || r.startMin == r.endMin)
        return false;
    const int m = local.time().hour() * 60 + local.time().minute();
    const int dow = local.date().dayOfWeek();
    const bool overnight = r.startMin > r.endMin;
    auto dayOk = [&](int d) { return r.days.isEmpty() || r.days.contains(d); };
    bool active = false;
    QDate startDay = local.date();
    if (!overnight) {
        active = dayOk(dow) && m >= r.startMin && m < r.endMin;
    } else if (m >= r.startMin && dayOk(dow)) {
        active = true; // the evening part
    } else if (m < r.endMin) {
        const int prev = dow == 1 ? 7 : dow - 1; // the morning part belongs to yesterday's window
        active = dayOk(prev);
        startDay = local.date().addDays(-1);
    }
    if (active && endsMs) {
        QDate endDay = overnight && startDay == local.date() ? local.date().addDays(1) : local.date();
        *endsMs = QDateTime(endDay, QTime(r.endMin / 60, r.endMin % 60), local.timeZone()).toMSecsSinceEpoch();
    }
    return active;
}

qint64 nextStart(const ModeRule &r, const QDateTime &local)
{
    if (r.startMin < 0)
        return 0;
    for (int i = 0; i < 8; ++i) {
        const QDate d = local.date().addDays(i);
        if (!r.days.isEmpty() && !r.days.contains(d.dayOfWeek()))
            continue;
        const QDateTime cand(d, QTime(r.startMin / 60, r.startMin % 60), local.timeZone());
        if (cand > local)
            return cand.toMSecsSinceEpoch();
    }
    return 0;
}
} // namespace

ResolvedMode ModeResolver::resolve(const ResolverInput &in)
{
    ResolvedMode out;
    const QTimeZone zone = zoneOf(in.tz);
    const QDateTime local = QDateTime::fromMSecsSinceEpoch(in.nowMs).toTimeZone(zone);

    // the next scheduled change (for the indicator)
    for (const ModeRule &r : in.rules) {
        if (!r.enabled || r.kind != QStringLiteral("schedule"))
            continue;
        const qint64 ns = nextStart(r, local);
        if (ns > 0 && (out.nextTransition == 0 || ns < out.nextTransition)) {
            out.nextTransition = ns;
            out.nextMode = r.mode;
        }
    }

    // 1) a manual override wins (until it expires)
    if (in.manual && (in.manual->until == 0 || in.manual->until > in.nowMs)) {
        out.mode = in.manual->mode;
        out.source = QStringLiteral("manual");
        out.reason = in.manual->reason.isEmpty() ? QStringLiteral("you turned it on") : in.manual->reason;
        out.until = in.manual->until;
        if (out.until > 0 && (out.nextTransition == 0 || out.until < out.nextTransition)) {
            out.nextTransition = out.until;
            out.nextMode = QStringLiteral("normal");
        }
        return out;
    }

    // 2) rules: the highest priority active rule
    const ModeRule *best = nullptr;
    qint64 bestEnd = 0;
    for (const ModeRule &r : in.rules) {
        if (!r.enabled)
            continue;
        bool active = false;
        qint64 ends = 0;
        if (r.kind == QStringLiteral("schedule"))
            active = scheduleActive(r, local, &ends);
        else if (r.kind == QStringLiteral("calendar") && !r.calendarMatch.isEmpty()) {
            for (const QJsonValue &v : in.calendarNow) {
                const QJsonObject e = v.toObject();
                if (e.value(QStringLiteral("title")).toString().contains(r.calendarMatch, Qt::CaseInsensitive)) {
                    active = true;
                    ends = qint64(e.value(QStringLiteral("end")).toDouble());
                }
            }
        } else if (r.kind == QStringLiteral("signal"))
            active = in.activeSignals.contains(r.signal);
        if (active && (!best || r.priority > best->priority)) {
            best = &r;
            bestEnd = ends;
        }
    }
    ResolvedMode want;
    if (best) {
        want.mode = best->mode;
        want.source = QStringLiteral("rule");
        want.ruleId = best->id;
        want.until = bestEnd;
        want.reason = best->kind == QStringLiteral("schedule") ? QStringLiteral("scheduled")
                      : best->kind == QStringLiteral("calendar") ? QStringLiteral("you're in “%1”").arg(best->calendarMatch)
                                                                : QStringLiteral("your phone says %1").arg(best->signal);
    }
    want.nextTransition = out.nextTransition;
    want.nextMode = out.nextMode;
    if (best && bestEnd > 0 && (want.nextTransition == 0 || bestEnd < want.nextTransition)) {
        want.nextTransition = bestEnd;
        want.nextMode = QStringLiteral("normal");
    }

    // 3) hysteresis: an AUTOMATIC change waits until the last switch settled
    // (a signal flapping on/off doesn't thrash the mode).
    if (want.mode != in.lastMode && in.lastSwitchMs > 0
        && in.nowMs - in.lastSwitchMs < qint64(in.hysteresisMin) * 60000) {
        ResolvedMode keep = want;
        keep.mode = in.lastMode;
        keep.source = QStringLiteral("hysteresis");
        keep.reason = QStringLiteral("settling (changes at most every %1 min)").arg(in.hysteresisMin);
        return keep;
    }
    return want;
}

QVector<PersonalMode> ModeStore::builtins()
{
    auto mk = [](const char *n, const char *label, const char *allow, bool hold, const char *layout) {
        PersonalMode m;
        m.name = QString::fromLatin1(n);
        m.label = QString::fromUtf8(label);
        m.allowFrom = QString::fromLatin1(allow);
        m.holdBackground = hold;
        m.layoutPreset = QString::fromLatin1(layout);
        return m;
    };
    return {mk("normal", "Normal", "normal", false, ""), mk("focus", "Focus", "high", false, "minimal"),
            mk("sleep", "Sleep", "critical", true, "minimal"), mk("school", "School", "high", false, "minimal"),
            mk("driving", "Driving", "critical", false, "voice"), mk("away", "Away", "high", true, "")};
}

bool ModeStore::load()
{
    m_custom.clear();
    m_rules.clear();
    m_manual.reset();
    QFile f(m_path);
    if (m_path.isEmpty() || !f.open(QIODevice::ReadOnly))
        return false;
    const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
    for (const QJsonValue &v : o.value(QStringLiteral("modes")).toArray())
        m_custom << PersonalMode::fromJson(v.toObject());
    for (const QJsonValue &v : o.value(QStringLiteral("rules")).toArray())
        m_rules << ModeRule::fromJson(v.toObject());
    const QJsonObject man = o.value(QStringLiteral("manual")).toObject();
    if (!man.isEmpty())
        m_manual = ModeOverride{s(man, "mode"), qint64(man.value(QStringLiteral("until")).toDouble()), s(man, "by"), s(man, "reason")};
    m_lastMode = s(o, "last_mode").isEmpty() ? QStringLiteral("normal") : s(o, "last_mode");
    m_lastSwitch = qint64(o.value(QStringLiteral("last_switch")).toDouble());
    return true;
}

bool ModeStore::save() const
{
    if (m_path.isEmpty())
        return false;
    QJsonArray modes, rules;
    for (const PersonalMode &m : m_custom)
        modes.append(m.toJson());
    for (const ModeRule &r : m_rules)
        rules.append(r.toJson());
    QJsonObject o{{QStringLiteral("modes"), modes}, {QStringLiteral("rules"), rules},
                  {QStringLiteral("last_mode"), m_lastMode}, {QStringLiteral("last_switch"), m_lastSwitch}};
    if (m_manual)
        o.insert(QStringLiteral("manual"), QJsonObject{{QStringLiteral("mode"), m_manual->mode},
                                                       {QStringLiteral("until"), m_manual->until},
                                                       {QStringLiteral("by"), m_manual->by},
                                                       {QStringLiteral("reason"), m_manual->reason}});
    QDir().mkpath(QFileInfo(m_path).absolutePath());
    QSaveFile f(m_path);
    if (!f.open(QIODevice::WriteOnly))
        return false;
    f.write(QJsonDocument(o).toJson(QJsonDocument::Indented));
    return f.commit();
}

QVector<PersonalMode> ModeStore::modes() const
{
    QVector<PersonalMode> out = builtins();
    for (const PersonalMode &c : m_custom) {
        bool replaced = false;
        for (PersonalMode &b : out)
            if (b.name == c.name) {
                b = c;
                replaced = true;
            }
        if (!replaced)
            out << c;
    }
    return out;
}

std::optional<PersonalMode> ModeStore::mode(const QString &name) const
{
    for (const PersonalMode &m : modes())
        if (m.name == name)
            return m;
    return std::nullopt;
}

bool ModeStore::define(const PersonalMode &m, QString *err)
{
    static const QStringList levels = {QStringLiteral("low"), QStringLiteral("normal"), QStringLiteral("high"), QStringLiteral("critical")};
    if (m.name.isEmpty() || m.name == QStringLiteral("normal") || !levels.contains(m.allowFrom)) {
        if (err)
            *err = QStringLiteral("a mode needs a name (not \"normal\") and allow_from low|normal|high|critical");
        return false;
    }
    for (PersonalMode &c : m_custom)
        if (c.name == m.name) {
            c = m;
            return save();
        }
    m_custom << m;
    return save();
}

bool ModeStore::setRule(const ModeRule &r, QString *err)
{
    if (r.id.isEmpty() || !mode(r.mode)) {
        if (err)
            *err = QStringLiteral("a rule needs an id and an existing mode");
        return false;
    }
    if (r.kind == QStringLiteral("schedule") && (r.startMin < 0 || r.startMin >= 1440 || r.endMin < 0 || r.endMin >= 1440)) {
        if (err)
            *err = QStringLiteral("a schedule rule needs start/end between 00:00 and 23:59");
        return false;
    }
    for (ModeRule &x : m_rules)
        if (x.id == r.id) {
            x = r;
            return save();
        }
    m_rules << r;
    return save();
}

bool ModeStore::removeRule(const QString &id)
{
    const auto before = m_rules.size();
    m_rules.erase(std::remove_if(m_rules.begin(), m_rules.end(), [&](const ModeRule &r) { return r.id == id; }), m_rules.end());
    return m_rules.size() != before && save();
}

} // namespace jarvis
