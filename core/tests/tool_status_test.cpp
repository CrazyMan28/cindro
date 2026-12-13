// ctest: ToolStatus — the required `status` argument is injected into every
// tool schema, taken back out of call arguments, and falls back to ToolLabeler.

#include "jarvis/ToolStatus.h"

#include <QCoreApplication>
#include <QJsonArray>

#include <cstdio>

using namespace jarvis;

namespace {
int g_failures = 0;
void check(bool cond, const char *msg)
{
    if (!cond) { std::fprintf(stderr, "FAIL: %s\n", msg); ++g_failures; }
    else { std::fprintf(stderr, "ok: %s\n", msg); }
}
QJsonObject tool(const char *name, const QJsonObject &schema)
{
    return QJsonObject{{QStringLiteral("name"), QString::fromLatin1(name)}, {QStringLiteral("inputSchema"), schema}};
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);

    const QJsonObject plain = tool("notes__read", QJsonObject{
        {QStringLiteral("type"), QStringLiteral("object")},
        {QStringLiteral("properties"), QJsonObject{{QStringLiteral("path"), QJsonObject{{QStringLiteral("type"), QStringLiteral("string")}}}}},
        {QStringLiteral("required"), QJsonArray{QStringLiteral("path")}},
        {QStringLiteral("additionalProperties"), false}});
    const QJsonObject injected = ToolStatus::inject(plain);
    const QJsonObject schema = injected.value(QStringLiteral("inputSchema")).toObject();
    const QJsonObject props = schema.value(QStringLiteral("properties")).toObject();
    check(props.value(QStringLiteral("status")).toObject().value(QStringLiteral("type")).toString() == QStringLiteral("string"),
          "status is added as a string property");
    check(props.contains(QStringLiteral("path")), "existing properties are kept");
    const QJsonArray req = schema.value(QStringLiteral("required")).toArray();
    check(req.contains(QStringLiteral("status")) && req.contains(QStringLiteral("path")), "status is required, path still required");
    check(!ToolStatus::ownsStatus(injected), "an injected status is recognised as ours");
    check(ToolStatus::inject(injected) == injected, "injecting twice changes nothing");

    const QJsonObject bare = ToolStatus::inject(tool("x__ping", QJsonObject{}));
    const QJsonObject bareSchema = bare.value(QStringLiteral("inputSchema")).toObject();
    check(bareSchema.value(QStringLiteral("type")).toString() == QStringLiteral("object")
          && bareSchema.value(QStringLiteral("properties")).toObject().contains(QStringLiteral("status")),
          "a tool without a schema gets an object schema with status");

    const QJsonObject owner = tool("jira__set_status", QJsonObject{
        {QStringLiteral("type"), QStringLiteral("object")},
        {QStringLiteral("properties"), QJsonObject{{QStringLiteral("status"), QJsonObject{{QStringLiteral("type"), QStringLiteral("string")},
                                                                                            {QStringLiteral("enum"), QJsonArray{QStringLiteral("open"), QStringLiteral("done")}}}}}}});
    check(ToolStatus::ownsStatus(owner), "a tool with its own status property is detected");
    check(ToolStatus::inject(owner) == owner, "a tool that owns status is left unchanged");

    const QJsonArray all = ToolStatus::injectAll(QJsonArray{plain, owner});
    check(all.size() == 2 && !ToolStatus::ownsStatus(all[0].toObject()) && ToolStatus::ownsStatus(all[1].toObject()),
          "injectAll handles each tool");

    QJsonObject args{{QStringLiteral("status"), QStringLiteral("  Reading   your notes ")}, {QStringLiteral("path"), QStringLiteral("/a")}};
    check(ToolStatus::take(args) == QStringLiteral("Reading your notes"), "take returns the simplified status");
    check(!args.contains(QStringLiteral("status")) && args.value(QStringLiteral("path")).toString() == QStringLiteral("/a"),
          "take removes status and keeps the other args");
    QJsonObject odd{{QStringLiteral("status"), 3}};
    check(ToolStatus::take(odd).isEmpty() && odd.isEmpty(), "a non-string status is dropped");
    QJsonObject longArgs{{QStringLiteral("status"), QString(500, QLatin1Char('a'))}};
    check(ToolStatus::take(longArgs).size() == ToolStatus::kMaxChars, "a long status is capped");

    check(ToolStatus::phrase(QStringLiteral("Booking a table"), QStringLiteral("x"), {}) == QStringLiteral("Booking a table"),
          "phrase prefers the model's status");
    check(!ToolStatus::phrase(QString(), QStringLiteral("web_search"), {}).isEmpty(),
          "phrase falls back to the labeler");

    // Sentences naming an unlisted sibling go; the rest keeps its layout.
    const auto namesStop = [](const QString &sentence) { return sentence.contains(QStringLiteral("agent_stop")); };
    {
        const QString doc = QStringLiteral("Start a helper.\n\nArgs:\n  - task: what to do\n  - mode: e.g. fast or slow\n"
                                           "Returns its id. Pass it to agent_stop to cancel.\nNotes:\n  * one at a time");
        check(ToolStatus::withoutSentences(doc, namesStop) ==
                  QStringLiteral("Start a helper.\n\nArgs:\n  - task: what to do\n  - mode: e.g. fast or slow\n"
                                 "Returns its id.\nNotes:\n  * one at a time"),
              "a dropped sentence keeps every line break, bullet and indent");
    }
    {
        const QString doc = QStringLiteral("Click a point, e.g. a button. Use agent_stop, i.e. the stop tool, to cancel. Done.");
        check(ToolStatus::withoutSentences(doc, namesStop) == QStringLiteral("Click a point, e.g. a button. Done."),
              "'e.g.' and 'i.e.' do not split a sentence");
    }
    {
        const QString doc = QStringLiteral("First line.\nCall agent_stop to cancel.\nLast line.");
        check(ToolStatus::withoutSentences(doc, namesStop) == QStringLiteral("First line.\nLast line."),
              "a line whose every sentence is dropped goes whole");
        const QString same = QStringLiteral("Nothing\n  to   drop.");
        check(ToolStatus::withoutSentences(same, namesStop) == same, "nothing dropped: unchanged");
    }
    {
        // Hard-wrapped prose: a sentence continues on the next line when it
        // has not ended and the next line starts lower-case.
        const QString doc = QStringLiteral("Get the result by the id\nagent_start returned. You are woken\n"
                                           "automatically. Call agent_stop to\ncancel it.\nDone.");
        check(ToolStatus::withoutSentences(doc, namesStop) ==
                  QStringLiteral("Get the result by the id\nagent_start returned. You are woken\nautomatically.\nDone."),
              "a wrapped sentence goes whole, the wrapping of the rest stays");
        const QString wrappedStart = QStringLiteral("Use agent_stop when the helper\nis stuck. Then retry.");
        check(ToolStatus::withoutSentences(wrappedStart, namesStop) == QStringLiteral("Then retry."),
              "no orphaned tail of a wrapped sentence is left behind");
    }
    {
        const QString doc = QStringLiteral("Tools:\n  - Pass it to agent_stop to cancel. Or wait.\n  1. Call agent_stop now.\n  2. Read it.");
        check(ToolStatus::withoutSentences(doc, namesStop) == QStringLiteral("Tools:\n  - Or wait.\n  2. Read it."),
              "a bullet or number keeps its marker; a bullet left empty goes");
    }

    // A prompt names only tools the session has: a sentence naming a known
    // tool the session lacks goes; ordinary snake_case words stay.
    {
        const QSet<QString> tools = {QStringLiteral("native__ask_user"), QStringLiteral("native__todo_write"),
                                     QStringLiteral("computer_use__share_desktop_screenshot")};
        const QSet<QString> known = {QStringLiteral("ask_user"), QStringLiteral("todo_write"),
                                     QStringLiteral("render_widget"), QStringLiteral("desktop_reset"),
                                     QStringLiteral("share_desktop_screenshot"), QStringLiteral("recall")};
        const QSet<QString> engine = {QStringLiteral("desktop_reset")};
        check(ToolStatus::withoutUnavailableTools(QStringLiteral("Call ask_user first. Use render_widget to draw. Never guess."),
                                                  tools, known, {}) ==
                  QStringLiteral("Call ask_user first. Never guess."),
              "a sentence naming a tool the session lacks goes");
        check(ToolStatus::withoutUnavailableTools(QStringLiteral("Mark it in_progress. The \"computer_use\" tools act."),
                                                  tools, known, {}) ==
                  QStringLiteral("Mark it in_progress. The \"computer_use\" tools act."),
              "snake_case words that are not tools stay");
        const QString reset = QStringLiteral("Call desktop_reset to start fresh. Keep going.");
        check(ToolStatus::withoutUnavailableTools(reset, tools, known, engine) == reset,
              "a tool the session's own engine serves stays");
        check(ToolStatus::withoutUnavailableTools(reset, tools, known, {}) == QStringLiteral("Keep going."),
              "an engine tool without that engine goes");
        const QString share = QStringLiteral("Use computer_use__share_desktop_screenshot when available. Thanks.");
        check(ToolStatus::withoutUnavailableTools(share, tools, known, {}) == share, "a listed namespaced tool stays");
        check(ToolStatus::withoutUnavailableTools(share, {}, known, engine) == QStringLiteral("Thanks."),
              "an unlisted namespaced tool goes");
        check(ToolStatus::withoutUnavailableTools(QStringLiteral("Try native__recall now.\nOk."), tools, known, {}) ==
                  QStringLiteral("Ok."),
              "a one-word namespaced tool the session lacks goes");
    }

    std::fprintf(stderr, "%s (%d failure%s)\n", g_failures ? "FAILED" : "PASSED", g_failures, g_failures == 1 ? "" : "s");
    return g_failures ? 1 : 0;
}
