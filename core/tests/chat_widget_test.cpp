#include "jarvis/Redactor.h"
#include "jarvis/PolicyEngine.h"
#include "jarvis/SessionStore.h"
#include "jarvis/WidgetSpec.h"

#include <QCoreApplication>
#include <QJsonArray>
#include <QJsonDocument>
#include <QTemporaryDir>

#include <cstdio>

using namespace jarvis;
using namespace Qt::StringLiterals;

namespace {
int failures = 0;

void check(bool condition, const char *label)
{
    std::fprintf(stderr, "%s %s\n", condition ? "ok" : "FAIL", label);
    if (!condition)
        ++failures;
}

QJsonObject json(const char *text)
{
    return QJsonDocument::fromJson(text).object();
}

NormalizedBrainEvent widget(const QString &id, const QJsonObject &spec, int origin = -1)
{
    QJsonObject fields{{u"card_id"_s, id}, {u"card_type"_s, u"widget"_s}, {u"spec"_s, spec}};
    if (origin >= 0)
        fields.insert(u"origin_seq"_s, origin);
    return NormalizedBrainEvent(NormalizedBrainEvent::Kind::ChatCard, fields);
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    const auto calculator = json(R"({
        "type":"form","state":{"items":2,"checked":false,"price":3},
        "children":[
            {"type":"slider","label":"Items","bind":"items","min":1,"max":8,"step":1},
            {"type":"checkbox","label":"Confirm","bind":"checked","required":true},
            {"type":"heading","text":{"op":"concat","args":["Total: ",{"op":"multiply","args":[{"get":"price"},{"get":"items"}]}]}},
            {"type":"button","text":"Reset","action":{"set":{"items":1,"checked":false},"validate":true}}
        ]})");
    check(WidgetSpec::validate(calculator).isEmpty(), "local expression and form pass");
    const auto live = json(R"({"type":"gauge","state":{"cpu":null},"bindings":{"cpu":"core.cpu_percent"},"value":{"get":"cpu"}})");
    check(WidgetSpec::validate(live).isEmpty(), "read-only live binding passes");
    check(WidgetSpec::validate(json(R"({"type":"text","state":{"uptime":null},"bindings":{"uptime":"core.uptime_hours"},"text":{"op":"format_duration","args":[{"get":"uptime"}]}})")).isEmpty(),
          "formatted duration accepts a numeric uptime binding");
    const auto templateError = WidgetSpec::validate(json(R"json({"type":"column","state":{"uptime":null},"bindings":{"uptime":"core.uptime_hours"},"children":[{"type":"text","text":"Uptime: {{round(uptime, 1)}} hours"}]})json"));
    check(templateError.contains(u"spec.children[0].text uses template text"_s),
          "raw live template is rejected with an exact repair location");
    check(WidgetSpec::validate(json(R"({"type":"text","text":"Example: {{name}}"})")).isEmpty(),
          "static cards can still display literal template examples");
    check(WidgetSpec::validate(json(R"({"type":"text","state":{"uptime":null},"bindings":{"uptime":"core.uptime_hours"},"text":{"op":"format_duration","args":[{"get":"uptime_hours"}]}})")).contains(u"spec.text.args[0]"_s),
          "a nested read names its unknown key location");
    check(!WidgetSpec::validate(json(R"({"type":"gauge","state":{"status":null},"bindings":{"status":"bot.status"},"value":{"get":"status"}})")).isEmpty(),
          "text live sources cannot be used as numeric gauges");
    check(!WidgetSpec::validate(json(R"({"type":"text","state":{"trend":null},"bindings":{"trend":"core.cpu_samples"},"text":{"get":"trend"}})")).isEmpty(),
          "sample history cannot be rendered as scalar text");
    const auto unusedBindingError = WidgetSpec::validate(json(R"({"type":"column","state":{"memory_percent":null},"bindings":{"memory_percent":"core.memory_percent"},"children":[{"type":"text","text":"Memory Usage","size":20,"bold":true}]})"));
    check(unusedBindingError.contains(u"spec.bindings needs a live reading"_s) &&
          unusedBindingError.contains(uR"({"get":"memory_percent"})"_s),
          "live bind declaration without a reading explains how to add one");
    check(!WidgetSpec::validate(json(R"({"type":"gauge","state":{"cpu":0},"bindings":{"cpu":"core.cpu_percent"}})")).isEmpty(),
          "model cannot fake initial live data");
    check(!WidgetSpec::validate(json(R"({"type":"gauge","state":{"cpu":null},"bindings":{"cpu":"command"}})")).isEmpty(),
          "arbitrary binding sources are rejected");
    check(!WidgetSpec::validate(json(R"({"type":"slider","label":"CPU","state":{"cpu":null},"bindings":{"cpu":"core.cpu_percent"},"bind":"cpu"})")).isEmpty(),
          "local input cannot write a live key");
    check(WidgetSpec::validate(json(R"({"type":"chart","kind":"scatter","series":[{"label":"A","values":[{"x":1,"y":4}]}]})")).isEmpty(),
          "typed scatter chart passes");
    check(WidgetSpec::validate(json(R"({"type":"chart","kind":"line","state":{"trend":null},"bindings":{"trend":"core.memory_samples"},"series":[{"label":"Memory","values":{"get":"trend"}}]})")).isEmpty(),
          "chart series can read measured history");
    check(!WidgetSpec::validate(json(R"({"type":"chart","kind":"line","state":{"trend":null},"bindings":{"trend":"core.memory_percent"},"series":[{"label":"Memory","values":{"get":"trend"}}]})")).isEmpty(),
          "scalar readings do not masquerade as chart history");
    check(!WidgetSpec::validate(json(R"({"type":"chart","kind":"scatter","series":[{"label":"A","values":[{"x":1,"z":4}]}]})")).isEmpty(),
          "invalid scatter chart rejected");
    const auto chartFieldError = WidgetSpec::validate(json(R"({"type":"chart","kind":"line","max":100,"series":[{"label":"A","values":[10,20]}]})"));
    check(chartFieldError.contains(u"spec.max is unsupported"_s) && chartFieldError.contains(u"kind, labels, series, title"_s),
          "chart validation explains which fields to use after a rejected range");
    check(!WidgetSpec::validate(json(R"({"type":"button","text":"Approve","action":{"approval_id":"abc","send":"allow"}})")).isEmpty(),
          "trusted actions cannot be forged");
    check(!WidgetSpec::validate(json(R"({"type":"button","text":"Run","action":{"shell":"id"}})")).isEmpty(),
          "executable actions rejected");
    check(!WidgetSpec::validate(json(R"({"type":"text","state":{"constructor":5}})")).isEmpty(), "prototype keys rejected");
    check(!WidgetSpec::validate(json(R"({"type":"heading","text":{"get":"unknown"}})")).isEmpty(), "unknown state reference rejected");
    check(!WidgetSpec::validate(json(R"({"type":"image","url":"file:///etc/passwd"})")).isEmpty(), "local file URLs rejected");
    check(!WidgetSpec::validate(json(R"({"type":"image","url":"https://example.invalid/track.png"})")).isEmpty(), "direct remote image loads rejected");
    check(!WidgetSpec::validate(json(R"json({"type":"markdown","text":"![track](https://example.invalid/pixel)"})json")).isEmpty(),
          "remote Markdown loads rejected");
    check(WidgetSpec::validate(json(R"({"type":"svg","svg":"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='12' fill='#d2b9ff'/></svg>"})")).isEmpty(),
          "safe vector graphic passes");
    check(!WidgetSpec::validate(json(R"({"type":"svg","svg":"<svg><script>alert(1)</script></svg>"})")).isEmpty(), "active SVG rejected");
    check(!WidgetSpec::validate(json(R"({"type":"svg","svg":"<svg><rect fill='url(#external)' /></svg>"})")).isEmpty(), "SVG resource references rejected");
    Redactor::registerSecret(u"very-private-credential-for-test"_s);
    check(!WidgetSpec::validate(QJsonObject{{u"type"_s, u"text"_s}, {u"text"_s, u"very-private-credential-for-test"_s}}).isEmpty(),
          "known credentials cannot enter a widget");
    QJsonObject deep{{u"type"_s, u"text"_s}, {u"text"_s, u"leaf"_s}};
    for (int depth = 0; depth < 12; ++depth)
        deep = {{u"type"_s, u"column"_s}, {u"children"_s, QJsonArray{deep}}};
    check(!WidgetSpec::validate(deep).isEmpty(), "oversized widget depth rejected");
    const QByteArray png = QByteArray::fromBase64("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jm2sAAAAASUVORK5CYII=");
    check(WidgetSpec::isBoundedPng(png, 1024, 1024) && !WidgetSpec::isBoundedPng(png.chopped(1), 1024, 1024),
          "valid raster bounds accepted and an incomplete screenshot rejected");

    CanonicalAction publication;
    publication.tool = u"widget.render"_s;
    publication.actor = u"exec"_s;
    PolicyContext policy;
    check(PolicyEngine::decide(publication, policy).decision == u"allow"_s, "local presentation is routine");
    policy.killedTools.insert(u"widget"_s);
    check(PolicyEngine::decide(publication, policy).decision == u"deny"_s, "widget kill switch denies presentation");

    QTemporaryDir tmp;
    SessionStore store;
    check(store.open(tmp.filePath(u"chat.db"_s)), "create disposable session store");
    SessionRow first, second;
    first.id = u"sess_first"_s;
    second.id = u"sess_second"_s;
    check(store.create(first) && store.create(second), "create two isolated conversations");
    const QString widgetId = u"same-model-alias"_s;
    check(store.appendEvent(first.id, widget(widgetId, calculator)) == 0, "initial publication anchors widget");
    check(store.appendEvent(first.id, NormalizedBrainEvent::message(u"assistant"_s, u"Interleaved text"_s)) == 1, "interleaved message");
    check(store.appendEvent(first.id, widget(widgetId, live, 0)) == 2, "publish a widget revision");
    check(store.appendEvent(second.id, widget(widgetId, calculator)) == 0, "same local alias in another chat");
    const auto history = store.widgetHistory(first.id, widgetId);
    check(history && history->originSeq == 0 && store.recentWidgetEventCount(first.id, 0) == 2,
          "widget revision metadata is scoped");
    check(store.liveWidgetBindings(first.id).value(widgetId) == live.value(u"bindings"_s).toObject() &&
          store.liveWidgetBindings(second.id).isEmpty(), "only latest live bindings from the requested conversation");
    auto page = store.historyPage(first.id, -1, 1);
    check(page.events.size() == 1 && page.oldestSeq == 1 && page.hasMore, "a widget revision does not displace later messages");
    page = store.historyPage(first.id, page.oldestSeq, 1);
    check(page.events.size() == 1 && page.events.first().seq == 0 &&
          page.events.first().ev.fields.value(u"spec"_s) == live &&
          !page.events.first().ev.fields.contains(u"origin_seq"_s), "reopen renders latest widget at its original position");
    const auto recent = store.eventsSince(first.id, 1, 10);
    check(recent.size() == 1 && recent.first().ev.fields.value(u"origin_seq"_s).toInt(-1) == 0,
          "resume replays the exact update sequence");
    check(store.appendEvent(first.id, widget(widgetId, calculator, 0)) == 3 &&
          store.liveWidgetBindings(first.id).isEmpty(), "a static replacement disables older live definitions");

    const QString shotId = u"shot_local"_s;
    const NormalizedBrainEvent screenshot(NormalizedBrainEvent::Kind::Attachment, {{u"file_id"_s, shotId}});
    check(store.appendEvent(first.id, screenshot) == 4 && store.hasAttachment(first.id, shotId) &&
          !store.hasAttachment(second.id, shotId), "attachment descriptors are indexed by conversation");
    store.close();
    check(store.open(tmp.filePath(u"chat.db"_s)) && store.hasAttachment(first.id, shotId) &&
          store.recentWidgetEventCount(first.id, 0) == 3, "widget revisions and attachment descriptor survive reopening");
    check(store.deleteSession(first.id) && !store.hasAttachment(first.id, shotId), "session deletion removes private attachment record");

    return failures ? 1 : 0;
}
