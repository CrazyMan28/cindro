// Unit test for PhoneBridgeRules — what a client may do through Core's phone
// bridge: phone.ws.send frames, phone.http paths and phone.mcp refusals.

#include "jarvis/PhoneBridgeRules.h"

#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>

#include <cstdio>

static int g_failures = 0;

static void check(bool cond, const char *what)
{
    std::fprintf(stderr, "  %s %s\n", cond ? "ok:  " : "FAIL:", what);
    if (!cond)
        ++g_failures;
}

using namespace jarvis;

static QJsonObject obj(const char *json)
{
    return QJsonDocument::fromJson(QByteArray(json)).object();
}

static bool allowed(const char *json, QString *why = nullptr)
{
    return phoneWsFrameAllowed(obj(json), QStringLiteral("100"), why);
}

static bool http(const char *method, const char *path)
{
    QString why;
    return phoneHttpAllowed(QString::fromLatin1(method), QString::fromLatin1(path), &why);
}

int main()
{
    std::fprintf(stderr, "[phone.ws.send types]\n");
    check(phoneWsSendTypes()
              == QStringList({QStringLiteral("call_accept"), QStringLiteral("call_end"),
                              QStringLiteral("call_message"), QStringLiteral("call_reject"),
                              QStringLiteral("device_message_ack"), QStringLiteral("device_message_read"),
                              QStringLiteral("device_message_reply"), QStringLiteral("dial"),
                              QStringLiteral("screening_end"), QStringLiteral("screening_take_over")}),
          "exactly the user's call, screening and message verbs");

    std::fprintf(stderr, "[phone.ws.send frames the app sends]\n");
    check(allowed(R"({"type":"dial","fromExtension":"100","toExtension":"101"})"), "dial");
    check(allowed(R"({"type":"dial","fromExtension":"100","toExtension":"911","reason":"x","urgency":"high","sessionId":"s1"})"),
          "dial with reason, urgency and session");
    check(allowed(R"({"type":"call_accept","callId":"c1","extension":"100"})"), "call_accept");
    check(allowed(R"({"type":"call_reject","callId":"c1","extension":"100","reason":"busy"})"), "call_reject with a reason");
    check(allowed(R"({"type":"call_end","callId":"c1","extension":"100"})"), "call_end");
    check(allowed(R"({"type":"call_message","callId":"c1","fromExtension":"100","content":"hello"})"), "call_message");
    check(allowed(R"({"type":"call_message","callId":"c1","fromExtension":"100","toExtension":"102","content":"hi"})"),
          "call_message to one participant");
    check(allowed(R"({"type":"screening_take_over","callId":"c9","extension":"100"})"), "screening_take_over");
    check(allowed(R"({"type":"screening_end","callId":"c9","extension":"100"})"), "screening_end");
    check(allowed(R"({"type":"device_message_ack","messageId":"m1"})"), "device_message_ack");
    check(allowed(R"({"type":"device_message_read","messageId":"m1"})"), "device_message_read");
    check(allowed(R"({"type":"device_message_reply","messageId":"m1","responseText":"on my way"})"), "reply with text");
    check(allowed(R"({"type":"device_message_reply","messageId":"m1","selectedOption":"Yes"})"), "reply with an option");

    std::fprintf(stderr, "[phone.ws.send refusals]\n");
    QString why;
    check(!allowed(R"({"type":"auth","token":"t","extension":"100","clientType":"device"})", &why) && !why.isEmpty(),
          "auth is never sent for a client (Core authenticates by itself)");
    check(!allowed(R"({"type":"agent_hello","agentId":"a"})"), "agent_hello refused");
    check(!allowed(R"({"type":"webrtc_offer"})"), "webrtc_offer refused");
    check(!allowed(R"({"type":"presence_update","extension":"100","online":true})"), "presence_update refused");
    check(!allowed(R"({"type":"ping"})"), "ping refused (Core keeps its own socket alive)");
    check(!allowed(R"({"type":"audio_start","callId":"c1","fromExtension":"100"})"), "audio frames refused");
    check(!allowed(R"({"callId":"c1"})"), "no type refused");
    check(!allowed(R"({"type":7})"), "a non-string type refused");
    check(!allowed(R"({"type":"dial","fromExtension":"101","toExtension":"100"})", &why)
              && why.contains(QStringLiteral("100")),
          "dial from another extension is refused (no spoofing an agent)");
    check(!allowed(R"({"type":"call_accept","callId":"c1","extension":"101"})"), "accept as another extension refused");
    check(!allowed(R"({"type":"call_message","callId":"c1","fromExtension":"102","content":"x"})"),
          "call_message as another extension refused");
    check(!allowed(R"({"type":"dial","fromExtension":"100","toExtension":"1"})"), "a malformed extension refused");
    check(!allowed(R"({"type":"call_message","callId":"c1","fromExtension":"100","toExtension":"ab","content":"x"})"),
          "a malformed toExtension refused");
    check(!allowed(R"({"type":"dial","fromExtension":"100","toExtension":"101","token":"t"})", &why)
              && why.contains(QStringLiteral("token")),
          "an unknown field is refused, and named");
    check(!allowed(R"({"type":"call_accept","extension":"100"})"), "accept without a call id refused");
    check(!allowed(R"({"type":"call_accept","callId":"","extension":"100"})"), "an empty call id refused");
    check(!allowed(R"({"type":"call_accept","callId":"c1"})"), "accept without an extension refused");
    check(!allowed(R"({"type":"call_message","callId":"c1","fromExtension":"100","content":""})"), "empty words refused");
    check(!allowed(R"({"type":"call_message","callId":"c1","fromExtension":"100","content":7})"), "non-string words refused");
    check(!allowed(R"({"type":"device_message_reply","messageId":"m1"})"), "a reply with neither text nor option refused");
    check(!allowed(R"({"type":"device_message_reply","messageId":"m1","responseText":"  "})"), "a blank reply refused");
    check(!allowed(R"({"type":"device_message_read"})"), "read without a message id refused");

    std::fprintf(stderr, "[phone.http allow-list]\n");
    check(http("GET", "/health"), "GET /health");
    check(http("GET", "/api/calls"), "GET /api/calls");
    check(http("GET", "/api/calls/c1"), "GET /api/calls/:id");
    check(http("GET", "/api/calls/c1/transcript") && http("GET", "/api/calls/c1/summary"), "call transcript and summary");
    check(http("POST", "/api/calls/c1/accept") && http("POST", "/api/calls/c1/reject") && http("POST", "/api/calls/c1/end"),
          "call verbs (old surfaces)");
    check(http("POST", "/api/dial"), "POST /api/dial (old surfaces)");
    check(http("GET", "/api/missed-calls?extension=100"), "missed calls, query ignored");
    check(http("GET", "/api/agents") && http("GET", "/api/agents/a1"), "agents list and one agent");
    check(http("POST", "/api/agents/enroll"), "enroll stays (Phone > Agents > Add agent on desktop and web)");
    check(http("GET", "/api/extensions") && http("GET", "/api/extensions/101"), "extensions");
    check(http("GET", "/api/extensions/101/voice") && http("PUT", "/api/extensions/101/voice")
              && http("PATCH", "/api/extensions/101/voice"),
          "per-extension voice");
    check(http("GET", "/api/extensions/101/model") && http("PUT", "/api/extensions/101/model"), "per-extension model");
    check(http("GET", "/api/messages?extension=100&limit=100") && http("POST", "/api/messages")
              && http("GET", "/api/messages/m1") && http("POST", "/api/messages/m1/read")
              && http("POST", "/api/messages/m1/reply"),
          "messages");
    check(http("GET", "/api/message-threads") && http("GET", "/api/message-threads/t1")
              && http("DELETE", "/api/message-threads/t1"),
          "message threads");
    check(http("GET", "/api/screening") && http("POST", "/api/screening"), "screening");
    check(http("GET", "/api/sms-agent") && http("POST", "/api/sms-agent"), "sms agent");
    check(http("GET", "/api/mistral-health"), "mistral health");
    check(http("GET", "/api/voices") && http("GET", "/api/voices/v1/sample") && http("GET", "/api/local-voices")
              && http("GET", "/api/local-voices/amy/model.onnx"),
          "voices");
    check(http("POST", "/api/audio/stt") && http("POST", "/api/audio/tts"), "audio");
    check(http("POST", "/api/red-alert") && http("POST", "/api/conference") && http("POST", "/api/group-chat")
              && http("POST", "/api/group-chat/g1/post") && http("GET", "/api/group-chat/g1"),
          "war room, conference and group chat");
    check(http("GET", "/api/setup/status") && http("GET", "/api/conversation?extension=101"), "setup status, conversation");
    check(http("GET", "/api/sessions") && http("GET", "/api/sessions/s1/summary"), "sessions read");
    check(http("POST", "/api/approvals/a1/approve") && http("POST", "/api/approvals/a1/deny"), "approvals");

    check(!http("GET", "/api/audit"), "admin audit log refused");
    check(!http("GET", "/api/agents/a1/tokens"), "agent token list refused");
    check(!http("DELETE", "/api/agents/a1/tokens/t1"), "token revoke refused");
    check(!http("POST", "/api/setup/dev-seed"), "dev seed refused");
    check(!http("POST", "/api/extensions"), "creating an extension refused");
    check(!http("POST", "/api/agents/register") && !http("POST", "/api/agents/onboard"), "agent-only routes refused");
    check(!http("POST", "/mcp") && !http("POST", "/mcp/local"), "the raw MCP endpoint refused (skips Phone Permissions)");
    check(!http("GET", "/dashboard") && !http("GET", "/enroll/a1/sh"), "pages and scripts refused");
    check(!http("DELETE", "/api/calls/c1"), "a method a route does not have is refused");
    check(!http("GET", "/api/calls/../audit") && !http("GET", "/api/calls/%2e%2e/audit")
              && !http("GET", "/api/calls/c1%2F..%2F..%2Faudit"),
          "dot segments and encoded slashes refused");
    check(!http("GET", "/api/calls/c1\\..\\audit") && !http("GET", "api/calls") && !http("GET", ""),
          "backslashes and relative paths refused");
    check(!http("GET", "//evil.example/api/calls"), "a second host refused");

    std::fprintf(stderr, "[phone.mcp refusals]\n");
    QString code, message;
    check(phoneMcpHttpError(400, R"({"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"no active screening session"}})",
                            &code, &message)
              && code == QStringLiteral("phone_tool_error") && message == QStringLiteral("no active screening session"),
          "a 400 JSON-RPC error is phone_tool_error with the server's message");
    check(phoneMcpHttpError(403, R"({"error":"forbidden"})", &code, &message)
              && code == QStringLiteral("phone_tool_error") && message == QStringLiteral("forbidden"),
          "a plain {error} body gives its message");
    check(phoneMcpHttpError(401, "", &code, &message) && code == QStringLiteral("phone_tool_error")
              && message.contains(QStringLiteral("401")),
          "an empty 4xx body still names the status");
    check(!phoneMcpHttpError(200, "{}", &code, &message), "a 200 is no error");
    check(!phoneMcpHttpError(502, "bad gateway", &code, &message), "a 5xx stays unreachable");
    check(!phoneMcpHttpError(0, "", &code, &message), "no status stays unreachable");

    if (g_failures) {
        std::fprintf(stderr, "%d failure(s)\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "all ok\n");
    return 0;
}
