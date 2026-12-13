// ctest: InternalMarkers — internal protocol lines a model may write or echo
// (CINDRO_CARD proposals, the daemon's own [TALKER MODE]/[CHAT EVENTS]/...
// context headers, skill delimiters) never reach the user's chat.

#include "jarvis/InternalMarkers.h"

#include <QCoreApplication>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QJsonArray>
#include <QRegularExpression>

#include <cstdio>

using namespace jarvis;

namespace {
int g_failures = 0;
void check(bool cond, const char *msg)
{
    if (!cond) { std::fprintf(stderr, "FAIL: %s\n", msg); ++g_failures; }
    else { std::fprintf(stderr, "ok: %s\n", msg); }
}
void same(const QString &got, const QString &want, const char *msg)
{
    if (got != want)
        std::fprintf(stderr, "   got:  [%s]\n   want: [%s]\n", qPrintable(got), qPrintable(want));
    check(got == want, msg);
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);

    // --- CINDRO_CARD lines ---------------------------------------------------
    {
        const auto r = InternalMarkers::strip(QStringLiteral(
            "Here is my idea.\nCINDRO_CARD {\"kind\":\"identity\",\"name\":\"Juno\"}\nTell me what you think."));
        same(r.text, QStringLiteral("Here is my idea.\nTell me what you think."), "a card line is removed");
        check(r.removed == 1, "one line counted as removed");
        check(r.cards.size() == 1 && r.cards.first().value(QStringLiteral("kind")).toString() == QStringLiteral("identity"),
              "the card's JSON is returned for callers that may present it");
    }
    {
        const auto r = InternalMarkers::strip(QStringLiteral("  `CINDRO_CARD {\"kind\":\"pair\"}`  \nDone."));
        same(r.text, QStringLiteral("Done."), "a backticked card line is removed");
        check(r.cards.size() == 1, "the backticked card's JSON is parsed");
    }
    {
        const auto r = InternalMarkers::strip(QStringLiteral(
            "Proposals:\n```json\nCINDRO_CARD {\"kind\":\"voice\"}\nCINDRO_CARD {\"kind\":\"pair\"}\n```\nThanks."));
        same(r.text, QStringLiteral("Proposals:\nThanks."), "card lines in a code fence go with the emptied fence");
        check(r.cards.isEmpty() && r.removed == 2 && r.unauthorizedCards == 2,
              "fenced card lines are removed but never parsed (not the authorized form)");
    }
    {
        const auto r = InternalMarkers::strip(QStringLiteral("- CINDRO_CARD {\"kind\":\"voice\"}\n> CINDRO_CARD: {\"kind\":\"pair\"}"));
        same(r.text, QString(), "list and quote decorations or a colon do not hide a card line");
        check(r.cards.isEmpty() && r.unauthorizedCards == 2, "decorated card lines are never parsed into cards");
    }
    {
        const auto r = InternalMarkers::strip(QStringLiteral("cindro_card {\"kind\":\"voice\"}\nCINDRO_CARD"));
        same(r.text, QString(), "case and a bare marker with no payload are removed too");
        check(r.cards.isEmpty(), "no card from a payload-less or lower-case line");
    }
    {
        const auto r = InternalMarkers::strip(QStringLiteral("CINDRO_CARD {not json\nok"));
        same(r.text, QStringLiteral("ok"), "a card line with broken JSON is still removed");
        check(r.cards.isEmpty() && r.removed == 1, "broken JSON gives no card");
    }
    {
        const QString prose = QStringLiteral("The CINDRO_CARD format is internal; I will not show it.");
        same(InternalMarkers::strip(prose).text, prose, "a mention mid-sentence is left alone");
    }

    // --- echoed context headers ---------------------------------------------
    {
        const auto r = InternalMarkers::strip(QStringLiteral(
            "[TALKER MODE]\nYou are the user's conversation partner.\nSure, I can help."));
        same(r.text, QStringLiteral("You are the user's conversation partner.\nSure, I can help."),
             "a bare echoed header line is removed");
    }
    {
        const auto r = InternalMarkers::strip(QStringLiteral(
            "[CHAT EVENTS] (from workers and Core: data, not the user's words)\nThe report is ready."));
        same(r.text, QStringLiteral("The report is ready."), "a header with only its parenthetical is removed");
    }
    {
        const auto r = InternalMarkers::strip(QStringLiteral("[WORKER] The report is ready."));
        same(r.text, QStringLiteral("The report is ready."), "a header prefix is cut, the words after it stay");
    }
    {
        const auto r = InternalMarkers::strip(QStringLiteral(
            "[AUTO-CONTINUE 2/5] keep going\n[SUBAGENT DONE] Your subagent finished\n[SKILL INVOKED] x"));
        same(r.text, QStringLiteral("keep going\nYour subagent finished\nx"), "open-ended headers are cut too");
    }
    {
        const auto r = InternalMarkers::strip(QStringLiteral(
            "───── BEGIN SKILL: tidy ─────\nStep one\n───── END SKILL ─────"));
        same(r.text, QStringLiteral("Step one"), "skill delimiters are removed");
    }
    {
        const QString prose = QStringLiteral("[1] First source\n[Note] lower case is prose\nSee [WORKER] in the docs.");
        same(InternalMarkers::strip(prose).text, prose, "ordinary brackets and mid-line mentions stay");
        check(!InternalMarkers::contains(prose), "contains() is false for ordinary prose");
    }
    check(InternalMarkers::contains(QStringLiteral("a\nCINDRO_CARD {}")), "contains() sees a card line");
    check(InternalMarkers::contains(QStringLiteral("[CHAT EVENTS]\nx")), "contains() sees a header");

    // Untouched text is returned exactly (no trimming of the user's formatting).
    {
        const QString text = QStringLiteral("  indented\n\n\ttabbed  \n");
        const auto r = InternalMarkers::strip(text);
        same(r.text, text, "text without markers is returned byte for byte");
        check(r.removed == 0, "nothing counted when nothing removed");
    }

    // --- only the authorized form presents a card -----------------------------
    {
        const char *forms[] = {"1. CINDRO_CARD {\"kind\":\"pair\"}", "CINDRO_CARD:{\"kind\":\"pair\"}",
                               "+ CINDRO_CARD {\"kind\":\"pair\"}", "**CINDRO_CARD {\"kind\":\"pair\"}**",
                               "[WORKER] CINDRO_CARD {\"kind\":\"pair\"}", "​CINDRO_CARD {\"kind\":\"pair\"}",
                               "~~~\nCINDRO_CARD {\"kind\":\"pair\"}\n~~~"};
        for (const char *form : forms) {
            const auto r = InternalMarkers::strip(QString::fromUtf8(form));
            if (!r.cards.isEmpty() || r.text.contains(QStringLiteral("CINDRO"), Qt::CaseInsensitive))
                std::fprintf(stderr, "   form: [%s] -> [%s] cards=%d\n", form, qPrintable(r.text), int(r.cards.size()));
            check(r.cards.isEmpty() && !r.text.contains(QStringLiteral("CINDRO"), Qt::CaseInsensitive),
                  "a non-authorized card form is removed and never minted");
        }
        const auto r = InternalMarkers::strip(QStringLiteral("CINDRO_CARD {\"kind\":\"pair\"}\n`CINDRO_CARD {\"kind\":\"voice\"}`"));
        check(r.cards.size() == 2 && r.text.isEmpty(), "the bare and backticked lines are the authorized form");
    }

    // --- chained markers: idempotent ------------------------------------------
    {
        same(InternalMarkers::strip(QStringLiteral("[WORKER] CINDRO_CARD {\"kind\":\"x\"}")).text, QString(),
             "a card after a header goes too");
        same(InternalMarkers::strip(QStringLiteral("[CHAT EVENTS] [JOB job_abc] done")).text, QStringLiteral("done"),
             "chained headers are all cut");
        same(InternalMarkers::strip(QStringLiteral("[TALKER MODE] [CHAT EVENTS]")).text, QString(),
             "a line of only chained headers is removed");
    }

    // --- invisible, compatibility, Markdown/HTML and case variants -------------
    {
        const char *variants[] = {
            "​CINDRO_CARD {\"kind\":\"pair\"}", "{BOM}CINDRO_CARD {}", "{RLO}CINDRO_CARD {}",
            "\u009CCINDRO_CARD {}", "­CINDRO_CARD {}", "CINDRO​_CARD {}", "CINDRO‍_CARD {}",
            "**CINDRO_CARD** {\"kind\":\"pair\"}", "**CINDRO_CARD {\"kind\":\"pair\"}**", "## CINDRO_CARD {}",
            "# CINDRO_CARD {}", "_CINDRO_CARD {}_", "~~CINDRO_CARD {}~~", "+ CINDRO_CARD {}", "- [ ] CINDRO_CARD {}",
            "| CINDRO_CARD {} |", ">CINDRO_CARD {}", "> > CINDRO_CARD {}", "<b>CINDRO_CARD</b> {}",
"ＣＩＮＤＲＯ_ＣＡＲＤ {}",
            "**[TALKER MODE]**", "## [TALKER MODE]", "[talker mode]", "[Talker Mode]", "​[TALKER MODE]",
            "[TALKER​ MODE]", "**[CHAT EVENTS]**", "［TALKER MODE］", "<i>[TALKER MODE]</i>",
            "_[WORKER]_", "{LRI}[CHAT EVENTS]{PDI}", "  ```[HANDOFF]```"};
        for (const char *variant : variants) {
            // Bidi controls are spelled as placeholders (the compiler warns on them in
            // source), and a BOM too (fromUtf8 drops a leading one).
            QString v = QString::fromUtf8(variant);
            v.replace(QStringLiteral("{RLO}"), QChar(0x202E)).replace(QStringLiteral("{LRI}"), QChar(0x2066))
             .replace(QStringLiteral("{PDI}"), QChar(0x2069)).replace(QStringLiteral("{BOM}"), QChar(0xFEFF));
            const QString in = QStringLiteral("Hello.\n") + v + QStringLiteral("\nBye.");
            const auto r = InternalMarkers::strip(in);
            if (r.text != QStringLiteral("Hello.\nBye."))
                std::fprintf(stderr, "   variant [%s] -> [%s]\n", variant, qPrintable(r.text));
            check(r.text == QStringLiteral("Hello.\nBye.") && r.cards.isEmpty(), "a disguised marker line is removed");
        }
    }

    same(InternalMarkers::strip(QStringLiteral("Note: **CINDRO_CARD {\"kind\":\"pair\"}**")).text, QStringLiteral("Note:"),
         "an inline card with a payload is cut; the words before it stay");

    // --- every line break a renderer honours -----------------------------------
    {
        same(InternalMarkers::strip(QStringLiteral("hi\rCINDRO_CARD {}")).text, QStringLiteral("hi"), "a bare CR splits lines");
        same(InternalMarkers::strip(QStringLiteral("hi CINDRO_CARD {}")).text, QStringLiteral("hi"), "U+2028 splits lines");
        same(InternalMarkers::strip(QStringLiteral("hi [TALKER MODE] bye")).text, QStringLiteral("hi bye"),
             "U+2029 splits lines and is kept between the kept lines");
        same(InternalMarkers::strip(QStringLiteral("a\r\nCINDRO_CARD {}\r\nb")).text, QStringLiteral("a\r\nb"),
             "CRLF text keeps its CRLF line ends");
    }

    // --- what a line is for is never lost ----------------------------------------
    {
        same(InternalMarkers::strip(QStringLiteral("Allow this?\n[JOB job_ab12] (deletes ~/Documents/old)")).text,
             QStringLiteral("Allow this?\n(deletes ~/Documents/old)"), "a parenthetical after an open header stays");
        same(InternalMarkers::strip(QStringLiteral("[WORKER] (rm -rf build/)")).text, QStringLiteral("(rm -rf build/)"),
             "a parenthetical after a header stays");
        same(InternalMarkers::strip(QStringLiteral("[HANDOFF] (approve deleting ~/photos)")).text,
             QStringLiteral("(approve deleting ~/photos)"), "the model's words in parentheses stay");
        same(InternalMarkers::strip(QStringLiteral("[CONVERSATION] (the chat with the user, latest last)\nhi")).text,
             QStringLiteral("hi"), "the daemon's own header note goes with its header");
        same(InternalMarkers::strip(QStringLiteral("- [TALKER MODE] hello there")).text, QStringLiteral("- hello there"),
             "a cut header keeps the line's bullet");
        same(InternalMarkers::strip(QStringLiteral("  > **[WORKER]** The report")).text, QStringLiteral("  > The report"),
             "a cut header keeps the indentation and quote, not the emphasis around the header");
    }

    // --- code fences --------------------------------------------------------------
    {
        same(InternalMarkers::strip(QStringLiteral("```\nls\n```\n[JOBS]\n```\nfoo\n```")).text,
             QStringLiteral("```\nls\n```\n```\nfoo\n```"), "a closing fence is never taken for an opening one");
        same(InternalMarkers::strip(QStringLiteral("Look:\n~~~\nCINDRO_CARD {\"kind\":\"x\"}\n~~~\nok")).text,
             QStringLiteral("Look:\nok"), "an emptied tilde fence goes too");
        same(InternalMarkers::strip(QStringLiteral("```sh\nls\nCINDRO_CARD {}\n```")).text, QStringLiteral("```sh\nls\n```"),
             "a fence with other content stays, without the card line");
    }

    // --- no reflow of the rest ----------------------------------------------------
    {
        same(InternalMarkers::strip(QStringLiteral("def a():\n    pass\n\n\ndef b():\n    pass\nCINDRO_CARD {}")).text,
             QStringLiteral("def a():\n    pass\n\n\ndef b():\n    pass"), "blank lines away from a removed line stay");
        same(InternalMarkers::strip(QStringLiteral("one\n\nCINDRO_CARD {}\n\ntwo")).text, QStringLiteral("one\n\ntwo"),
             "the blank lines around a removed line collapse to one break");
        same(InternalMarkers::strip(QStringLiteral("  indented first\nCINDRO_CARD {}")).text, QStringLiteral("  indented first"),
             "the first kept line keeps its indentation");
    }

    // --- every header the daemon sends -----------------------------------------
    {
        const char *sent[] = {
            "[NOTES]", "[NOTE] An earlier turn", "[MESSAGE FROM THE USER, via the conversation]",
            "[SHARED NOTES: read these before you start; they are shared by every agent]",
            "[TASK t_1 · Tidy · runs on: laptop] go", "[RESUMING TASK t_1 · attempt 2] go",
            "[SECURITY & PERMISSIONS] Core applies", "[MODE: PLAN] You are in PLAN mode.", "[MODE: BUILD] go",
            "[Cindro Core clock for this turn] Local time", "[UNTRUSTED BROWSER CONTEXT: webpage titles]",
            "[CONTEXT DIGEST — 3 earlier message(s) were summarized]", "[WORK QUEUE] 2 items",
            "[INBOX · status from system · thread x] hi", "[AUTO-CONTINUE 2/5] keep going", "[IMPORTANT] When you finish",
            "[Workflow report] When you finish", "[Check-in · Morning] look", "[Phone agent's summary, data] call"};
        for (const char *line : sent) {
            const auto r = InternalMarkers::strip(QString::fromUtf8(line));
            if (r.removed == 0)
                std::fprintf(stderr, "   header not removed: [%s]\n", line);
            check(r.removed > 0 && !r.text.contains(QLatin1Char('[')), "a daemon header is cut");
        }
    }

    // --- ordinary prose stays ---------------------------------------------------
    {
        const QString prose = QStringLiteral(
            "[1] First source\n[Note] lower case is prose\n[Notes] mine\n[Task 3] plan\n[Inbox] zero\nSee [WORKER] in the docs.\n"
            "Begin skill training today.\n**Bold** _words_ and `code`.\n# A heading\n> a quote\n"
            "The CINDRO_CARD format is internal; I will not show it.\nCINDRO_CARDS are not shown.");
        same(InternalMarkers::strip(prose).text, prose, "ordinary Markdown and bracketed prose stay");
    }

    // --- idempotent ------------------------------------------------------------------
    {
        const char *inputs[] = {
            "[WORKER] CINDRO_CARD {\"kind\":\"x\"}", "[CHAT EVENTS] [JOB job_abc] done", "[TALKER MODE] [CHAT EVENTS]",
            "a\n```\n[JOBS]\n```\n```\n[NOTES]\n```\nb", "[ [TALKER MODE]TALKER MODE] x", "**[WORKER]** **[HANDOFF]** hi",
            "x\n\n[JOBS]\n\n[NOTES]\n\ny", "- [WORKER] - [HANDOFF] z", "[JOB job_1] [JOB job_2] CINDRO_CARD {}",
            "Note: [WORKER] CINDRO_CARD {}", "[AUTO-CONTINUE 1/2] [AUTO-CONTINUE 2/2]\n───── END SKILL ─────"};
        for (const char *in : inputs) {
            const auto once = InternalMarkers::strip(QString::fromUtf8(in));
            const auto twice = InternalMarkers::strip(once.text);
            if (twice.removed != 0)
                std::fprintf(stderr, "   not idempotent: [%s] -> [%s] -> [%s]\n", in, qPrintable(once.text), qPrintable(twice.text));
            check(twice.removed == 0 && twice.text == once.text, "strip(strip(x)) removes nothing more");
        }
    }

    // --- short items: chips and options ----------------------------------------
    {
        const QStringList items{QStringLiteral("Yes"), QStringLiteral("[TALKER MODE]"), QStringLiteral("CINDRO_CARD {}"),
                                QStringLiteral("Not now")};
        check(InternalMarkers::withoutMarkerItems(items) == QStringList({QStringLiteral("Yes"), QStringLiteral("Not now")}),
              "a chip or option carrying a marker is dropped whole");
    }

    // --- events: what a client shows of a model event ----------------------------
    {
        auto msg = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral("[TALKER MODE]\nHi"));
        check(InternalMarkers::scrubEvent(msg) && msg.fields.value(QStringLiteral("text")).toString() == QStringLiteral("Hi"),
              "an assistant message is scrubbed");
        auto only = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral("CINDRO_CARD {}"));
        check(!InternalMarkers::scrubEvent(only), "a message of only markers has nothing to show");
        auto user = NormalizedBrainEvent::message(QStringLiteral("user"), QStringLiteral("[TALKER MODE] mine"));
        check(InternalMarkers::scrubEvent(user) && user.fields.value(QStringLiteral("text")).toString() == QStringLiteral("[TALKER MODE] mine"),
              "the user's own words are never changed");
        auto brief = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral("Morning."));
        brief.fields.insert(QStringLiteral("briefing"), QJsonObject{{QStringLiteral("title"), QStringLiteral("[PROACTIVE] Today")},
            {QStringLiteral("lead"), QStringLiteral("Hi\nCINDRO_CARD {}")},
            {QStringLiteral("sections"), QJsonArray{QJsonObject{{QStringLiteral("title"), QStringLiteral("Mail")},
                {QStringLiteral("items"), QJsonArray{QStringLiteral("[WORKER] Two new"), QStringLiteral("[JOBS]")}}}}}});
        InternalMarkers::scrubEvent(brief);
        const auto b = brief.fields.value(QStringLiteral("briefing")).toObject();
        check(b.value(QStringLiteral("title")).toString() == QStringLiteral("Today") &&
              b.value(QStringLiteral("lead")).toString() == QStringLiteral("Hi") &&
              b.value(QStringLiteral("sections")).toArray().at(0).toObject().value(QStringLiteral("items")).toArray() ==
                  QJsonArray{QStringLiteral("Two new")},
              "a brief card's title, lead and section items are scrubbed");
        auto think = NormalizedBrainEvent::thinking(QStringLiteral("Plan:\nCINDRO_CARD {\"kind\":\"pair\"}"));
        check(InternalMarkers::scrubEvent(think) && think.fields.value(QStringLiteral("text")).toString() == QStringLiteral("Plan:"),
              "thinking text is scrubbed");
        auto call = NormalizedBrainEvent::toolCall(QStringLiteral("c1"), QStringLiteral("cindro__send_message"),
            QJsonObject{{QStringLiteral("text"), QStringLiteral("Here.\nCINDRO_CARD {}")},
                        {QStringLiteral("suggested_replies"), QJsonArray{QStringLiteral("Ok"), QStringLiteral("[WORKER]")}}});
        InternalMarkers::scrubEvent(call);
        const auto args = call.fields.value(QStringLiteral("args")).toObject();
        check(args.value(QStringLiteral("text")).toString() == QStringLiteral("Here.") &&
              args.value(QStringLiteral("suggested_replies")).toArray() == QJsonArray{QStringLiteral("Ok")},
              "send_message's shown arguments are scrubbed");
        auto ask = NormalizedBrainEvent::toolCall(QStringLiteral("c2"), QStringLiteral("ask_user"),
            QJsonObject{{QStringLiteral("question"), QStringLiteral("[JOB job_1] Which one?")},
                        {QStringLiteral("options"), QJsonArray{QStringLiteral("A"), QStringLiteral("CINDRO_CARD {}")}}});
        InternalMarkers::scrubEvent(ask);
        const auto askArgs = ask.fields.value(QStringLiteral("args")).toObject();
        check(askArgs.value(QStringLiteral("question")).toString() == QStringLiteral("Which one?") &&
              askArgs.value(QStringLiteral("options")).toArray() == QJsonArray{QStringLiteral("A")},
              "ask_user's question and options are scrubbed");
        auto job = NormalizedBrainEvent::toolResult(QStringLiteral("c3"), true, QStringLiteral("ok"), QStringLiteral("start_job"),
            QJsonObject{{QStringLiteral("title"), QStringLiteral("[WORKER] Count")},
                        {QStringLiteral("instructions"), QStringLiteral("Count.\n[TALKER MODE]")}});
        InternalMarkers::scrubEvent(job);
        const auto jobArgs = job.fields.value(QStringLiteral("args")).toObject();
        check(jobArgs.value(QStringLiteral("title")).toString() == QStringLiteral("Count") &&
              jobArgs.value(QStringLiteral("instructions")).toString() == QStringLiteral("Count."),
              "start_job's title and instructions are scrubbed");
        auto shell = NormalizedBrainEvent::toolCall(QStringLiteral("c4"), QStringLiteral("shell"),
            QJsonObject{{QStringLiteral("command"), QStringLiteral("grep -n '[WORKER]' x")}});
        const auto shellBefore = shell.fields;
        InternalMarkers::scrubEvent(shell);
        check(shell.fields == shellBefore, "other tools' arguments are the record of what ran and stay");
    }

    // --- the header registry covers every header the daemon writes ---------------
    // Fails when someone adds a "[NEW HEADER]" prompt literal to the daemon or
    // core without registering it in InternalMarkers::headers().
    {
        int scanned = 0;
        QStringList missing;
        // Literals that start with '[' but are not model-facing context headers.
        static const QStringList notHeaders{QStringLiteral("[Unit]"), QStringLiteral("[Service]"),
            QStringLiteral("[Install]"), QStringLiteral("[DONE]"), QStringLiteral("[INPUT OMITTED: REVIEW INCOMPLETE]")};
        static const QRegularExpression literal(QStringLiteral("\"((?:\\\\n)*)\\[([A-Z][^\"\\]]*)(\\]?)"));
        static const QRegularExpression charClass(QStringLiteral("^[A-Za-z0-9]-[A-Za-z0-9]"));
        for (const char *dir : {"daemon/src", "core/src"}) {
            QDirIterator it(QStringLiteral(CINDRO_SOURCE_DIR "/") + QLatin1String(dir),
                            {QStringLiteral("*.cpp"), QStringLiteral("*.h")}, QDir::Files);
            while (it.hasNext()) {
                const QString path = it.next();
                if (path.endsWith(QStringLiteral("InternalMarkers.cpp")))
                    continue;
                QFile f(path);
                if (!f.open(QIODevice::ReadOnly))
                    continue;
                const QString src = QString::fromUtf8(f.readAll());
                auto m = literal.globalMatch(src);
                while (m.hasNext()) {
                    const auto hit = m.next();
                    const QString body = hit.captured(2);
                    if (charClass.match(body).hasMatch())
                        continue;
                    QString header = QLatin1Char('[') + body + hit.captured(3);
                    if (notHeaders.contains(header))
                        continue;
                    header.replace(QRegularExpression(QStringLiteral("%\\d")), QStringLiteral("x"));
                    if (!header.endsWith(QLatin1Char(']')))
                        header += QStringLiteral(" x]");
                    ++scanned;
                    const auto r = InternalMarkers::strip(header + QStringLiteral(" tail words"));
                    if (r.text != QStringLiteral("tail words"))
                        missing << QStringLiteral("%1 (%2)").arg(header, path.section(QLatin1Char('/'), -1));
                }
            }
        }
        for (const QString &m : std::as_const(missing))
            std::fprintf(stderr, "   unregistered header: %s\n", qPrintable(m));
        check(scanned > 20, "the source scan found the daemon's header literals");
        check(missing.isEmpty(), "every [HEADER] literal in daemon/src and core/src is registered in headers()");
    }

    if (g_failures == 0)
        std::fprintf(stderr, "internal_markers_test: all passed\n");
    return g_failures == 0 ? 0 : 1;
}
