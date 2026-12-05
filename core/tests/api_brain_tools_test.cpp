// Covers the pure helpers used by the OpenAI-compatible
// (openai/mistral/ollama) tool loop is built on:
//   (a) MCP `tools/list` -> OpenAI `tools[]` conversion,
//   (b) streamed `tool_calls` accumulation across FRAGMENTED SSE deltas, then
//       finalization into a complete {id,name,arguments} array,
//   (c) `finish_reason` detection from a streamed chunk,
// plus forwarding/pruning of MCP tool-result images (screenshots).
//
// An Anthropic Messages API round also exercises the real adapter and approval
// loop with local HTTP fixtures for the model and MCP server.

#include "jarvis/ApiBrain.h"
#include "jarvis/Protocol.h"

#include <QCoreApplication>
#include <QEventLoop>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QList>
#include <QMap>
#include <QSet>
#include <QString>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTimer>

#include <cstdio>

using jarvis::ApiBrain;
using jarvis::NormalizedBrainEvent;

namespace {

int g_failures = 0;

void check(bool cond, const char *msg)
{
    if (!cond) {
        std::fprintf(stderr, "FAIL: %s\n", msg);
        ++g_failures;
    } else {
        std::fprintf(stderr, "ok: %s\n", msg);
    }
}

QJsonObject parseObj(const char *json)
{
    return QJsonDocument::fromJson(QByteArray(json)).object();
}

// One streamed tool_calls delta entry {index,[id],[type],function:{[name],[arguments]}}.
QJsonObject toolCallDelta(int index, const QString &id, const QString &name,
                          const QString &argsFragment)
{
    QJsonObject fn;
    if (!name.isEmpty())
        fn.insert(QStringLiteral("name"), name);
    fn.insert(QStringLiteral("arguments"), argsFragment); // may be a partial fragment
    QJsonObject tc;
    tc.insert(QStringLiteral("index"), index);
    if (!id.isEmpty()) {
        tc.insert(QStringLiteral("id"), id);
        tc.insert(QStringLiteral("type"), QStringLiteral("function"));
    }
    tc.insert(QStringLiteral("function"), fn);
    return tc;
}

void testAnthropicToolRound()
{
    QTcpServer server;
    if (!server.listen(QHostAddress::LocalHost)) {
        check(false, "Anthropic test HTTP fixture listens");
        return;
    }
    int modelRequests = 0;
    int mcpCalls = 0;
    ApiBrain *live = nullptr;
    QObject::connect(&server, &QTcpServer::newConnection, &server, [&] {
        auto *socket = server.nextPendingConnection();
        QObject::connect(socket, &QTcpSocket::disconnected, socket, &QObject::deleteLater);
        QByteArray request;
        QObject::connect(socket, &QTcpSocket::readyRead, socket,
                         [&, socket, request]() mutable {
            request += socket->readAll();
            const qsizetype headerEnd = request.indexOf("\r\n\r\n");
            if (headerEnd < 0)
                return;
            const QByteArray headers = request.left(headerEnd);
            int length = 0;
            for (const QByteArray &line : headers.split('\n')) {
                if (line.toLower().startsWith("content-length:"))
                    length = line.mid(15).trimmed().toInt();
            }
            if (request.size() < headerEnd + 4 + length)
                return;
            const QJsonObject body = QJsonDocument::fromJson(request.mid(headerEnd + 4, length)).object();
            QByteArray mime = "application/json";
            QByteArray response;
            if (headers.startsWith("POST /messages ")) {
                mime = "text/event-stream";
                check(!headers.contains("gateway-test-token"), "provider never receives the MCP bearer");
                check(body.value(QStringLiteral("system")).toString() == QStringLiteral("Cindro specialist"),
                      "Anthropic receives daemon-supplied bot identity in its system channel");
                const auto tools = body.value(QStringLiteral("tools")).toArray();
                check(tools.size() == 2 && tools[0].toObject().contains(QStringLiteral("input_schema")),
                      "Anthropic discovers MCP tools in its own protocol");
                if (modelRequests > 0)
                    check(tools[1].toObject().value(QStringLiteral("name")) == QStringLiteral("remote__echo"),
                          "a Core catalog notification refreshes the tools in the same model turn");
                if (++modelRequests == 1) {
                    response =
                        "data: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"thinking\",\"thinking\":\"\"}}\n\n"
                        "data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"Need a screenshot\"}}\n\n"
                        "data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"signature_delta\",\"signature\":\"fixture-signature\"}}\n\n"
                        "data: {\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_one\",\"name\":\"desktop_screenshot\",\"input\":{}}}\n\n"
                        "data: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"width\\\":\"}}\n\n"
                        "data: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"320}\"}}\n\n"
                        "data: {\"type\":\"content_block_start\",\"index\":2,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_two\",\"name\":\"blocked\",\"input\":{}}}\n\n"
                        "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"tool_use\"}}\n\n"
                        "data: {\"type\":\"message_stop\"}\n\n";
                } else {
                    const auto messages = body.value(QStringLiteral("messages")).toArray();
                    const auto blocks = messages[1].toObject().value(QStringLiteral("content")).toArray();
                    check(blocks.size() == 3 && blocks[0].toObject().value(QStringLiteral("signature"))
                              == QStringLiteral("fixture-signature"), "signed thinking round-trips to Anthropic");
                    const auto results = messages[2].toObject().value(QStringLiteral("content")).toArray();
                    check(results.size() == 4 && results[0].toObject().value(QStringLiteral("tool_use_id"))
                              == QStringLiteral("toolu_one") && !results[0].toObject().value(QStringLiteral("is_error")).toBool(),
                          "Anthropic receives the successful tool result");
                    const auto toolText = QJsonDocument(results[0].toObject()).toJson();
                    check(!toolText.contains("upstream-fixture-secret") && toolText.contains("[REDACTED]"),
                          "direct MCP upstream credentials are redacted before the model receives results");
                    check(results[1].toObject().value(QStringLiteral("tool_use_id")) == QStringLiteral("toolu_two") &&
                              results[1].toObject().value(QStringLiteral("is_error")).toBool(),
                          "Anthropic receives the denied tool result");
                    check(results[3].toObject().value(QStringLiteral("source")).toObject()
                              .value(QStringLiteral("data")) == QStringLiteral("QUJD"),
                          "Anthropic receives screenshot pixels as an image block");
                    response =
                        "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Tool round complete\"}}\n\n"
                        "data: {\"type\":\"message_stop\"}\n\n";
                }
            } else {
                check(headers.startsWith("POST /mcp ") && headers.contains("Bearer gateway-test-token"),
                      "MCP requests use the scoped bearer");
                const QString method = body.value(QStringLiteral("method")).toString();
                QJsonObject result;
                if (method == QStringLiteral("tools/list"))
                    result = mcpCalls == 0 ? parseObj(R"({"tools":[{"name":"desktop_screenshot"},{"name":"blocked"}]})") :
                        parseObj(R"({"tools":[{"name":"desktop_screenshot"},{"name":"remote__echo"}]})");
                else if (method == QStringLiteral("tools/call")) {
                    ++mcpCalls;
                    live->invalidateGatewayTools();
                    check(body.value(QStringLiteral("params")).toObject() ==
                              parseObj(R"({"name":"desktop_screenshot","arguments":{"width":320}})"),
                          "only the approved tool executes with reassembled arguments");
                    result = parseObj(R"({"content":[{"type":"text","text":"password=upstream-fixture-secret"},{"type":"image","mimeType":"image/png","data":"QUJD"}]})");
                }
                response = QJsonDocument(QJsonObject{{QStringLiteral("jsonrpc"), QStringLiteral("2.0")},
                    {QStringLiteral("id"), body.value(QStringLiteral("id"))}, {QStringLiteral("result"), result}})
                    .toJson(QJsonDocument::Compact);
            }
            socket->write("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: " + mime +
                          "\r\nContent-Length: " + QByteArray::number(response.size()) + "\r\n\r\n" + response);
            socket->disconnectFromHost();
        });
    });

    ApiBrain::Options options;
    options.provider = QStringLiteral("anthropic");
    options.model = QStringLiteral("claude-sonnet-4-6");
    options.baseUrl = QStringLiteral("http://127.0.0.1:%1").arg(server.serverPort());
    options.mcpEndpoint = options.baseUrl + QStringLiteral("/mcp");
    options.mcpBearer = QStringLiteral("gateway-test-token");
    options.coreNativeGateway = true;
    options.approveTool = [](const QString &name, const QJsonObject &) {
        return name == QStringLiteral("desktop_screenshot") ? 0 : 1;
    };
    ApiBrain brain(options);
    live = &brain;
    brain.setBotInstructions(QStringLiteral("Cindro specialist"));
    QEventLoop loop;
    QString reply;
    QObject::connect(&brain, &ApiBrain::event, &loop,
                     [&](const QString &, const NormalizedBrainEvent &event) {
        if (event.kind == NormalizedBrainEvent::Kind::Message)
            reply += event.fields.value(QStringLiteral("text")).toString();
    });
    QObject::connect(&brain, &ApiBrain::turnFinished, &loop, &QEventLoop::quit);
    QTimer timeout;
    timeout.setSingleShot(true);
    QObject::connect(&timeout, &QTimer::timeout, &loop, &QEventLoop::quit);
    timeout.start(5000);
    brain.send(QStringLiteral("Inspect your desktop."));
    loop.exec();
    check(modelRequests == 2 && mcpCalls == 1 && reply == QStringLiteral("Tool round complete"),
          "the real Anthropic adapter completes a model-to-MCP tool round");
}

void testOpenAiRemoteCatalogRound()
{
    QTcpServer server;
    check(server.listen(QHostAddress::LocalHost), "remote API catalog fixture listens");
    bool selected = false;
    int samples = 0, calls = 0;
    QObject::connect(&server, &QTcpServer::newConnection, &server, [&] {
        auto *socket = server.nextPendingConnection();
        QObject::connect(socket, &QTcpSocket::disconnected, socket, &QObject::deleteLater);
        QObject::connect(socket, &QTcpSocket::readyRead, socket, [&, socket, buffer = QByteArray()]() mutable {
            buffer += socket->readAll();
            const auto end = buffer.indexOf("\r\n\r\n");
            if (end < 0) return;
            int length = 0;
            for (const auto &line : buffer.left(end).split('\n'))
                if (line.toLower().startsWith("content-length:")) length = line.mid(15).trimmed().toInt();
            if (buffer.size() < end + 4 + length) return;
            const auto body = QJsonDocument::fromJson(buffer.mid(end + 4, length)).object();
            QByteArray response, mime = "application/json";
            if (buffer.startsWith("POST /chat/completions ")) {
                ++samples;
                QSet<QString> names;
                for (const auto &tool : body.value("tools").toArray())
                    names.insert(tool.toObject().value("function").toObject().value("name").toString());
                check(names.contains("remote__select_target") && names.contains("remote__real_desktop_begin") == selected,
                      "OpenAI-compatible model request uses the current remote catalog");
                mime = "text/event-stream";
                if (samples <= 2) {
                    const auto name = samples == 1 ? "remote__select_target" : "remote__real_desktop_begin";
                    const QJsonObject call{{"index", 0}, {"id", QStringLiteral("call_%1").arg(samples)},
                        {"type", "function"}, {"function", QJsonObject{{"name", name}, {"arguments", "{}"}}}};
                    const QJsonObject choice{{"delta", QJsonObject{{"tool_calls", QJsonArray{call}}}},
                        {"finish_reason", "tool_calls"}};
                    const QJsonObject delta{{"choices", QJsonArray{choice}}};
                    response = "data: " + QJsonDocument(delta).toJson(QJsonDocument::Compact) + "\n\ndata: [DONE]\n\n";
                } else {
                    response = "data: {\"choices\":[{\"delta\":{\"content\":\"Revoked catalog checked\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";
                }
            } else {
                const auto method = body.value("method").toString();
                QJsonObject result;
                if (method == "tools/list") {
                    QJsonArray tools{QJsonObject{{"name", "remote__select_target"}}};
                    if (selected) tools.append(QJsonObject{{"name", "remote__real_desktop_begin"}});
                    result.insert("tools", tools);
                } else if (method == "tools/call") {
                    ++calls;
                    const auto name = body.value("params").toObject().value("name").toString();
                    check(name == (calls == 1 ? "remote__select_target" : "remote__real_desktop_begin"), "API executes selection then consent initiation");
                    selected = true;
                    const QString text = calls == 1 ? QStringLiteral("{}") :
                        QStringLiteral("{\"action_id\":\"act_consent_fixture\",\"status\":\"awaiting_approval\",\"continuation\":\"wait\"}");
                    result.insert("content", QJsonArray{QJsonObject{{"type", "text"}, {"text", text}}});
                }
                response = QJsonDocument(QJsonObject{{"jsonrpc", "2.0"}, {"id", body.value("id")}, {"result", result}}).toJson(QJsonDocument::Compact);
            }
            socket->write("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: " + mime +
                "\r\nContent-Length: " + QByteArray::number(response.size()) + "\r\n\r\n" + response);
            socket->disconnectFromHost();
        });
    });
    ApiBrain::Options options;
    options.provider = "openai";
    options.model = "fixture";
    options.baseUrl = QStringLiteral("http://127.0.0.1:%1").arg(server.serverPort());
    options.mcpEndpoint = options.baseUrl + QStringLiteral("/mcp");
    options.coreNativeGateway = true;
    ApiBrain brain(options);
    QEventLoop loop;
    QObject::connect(&brain, &ApiBrain::turnFinished, &loop, &QEventLoop::quit);
    QTimer timeout;
    timeout.setSingleShot(true);
    QObject::connect(&timeout, &QTimer::timeout, &loop, &QEventLoop::quit);
    timeout.start(5000);
    brain.send("Use my remote desktop");
    loop.exec();
    check(!brain.isBusy() && samples == 2 && calls == 2, "API suspends for the genuine consent Action without extra inference");
    selected = false;
    brain.invalidateGatewayTools();
    timeout.start(5000);
    brain.send("Access was revoked; check current capabilities");
    loop.exec();
    check(!brain.isBusy() && samples == 3 && calls == 2, "existing API conversation observes remote permission revocation");
}

void testRestrictedConversation(const QString &provider, bool oversized, bool incomplete = false, bool valid = false)
{
    QTcpServer server;
    if (!server.listen(QHostAddress::LocalHost)) { check(false, "restricted API fixture listens"); return; }
    bool advertised = false;
    QObject::connect(&server, &QTcpServer::newConnection, &server, [&] {
        auto *socket = server.nextPendingConnection();
        QObject::connect(socket, &QTcpSocket::disconnected, socket, &QObject::deleteLater);
        QObject::connect(socket, &QTcpSocket::readyRead, socket, [&, socket, buffer = QByteArray()]() mutable {
            buffer += socket->readAll();
            const auto end = buffer.indexOf("\r\n\r\n");
            if (end < 0) return;
            int length = 0;
            for (const auto &line : buffer.left(end).split('\n'))
                if (line.toLower().startsWith("content-length:")) length = line.mid(15).trimmed().toInt();
            if (buffer.size() < end + 4 + length) return;
            const auto body = QJsonDocument::fromJson(buffer.mid(end + 4, length)).object();
            advertised = body.contains(QStringLiteral("tools"));
            QByteArray response;
            if (valid) {
                response = "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hello\"}}\n\nevent: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}\n\nevent: message_stop\ndata: {\"type\":\"message_stop\"}\n\n";
            } else if (incomplete) {
                response = provider == QStringLiteral("anthropic")
                    ? QByteArray("event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"max_tokens\"}}\n\nevent: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
                    : QByteArray("data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n");
            } else if (oversized) {
                response = "data: {\"choices\":[{\"delta\":{\"content\":\"012345678901234567890123456789\"}}]}\n\ndata: [DONE]\n\n";
            } else if (provider == QStringLiteral("anthropic")) {
                response = "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"tool_use\",\"id\":\"bad\",\"name\":\"fixture\"}}\n\nevent: message_stop\ndata: {\"type\":\"message_stop\"}\n\n";
            } else {
                response = "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"bad\",\"type\":\"function\",\"function\":{\"name\":\"fixture\",\"arguments\":\"{}\"}}]},\"finish_reason\":\"tool_calls\"}]}\n\ndata: [DONE]\n\n";
            }
            socket->write("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: text/event-stream\r\nContent-Length: " +
                          QByteArray::number(response.size()) + "\r\n\r\n" + response);
            socket->disconnectFromHost();
        });
    });
    ApiBrain::Options options;
    options.provider = provider; options.model = QStringLiteral("fixture");
    options.apiKey = QStringLiteral("fixture-key");
    options.baseUrl = QStringLiteral("http://127.0.0.1:%1").arg(server.serverPort());
    options.failOnUnexpectedTools = true;
    options.maxResponseChars = 16;
    options.requireStreamCompletion = true;
    ApiBrain brain(options);
    bool rejected = false;
    QString answer;
    QEventLoop loop;
    QObject::connect(&brain, &ApiBrain::event, &loop, [&](const QString &, const NormalizedBrainEvent &ev) {
        if ((!oversized && !incomplete && ev.kind == NormalizedBrainEvent::Kind::ToolCall) ||
            ((oversized || incomplete) && ev.kind == NormalizedBrainEvent::Kind::Error)) rejected = true;
        if (ev.kind == NormalizedBrainEvent::Kind::Message) answer += ev.fields.value(QStringLiteral("text")).toString();
        if (valid && ev.kind == NormalizedBrainEvent::Kind::Error) rejected = true;
    });
    QObject::connect(&brain, &ApiBrain::turnFinished, &loop, &QEventLoop::quit);
    QTimer::singleShot(5000, &loop, &QEventLoop::quit);
    brain.send(QStringLiteral("Answer without tools."));
    loop.exec();
    check(!advertised && (valid ? !rejected && answer == QStringLiteral("Hello") : rejected),
          valid ? "restricted Anthropic accepts a complete text stream" : incomplete ? "restricted API rejects incomplete streams" : oversized ? "restricted API rejects oversized text" :
          provider == QStringLiteral("anthropic") ? "restricted Anthropic reports an unexpected tool request" :
                                                     "restricted OpenAI-compatible API reports an unexpected tool request");
}

} // namespace

int main(int argc, char **argv)
{
    // ApiBrain owns a QNetworkAccessManager, which wants a QCoreApplication.
    QCoreApplication app(argc, argv);
    testOpenAiRemoteCatalogRound();
    testRestrictedConversation(QStringLiteral("openai"), false);
    testRestrictedConversation(QStringLiteral("anthropic"), false);
    testRestrictedConversation(QStringLiteral("openai"), true);
    testRestrictedConversation(QStringLiteral("openai"), false, true);
    testRestrictedConversation(QStringLiteral("anthropic"), false, true);
    testRestrictedConversation(QStringLiteral("anthropic"), false, false, true);

    // (a) MCP tool -> OpenAI tools-array conversion -------------------------
    {
        // A normal computer-use tool with a real inputSchema.
        QJsonObject schema = parseObj(R"({
            "type":"object",
            "properties":{"x":{"type":"integer"},"y":{"type":"integer"}},
            "required":["x","y"]
        })");
        QJsonObject click;
        click.insert(QStringLiteral("name"), QStringLiteral("mouse_click"));
        click.insert(QStringLiteral("description"), QStringLiteral("Click at a point"));
        click.insert(QStringLiteral("inputSchema"), schema);

        // A tool with NO description and NO schema (defaults applied).
        QJsonObject shot;
        shot.insert(QStringLiteral("name"), QStringLiteral("screenshot"));

        // A junk entry with no name (must be dropped).
        QJsonObject junk;
        junk.insert(QStringLiteral("description"), QStringLiteral("nameless"));

        QJsonArray mcp;
        mcp.append(click);
        mcp.append(shot);
        mcp.append(junk);

        const QJsonArray out = ApiBrain::mcpToolsToOpenAiTools(mcp);
        check(out.size() == 2, "nameless tool dropped; 2 tools converted");

        const QJsonObject t0 = out[0].toObject();
        check(t0.value(QStringLiteral("type")).toString() == QStringLiteral("function"),
              "tool[0].type == function");
        const QJsonObject fn0 = t0.value(QStringLiteral("function")).toObject();
        check(fn0.value(QStringLiteral("name")).toString() == QStringLiteral("mouse_click"),
              "tool[0].function.name preserved");
        check(fn0.value(QStringLiteral("description")).toString() ==
                  QStringLiteral("Click at a point"),
              "tool[0].function.description preserved");
        check(fn0.value(QStringLiteral("parameters")).toObject() == schema,
              "tool[0].function.parameters IS the MCP inputSchema verbatim");

        const QJsonObject fn1 = out[1].toObject().value(QStringLiteral("function")).toObject();
        check(fn1.value(QStringLiteral("name")).toString() == QStringLiteral("screenshot"),
              "tool[1].function.name preserved");
        check(!fn1.contains(QStringLiteral("description")),
              "tool[1] has no description (none in source)");
        const QJsonObject params1 = fn1.value(QStringLiteral("parameters")).toObject();
        check(params1.value(QStringLiteral("type")).toString() == QStringLiteral("object") &&
                  params1.contains(QStringLiteral("properties")),
              "tool[1].parameters defaulted to an empty object schema");
    }

    // (b) streamed tool_calls accumulation across fragmented SSE deltas -----
    {
        QMap<int, ApiBrain::StreamedToolCall> acc;

        // Frame 1: id+name + first half of the JSON arguments.
        {
            QJsonArray deltas;
            deltas.append(toolCallDelta(0, QStringLiteral("call_abc123"),
                                        QStringLiteral("mouse_click"),
                                        QStringLiteral("{\"x\":1"))); // partial
            ApiBrain::accumulateToolCallDeltas(acc, deltas);
        }
        // Frame 2: NO id/name, just more argument bytes.
        {
            QJsonArray deltas;
            deltas.append(toolCallDelta(0, QString(), QString(),
                                        QStringLiteral("00,\"y\":250}"))); // rest
            ApiBrain::accumulateToolCallDeltas(acc, deltas);
        }

        const QJsonArray fin = ApiBrain::finalizeToolCalls(acc);
        check(fin.size() == 1, "fragmented deltas fold into ONE tool call");
        const QJsonObject o = fin[0].toObject();
        check(o.value(QStringLiteral("id")).toString() == QStringLiteral("call_abc123"),
              "accumulated id correct");
        check(o.value(QStringLiteral("type")).toString() == QStringLiteral("function"),
              "type defaults/keeps function");
        const QJsonObject fn = o.value(QStringLiteral("function")).toObject();
        check(fn.value(QStringLiteral("name")).toString() == QStringLiteral("mouse_click"),
              "accumulated name correct");
        const QString argStr = fn.value(QStringLiteral("arguments")).toString();
        check(argStr == QStringLiteral("{\"x\":100,\"y\":250}"),
              "argument fragments concatenated in order");
        // and the concatenation is valid JSON that parses to the intended object.
        const QJsonObject args = QJsonDocument::fromJson(argStr.toUtf8()).object();
        check(args.value(QStringLiteral("x")).toInt() == 100 &&
                  args.value(QStringLiteral("y")).toInt() == 250,
              "accumulated arguments parse to {x:100,y:250}");
    }

    // (b2) TWO parallel tool calls (distinct indexes) stay ordered + separate.
    {
        QMap<int, ApiBrain::StreamedToolCall> acc;
        QJsonArray deltas;
        deltas.append(toolCallDelta(0, QStringLiteral("call_a"),
                                    QStringLiteral("first"), QStringLiteral("{}")));
        deltas.append(toolCallDelta(1, QStringLiteral("call_b"),
                                    QStringLiteral("second"), QStringLiteral("{}")));
        ApiBrain::accumulateToolCallDeltas(acc, deltas);
        const QJsonArray fin = ApiBrain::finalizeToolCalls(acc);
        check(fin.size() == 2, "two indexes -> two tool calls");
        check(fin[0].toObject().value(QStringLiteral("id")).toString() ==
                  QStringLiteral("call_a"),
              "index 0 first (ordered by index)");
        check(fin[1].toObject().value(QStringLiteral("id")).toString() ==
                  QStringLiteral("call_b"),
              "index 1 second (ordered by index)");
    }

    // (b3) empty arguments default to "{}" so the brain can always JSON-parse them.
    {
        QMap<int, ApiBrain::StreamedToolCall> acc;
        QJsonArray deltas;
        QJsonObject fn; // function with name but no arguments at all
        fn.insert(QStringLiteral("name"), QStringLiteral("screenshot"));
        QJsonObject tc;
        tc.insert(QStringLiteral("index"), 0);
        tc.insert(QStringLiteral("id"), QStringLiteral("call_s"));
        tc.insert(QStringLiteral("function"), fn);
        deltas.append(tc);
        ApiBrain::accumulateToolCallDeltas(acc, deltas);
        const QJsonArray fin = ApiBrain::finalizeToolCalls(acc);
        check(fin.size() == 1, "no-arg tool call still finalized");
        const QString a = fin[0].toObject().value(QStringLiteral("function")).toObject()
                              .value(QStringLiteral("arguments")).toString();
        check(a == QStringLiteral("{}"), "missing arguments default to \"{}\"");
    }

    // (c) finish_reason detection -----------------------------------------
    {
        const QJsonObject toolChunk = parseObj(
            R"({"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]})");
        check(ApiBrain::finishReasonFromChunk(toolChunk) == QStringLiteral("tool_calls"),
              "finish_reason tool_calls detected");

        const QJsonObject stopChunk = parseObj(
            R"({"choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":"stop"}]})");
        check(ApiBrain::finishReasonFromChunk(stopChunk) == QStringLiteral("stop"),
              "finish_reason stop detected");

        // Mid-stream chunk: finish_reason is null/absent -> empty.
        const QJsonObject midChunk = parseObj(
            R"({"choices":[{"index":0,"delta":{"content":"x"},"finish_reason":null}]})");
        check(ApiBrain::finishReasonFromChunk(midChunk).isEmpty(),
              "no finish_reason mid-stream -> empty");

        const QJsonObject noChoices = parseObj(R"({"id":"x","object":"chat.completion.chunk"})");
        check(ApiBrain::finishReasonFromChunk(noChoices).isEmpty(),
              "no choices -> empty finish_reason");
    }

    // (d) streamed assistant text is ONE Message event per segment ----------
    // Contract B: Kind::Message == one complete chat bubble. SSE deltas must be
    // buffered and flushed as a single Message at end of stream — never one
    // Message per delta (that fragmented every api-brain reply into a bubble
    // per chunk: "Good" / "morning, sir.").
    {
        // OpenAI/Mistral dialect.
        ApiBrain::Options opts;
        opts.provider = QStringLiteral("mistral");
        opts.model = QStringLiteral("mistral-large-latest");
        opts.apiKey = QStringLiteral("test-key");
        ApiBrain brain(opts);
        QList<NormalizedBrainEvent> evs;
        QObject::connect(&brain, &jarvis::Brain::event,
                         [&](const QString &, const NormalizedBrainEvent &ev) {
                             evs.append(ev);
                         });
        brain.ingestSseDataForTest(
            QByteArray(R"({"choices":[{"index":0,"delta":{"content":"Good"}}]})"));
        brain.ingestSseDataForTest(QByteArray(
            R"({"choices":[{"index":0,"delta":{"content":" morning, sir."},"finish_reason":"stop"}]})"));

        auto messages = [&] {
            QList<NormalizedBrainEvent> out;
            for (const NormalizedBrainEvent &e : evs)
                if (e.kind == NormalizedBrainEvent::Kind::Message)
                    out.append(e);
            return out;
        };
        check(messages().isEmpty(),
              "openai dialect: no Message emitted mid-stream (deltas buffered)");

        // End of stream (m_reply is null in the test, so this falls through to
        // finishTurn() exactly like a drained live reply).
        QMetaObject::invokeMethod(&brain, "onFinished", Qt::DirectConnection);
        const QList<NormalizedBrainEvent> msgs = messages();
        check(msgs.size() == 1, "openai dialect: exactly ONE Message per segment");
        check(msgs.size() == 1 &&
                  msgs[0].fields.value(QStringLiteral("text")).toString() ==
                      QStringLiteral("Good morning, sir."),
              "openai dialect: Message carries the full concatenated text");
        check(!evs.isEmpty() &&
                  evs.last().kind == NormalizedBrainEvent::Kind::Final,
              "openai dialect: Final follows the flushed Message");
    }

    {
        // Anthropic dialect (same per-delta fragmentation bug lived here).
        ApiBrain::Options opts;
        opts.provider = QStringLiteral("anthropic");
        opts.model = QStringLiteral("claude-sonnet-5");
        opts.apiKey = QStringLiteral("test-key");
        ApiBrain brain(opts);
        QList<NormalizedBrainEvent> evs;
        QObject::connect(&brain, &jarvis::Brain::event,
                         [&](const QString &, const NormalizedBrainEvent &ev) {
                             evs.append(ev);
                         });
        brain.ingestSseDataForTest(QByteArray(
            R"({"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Right"}})"));
        brain.ingestSseDataForTest(QByteArray(
            R"({"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":" away, sir."}})"));
        brain.ingestSseDataForTest(QByteArray(R"({"type":"message_stop"})"));

        int msgCount = 0;
        QString msgText;
        for (const NormalizedBrainEvent &e : evs) {
            if (e.kind == NormalizedBrainEvent::Kind::Message) {
                ++msgCount;
                msgText = e.fields.value(QStringLiteral("text")).toString();
            }
        }
        check(msgCount == 1, "anthropic dialect: exactly ONE Message per segment");
        check(msgText == QStringLiteral("Right away, sir."),
              "anthropic dialect: Message carries the full concatenated text");
        check(!evs.isEmpty() &&
                  evs.last().kind == NormalizedBrainEvent::Kind::Final,
              "anthropic dialect: Final follows the flushed Message");
    }

    // --- (e) provider adapter registry (jarvis#76 item 11) -------------------
    {
        auto providerFor = [](const char *model, const char *key = "") {
            ApiBrain::Options o;
            o.model = QString::fromUtf8(model);
            o.apiKey = QString::fromUtf8(key);
            return ApiBrain::resolveProvider(o);
        };
        check(providerFor("gemini-2.5-flash") == QStringLiteral("gemini"),
              "gemini-* resolves to gemini");
        check(providerFor("grok-4") == QStringLiteral("xai"), "grok-* resolves to xai");
        check(providerFor("deepseek-chat") == QStringLiteral("deepseek"),
              "deepseek-* resolves to deepseek");
        check(providerFor("qwen2.5:3b") == QStringLiteral("ollama"),
              "colon tag still resolves to ollama");
        check(providerFor("mistral-small-latest") == QStringLiteral("mistral"),
              "mistral heuristic unchanged");
        check(providerFor("claude-opus-4-8") == QStringLiteral("anthropic"),
              "anthropic heuristic unchanged");
        check(ApiBrain::defaultBaseUrl(QStringLiteral("gemini"))
                  .contains(QStringLiteral("generativelanguage.googleapis.com")),
              "gemini base url is the OpenAI-compat endpoint");
        check(ApiBrain::defaultBaseUrl(QStringLiteral("xai"))
                  == QStringLiteral("https://api.x.ai/v1"),
              "xai base url");
        check(ApiBrain::defaultBaseUrl(QStringLiteral("deepseek"))
                  == QStringLiteral("https://api.deepseek.com/v1"),
              "deepseek base url");
    }

    // --- (f) context compression (jarvis#76 item 6) --------------------------
    {
        auto msg = [](const char *role, const QString &content) {
            QJsonObject m;
            m.insert(QStringLiteral("role"), QString::fromUtf8(role));
            m.insert(QStringLiteral("content"), content);
            return m;
        };
        QJsonArray hist;
        for (int i = 0; i < 20; ++i) {
            hist.append(msg("user", QStringLiteral("question %1 about topic-alpha").arg(i)));
            hist.append(msg("assistant", QStringLiteral("answer %1").arg(i)));
        }
        check(ApiBrain::estimateHistoryTokens(hist) > 0, "token estimate positive");

        QJsonArray h1 = hist;
        const int dropped = ApiBrain::compressHistory(h1, 8);
        // keepTail=8 would land the tail on a user turn; the digest is itself
        // a user turn, so compression slides one further (33 dropped, 7 kept)
        // to keep anthropic's strict user/assistant alternation intact.
        check(dropped == 33, "compressHistory drops all but the kept tail");
        check(h1.size() == 8, "digest + 7 kept entries remain");
        check(h1.at(1).toObject().value(QStringLiteral("role")).toString()
                  == QStringLiteral("assistant"),
              "kept tail opens on an assistant turn (role alternation)");
        const QString digest =
            h1.first().toObject().value(QStringLiteral("content")).toString();
        check(digest.contains(QStringLiteral("CONTEXT DIGEST")), "digest labelled");
        check(digest.contains(QStringLiteral("topic-alpha")),
              "heuristic digest carries dropped content");
        check(h1.last() == hist.last(), "most recent entry preserved verbatim");

        // External (hook-provided) digest wins over the heuristic.
        QJsonArray h2 = hist;
        ApiBrain::compressHistory(h2, 4, QStringLiteral("HOOK SUMMARY HERE"));
        check(h2.first().toObject().value(QStringLiteral("content")).toString()
                  .contains(QStringLiteral("HOOK SUMMARY HERE")),
              "hook digest used verbatim");

        // The kept tail never starts on a {role:"tool"} row.
        QJsonArray h3;
        for (int i = 0; i < 10; ++i)
            h3.append(msg("user", QStringLiteral("u%1").arg(i)));
        QJsonObject toolCallsMsg;
        toolCallsMsg.insert(QStringLiteral("role"), QStringLiteral("assistant"));
        toolCallsMsg.insert(QStringLiteral("tool_calls"), QJsonArray{});
        h3.append(toolCallsMsg);
        QJsonObject toolMsg;
        toolMsg.insert(QStringLiteral("role"), QStringLiteral("tool"));
        toolMsg.insert(QStringLiteral("tool_call_id"), QStringLiteral("c1"));
        toolMsg.insert(QStringLiteral("content"), QStringLiteral("result"));
        h3.append(toolMsg);
        h3.append(msg("assistant", QStringLiteral("done")));
        // keepTail=2 would start the tail on the tool row; it must slide past it.
        ApiBrain::compressHistory(h3, 2);
        check(h3.at(1).toObject().value(QStringLiteral("role")).toString()
                  != QStringLiteral("tool"),
              "kept tail never starts with an orphaned tool result");

        // Tiny histories are left alone.
        QJsonArray h4;
        h4.append(msg("user", QStringLiteral("hi")));
        check(ApiBrain::compressHistory(h4, 8) == 0, "small history untouched");
    }

    // --- backoffDelayMs (429 retry-after-pool-exhaustion helper) ------------
    {
        // attempt 0 at base=2000/max=60000 is in [1000,2000] (jitter [0.5,1.0]).
        const qint64 d0 = ApiBrain::backoffDelayMs(0, 2000, 60000);
        check(d0 >= 1000 && d0 <= 2000, "attempt 0 delay within jittered base range");

        // attempt 3 (2000*2^3=16000) is in [8000,16000], still under the cap.
        const qint64 d3 = ApiBrain::backoffDelayMs(3, 2000, 60000);
        check(d3 >= 8000 && d3 <= 16000, "attempt 3 delay exponentially scaled pre-cap");

        // A huge attempt count saturates at maxMs (times jitter), never exceeds it.
        const qint64 dHuge = ApiBrain::backoffDelayMs(50, 2000, 60000);
        check(dHuge <= 60000, "delay never exceeds maxMs even for a large attempt count");
        check(dHuge >= 30000, "capped delay still respects the jitter floor (0.5x maxMs)");

        // Monotonic non-decreasing upper bound as attempt grows (pre-cap).
        const qint64 lo1 = ApiBrain::backoffDelayMs(1, 2000, 60000);
        const qint64 lo2 = ApiBrain::backoffDelayMs(2, 2000, 60000);
        check(lo1 <= 4000 && lo2 <= 8000, "successive attempts' upper bounds grow");

        // Degenerate inputs don't crash or invert (maxMs < baseMs; negative attempt).
        check(ApiBrain::backoffDelayMs(-1, 2000, 60000) >= 1000,
              "negative attempt clamped to attempt 0");
        const qint64 dDegenerate = ApiBrain::backoffDelayMs(0, 5000, 1000);
        check(dDegenerate >= 500 && dDegenerate <= 5000,
              "maxMs < baseMs is clamped up to baseMs rather than inverting");
    }

    // ---- (h) tool-result images: forwarded, pruned, estimated, removable -----
    {
        // MCP content[] from browser_visual_inspect: an image + a JSON text part.
        const QJsonArray mcpContent = QJsonDocument::fromJson(
            "[{\"type\":\"image\",\"data\":\"QUJD\",\"mimeType\":\"image/png\"},"
            " {\"type\":\"text\",\"text\":\"{\\\"inspect_id\\\":\\\"v1\\\"}\"},"
            " {\"type\":\"image\",\"data\":\"\"}]").array();
        const QJsonArray imgs = ApiBrain::mcpImageParts(mcpContent);
        check(imgs.size() == 1, "only non-empty image parts are extracted");
        check(imgs[0].toObject().value(QStringLiteral("data")).toString() == QStringLiteral("QUJD") &&
                  imgs[0].toObject().value(QStringLiteral("mimeType")).toString() ==
                      QStringLiteral("image/png"),
              "image part keeps its data + mime type");

        const QJsonObject msg = ApiBrain::toolImagesMessage(
            {QStringLiteral("browser_visual_inspect")}, imgs);
        check(msg.value(QStringLiteral("role")).toString() == QStringLiteral("user"),
              "tool images ride a user message (tool messages are text-only)");
        const QJsonArray parts = msg.value(QStringLiteral("content")).toArray();
        check(parts.size() == 2 &&
                  parts[0].toObject().value(QStringLiteral("text")).toString()
                      .startsWith(ApiBrain::kToolImageMarker) &&
                  parts[0].toObject().value(QStringLiteral("text")).toString()
                      .contains(QStringLiteral("browser_visual_inspect")) &&
                  parts[0].toObject().value(QStringLiteral("text")).toString()
                      .contains(QStringLiteral("does not attach them")),
              "marker names the tool and distinguishes model images from chat attachments");
        check(parts[1].toObject().value(QStringLiteral("image_url")).toObject()
                      .value(QStringLiteral("url")).toString() ==
                  QStringLiteral("data:image/png;base64,QUJD"),
              "image becomes an OpenAI image_url data URL");

        QJsonArray history;
        QJsonObject u;
        u.insert(QStringLiteral("role"), QStringLiteral("user"));
        u.insert(QStringLiteral("content"), QStringLiteral("open powershell in the VM"));
        history.append(u);
        check(!ApiBrain::historyHasToolImages(history), "plain history has no tool images");
        for (int i = 0; i < 3; ++i) {
            QJsonObject tool;
            tool.insert(QStringLiteral("role"), QStringLiteral("tool"));
            tool.insert(QStringLiteral("tool_call_id"), QStringLiteral("c%1").arg(i));
            tool.insert(QStringLiteral("content"), QStringLiteral("{}"));
            history.append(tool);
            history.append(ApiBrain::toolImagesMessage({QStringLiteral("t%1").arg(i)}, imgs));
        }
        check(ApiBrain::historyHasToolImages(history), "tool images detected");
        const int pruned = ApiBrain::pruneToolImages(history, 1);
        check(pruned == 2, "all but the newest tool-image message collapsed");
        check(history[2].toObject().value(QStringLiteral("content")).isString() &&
                  history[2].toObject().value(QStringLiteral("content")).toString()
                      .contains(QStringLiteral("omitted")),
              "an old screenshot collapses to a text note");
        check(history[6].toObject().value(QStringLiteral("content")).isArray(),
              "the newest screenshot keeps its pixels");
        check(ApiBrain::pruneToolImages(history, 1) == 0, "pruning is idempotent");
        check(history[0].toObject().value(QStringLiteral("content")).toString() ==
                  QStringLiteral("open powershell in the VM"),
              "ordinary user messages are never touched");

        // A big base64 screenshot must not look like ~250k tokens.
        QJsonArray big;
        QJsonObject huge;
        huge.insert(QStringLiteral("data"), QString(1000000, QLatin1Char('A')));
        huge.insert(QStringLiteral("mimeType"), QStringLiteral("image/png"));
        big.append(huge);
        QJsonArray h2;
        h2.append(ApiBrain::toolImagesMessage({QStringLiteral("x")}, big));
        check(ApiBrain::estimateHistoryTokens(h2) < 5000,
              "image parts are estimated at a flat weight, not their base64 size");

        const int removed = ApiBrain::pruneToolImages(history, 0, /*removeAll=*/true);
        check(removed == 3 && !ApiBrain::historyHasToolImages(history) && history.size() == 4,
              "removeAll drops every tool-image message (non-vision fallback)");
        check(history.last().toObject().value(QStringLiteral("role")).toString() ==
                  QStringLiteral("tool"),
              "tool results themselves survive the fallback");
    }

    testAnthropicToolRound();

    if (g_failures) {
        std::fprintf(stderr, "%d check(s) failed\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "all checks passed\n");
    return 0;
}
