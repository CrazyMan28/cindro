// ctest: Scheduler cron/at/interval next-run calc + a create+tick fire roundtrip.

#include "jarvis/Scheduler.h"
#include "jarvis/Proactive.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QTemporaryDir>
#include <QSqlDatabase>
#include <QSqlQuery>
#include <QTimeZone>

#include <cstdio>

using jarvis::CronSpec;
using jarvis::ScheduleRow;
using jarvis::Scheduler;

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

    // --- CronSpec::parse + nextAfter --------------------------------------

    // "every 5m" -> interval of 300s.
    {
        const CronSpec s = CronSpec::parse(QStringLiteral("every 5m"));
        check(s.valid() && s.kind == CronSpec::Kind::Interval, "'every 5m' parses as interval");
        check(s.intervalSecs == 300, "'every 5m' = 300s");
        const QDateTime base(QDate(2026, 6, 22), QTime(10, 0, 0));
        const QDateTime next = s.nextAfter(base);
        check(next == base.addSecs(300), "interval nextAfter = base+300s");
    }
    {
        const CronSpec s = CronSpec::parse(QStringLiteral("every 2 hours"));
        check(s.valid() && s.intervalSecs == 7200, "'every 2 hours' = 7200s");
    }
    {
        const CronSpec s = CronSpec::parse(QStringLiteral("every 30 seconds"));
        check(s.valid() && s.intervalSecs == 30, "'every 30 seconds' = 30s");
    }

    // "at HH:MM" -> next daily clock time.
    {
        const CronSpec s = CronSpec::parse(QStringLiteral("at 09:30"));
        check(s.valid() && s.kind == CronSpec::Kind::DailyAt, "'at 09:30' parses as daily");
        // From 08:00 same day -> 09:30 same day.
        const QDateTime from1(QDate(2026, 6, 22), QTime(8, 0, 0));
        const QDateTime n1 = s.nextAfter(from1);
        check(n1.date() == from1.date() && n1.time() == QTime(9, 30),
              "'at 09:30' from 08:00 -> 09:30 same day");
        // From 10:00 same day -> 09:30 NEXT day.
        const QDateTime from2(QDate(2026, 6, 22), QTime(10, 0, 0));
        const QDateTime n2 = s.nextAfter(from2);
        check(n2.date() == from2.date().addDays(1) && n2.time() == QTime(9, 30),
              "'at 09:30' from 10:00 -> 09:30 next day");
    }

    // Natural daily forms users actually type must ALSO parse as DailyAt.
    for (const char *expr : {"every day 09:00", "daily 9:00", "daily at 09:00",
                             "every day at 9:00", "9:00"}) {
        const CronSpec s = CronSpec::parse(QString::fromLatin1(expr));
        check(s.valid() && s.kind == CronSpec::Kind::DailyAt && s.atHour == 9
                  && s.atMinute == 0,
              expr);
    }

    // 5-field cron: "0 9 * * 1" = 09:00 every Monday.
    {
        const CronSpec s = CronSpec::parse(QStringLiteral("0 9 * * 1"));
        check(s.valid() && s.kind == CronSpec::Kind::Cron, "'0 9 * * 1' parses as cron");
        // 2026-06-22 is a Monday. From Sun 2026-06-21 12:00 -> Mon 06-22 09:00.
        const QDateTime from(QDate(2026, 6, 21), QTime(12, 0, 0));
        const QDateTime n = s.nextAfter(from);
        check(n.date() == QDate(2026, 6, 22) && n.time() == QTime(9, 0),
              "'0 9 * * 1' next Monday 09:00");
        check(n.date().dayOfWeek() == 1, "matched day is a Monday");
    }

    // 5-field cron with a step: "*/15 * * * *" = every 15 minutes.
    {
        const CronSpec s = CronSpec::parse(QStringLiteral("*/15 * * * *"));
        check(s.valid(), "'*/15 * * * *' parses");
        const QDateTime from(QDate(2026, 6, 22), QTime(10, 7, 0));
        const QDateTime n = s.nextAfter(from);
        check(n.time() == QTime(10, 15), "'*/15' from 10:07 -> 10:15");
    }

    // 5-field cron list+range: "30 8-9 * * *".
    {
        const CronSpec s = CronSpec::parse(QStringLiteral("30 8-9 * * *"));
        check(s.valid(), "'30 8-9 * * *' parses");
        const QDateTime from(QDate(2026, 6, 22), QTime(8, 45, 0));
        const QDateTime n = s.nextAfter(from);
        check(n.time() == QTime(9, 30), "'30 8-9' from 08:45 -> 09:30");
    }

    // Garbage / out-of-range is invalid.
    check(!CronSpec::parse(QStringLiteral("not a schedule")).valid(),
          "garbage expression is invalid");
    check(!CronSpec::parse(QStringLiteral("at 25:00")).valid(), "'at 25:00' rejected");
    check(!CronSpec::parse(QStringLiteral("99 * * * *")).valid(),
          "out-of-range cron minute rejected");

    // --- create + tick fire roundtrip (temp DB) ---------------------------
    {
        QTemporaryDir tmp;
        check(tmp.isValid(), "temp dir created");
        const QString dbPath = tmp.path() + QStringLiteral("/sched_test.db");

        Scheduler sched;
        check(sched.open(dbPath, QStringLiteral("sched-test-conn")), "scheduler open + migrate");

        int fireCount = 0;
        ScheduleRow firedRow;
        sched.setFireCallback([&](const ScheduleRow &r) -> QString {
            ++fireCount;
            firedRow = r;
            return QStringLiteral("sess_fake");
        });

        // A job due right now: "every 1m" with next_run forced into the past via
        // a create then an immediate tick at now+2min.
        const QString id = sched.create(QStringLiteral("ping"), QStringLiteral("every 1m"),
                                        QStringLiteral("say hi"), QStringLiteral("codex"));
        check(!id.isEmpty(), "create returns an id");
        check(sched.list().size() == 1, "list has the new schedule");

        auto row = sched.get(id);
        check(row && row->nextRun > 0, "new enabled job has a next_run");
        check(row && row->cron == QStringLiteral("every 1m"), "cron stored verbatim");

        // Tick well after next_run => the job fires.
        const QDateTime later =
            QDateTime::fromMSecsSinceEpoch(row->nextRun).addSecs(5);
        const int fired = sched.tick(later);
        check(fired == 1, "tick fires the due job");
        check(fireCount == 1, "fire callback was invoked once");
        check(firedRow.prompt == QStringLiteral("say hi"), "fired row carries the prompt");

        // last_run set, next_run advanced past 'later'.
        auto row2 = sched.get(id);
        check(row2 && row2->lastRun > 0, "last_run recorded");
        check(row2 && row2->nextRun > later.toMSecsSinceEpoch(), "next_run advanced");

        // Disabling clears next_run and stops firing.
        check(sched.setEnabled(id, false), "set_enabled(false) ok");
        auto row3 = sched.get(id);
        check(row3 && !row3->enabled && row3->nextRun == 0, "disabled job unscheduled");
        const int fired2 = sched.tick(later.addSecs(600));
        check(fired2 == 0, "disabled job does not fire");

        // schedule.run_now: manual fire works even while disabled, stamps
        // last_run, and leaves next_run untouched (a manual run must not
        // shift the configured cadence — tick() owns next_run advancement).
        const qint64 lastBefore = row3 ? row3->lastRun : 0;
        const auto manualSid = sched.runNow(id, later.addSecs(1200));
        check(manualSid.has_value(), "runNow finds the schedule");
        check(manualSid && *manualSid == QStringLiteral("sess_fake"),
              "runNow returns the fire callback's session id");
        check(fireCount == 2, "runNow invoked the fire callback (even disabled)");
        auto row4 = sched.get(id);
        check(row4 && row4->lastRun > lastBefore, "runNow stamps last_run");
        check(row4 && row3 && row4->nextRun == row3->nextRun,
              "runNow leaves next_run untouched");
        check(!sched.runNow(QStringLiteral("sched_nope")).has_value(),
              "runNow unknown id returns nullopt");

        // Remove.
        check(sched.remove(id), "remove existing schedule");
        check(sched.list().isEmpty(), "list empty after remove");
        check(!sched.remove(QStringLiteral("sched_nope")), "remove unknown id false");

        // Bad expression rejected by create.
        check(sched.create(QStringLiteral("bad"), QStringLiteral("whenever"),
                           QStringLiteral("x")).isEmpty(),
              "create rejects an unparseable expression");
    }

    // --- webhook trigger + workflow columns -------------------------------
    {
        const CronSpec w = CronSpec::parse(QStringLiteral("webhook"));
        check(w.valid() && w.kind == CronSpec::Kind::Webhook, "'webhook' parses as Webhook kind");
        check(!w.nextAfter(QDateTime::currentDateTime()).isValid(),
              "webhook nextAfter is invalid (never timer-scheduled)");
    }
    {
        QTemporaryDir tmp;
        const QString dbPath = tmp.path() + QStringLiteral("/wf_test.db");
        Scheduler sched;
        check(sched.open(dbPath, QStringLiteral("wf-test-conn")), "workflow: scheduler open");

        int fireCount = 0;
        sched.setFireCallback([&](const ScheduleRow &) -> QString {
            ++fireCount;
            return QStringLiteral("sess_wf");
        });

        // A cron workflow carrying target + report thread.
        const QString cid = sched.create(
            QStringLiteral("nightly-runner-check"), QStringLiteral("0 2 * * *"),
            QStringLiteral("check runner"), QStringLiteral("api"),
            QStringLiteral("mistral-large-latest"), QString(), true,
            QStringLiteral("ci-runner-104"), QStringLiteral("Workflows"), QString());
        check(!cid.isEmpty(), "workflow: cron workflow created");
        auto crow = sched.get(cid);
        check(crow && crow->targetRef == QStringLiteral("ci-runner-104"), "workflow: target persisted");
        check(crow && crow->reportThread == QStringLiteral("Workflows"), "workflow: report thread persisted");
        check(crow && crow->nextRun > 0, "workflow: cron workflow has a next_run");
        {
            const QJsonObject j = crow->toJson();
            check(j.value(QStringLiteral("target")).toString() == QStringLiteral("ci-runner-104"),
                  "workflow: toJson emits target");
            check(j.value(QStringLiteral("report_thread")).toString() == QStringLiteral("Workflows"),
                  "workflow: toJson emits report_thread");
            check(!j.contains(QStringLiteral("webhook_token")) && !j.contains(QStringLiteral("token")),
                  "workflow: toJson NEVER emits the webhook token");
        }

        // A webhook workflow: valid, stored, but never fires on a tick.
        const QString wid = sched.create(
            QStringLiteral("deploy-hook"), QStringLiteral("webhook"),
            QStringLiteral("handle deploy"), QString(), QString(), QString(), true,
            QString(), QStringLiteral("Workflows"), QStringLiteral("secret-token-xyz"));
        check(!wid.isEmpty(), "workflow: webhook workflow created (webhook is a valid trigger)");
        auto wrow = sched.get(wid);
        check(wrow && wrow->nextRun == 0, "workflow: webhook workflow is never timer-scheduled");
        check(wrow && wrow->webhookToken == QStringLiteral("secret-token-xyz"),
              "workflow: webhook token stored");

        // Anchor both ticks to the scheduled occurrence so the "before" tick
        // stays before it even when CI runs just before 02:00.
        const QDateTime cronFire = QDateTime::fromMSecsSinceEpoch(crow->nextRun);
        const QDateTime soon = cronFire.addSecs(-1);
        sched.tick(soon);
        check(fireCount == 0, "workflow: tick before next_run fires nothing");

        // Now tick genuinely PAST the cron workflow's actual computed next_run
        // (read back from the row, not a hardcoded wall-clock time) and confirm
        // the cron fires exactly once while the webhook workflow is completely
        // untouched. This is what actually proves "webhook never fires on a
        // timer tick" as opposed to "nothing happened to be due yet".
        const QDateTime pastCronFire = cronFire.addSecs(60);
        const int firedPastCron = sched.tick(pastCronFire);
        check(firedPastCron == 1 && fireCount == 1,
              "workflow: a tick past the cron's next_run fires only the cron (fireCount==1)");
        auto crowAfterFire = sched.get(cid);
        check(crowAfterFire && crowAfterFire->lastRun > 0,
              "workflow: cron row's last_run is stamped after firing");
        auto wrowAfterFire = sched.get(wid);
        check(wrowAfterFire && wrowAfterFire->lastRun == 0 && wrowAfterFire->nextRun == 0,
              "workflow: webhook row is untouched (last_run/next_run still 0) by a tick past the cron's fire time");

        // runNow fires the webhook workflow through the normal fire path.
        const auto sid = sched.runNow(wid);
        check(sid.has_value() && fireCount == 2, "workflow: runNow fires the webhook workflow");
    }

    // --- schedule.update: partial-update semantics -------------------------
    {
        QTemporaryDir tmp;
        const QString dbPath = tmp.path() + QStringLiteral("/update_test.db");
        Scheduler sched;
        check(sched.open(dbPath, QStringLiteral("update-test-conn")),
              "update: scheduler open");

        const QString id = sched.create(
            QStringLiteral("orig-name"), QStringLiteral("every 5m"),
            QStringLiteral("orig prompt"), QStringLiteral("codex"),
            QStringLiteral("orig-model"), QStringLiteral("coder"), true,
            QStringLiteral("orig-target"), QStringLiteral("orig-thread"));
        check(!id.isEmpty(), "update: schedule created");

        // Update ONLY the prompt: cron/model/name/etc must be unchanged.
        check(sched.update(id, std::nullopt, std::nullopt,
                          QString(QStringLiteral("new prompt"))),
              "update: prompt-only update succeeds");
        {
            auto row = sched.get(id);
            check(row && row->prompt == QStringLiteral("new prompt"),
                  "update: prompt changed");
            check(row && row->cron == QStringLiteral("every 5m"),
                  "update: prompt-only update leaves cron unchanged");
            check(row && row->model == QStringLiteral("orig-model"),
                  "update: prompt-only update leaves model unchanged");
            check(row && row->name == QStringLiteral("orig-name"),
                  "update: prompt-only update leaves name unchanged");
            check(row && row->targetRef == QStringLiteral("orig-target"),
                  "update: prompt-only update leaves target unchanged");
        }

        // Update ONLY the model: prompt/cron must stay exactly as set above.
        check(sched.update(id, std::nullopt, std::nullopt, std::nullopt,
                          std::nullopt, QString(QStringLiteral("new-model"))),
              "update: model-only update succeeds");
        {
            auto row = sched.get(id);
            check(row && row->model == QStringLiteral("new-model"),
                  "update: model changed");
            check(row && row->prompt == QStringLiteral("new prompt"),
                  "update: model-only update leaves prompt (from prior update) unchanged");
            check(row && row->cron == QStringLiteral("every 5m"),
                  "update: model-only update leaves cron unchanged");
        }

        // Update the cron: next_run must be recomputed from the new expression.
        {
            auto before = sched.get(id);
            check(sched.update(id, std::nullopt,
                              QString(QStringLiteral("every 1m"))),
                  "update: cron update succeeds");
            auto after = sched.get(id);
            check(after && after->cron == QStringLiteral("every 1m"),
                  "update: cron changed");
            check(after && before && after->nextRun != before->nextRun,
                  "update: changing cron recomputes next_run");
        }

        // webhook_token is never touched by update (no parameter accepts it).
        check(sched.get(id) && sched.get(id)->webhookToken.isEmpty(),
              "update: webhook_token stays empty/untouched (no such param exists)");

        // Unknown id fails.
        check(!sched.update(QStringLiteral("sched_nope"), std::nullopt, std::nullopt,
                           QString(QStringLiteral("x"))),
              "update: unknown id returns false");

        // An unparseable new cron is rejected and leaves the row untouched.
        {
            auto before = sched.get(id);
            check(!sched.update(id, std::nullopt, QString(QStringLiteral("whenever"))),
                  "update: unparseable cron rejected");
            auto after = sched.get(id);
            check(after && before && after->cron == before->cron,
                  "update: rejected cron leaves the row's cron unchanged");
        }

        // A blank name falls back to the row's (current) cron, mirroring
        // create()'s "name.isEmpty() ? cronExpr : name" convention — a
        // schedule row's name must never end up blank.
        {
            check(sched.update(id, QString()), "update: blank-name update succeeds");
            auto row = sched.get(id);
            check(row && !row->name.isEmpty() && row->name == row->cron,
                  "update: blank name falls back to the row's cron, never stored blank");
        }

        // Changing cron AND blanking name in the SAME call: the fallback must
        // use the NEW cron, not the stale pre-update one.
        {
            check(sched.update(id, QString(), QString(QStringLiteral("every 7m"))),
                  "update: simultaneous cron-change + blank-name update succeeds");
            auto row = sched.get(id);
            check(row && row->cron == QStringLiteral("every 7m"),
                  "update: cron changed in the combined call");
            check(row && row->name == QStringLiteral("every 7m"),
                  "update: blank-name fallback reflects the NEW cron, not the stale one");
        }
    }

    // --- schedule.update: cannot convert a token-less row to webhook --------
    {
        QTemporaryDir tmp;
        const QString dbPath = tmp.path() + QStringLiteral("/update_webhook_test.db");
        Scheduler sched;
        check(sched.open(dbPath, QStringLiteral("update-webhook-test-conn")),
              "update-webhook: scheduler open");

        // A plain cron schedule with NO webhook token.
        const QString id = sched.create(QStringLiteral("plain"), QStringLiteral("every 5m"),
                                        QStringLiteral("do thing"));
        check(!id.isEmpty(), "update-webhook: plain schedule created");

        // Attempting to flip its trigger to "webhook" via update must be
        // rejected — there is no way to mint a token through update() (it
        // takes no webhookToken parameter at all), so silently allowing this
        // would produce a permanently unfireable webhook workflow.
        check(!sched.update(id, std::nullopt, QString(QStringLiteral("webhook"))),
              "update-webhook: converting a token-less row to webhook is rejected");
        auto row = sched.get(id);
        check(row && row->cron == QStringLiteral("every 5m"),
              "update-webhook: rejected conversion leaves the row's cron unchanged");

        // A row created WITH a webhook token can still have its cron updated
        // to something else (moving away from webhook is fine) — but the
        // stored token MUST be invalidated in the same update. Nothing
        // downstream (fire_webhook() in tools_workflows.py) ever re-checks
        // the row's current trigger kind before honoring a stored token — it
        // only checks token-match + enabled — so leaving the token live
        // would let a holder of the old webhook URL keep firing the
        // "converted" row forever.
        const QString wid = sched.create(QStringLiteral("hook"), QStringLiteral("webhook"),
                                         QStringLiteral("handle it"), QString(), QString(),
                                         QString(), true, QString(), QString(),
                                         QStringLiteral("tok-abc"));
        check(!wid.isEmpty(), "update-webhook: webhook schedule created");
        check(sched.update(wid, std::nullopt, QString(QStringLiteral("every 10m"))),
              "update-webhook: moving an existing webhook row AWAY from webhook is allowed");
        auto wrow = sched.get(wid);
        check(wrow && wrow->cron == QStringLiteral("every 10m"),
              "update-webhook: cron changed away from webhook");
        check(wrow && wrow->webhookToken.isEmpty(),
              "update-webhook: converting away from webhook clears the now-dead token");

        // Converting BACK to webhook via update() alone must still be
        // rejected — the token is now empty (cleared above), so the
        // existing token-less guard applies exactly as it would for any
        // other never-had-a-token row. Minting a fresh token requires
        // workflow_create, not update().
        check(!sched.update(wid, std::nullopt, QString(QStringLiteral("webhook"))),
              "update-webhook: converting back to webhook after the token was cleared is rejected");
        auto wrow2 = sched.get(wid);
        check(wrow2 && wrow2->cron == QStringLiteral("every 10m"),
              "update-webhook: rejected re-conversion leaves cron unchanged");
        check(wrow2 && wrow2->webhookToken.isEmpty(),
              "update-webhook: rejected re-conversion leaves the token empty (not resurrected)");

        // A non-cron update (e.g. a rename) on a row that is STILL a webhook
        // trigger must NOT clear its token — only a cron change that actually
        // converts the trigger away from webhook does.
        const QString wid2 = sched.create(QStringLiteral("hook2"), QStringLiteral("webhook"),
                                          QStringLiteral("handle it 2"), QString(), QString(),
                                          QString(), true, QString(), QString(),
                                          QStringLiteral("tok-def"));
        check(!wid2.isEmpty(), "update-webhook: second webhook schedule created");
        check(sched.update(wid2, QString(QStringLiteral("renamed hook"))),
              "update-webhook: name-only update on a still-webhook row succeeds");
        auto wrow3 = sched.get(wid2);
        check(wrow3 && wrow3->cron == QStringLiteral("webhook"),
              "update-webhook: name-only update leaves the trigger as webhook");
        check(wrow3 && wrow3->webhookToken == QStringLiteral("tok-def"),
              "update-webhook: name-only update leaves the still-live token intact");
    }

    // ---- E15.02/E15.03: time zones + DST, one-off, fire-once, catch-up ----------
    {
        const QString central = QStringLiteral("America/Chicago");
        const QDateTime dec = QDateTime::fromString(QStringLiteral("2026-12-01T19:07:00Z"), Qt::ISODate);
        const QString relative = CronSpec::resolveWhen(QStringLiteral("in 5 minutes"), dec, central);
        check(relative == QStringLiteral("once 2026-12-01T19:12:00.000Z"),
              "five minutes after 1:07 PM CST resolves to 19:12 UTC");
        check(CronSpec::resolveWhen(relative, dec.addSecs(30), central) == relative,
              "waiting for approval never shifts the resolved trigger");
        check(CronSpec::resolveWhen(QStringLiteral("once 2026-12-01 13:12"), dec, central) == relative,
              "a one-off local clock time resolves in the requested zone");
        const QDateTime spring = QDateTime::fromString(QStringLiteral("2027-03-14T07:58:00Z"), Qt::ISODate);
        check(CronSpec::resolveWhen(QStringLiteral("in 5 minutes"), spring, central) ==
                  QStringLiteral("once 2027-03-14T08:03:00.000Z"),
              "a relative delay uses elapsed time across the spring DST shift");
        check(CronSpec::resolveWhen(QStringLiteral("once 2027-03-14 02:30"), spring, central).isEmpty(),
              "a nonexistent local time is refused");
        const QDateTime summer = QDateTime::fromString(QStringLiteral("2027-07-10T18:00:00Z"), Qt::ISODate);
        check(CronSpec::resolveWhen(QStringLiteral("once 2027-07-10 13:12"), summer, central) ==
                  QStringLiteral("once 2027-07-10T18:12:00.000Z"),
              "Central wall-clock time uses its daylight-saving offset in summer");
        const QDateTime fall = QDateTime::fromString(QStringLiteral("2027-11-07T06:59:59Z"), Qt::ISODate);
        const auto step = CronSpec::parse(QStringLiteral("0 1 * * *")).nextAfter(fall, central);
        check(step == QDateTime::fromString(QStringLiteral("2027-11-07T07:00:00Z"), Qt::ISODate),
              "cron advances across a repeated local hour without jumping backwards");
#if QT_VERSION >= QT_VERSION_CHECK(6, 7, 0)
        check(CronSpec::resolveWhen(QStringLiteral("once 2027-11-07 01:15"), fall.addSecs(-3600), central).isEmpty(),
              "an ambiguous one-off time requires an offset");
#endif

        // DST: a 07:00 Europe/Berlin daily stays 07:00 local across the change
        // (Berlin leaves summer time on 2026-10-25).
        const CronSpec daily = CronSpec::parse(QStringLiteral("07:00"));
        const QTimeZone berlin("Europe/Berlin");
        const QDateTime before(QDate(2026, 10, 24), QTime(6, 0), berlin);
        const QDateTime n1 = daily.nextAfter(before, QStringLiteral("Europe/Berlin"));
        const QDateTime n2 = daily.nextAfter(n1, QStringLiteral("Europe/Berlin"));
        check(n2.toTimeZone(berlin).time() == QTime(7, 0) && n2.toTimeZone(berlin).date() == QDate(2026, 10, 25),
              "DST: the 07:00 after the change is still 07:00 local");
        check(n1.secsTo(n2) == 25 * 3600, "DST: the 'long' day between two 07:00s is 25 h");
        const CronSpec once = CronSpec::parse(QStringLiteral("once 2026-12-01 09:30"));
        check(once.kind == CronSpec::Kind::Once, "once parses");
        const QDateTime o1 = once.nextAfter(QDateTime(QDate(2026, 11, 30), QTime(0, 0), berlin), QStringLiteral("Europe/Berlin"));
        check(o1.toTimeZone(berlin) == QDateTime(QDate(2026, 12, 1), QTime(9, 30), berlin), "once at the right instant in its zone");
        check(!once.nextAfter(o1.addSecs(1), QStringLiteral("Europe/Berlin")).isValid(), "once never repeats");
        check(!Scheduler::validTz(QStringLiteral("Mars/Olympus")) && Scheduler::validTz(QStringLiteral("America/New_York")),
              "IANA zones validated");

        QTemporaryDir tmp;
        Scheduler sched;
        check(sched.open(tmp.filePath("s.db"), QStringLiteral("e15-conn")), "e15: open");
        int fires = 0;
        sched.setFireCallback([&](const ScheduleRow &) { ++fires; return QStringLiteral("sess"); });
        const QString zoneId = QStringLiteral("Europe/Berlin");
        const QString zoned = sched.create(QStringLiteral("daily summary"), QStringLiteral("0 7 * * *"),
            QStringLiteral("summarize today"), {}, {}, {}, true, {}, {}, {}, zoneId);
        const auto zonedRow = sched.get(zoned);
        check(zonedRow && zonedRow->tz == zoneId &&
              QDateTime::fromMSecsSinceEpoch(zonedRow->nextRun, berlin).time() == QTime(7, 0),
              "ordinary schedule saves its zone and calculates local wall time");
        check(sched.create(QStringLiteral("invalid zone"), QStringLiteral("0 7 * * *"),
            QStringLiteral("summarize today"), {}, {}, {}, true, {}, {}, {}, QStringLiteral("Mars/Olympus")).isEmpty(),
              "ordinary schedule rejects an invalid zone");
        check(sched.remove(zoned), "remove test schedule before catch-up probes");
        // one-off check-in fires exactly once
        check(sched.create(QStringLiteral("past check-in"), QStringLiteral("once 1970-01-01T00:00:00Z"),
                           QStringLiteral("how is it going?")).isEmpty(), "past one-off schedules are rejected");
        const QString oneoff = sched.create(QStringLiteral("check-in"), QStringLiteral("in 5 minutes"),
            QStringLiteral("how is it going?"), {}, {}, {}, true, {}, {}, {}, zoneId, QStringLiteral("once"),
            QStringLiteral("exec"), QStringLiteral("checkin"));
        const auto stored = sched.get(oneoff);
        check(stored && stored->kind == QStringLiteral("checkin") && stored->tz == zoneId,
              "relative one-off and its options are persisted together");
        const QDateTime due = QDateTime::fromMSecsSinceEpoch(stored ? stored->nextRun : 0);
        QSqlQuery fix(QSqlDatabase::database(QStringLiteral("e15-conn")));
        check(sched.tick(due) == 1 && sched.tick(due.addSecs(60)) == 0 && fires == 1, "a one-off check-in fires once");
        check(sched.get(oneoff) && !sched.get(oneoff)->enabled, "…and is then off");
        check(!sched.setEnabled(oneoff, true) || sched.tick(due.addSecs(60)) == 0,
              "a manually repeated tick cannot cause a second one-off fire");

        // crash between persist and fire: the claimed key blocks a second fire
        const QString daily2 = sched.create(QStringLiteral("brief"), QStringLiteral("07:00"), QStringLiteral("brief"));
        const qint64 slot = QDateTime(QDate(2026, 12, 2), QTime(7, 0), berlin).toMSecsSinceEpoch();
        fix.exec(QStringLiteral("UPDATE schedules SET next_run=%1, tz='Europe/Berlin' WHERE id='%2'").arg(slot).arg(daily2));
        fix.exec(QStringLiteral("INSERT INTO schedule_fires (id, scheduled_ts, fired_at) VALUES ('%1', %2, 1)").arg(daily2).arg(slot));
        fires = 0;
        sched.tick(QDateTime::fromMSecsSinceEpoch(slot + 30000));
        check(fires == 0, "crash-between: an already-claimed slot never fires twice");
        check(sched.get(daily2)->nextRun > slot, "…and the schedule still moves on");

        sched.setEnabled(daily2, false);
        // catch-up: skip vs within:N for a job that is 8 hours late
        const QString late = sched.create(QStringLiteral("late"), QStringLiteral("07:00"), QStringLiteral("x"));
        sched.setOptions(late, QString(), QStringLiteral("skip"), QString(), QString());
        const qint64 lateSlot = QDateTime(QDate(2026, 12, 3), QTime(7, 0)).toMSecsSinceEpoch();
        fix.exec(QStringLiteral("UPDATE schedules SET next_run=%1 WHERE id='%2'").arg(lateSlot).arg(late));
        fires = 0;
        sched.tick(QDateTime::fromMSecsSinceEpoch(lateSlot + 8 * 3600000LL));
        check(fires == 0, "catch-up skip: a stale 07:00 briefing doesn't fire at 15:00");
        sched.setOptions(late, QString(), QStringLiteral("within:600"), QString(), QString());
        fix.exec(QStringLiteral("UPDATE schedules SET next_run=%1 WHERE id='%2'").arg(lateSlot + 86400000LL).arg(late));
        sched.tick(QDateTime::fromMSecsSinceEpoch(lateSlot + 86400000LL + 8 * 3600000LL));
        check(fires == 1, "catch-up within:600 fires an 8 h late job once");
    }

    // Signed local moments can be normalized to one absolute instant.
    {
        const QString central = QStringLiteral("America/Chicago");
        const QDateTime request(QDate(2026, 12, 1), QTime(19, 7), QTimeZone::UTC);
        const auto relative = CronSpec::parse(request.addSecs(5 * 60).toString(Qt::ISODateWithMs));
        check(relative.nextAfter(request, central) ==
              QDateTime(QDate(2026, 12, 1), QTime(19, 12), QTimeZone::UTC),
              "five minutes after 13:07 Central on December 1 is 19:12 UTC");
        check(!relative.nextAfter(request.addSecs(5 * 60), central).isValid(),
              "an elapsed request-relative instant has no later occurrence");
        const QDateTime beforeSpring(QDate(2026, 3, 8), QTime(6, 0), QTimeZone::UTC);
        check(!CronSpec::parse(QStringLiteral("once 2026-03-08 02:30")).nextAfter(beforeSpring, central).isValid(),
              "a nonexistent one-shot local time is rejected");
        const QDateTime firstValid(QDate(2026, 3, 8), QTime(8, 0), QTimeZone::UTC);
        check(CronSpec::parse(QStringLiteral("daily 02:30")).nextAfter(beforeSpring, central) == firstValid &&
              CronSpec::parse(QStringLiteral("30 2 * * *")).nextAfter(beforeSpring, central) == firstValid,
              "daily and cron schedules gap-forward to the first valid minute");
        const QDateTime beforeFall(QDate(2026, 11, 1), QTime(5, 0), QTimeZone::UTC);
        check(!CronSpec::parse(QStringLiteral("once 2026-11-01 01:30")).nextAfter(beforeFall, central).isValid(),
              "a repeated one-shot local time must specify its offset");
        const QDateTime firstFold(QDate(2026, 11, 1), QTime(6, 30), QTimeZone::UTC);
        const QDateTime secondFold = firstFold.addSecs(3600);
        check(CronSpec::parse(QStringLiteral("2026-11-01T01:30:00-06:00")).nextAfter(beforeFall, central) == secondFold,
              "explicit offset selects the second repeated instant");
        const auto foldDaily = CronSpec::parse(QStringLiteral("daily 01:30"));
        const auto foldCron = CronSpec::parse(QStringLiteral("30 1 * * *"));
        check(foldDaily.nextAfter(beforeFall, central) == firstFold &&
              foldCron.nextAfter(beforeFall, central) == firstFold &&
              foldDaily.nextAfter(firstFold, central) > secondFold &&
              foldCron.nextAfter(firstFold, central, false) > secondFold,
              "recurring daily and cron slots fire once during the repeated hour");
        const QDateTime afterLeap(QDate(2096, 3, 1), QTime(0, 0), QTimeZone::UTC);
        const auto sparse = CronSpec::parse(QStringLiteral("0 0 29 2 *"));
        check(sparse.nextAfter(afterLeap).date() == QDate(2104, 2, 29),
              "sparse cron finds the next leap day across a skipped century");
    }

    // A real durable schedule and notification store survive failures between
    // the enqueue and advance writes without losing or duplicating the reminder.
    {
        QTemporaryDir tmp;
        const QString dbPath = tmp.filePath(QStringLiteral("scheduler.db"));
        const QString conn = QStringLiteral("native-reminder");
        Scheduler sched;
        jarvis::ProactiveStore notifications;
        check(sched.open(dbPath, conn) && notifications.open(tmp.filePath(QStringLiteral("notifications.db"))),
              "durable reminder stores open");
        ScheduleRow owned;
        owned.id = QStringLiteral("sched_test_action");
        owned.name = QStringLiteral("Reminder");
        owned.prompt = QStringLiteral("Lunch");
        owned.botId = QStringLiteral("exec");
        owned.kind = QStringLiteral("native_reminder");
        owned.catchup = QStringLiteral("once");
        owned.tz = QStringLiteral("America/Chicago");
        const QDateTime due = QDateTime::currentDateTimeUtc().addSecs(120);
        owned.cron = due.toString(Qt::ISODateWithMs);
        check(sched.create(owned) == owned.id && sched.get(owned.id)->nextRun == due.toMSecsSinceEpoch(),
              "one write registers an owned reminder at the exact approved instant");
        int enqueues = 0;
        sched.setDurableFireCallback([&](const ScheduleRow &row) -> std::optional<QString> {
            if (++enqueues == 1)
                return std::nullopt;
            jarvis::Notification notice;
            notice.kind = QStringLiteral("reminder");
            notice.title = row.name;
            notice.body = row.prompt;
            notice.dedupeKey = row.id + QLatin1Char(':') + QString::number(row.nextRun);
            return notifications.route(notice, {}, due.toMSecsSinceEpoch()) > 0
                ? std::optional<QString>(QStringLiteral("standing")) : std::nullopt;
        });
        check(sched.tick(due.addMSecs(-1)) == 0 && enqueues == 0, "no enqueue before the due instant");
        check(sched.tick(due) == 0 && sched.get(owned.id)->attempts == 1, "transient enqueue failure persists a bounded retry");
        sched.close();
        check(sched.open(dbPath, conn) && sched.tick(due.addSecs(14)) == 0 && enqueues == 1,
              "restart honors the persisted retry backoff");
        {
            QSqlQuery sql(QSqlDatabase::database(conn));
            check(sql.exec(QStringLiteral("CREATE TRIGGER break_advance BEFORE UPDATE OF next_run ON schedules"
                                          " BEGIN SELECT RAISE(FAIL, 'simulated interruption'); END")),
                  "inject a failure after notification storage, before schedule advance");
        }
        check(sched.tick(due.addSecs(15)) == 0 && notifications.list().size() == 1 &&
              sched.get(owned.id)->nextRun == due.toMSecsSinceEpoch(),
              "failed schedule advance leaves the stored reminder and its original occurrence");
        sched.close();
        check(sched.open(dbPath, conn), "reopen after the interrupted advance");
        {
            QSqlQuery sql(QSqlDatabase::database(conn));
            check(sql.exec(QStringLiteral("DROP TRIGGER break_advance")), "restore schedule writes");
        }
        check(sched.tick(due.addSecs(3600)) == 1 && sched.tick(due.addSecs(3601)) == 0 &&
              enqueues == 3 && notifications.list().size() == 1 && !sched.get(owned.id)->enabled,
              "catch-up after restart enqueues the same key, stores one notification and closes the reminder");
    }

    if (g_failures) {
        std::fprintf(stderr, "%d check(s) failed\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "all checks passed\n");
    return 0;
}
