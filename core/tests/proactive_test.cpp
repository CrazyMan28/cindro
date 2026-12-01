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
