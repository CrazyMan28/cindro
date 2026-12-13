// E14.14: app-server notifications -> Contract B events (shapes from the
// codex 0.172 app-server JSON schema), and the launch args.
#include "jarvis/CodexAppServerBrain.h"

#include <QCoreApplication>
#include <QJsonDocument>
#include <QJsonArray>
#include <QEventLoop>
#include <QFile>
#include <QTemporaryDir>
#include <QTextStream>
#include <QTimer>
#include <cstdio>
#include <csignal>
#include <QElapsedTimer>

using namespace jarvis;
using K = NormalizedBrainEvent::Kind;

namespace {
int g_fail = 0;
void check(bool c, const char *m)
{
    if (!c) { std::fprintf(stderr, "FAIL: %s\n", m); ++g_fail; }
}
QList<NormalizedBrainEvent> p(const char *json) { return parseAppServerMessage(QJsonDocument::fromJson(json).object()); }
int captureProtocol()
{
    QFile log(qEnvironmentVariable("CINDRO_APP_SERVER_TEST_CAPTURE"));
    if (!log.open(QIODevice::WriteOnly | QIODevice::Append)) return 2;
    const bool hang = qEnvironmentVariableIsSet("CINDRO_APP_SERVER_TEST_HANG");
    if (hang) {
        QFile pid(qEnvironmentVariable("CINDRO_APP_SERVER_TEST_HANG"));
        if (!pid.open(QIODevice::WriteOnly)) return 2;
        pid.write(QByteArray::number(QCoreApplication::applicationPid()));
    }
    bool hung = false;
    QTextStream input(stdin, QIODevice::ReadOnly);
    while (!input.atEnd()) {
        const auto line = input.readLine().toUtf8();
        const auto request = QJsonDocument::fromJson(line).object();
        if (request.isEmpty() || !request.contains("id")) continue;
        log.write(line + '\n'); log.flush();
        if (hung) continue; // a hung provider: never answers again, not even turn/interrupt
        const auto method = request.value("method").toString();
        QJsonObject result;
        if (method.startsWith("thread/"))
            result = {{"thread", QJsonObject{{"id", request.value("params").toObject().value("threadId").toString("fixture-thread")}}}};
        if (method == "turn/start") result = {{"turn", QJsonObject{{"id", "fixture-turn"}}}};
        const auto send = [](const QJsonObject &value) {
            const auto bytes = QJsonDocument(value).toJson(QJsonDocument::Compact) + '\n';
            std::fwrite(bytes.constData(), 1, bytes.size(), stdout); std::fflush(stdout);
        };
        if (method == "config/mcpServer/reload") {
            if (request.contains("params")) return 3;
            if (qEnvironmentVariableIsSet("CINDRO_APP_SERVER_TEST_NO_RELOAD")) {
                send({{"id", request.value("id")}, {"error", QJsonObject{{"code", -32601}, {"message", "unsupported fixture method"}}}});
                continue;
            }
        }
        send({{"id", request.value("id")}, {"result", result}});
        if (method == "turn/start" && hang) { hung = true; continue; }
        if (method == "turn/start")
            send({{"method", "turn/completed"}, {"params", QJsonObject{{"turn", QJsonObject{{"id", "fixture-turn"}, {"status", "completed"}}}}}});
    }
    return 0;
}
void checkEnvironmentAndImages(bool resume)
{
    QTemporaryDir temp;
    CodexAppServerBrain::Options options;
    options.program = QCoreApplication::applicationFilePath();
    options.forceChatGptLogin = false;
    options.extraEnv.insert("CINDRO_APP_SERVER_TEST_CAPTURE", temp.filePath("requests.jsonl"));
    if (resume) options.resumeThreadId = "permanent-provider-thread";
    CodexAppServerBrain brain(options);
    QEventLoop loop;
    QObject::connect(&brain, &Brain::turnFinished, &loop, &QEventLoop::quit);
    QTimer::singleShot(5000, &loop, &QEventLoop::quit);
    brain.send("Inspect the authorized MCP screenshot", {"data:image/png;base64,AA=="});
    loop.exec();
    check(!brain.isBusy(), "MCP-only app-server finishes its turn");
    QFile log(temp.filePath("requests.jsonl"));
    check(log.open(QIODevice::ReadOnly), "app-server captured actual JSON-RPC");
    bool initialized = false, thread = false, turn = false;
    while (!log.atEnd()) {
        const auto request = QJsonDocument::fromJson(log.readLine()).object();
        const auto params = request.value("params").toObject();
        const auto method = request.value("method").toString();
        if (method == "initialize") initialized = params.value("capabilities").toObject().value("experimentalApi").toBool();
        if (method == (resume ? "thread/resume" : "thread/start"))
            thread = !resume || params.value("threadId") == "permanent-provider-thread";
        if (method == "turn/start")
            turn = params.contains("environments") && params.value("environments").isArray() && params.value("environments").toArray().isEmpty() &&
                params.value("input").toArray().at(1).toObject().value("url") == "data:image/png;base64,AA==";
    }
    check(initialized && thread && turn, "fresh and resumed turns remove host environment while retaining image input");
}

void checkCatalogRefresh(bool unsupported)
{
    QTemporaryDir temp;
    CodexAppServerBrain::Options options;
    options.program = QCoreApplication::applicationFilePath();
    options.forceChatGptLogin = false;
    options.resumeThreadId = "permanent-provider-thread";
    options.extraEnv.insert("CINDRO_APP_SERVER_TEST_CAPTURE", temp.filePath("requests.jsonl"));
    if (unsupported) options.extraEnv.insert("CINDRO_APP_SERVER_TEST_NO_RELOAD", "1");
    CodexAppServerBrain brain(options);
    QEventLoop loop;
    QObject::connect(&brain, &Brain::turnFinished, &loop, &QEventLoop::quit);
    QTimer timeout;
    timeout.setSingleShot(true);
    QObject::connect(&timeout, &QTimer::timeout, &loop, &QEventLoop::quit);
    for (int turn = 0; turn < 3; ++turn) {
        // Changes coalesce and never replace the permanent provider thread.
        if (turn == 1) { brain.invalidateGatewayTools(); brain.invalidateGatewayTools(); }
        timeout.start(5000);
        brain.send(QStringLiteral("catalog turn %1").arg(turn));
        loop.exec();
        check(!brain.isBusy(), "catalog refresh preserves queued turn, including old CLIs");
    }
    QFile log(temp.filePath("requests.jsonl"));
    check(log.open(QIODevice::ReadOnly), "capture catalog refresh protocol");
    QStringList methods;
    while (!log.atEnd()) {
        const auto rpc = QJsonDocument::fromJson(log.readLine()).object();
        methods.append(rpc.value("method").toString());
        if (rpc.value("method") == "turn/start")
            check(rpc.value("params").toObject().value("threadId") == "permanent-provider-thread", "refresh keeps provider thread");
    }
    check(methods.count("thread/resume") == 1 && methods.count("thread/start") == 0 && methods.count("turn/start") == 3,
          "all existing conversation turns execute without process/thread replacement");
    check(methods.count("config/mcpServer/reload") == (unsupported ? 2 : 1), "coalesced refresh and legacy retry");
    const int refresh = methods.indexOf("config/mcpServer/reload");
    check(refresh > methods.indexOf("turn/start") && methods.value(refresh + 1) == "turn/start", "refresh completes before next turn starts");
}

// A provider that accepts a turn and then hangs (never completes it and never
// answers turn/interrupt) must not outlive Stop or an emergency stop.
bool alive(qint64 pid) { return pid > 0 && ::kill(pid_t(pid), 0) == 0; }

void checkHungProvider(bool force)
{
    QTemporaryDir temp;
    CodexAppServerBrain::Options options;
    options.program = QCoreApplication::applicationFilePath();
    options.forceChatGptLogin = false;
    options.interruptGraceMs = force ? 60000 : 300; // forceStop must not wait for the grace period
    options.extraEnv.insert("CINDRO_APP_SERVER_TEST_CAPTURE", temp.filePath("requests.jsonl"));
    options.extraEnv.insert("CINDRO_APP_SERVER_TEST_HANG", temp.filePath("pid"));
    CodexAppServerBrain brain(options);
    QEventLoop loop;
    bool finished = false;
    QObject::connect(&brain, &Brain::turnFinished, &loop, [&] { finished = true; loop.quit(); });
    brain.send("work forever");
    QElapsedTimer waited;
    waited.start();
    while (waited.elapsed() < 5000) { // until the provider has accepted the turn
        QCoreApplication::processEvents(QEventLoop::AllEvents, 50);
        QFile log(temp.filePath("requests.jsonl"));
        if (log.open(QIODevice::ReadOnly) && log.readAll().contains("turn/start")) break;
    }
    QFile pidFile(temp.filePath("pid"));
    const qint64 pid = pidFile.open(QIODevice::ReadOnly) ? pidFile.readAll().toLongLong() : 0;
    QTimer::singleShot(200, &loop, &QEventLoop::quit); // let the turn/start reply arrive
    loop.exec();
    check(brain.isBusy() && alive(pid), force ? "forceStop: the hung turn is running" : "cancel: the hung turn is running");
    QElapsedTimer stopped;
    stopped.start();
    if (force) brain.forceStop(); else brain.cancel();
    QTimer::singleShot(5000, &loop, &QEventLoop::quit);
    if (brain.isBusy()) loop.exec();
    QElapsedTimer reaped;
    reaped.start();
    while (alive(pid) && reaped.elapsed() < 2000) QCoreApplication::processEvents(QEventLoop::AllEvents, 50);
    check(!brain.isBusy() && finished, force ? "forceStop ends a hung turn" : "cancel ends a turn the provider never stops");
    check(stopped.elapsed() < (force ? 1000 : 3000), force ? "forceStop does not wait for the provider" : "cancel waits only the grace period");
    check(!alive(pid), force ? "forceStop kills the hung provider process" : "cancel kills a provider that ignores turn/interrupt");
}

}

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    if (!qEnvironmentVariable("CINDRO_APP_SERVER_TEST_CAPTURE").isEmpty()) return captureProtocol();
    checkEnvironmentAndImages(false);
    checkEnvironmentAndImages(true);
    checkCatalogRefresh(false);
    checkCatalogRefresh(true);
    checkHungProvider(false);
    checkHungProvider(true);
    auto e = p(R"({"method":"turn/started","params":{"threadId":"t","turn":{"id":"u","items":[],"status":"inProgress"}}})");
    check(e.size() == 1 && e[0].kind == K::TurnStarted, "turn/started");
    e = p(R"({"method":"item/completed","params":{"threadId":"t","turnId":"u","completedAtMs":1,"item":{"type":"agentMessage","id":"m1","text":"hi there"}}})");
    check(e.size() == 1 && e[0].kind == K::Message && e[0].fields.value("text").toString() == "hi there", "agentMessage -> message");
    e = p(R"({"method":"item/started","params":{"threadId":"t","turnId":"u","startedAtMs":1,"item":{"type":"commandExecution","id":"c1","command":"ls","cwd":"/w","status":"inProgress"}}})");
    check(e.size() == 1 && e[0].kind == K::ToolCall && e[0].fields.value("name").toString() == "shell", "command -> tool_call");
    e = p(R"({"method":"item/completed","params":{"threadId":"t","turnId":"u","completedAtMs":1,"item":{"type":"commandExecution","id":"c1","command":"ls","cwd":"/w","status":"failed","exitCode":2,"aggregatedOutput":"nope"}}})");
    check(e.size() == 1 && e[0].kind == K::ToolResult && !e[0].fields.value("ok").toBool(), "failed command -> ok=false");
    e = p(R"({"method":"item/started","params":{"threadId":"t","turnId":"u","startedAtMs":1,"item":{"type":"mcpToolCall","id":"x","server":"computer-use","tool":"mouse_click","arguments":{"x":1},"status":"inProgress"}}})");
    check(e.size() == 1 && e[0].fields.value("name").toString() == "computer-use__mouse_click", "mcp tool name");
    e = p(R"({"method":"item/completed","params":{"item":{"type":"mcpToolCall","id":"x","server":"cindro_gateway","tool":"computer_use__share_desktop_screenshot","status":"completed","error":null,"result":{"isError":true,"content":[{"type":"text","text":"Screenshot unavailable"}]}}}})");
    check(e.size() == 1 && e[0].kind == K::ToolResult && !e[0].fields.value("ok").toBool() &&
          e[0].fields.value("output").toString().contains("Screenshot unavailable"),
          "a provider-completed MCP call preserves the tool's failure and feedback");
    e = p(R"({"method":"item/completed","params":{"item":{"type":"mcpToolCall","id":"x","server":"cindro_gateway","tool":"computer_use__share_desktop_screenshot","status":"failed","error":{"message":"Screenshot unavailable"},"result":null}}})");
    check(e.size() == 1 && e[0].kind == K::ToolResult && !e[0].fields.value("ok").toBool() &&
          e[0].fields.value("output").toString() == "Screenshot unavailable",
          "an app-server MCP error without a result retains its operator-readable message");
    e = p(R"({"method":"thread/tokenUsage/updated","params":{"threadId":"t","turnId":"u","tokenUsage":{"last":{"inputTokens":10,"outputTokens":3,"cachedInputTokens":0,"reasoningOutputTokens":0,"totalTokens":13},"total":{"inputTokens":10,"outputTokens":3,"cachedInputTokens":0,"reasoningOutputTokens":0,"totalTokens":13}}}})");
    check(e.size() == 1 && e[0].kind == K::Usage && e[0].fields.value("input_tokens").toInt() == 10, "token usage");
    e = p(R"({"method":"account/rateLimits/updated","params":{"rateLimits":{"primary":{"usedPercent":100,"resetsAt":1796000000}}}})");
    check(e.size() == 1 && e[0].fields.value("rate_limit").toObject().value("resets_at").toDouble() == 1796000000000.0,
          "a reached ChatGPT limit is reported with its reset");
    e = p(R"({"method":"turn/completed","params":{"threadId":"t","turn":{"id":"u","items":[],"status":"interrupted"}}})");
    check(e.size() == 1 && e[0].kind == K::Final && e[0].fields.value("cancelled").toBool(), "interrupted -> final{cancelled}");
    e = p(R"({"method":"turn/completed","params":{"threadId":"t","turn":{"id":"u","items":[],"status":"failed","error":{"message":"quota"}}}})");
    check(e.size() == 2 && e[0].kind == K::Error && e[1].kind == K::Final, "failed -> error + final");

    CodexAppServerBrain::Options o;
    o.configOverrides = {"mcp_servers.x.url=\"http://127.0.0.1/mcp\""};
    CodexAppServerBrain b(o);
    const QStringList a = b.buildArgs();
    check(a.last() == "app-server" && a.contains("-c"), "launch: codex -c ... app-server (one long-lived process)");
    if (g_fail == 0)
        std::fprintf(stderr, "codex_app_server_test: all checks passed\n");
    return g_fail == 0 ? 0 : 1;
}
