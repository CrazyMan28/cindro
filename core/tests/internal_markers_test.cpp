// ctest: InternalMarkers — internal protocol lines a model may write or echo
// (CINDRO_CARD proposals, the daemon's own [TALKER MODE]/[CHAT EVENTS]/...
// context headers, skill delimiters) never reach the user's chat.

#include "jarvis/InternalMarkers.h"

#include <QCoreApplication>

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
        check(r.cards.size() == 2 && r.removed == 2, "both fenced cards counted");
    }
    {
        const auto r = InternalMarkers::strip(QStringLiteral("- CINDRO_CARD {\"kind\":\"voice\"}\n> CINDRO_CARD: {\"kind\":\"pair\"}"));
        same(r.text, QString(), "list and quote decorations or a colon do not hide a card line");
        check(r.cards.size() == 2, "decorated card lines still parse");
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

    if (g_failures == 0)
        std::fprintf(stderr, "internal_markers_test: all passed\n");
    return g_failures == 0 ? 0 : 1;
}
