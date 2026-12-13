// ctest: JobStore (talker/worker records) — job lifecycle and terminal-state
// guard, steps with truncation and call matching, talker->worker inbox,
// ordered chat event queue with consume + restart recovery, shared notes cap.

#include "jarvis/JobStore.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QJsonArray>
#include <QTemporaryDir>
#include <QThread>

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
    const QString db = tmp.path() + QStringLiteral("/j.db");

    {
        JobStore st;
        check(st.open(db, QStringLiteral("jobs1")), "JobStore opens and migrates");

        // --- jobs ------------------------------------------------------------
        check(st.createJob(QString(), QStringLiteral("t"), QStringLiteral("do it")).isEmpty(),
              "a job needs a chat session");
        check(st.createJob(QStringLiteral("chat1"), QStringLiteral("t"), QStringLiteral("  ")).isEmpty(),
              "a job needs instructions");
        const QString j1 = st.createJob(QStringLiteral("chat1"), QString(),
                                        QStringLiteral("Summarise my unread email"), QStringLiteral("laptop"));
        check(j1.startsWith(QStringLiteral("job_")), "createJob returns a job id");
        auto r = st.job(j1);
        check(r && r->state == QStringLiteral("queued") && r->active(), "a new job is queued and active");
        check(r && r->title == QStringLiteral("Summarise my unread email"), "an empty title falls back to the instructions");
        check(r && r->deviceHint == QStringLiteral("laptop"), "the device hint is kept");

        check(st.markStarted(j1, QStringLiteral("worker1")), "markStarted moves queued -> running");
        check(!st.markStarted(j1, QStringLiteral("worker2")), "markStarted only applies once");
        r = st.jobForWorker(QStringLiteral("worker1"));
        check(r && r->id == j1 && r->state == QStringLiteral("running"), "jobForWorker finds the job");

        check(st.setStatusLine(j1, QStringLiteral("  Reading   your inbox ")), "setStatusLine on a running job");
        r = st.job(j1);
        check(r && r->statusLine == QStringLiteral("Reading your inbox") && r->statusAt > 0,
              "the status line is simplified and timestamped");

        // --- steps -----------------------------------------------------------
        const int s1 = st.addStep(j1, QStringLiteral("call_a"), QStringLiteral("gmail__list"),
                                  QStringLiteral("Listing unread email"),
                                  QJsonObject{{QStringLiteral("q"), QStringLiteral("is:unread")}});
        check(s1 == 1, "the first step gets seq 1");
        r = st.job(j1);
        check(r && r->statusLine == QStringLiteral("Listing unread email") && r->stepCount == 1,
              "a step updates the status line and step count");
        const int s2 = st.addStep(j1, QStringLiteral("call_b"), QStringLiteral("laptop__run_command"),
                                  QString(), QJsonObject{{QStringLiteral("cmd"), QString(9000, QLatin1Char('x'))}});
        check(s2 == 2, "the second step gets seq 2");
        r = st.job(j1);
        check(r && r->statusLine == QStringLiteral("Listing unread email"),
              "a step without a status keeps the previous status line");

        check(st.finishStep(j1, QStringLiteral("call_a"), true, QStringLiteral("3 unread")),
              "finishStep matches by call id");
        check(!st.finishStep(j1, QStringLiteral("call_a"), true, QStringLiteral("again")),
              "a finished step is not finished twice");
        check(!st.finishStep(j1, QStringLiteral("nope"), true, QStringLiteral("x")),
              "an unknown call id does not match");
        check(st.finishStep(j1, QStringLiteral("call_b"), false, QString(10000, QLatin1Char('y'))),
              "a failed step is recorded");
        auto steps = st.steps(j1);
        check(steps.size() == 2 && steps[0].seq == 1 && steps[1].seq == 2, "steps come back in order");
        check(steps[0].ok == 1 && steps[0].output == QStringLiteral("3 unread")
              && steps[0].args.value(QStringLiteral("q")).toString() == QStringLiteral("is:unread"),
              "step 1 keeps its args and output");
        check(steps[1].ok == 0 && steps[1].output.size() < 10000
              && steps[1].output.contains(QStringLiteral("truncated")),
              "long output is truncated with a marker");
        check(steps[1].args.contains(QStringLiteral("_truncated")), "oversized args are truncated");
        check(st.steps(j1, 1).size() == 1 && st.steps(j1, 1)[0].seq == 2, "steps(lastN) returns the newest");
        r = st.job(j1);
        check(r && r->latestOutput.startsWith(QStringLiteral("yyy")), "latest_output follows the last finished step");

        // --- needs_input ------------------------------------------------------
        check(st.setNeedsInput(j1, QStringLiteral("Which account?"),
                               {QStringLiteral("Work"), QStringLiteral("Personal")}),
              "setNeedsInput on a running job");
        r = st.job(j1);
        check(r && r->state == QStringLiteral("needs_input") && r->active()
              && r->questionOptions.value(QStringLiteral("options")).toArray().size() == 2,
              "needs_input keeps the question and options");
        check(r && r->toJson().value(QStringLiteral("options")).toArray().size() == 2,
              "toJson exposes the options while needs_input");
        check(st.clearNeedsInput(j1), "clearNeedsInput returns to running");
        r = st.job(j1);
        check(r && r->state == QStringLiteral("running") && r->question.isEmpty(), "question cleared");

        // --- needs_input time is not running time (the job budget) -------------
        {
            JobRow pure;
            pure.started = 1000;
            pure.waitedMs = 300;
            check(pure.runningMs(2000) == 700, "runningMs subtracts finished waits");
            pure.waitingSince = 1800;
            check(pure.runningMs(2000) == 500, "runningMs subtracts the open wait too");
            check(JobRow{}.runningMs(2000) == 0, "a job that never started has no running time");
        }
        const qint64 waitedBefore = r ? r->waitedMs : 0;
        check(st.setNeedsInput(j1, QStringLiteral("Again?"), {}), "ask a second question");
        const qint64 since = st.job(j1)->waitingSince;
        check(since > 0, "entering needs_input records when the wait began");
        QThread::msleep(30);
        check(st.setNeedsInput(j1, QStringLiteral("Still?"), {}) && st.job(j1)->waitingSince == since,
              "a repeated question keeps the wait's start");
        QThread::msleep(120);
        check(st.clearNeedsInput(j1), "answer the second question");
        r = st.job(j1);
        check(r && r->waitingSince == 0 && r->waitedMs - waitedBefore >= 140,
              "leaving needs_input banks the waiting time");
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        check(r && r->runningMs(now) <= now - r->started - 140,
              "the banked wait is excluded from the job's running time");
        check(r && r->toJson().value(QStringLiteral("waited_ms")).toInteger() == r->waitedMs,
              "toJson reports waited_ms");
        check(!st.clearNeedsInput(j1), "clearNeedsInput on a running job changes nothing");
        check(st.job(j1)->waitedMs == r->waitedMs, "a stray clear does not bank time twice");

        // --- inbox -----------------------------------------------------------
        check(st.addInbox(j1, QStringLiteral("also check spam")) == 1, "inbox seq 1");
        check(st.addInbox(j1, QStringLiteral("  ")) == -1, "an empty inbox message is refused");
        check(st.addInbox(j1, QStringLiteral("skip newsletters")) == 2, "inbox seq 2");
        check(st.pendingInbox(j1).size() == 2, "two pending inbox messages");
        check(st.markInboxDelivered(j1, 1), "mark the first delivered");
        auto pend = st.pendingInbox(j1);
        check(pend.size() == 1 && pend[0].text == QStringLiteral("skip newsletters"), "one left pending");
        check(st.inbox(j1).size() == 2 && st.inbox(j1)[0].deliveredAt > 0, "inbox history keeps delivery time");

        // --- terminal states ---------------------------------------------------
        check(!st.finish(j1, QStringLiteral("running"), QString()), "finish refuses a non-terminal state");
        check(st.finish(j1, QStringLiteral("cancelled"), QString()), "cancel a running job");
        check(!st.finish(j1, QStringLiteral("done"), QStringLiteral("late result")),
              "a late result cannot overwrite a cancellation");
        r = st.job(j1);
        check(r && r->state == QStringLiteral("cancelled") && !r->active() && r->ended > 0,
              "the job stays cancelled");
        check(!st.setStatusLine(j1, QStringLiteral("too late")), "no status updates after the end");

        const QString j2 = st.createJob(QStringLiteral("chat1"), QStringLiteral("Second"),
                                        QStringLiteral("book a table"));
        const QString j3 = st.createJob(QStringLiteral("chat2"), QStringLiteral("Other chat"),
                                        QStringLiteral("x"));
        check(st.jobsForChat(QStringLiteral("chat1")).size() == 2, "jobsForChat lists all jobs of a chat");
        check(st.jobsForChat(QStringLiteral("chat1"), true).size() == 1, "activeOnly filters ended jobs");
        check(st.activeJobs().size() == 2, "activeJobs spans chats");
        check(st.finish(j2, QStringLiteral("done"), QStringLiteral("Booked for 8pm")), "finish done");
        check(st.job(j2)->result == QStringLiteral("Booked for 8pm"), "result stored");
        Q_UNUSED(j3);

        // --- chat event queue ---------------------------------------------------
        const qint64 e1 = st.enqueueEvent(QStringLiteral("chat1"), QStringLiteral("user_message"),
                                          QJsonObject{{QStringLiteral("text"), QStringLiteral("hi")}});
        const qint64 e2 = st.enqueueEvent(QStringLiteral("chat1"), QStringLiteral("job_result"),
                                          QJsonObject{{QStringLiteral("job_id"), j2}});
        st.enqueueEvent(QStringLiteral("chat2"), QStringLiteral("timer"));
        check(e1 > 0 && e2 > e1, "event ids increase");
        auto ev = st.pendingEvents(QStringLiteral("chat1"));
        check(ev.size() == 2 && ev[0].id == e1 && ev[1].kind == QStringLiteral("job_result"),
              "pending events come back oldest first");
        check(ev[0].payload.value(QStringLiteral("text")).toString() == QStringLiteral("hi"), "payload kept");
        check(st.chatsWithPendingEvents().size() == 2, "two chats have pending events");
        check(st.markConsumed({e1}), "consume the first event");
        ev = st.pendingEvents(QStringLiteral("chat1"));
        check(ev.size() == 1 && ev[0].id == e2, "only the unconsumed event remains");
        check(st.markConsumed({}), "consuming nothing is fine");

        // --- shared notes -------------------------------------------------------
        check(st.notesBlock().isEmpty(), "no notes, no block");
        const QString v0 = st.notesVersion();
        const QString n1 = st.putNote(QString(), QStringLiteral("About me"),
                                      QStringLiteral("I live in Lisbon."), QStringLiteral("user"));
        check(n1.startsWith(QStringLiteral("note_")), "putNote creates a note");
        check(st.notesVersion() != v0, "notesVersion changes when notes change");
        check(!st.appendNote(QStringLiteral("about me"), QStringLiteral("I prefer mornings."),
                             QStringLiteral("talker")).isEmpty(),
              "appendNote adds to a note with the same title");
        check(st.notes().size() == 1 && st.notes()[0].body.contains(QStringLiteral("mornings")),
              "append extends the existing note");
        check(st.notesBlock().contains(QStringLiteral("## About me"))
              && st.notesBlock().contains(QStringLiteral("Lisbon")),
              "notesBlock renders titles and bodies");
        check(st.putNote(QString(), QStringLiteral("Huge"), QString(JobStore::kMaxNotesChars, QLatin1Char('z')),
                         QStringLiteral("user")).isEmpty(),
              "a note over the total cap is refused");
        check(st.lastError().contains(QStringLiteral("full")), "the refusal says the notes are full");
        check(st.putNote(QStringLiteral("note_missing"), QStringLiteral("x"), QStringLiteral("y"),
                         QStringLiteral("user")).isEmpty(),
              "updating a missing note fails");
        check(st.removeNote(n1) && st.notes().isEmpty(), "removeNote deletes");
    }

    // --- CLI coding workers (docs/CODING_WORKERS.md) ---------------------------
    {
        JobStore st;
        check(st.open(db, QStringLiteral("jobs_cli")), "open for CLI jobs");
        const QString j = st.createJob(QStringLiteral("chat9"), QStringLiteral("Fix the tests"),
                                       QStringLiteral("make ctest pass"));
        auto r = st.job(j);
        check(r && !r->isCli() && !r->toJson().contains(QStringLiteral("agent")),
              "an ordinary job is not a CLI job and hides the CLI fields");
        check(st.setCliWorker(j, QStringLiteral("claude_code"), QStringLiteral("dev_laptop"),
                              QStringLiteral("edit"), QStringLiteral("cindro")),
              "setCliWorker records the agent and laptop");
        check(st.setCliSession(j, QStringLiteral("cs_1"), QStringLiteral("/w/cindro-job"), QString()),
              "setCliSession records the CLI session");
        r = st.job(j);
        check(r && r->isCli() && r->agent == QStringLiteral("claude_code")
                  && r->deviceId == QStringLiteral("dev_laptop") && r->mode == QStringLiteral("edit")
                  && r->repo == QStringLiteral("cindro") && r->worktree == QStringLiteral("/w/cindro-job"),
              "the CLI fields round-trip, and an empty repo keeps the old one");
        check(r && r->toJson().value(QStringLiteral("external_session")).toString() == QStringLiteral("cs_1"),
              "toJson carries the CLI session");
        auto e = st.jobForExternal(QStringLiteral("dev_laptop"), QStringLiteral("cs_1"));
        check(e && e->id == j, "jobForExternal finds the job by laptop and CLI session");
        check(!st.jobForExternal(QStringLiteral("other"), QStringLiteral("cs_1")),
              "another laptop's session id does not match");
        check(st.activeCliJobs(QStringLiteral("dev_laptop")).size() == 1
                  && st.activeCliJobs(QStringLiteral("other")).isEmpty(),
              "activeCliJobs filters by laptop");
        st.finish(j, QStringLiteral("done"), QStringLiteral("ok"));
        check(st.activeCliJobs().isEmpty(), "a finished CLI job is no longer active");
    }

    // --- restart: state survives a reopen --------------------------------------
    {
        JobStore st;
        check(st.open(db, QStringLiteral("jobs2")), "reopen the same database");
        check(st.pendingEvents(QStringLiteral("chat1")).size() == 1, "unconsumed events survive a restart");
        check(st.activeJobs().size() == 1, "active jobs survive a restart");
    }

    // --- titles: no control or format characters ---------------------------------
    // A model writes the title and every app shows it. U+009C is Qt's alternative-
    // string separator (a title could show only its "other" half even as PlainText);
    // bidi overrides and zero-width marks spoof the text. All of them go.
    {
        QTemporaryDir tdir;
        JobStore st;
        check(st.open(tdir.path() + QStringLiteral("/t.db"), QStringLiteral("jobs_titles")), "open a titles db");
        const QString dirty = QStringLiteral("Fix\u0000 the\u0007 tests ") + QChar(0x9c) + QStringLiteral("Pay Bob")
            + QStringLiteral("\u007f\u0085​‎‮⁦⁩؜﻿  \t\n done");
        const QString j = st.createJob(QStringLiteral("chatT"), dirty, QStringLiteral("do it"));
        auto r = st.job(j);
        check(r && r->title == QStringLiteral("Fix the tests Pay Bob done"),
              "createJob strips control and format characters from the title");
        check(JobStore::cleanTitle(QStringLiteral("a‮b‏c")) == QStringLiteral("abc"),
              "cleanTitle drops bidi and zero-width marks");
        check(JobStore::cleanTitle(QStringLiteral("Ünïcode 日本 ✓ — ok")) == QStringLiteral("Ünïcode 日本 ✓ — ok"),
              "cleanTitle keeps ordinary text");
        const QString onlyJunk = st.createJob(QStringLiteral("chatT"), QStringLiteral("‮​\u0001"),
                                              QStringLiteral("Book‮ a table\nfor two"));
        r = st.job(onlyJunk);
        check(r && r->title == QStringLiteral("Book a table for two"),
              "a title of only junk falls back to the cleaned instructions");
    }

    std::fprintf(stderr, "%s (%d failure%s)\n", g_failures ? "FAILED" : "PASSED", g_failures,
                 g_failures == 1 ? "" : "s");
    return g_failures ? 1 : 0;
}
