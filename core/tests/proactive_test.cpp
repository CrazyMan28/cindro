// E15: event bus (dedupe, cursor replay idempotent), notification router
// (quiet hours, critical bypass, digest, replay of unacked), briefing builder,
// proposal queue.
#include "jarvis/Proactive.h"

#include <QCoreApplication>
#include <QDateTime>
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
}

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir td;
    ProactiveStore ps;
    check(ps.open(td.filePath("p.db")), "open");

    // ---- bus --------------------------------------------------------------
    BusEvent e{0, "github", "github.issue.assigned", "gh:issue:1:assigned", "Fix the build", {}, 0};
    const qint64 s1 = ps.publish(e);
    check(s1 > 0 && ps.publish(e) == 0, "a redelivered event is a no-op (dedupe key)");
    ps.publish(BusEvent{0, "calendar", "calendar.event.changed", "cal:x:v2", "Dentist moved", {}, 0});
    auto r1 = ps.read("briefing", 10);
    auto r2 = ps.read("briefing", 10);
    check(r1.size() == 2 && r2.size() == 2, "unacked events replay");
    ps.ack("briefing", r1.last().seq);
    ps.ack("briefing", r1.first().seq); // late/duplicate ack never moves backwards
    check(ps.read("briefing", 10).isEmpty(), "replay after ack is idempotent (cursor monotonic)");
    check(ps.read("other", 10).size() == 2, "cursors are per consumer");

    // Autonomous investigations consume a durable, per-bot wake budget only
    // when actually claimed. A claimed wake is never automatically replayed.
    const qint64 s2 = r1.last().seq;
    const qint64 base = 1'800'000'000'000LL;
    check(ps.initializeInvestigationCursor("new-bot") && ps.cursor("companion:new-bot") == s2,
          "a new subscriber starts after pre-existing events");
    check(ps.ack("companion:new-bot", s1) && ps.initializeInvestigationCursor("new-bot") &&
          ps.cursor("companion:new-bot") == s2, "reinitializing a subscriber never rewinds its cursor");
    check(ps.reserveInvestigation("exec", s1, base) && ps.reserveInvestigation("exec", s1, base),
          "reservation is durable and idempotent for an event and bot");
    check(!ps.reserveInvestigation("exec", 9999999, base), "unknown bus event cannot be reserved");
    check(ps.claimInvestigation("exec", s1, base, 2, 1000) == ProactiveStore::WakeClaim::Claimed,
          "the first eligible wake is claimed");
    check(ps.claimInvestigation("exec", s1, base + 2000, 2, 1000) == ProactiveStore::WakeClaim::AlreadyClaimed,
          "a previously claimed wake cannot execute again");
    check(ps.finishInvestigation("exec", s1, true), "a completed wake is durably distinguished from an interrupted wake");
    check(ps.reserveInvestigation("exec", s2, base + 1) &&
          ps.claimInvestigation("exec", s2, base + 500, 2, 1000) == ProactiveStore::WakeClaim::Cooldown,
          "a different event waits for the per-bot cooldown");
    check(ps.pendingInvestigations("exec") == QVector<qint64>{s2} && ps.event(s2).has_value(),
          "pending wakes can be recovered with the exact stored event");
    check(ps.claimInvestigation("exec", s2, base + 1001, 2, 1000) == ProactiveStore::WakeClaim::Claimed,
          "a pending wake can run after cooldown");
    const qint64 s3 = ps.publish(BusEvent{0, "github", "github.check.failed", "gh:check:3", "CI failed", {}, 0});
    check(ps.reserveInvestigation("exec", s3, base + 1002) &&
          ps.claimInvestigation("exec", s3, base + 2002, 2, 1000) == ProactiveStore::WakeClaim::BudgetExceeded,
          "the per-bot rolling-day wake budget is enforced");
    check(ps.reserveInvestigation("other", s3, base + 1002) &&
          ps.claimInvestigation("other", s3, base + 1002, 2, 1000) == ProactiveStore::WakeClaim::Claimed,
          "another bot has an independent budget");
    check(ps.dismissInvestigation("exec", s3) && ps.pendingInvestigations("exec").isEmpty() &&
          ps.reserveInvestigation("exec", s3, base + 3000) &&
          ps.claimInvestigation("exec", s3, base + 3000, 2, 1000) == ProactiveStore::WakeClaim::AlreadyClaimed,
          "a dismissed wake cannot be recreated by event replay");
    const qint64 s4 = ps.publish(BusEvent{0, "github", "github.check.failed", "gh:check:4", "Another CI failure", {}, 0});
    check(ps.reserveInvestigation("exec", s4, base + 3000), "another event remains queued until budget is available");
    check(ps.reserveInvestigation("unused", s4, base) &&
          ps.claimInvestigation("unused", s4, base, 2, 1000) == ProactiveStore::WakeClaim::Claimed &&
          ps.abandonInvestigationClaim("unused", s4) && !ps.abandonInvestigationClaim("unused", s4),
          "a claim withdrawn before provider delivery is dismissed without an interrupted-work notice");
    {
        ProactiveStore reopened;
        check(reopened.open(td.filePath("p.db"), "proactive-reopen") &&
              reopened.claimInvestigation("exec", s1, base + 3000, 2, 1000) == ProactiveStore::WakeClaim::AlreadyClaimed &&
              reopened.claimInvestigation("exec", s4, base + 3000, 2, 1000) == ProactiveStore::WakeClaim::BudgetExceeded,
              "restart preserves both consumed budget and the no-replay claim");
        const auto interrupted = reopened.recoverInvestigations();
        check(interrupted.size() == 2 && interrupted.contains(qMakePair(QStringLiteral("exec"), s2)) &&
              interrupted.contains(qMakePair(QStringLiteral("other"), s3)) && reopened.recoverInvestigations().isEmpty(),
              "only unfinished claimed wakes are reported unconfirmed once after restart");
        check(reopened.unreportedInvestigations().size() == 2 && reopened.markInvestigationReported("exec", s2) &&
              reopened.unreportedInvestigations().size() == 1,
              "unconfirmed investigation notices remain durable until acknowledged as reported");
    }

    // ---- router -----------------------------------------------------------
    DeliveryPolicy pol;
    pol.quietStartMin = 22 * 60;
    pol.quietEndMin = 7 * 60;
    pol.tz = "UTC";
    const qint64 night = QDateTime(QDate(2026, 12, 1), QTime(23, 30), QTimeZone::UTC).toMSecsSinceEpoch();
    Notification n;
    n.agent = "exec"; n.kind = "task_done"; n.title = "Backups finished"; n.dedupeKey = "n1";
    const qint64 id1 = ps.route(n, pol, night);
    check(ps.route(n, pol, night) == id1, "same dedupe key -> same notification");
    check(ps.due(night, 10).isEmpty(), "normal waits for the end of quiet hours");
    const qint64 morning = QDateTime(QDate(2026, 12, 2), QTime(7, 1), QTimeZone::UTC).toMSecsSinceEpoch();
    check(ps.due(morning, 10).size() == 1, "…then goes out");
    Notification c = n; c.urgency = "critical"; c.dedupeKey = "n2"; c.title = "Server down";
    ps.route(c, pol, night);
    check(ps.due(night, 10).size() == 1 && ps.due(night, 10).first().urgency == "critical", "critical bypasses quiet hours");
    Notification low1 = n; low1.urgency = "low"; low1.dedupeKey = "l1"; low1.title = "PR merged";
    Notification low2 = low1; low2.dedupeKey = "l2"; low2.title = "Issue closed";
    ps.route(low1, pol, morning); ps.route(low2, pol, morning);
    const Notification dg = ps.buildDigest(morning + 1000);
    check(dg.kind == "digest" && dg.body.contains("PR merged") && dg.body.contains("Issue closed"), "low urgency aggregates into one digest");
    check(ps.buildDigest(morning + 2000).title.isEmpty(), "…once");
    // offline phone: sent but not acked replays
    const auto dueNow = ps.due(morning, 10);
    for (const auto &d : dueNow) ps.markSent(d.id, morning);
    check(ps.unacked().size() == dueNow.size(), "sent-not-acked are kept for replay on reconnect");
    ps.ackNotification(dueNow.first().id);
    check(ps.unacked().size() == dueNow.size() - 1, "ack removes it from the replay set");
    Notification reminder = n;
    reminder.kind = "reminder";
    reminder.dedupeKey = "reminder1";
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const qint64 reminderId = ps.route(reminder, {}, now);
    const auto reminderPending = [&](const QString &device) {
        for (const Notification &pending : ps.unacked(10, device))
            if (pending.id == reminderId)
                return true;
        return false;
    };
    check(ps.markSent(reminderId, now) && reminderPending("android") && reminderPending("windows"),
          "an offline Android and Windows device each have the same reminder to catch up");
    check(ps.ackNotification(reminderId, "android") && ps.ackNotification(reminderId, "android") &&
          !reminderPending("android") && reminderPending("windows"),
          "repeated Android acknowledgements leave the reminder ready for Windows");
    check(ps.ackNotification(reminderId, "windows") && !reminderPending("windows"),
          "Windows acknowledgement independently ends Windows replay");
    DeliveryPolicy held = pol; held.quietStartMin = -1;
    held.modeHold = [](const Notification &x, qint64 now) { return x.urgency == "normal" ? now + 3600000 : 0; };
    Notification m = n; m.dedupeKey = "m1";
    ps.route(m, held, morning);
    check(ps.due(morning, 10).isEmpty(), "a personal mode can hold normal notifications");

    // ---- briefing ---------------------------------------------------------
    BriefingInputs in;
    in.kind = "morning"; in.userName = "Sam"; in.tz = "UTC"; in.nowMs = morning;
    in.calendar = QJsonArray{QJsonObject{{"title", "Physics exam"}, {"start", double(morning + 7200000)}}};
    in.outcomes = QJsonArray{QJsonObject{{"title", "Nightly backup"}, {"status", "done"}}, QJsonObject{{"title", "Deploy"}, {"status", "error"}}};
    in.approvals = QJsonArray{QJsonObject{{"question", "Merge PR 12?"}}};
    const QJsonObject b = BriefingBuilder::build(in);
    const QString text = b.value("text").toString();
    check(b.value("title").toString().startsWith("Good morning, Sam"), "greeting by time of day");
    check(text.contains("Physics exam") && text.contains("Merge PR 12?") && text.contains("Nightly backup") && text.contains("Deploy"),
          "every collected section is in the text");
    const qint64 bid = ps.saveBriefing("morning", b);
    check(ps.briefing(bid).has_value() && ps.briefings().size() == 1 && ps.lastBriefingAt("morning") > 0, "briefing history");

    // ---- proposals ----------------------------------------------------------
    const Proposal pending{0, "memory", "exec", "s", QJsonObject{{"text", "likes tea"}}};
    const qint64 pid = ps.propose(pending);
    check(pid > 0 && ps.propose(pending) == pid, "a repeated pending proposal keeps its original ID");
    check(ps.proposals().size() == 1 && ps.resolveProposal(pid, "approved") && !ps.resolveProposal(pid, "rejected"),
          "a proposal is resolved once");
    check(ps.propose(pending) > pid, "a new proposal can be made after the first resolves");
    const QJsonObject builtin{{"name", "video"}, {"body", "exact bundled body"}};
    const qint64 obsolete = ps.propose(Proposal{0, "skill", "exec", QString(), builtin});
    const qint64 intentional = ps.propose(Proposal{0, "skill", "exec", "s", builtin});
    check(ps.retireSessionlessProposals("skill", builtin) && ps.proposal(obsolete)->state == "superseded"
              && ps.proposal(intentional)->state == "pending",
          "retiring a bundled seed leaves proposals with a real session pending");

    if (g_fail == 0)
        std::fprintf(stderr, "proactive_test: all checks passed\n");
    return g_fail == 0 ? 0 : 1;
}
