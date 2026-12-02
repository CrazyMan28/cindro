// E17: precedence (manual > rule), priority, overnight schedules + DST,
// calendar and signal rules, hysteresis, expiry; modes never touch the
// security policy (policy hash unchanged).
#include "jarvis/Modes.h"
#include "jarvis/PolicyStore.h"

#include <QCoreApplication>
#include <QCryptographicHash>
#include <QFile>
#include <QTemporaryDir>
#include <QTimeZone>
#include <cstdio>

using namespace jarvis;

namespace {
int g_fail = 0;
void check(bool c, const char *m)
{
    if (!c) { std::fprintf(stderr, "FAIL: %s\n", m); ++g_fail; }
}
qint64 at(int y, int mo, int d, int h, int mi, const char *tz = "Europe/Berlin")
{
    return QDateTime(QDate(y, mo, d), QTime(h, mi), QTimeZone(tz)).toMSecsSinceEpoch();
}
QByteArray hashFile(const QString &p)
{
    QFile f(p);
    f.open(QIODevice::ReadOnly);
    return QCryptographicHash::hash(f.readAll(), QCryptographicHash::Sha256);
}
}

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    ModeRule sleep;
    sleep.id = "sleep"; sleep.mode = "sleep"; sleep.startMin = 22 * 60 + 30; sleep.endMin = 7 * 60; sleep.priority = 1;
    ModeRule school;
    school.id = "school"; school.mode = "school"; school.days = {1, 2, 3, 4, 5}; school.startMin = 8 * 60; school.endMin = 15 * 60; school.priority = 2;
    ModeRule exam;
    exam.id = "exam"; exam.mode = "focus"; exam.kind = "calendar"; exam.calendarMatch = "exam"; exam.priority = 5;
    ModeRule drive;
    drive.id = "drive"; drive.mode = "driving"; drive.kind = "signal"; drive.signal = "driving"; drive.priority = 9;

    ResolverInput in;
    in.tz = "Europe/Berlin";
    in.rules = {sleep, school, exam, drive};
    in.nowMs = at(2026, 12, 2, 23, 0); // Wednesday night
    ResolvedMode r = ModeResolver::resolve(in);
    check(r.mode == "sleep" && r.source == "rule", "overnight rule active in the evening");
    check(QDateTime::fromMSecsSinceEpoch(r.until).toTimeZone(QTimeZone("Europe/Berlin")).time() == QTime(7, 0), "…until 07:00 next day");
    in.nowMs = at(2026, 12, 3, 6, 30);
    check(ModeResolver::resolve(in).mode == "sleep", "…and in the early morning");
    in.nowMs = at(2026, 12, 3, 9, 0); // Thursday school
    check(ModeResolver::resolve(in).mode == "school", "weekday school window");
    in.nowMs = at(2026, 12, 5, 9, 0); // Saturday
    check(ModeResolver::resolve(in).mode == "normal", "no school on Saturday");
    in.nowMs = at(2026, 12, 3, 9, 0);
    in.calendarNow = QJsonArray{QJsonObject{{"title", "Physics EXAM"}, {"end", double(at(2026, 12, 3, 11, 0))}}};
    r = ModeResolver::resolve(in);
    check(r.mode == "focus" && r.reason.contains("exam"), "a calendar rule with higher priority wins");
    in.activeSignals = {"driving"};
    check(ModeResolver::resolve(in).mode == "driving", "the highest priority rule wins");
    in.manual = ModeOverride{"away", 0, "user", "on holiday"};
    r = ModeResolver::resolve(in);
    check(r.mode == "away" && r.source == "manual", "manual beats every rule");
    in.manual = ModeOverride{"away", in.nowMs - 1, "user", ""};
    check(ModeResolver::resolve(in).mode == "driving", "an expired override no longer applies");
    // hysteresis
    in.manual.reset();
    in.calendarNow = {};
    in.activeSignals = {};
    in.lastMode = "driving";
    in.lastSwitchMs = in.nowMs - 60000;
    r = ModeResolver::resolve(in);
    check(r.mode == "driving" && r.source == "hysteresis", "an automatic change waits for the last one to settle");
    in.lastSwitchMs = in.nowMs - 10 * 60000;
    check(ModeResolver::resolve(in).mode == "school", "…then it changes");
    // DST: the sleep window still starts 22:30 local the day the clocks change
    ResolverInput dst;
    dst.tz = "Europe/Berlin";
    dst.rules = {sleep};
    dst.nowMs = at(2026, 10, 25, 22, 45);
    check(ModeResolver::resolve(dst).mode == "sleep", "DST day: 22:45 local is in the sleep window");
    dst.nowMs = at(2026, 10, 25, 22, 15);
    check(ModeResolver::resolve(dst).mode == "normal", "DST day: 22:15 is not");

    // ---- store + "modes never touch the policy" -------------------------------------
    QTemporaryDir td;
    PolicyStore ps(td.filePath("policy_v2.json"));
    ps.setMode("Ask");
    const QByteArray before = hashFile(td.filePath("policy_v2.json"));
    ModeStore ms;
    ms.setPath(td.filePath("modes.json"));
    QString err;
    PersonalMode gym;
    gym.name = "gym"; gym.label = "Gym"; gym.allowFrom = "critical";
    check(ms.define(gym, &err) && ms.mode("gym").has_value(), "custom mode");
    check(!ms.define(PersonalMode{"normal"}, &err), "normal can't be redefined");
    check(ms.setRule(sleep, &err) && !ms.setRule(ModeRule{"x", "nope"}, &err), "rules need an existing mode");
    ms.setManual(ModeOverride{"focus", 0, "user", "deep work"});
    ms.noteSwitch("focus", 1);
    ModeStore ms2;
    ms2.setPath(td.filePath("modes.json"));
    check(ms2.manual() && ms2.manual()->mode == "focus" && ms2.rules().size() == 1, "modes persist");
    check(hashFile(td.filePath("policy_v2.json")) == before, "modes never touch the security policy (policy hash unchanged)");

    if (g_fail == 0)
        std::fprintf(stderr, "modes_test: all checks passed\n");
    return g_fail == 0 ? 0 : 1;
}
