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

    std::fprintf(stderr, "%s (%d failure%s)\n", g_failures ? "FAILED" : "PASSED", g_failures, g_failures == 1 ? "" : "s");
    return g_failures ? 1 : 0;
}
