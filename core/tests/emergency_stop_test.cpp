// ctest: E07.05 emergency-stop latch + scheduler pause.
//
//  * engage persists; a fresh instance (the restarted daemon) reads ENGAGED
//  * clear persists; the latch reads released afterwards
//  * a corrupt / non-boolean state file fails CLOSED (engaged)
//  * Scheduler::setPaused: tick fires nothing while paused; resuming skips the
//    runs that came due during the pause instead of replaying them

#include "jarvis/EmergencyStop.h"
#include "jarvis/Scheduler.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QFile>
#include <QTemporaryDir>

#include <cstdio>

using namespace jarvis;

namespace {
int g_failures = 0;
void check(bool cond, const char *msg)
{
    if (!cond) { std::fprintf(stderr, "FAIL: %s\n", msg); ++g_failures; }
    else { std::fprintf(stderr, "ok: %s\n", msg); }
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir tmp;
    const QString path = tmp.filePath(QStringLiteral("emergency_stop.json"));

    {
        EmergencyStop e(path);
        check(!e.load().engaged, "missing state file = released");
        QJsonObject report;
        report.insert(QStringLiteral("stopped_sessions"), 2);
        check(e.engage(QStringLiteral("user pressed stop"), QStringLiteral("device:phone-1"), report),
              "engage persisted");
        check(e.isEngaged() && e.state().since > 0, "engaged in memory with a timestamp");
        check((QFile(path).permissions() & (QFileDevice::ReadOther | QFileDevice::WriteOther)) == 0,
              "state file is owner-only");
    }
    {
        EmergencyStop e(path); // the daemon after a restart
        const EmergencyState &s = e.load();
        check(s.engaged && s.origin == QStringLiteral("device:phone-1") &&
                  s.lastReport.value(QStringLiteral("stopped_sessions")).toInt() == 2,
              "latch survives a restart with its report");
        const qint64 since = s.since;
        e.engage(QStringLiteral("again"), QStringLiteral("desktop"), {});
        check(e.state().since == since, "re-engaging keeps the original since");
        check(e.clear(QStringLiteral("desktop")), "clear persisted");
    }
    {
        EmergencyStop e(path);
        const EmergencyState &s = e.load();
        check(!s.engaged && s.clearedBy == QStringLiteral("desktop") && s.clearedAt > 0,
              "released state survives a restart");
    }
    {
        QFile f(path);
        f.open(QIODevice::WriteOnly | QIODevice::Truncate);
        f.write("{not json");
        f.close();
        EmergencyStop e(path);
        check(e.load().engaged && e.state().corrupt, "corrupt state file fails closed (engaged)");
        f.open(QIODevice::WriteOnly | QIODevice::Truncate);
        f.write("{\"engaged\":\"no\"}");
        f.close();
        check(e.load().engaged, "non-boolean engaged fails closed");
        check(e.clear(QStringLiteral("desktop")) && !e.load().engaged, "explicit clear recovers");
    }

    // --- scheduler pause -------------------------------------------------------
    {
        Scheduler sch;
        check(sch.open(tmp.filePath(QStringLiteral("sched.db")), QStringLiteral("es-sched")),
              "scheduler open");
        int fired = 0;
        sch.setFireCallback([&fired](const ScheduleRow &) { ++fired; return QStringLiteral("sid"); });
        const QString id = sch.create(QStringLiteral("hourly"), QStringLiteral("every 1h"),
                                      QStringLiteral("do it"));
        check(!id.isEmpty(), "schedule created");
        const qint64 next = sch.get(id)->nextRun;
        const QDateTime due = QDateTime::fromMSecsSinceEpoch(next + 1000);

        sch.setPaused(true);
        check(sch.isPaused(), "paused");
        check(sch.tick(due) == 0 && fired == 0, "nothing fires while paused");
        const QDateTime later = QDateTime::fromMSecsSinceEpoch(next + 3 * 3600 * 1000 + 1000);
        const int skipped = sch.setPaused(false, later);
        check(skipped == 1 && !sch.isPaused(), "resume skipped the missed run");
        check(sch.get(id)->nextRun > later.toMSecsSinceEpoch(), "next_run moved past resume time");
        check(sch.tick(later) == 0 && fired == 0, "no burst of stale runs after resume");
        check(sch.runNow(id).has_value() && fired == 1, "scheduler works normally after resume");
    }

    if (g_failures) {
        std::fprintf(stderr, "\n%d check(s) FAILED\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "\nall emergency stop checks passed\n");
    return 0;
}
