#include "jarvis/PhoneBridgeRules.h"

#include <QHash>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QSet>
#include <QUrl>

namespace jarvis {

namespace {

// One frame type: its required string fields, its optional string fields, and
// which of them must be the socket's own extension.
struct FrameRule {
    QStringList required;
    QStringList optional;
    QStringList self;        // must equal the socket's extension
    QStringList extensions;  // must look like an extension (^\d{2,8}$)
    bool needsReplyBody = false;
};

const QHash<QString, FrameRule> &frameRules()
{
    // Exactly the fields phone/server/src/websocket/protocol.ts parses for each
    // verb (DialEventSchema, CallIdEventSchema, CallMessageEventSchema) and the
    // hub's device_message_* handlers.
    static const QHash<QString, FrameRule> rules = {
        {QStringLiteral("dial"),
         {{QStringLiteral("fromExtension"), QStringLiteral("toExtension")},
          {QStringLiteral("reason"), QStringLiteral("urgency"), QStringLiteral("sessionId")},
          {QStringLiteral("fromExtension")},
          {QStringLiteral("toExtension")}}},
        {QStringLiteral("call_accept"),
         {{QStringLiteral("callId"), QStringLiteral("extension")}, {}, {QStringLiteral("extension")}, {}}},
        {QStringLiteral("call_reject"),
         {{QStringLiteral("callId"), QStringLiteral("extension")},
          {QStringLiteral("reason")},
          {QStringLiteral("extension")},
          {}}},
        {QStringLiteral("call_end"),
         {{QStringLiteral("callId"), QStringLiteral("extension")},
          {QStringLiteral("reason")},
          {QStringLiteral("extension")},
          {}}},
        {QStringLiteral("call_message"),
         {{QStringLiteral("callId"), QStringLiteral("fromExtension"), QStringLiteral("content")},
          {QStringLiteral("toExtension")},
          {QStringLiteral("fromExtension")},
          {QStringLiteral("toExtension")}}},
        {QStringLiteral("screening_take_over"),
         {{QStringLiteral("callId"), QStringLiteral("extension")}, {}, {QStringLiteral("extension")}, {}}},
        {QStringLiteral("screening_end"),
         {{QStringLiteral("callId"), QStringLiteral("extension")}, {}, {QStringLiteral("extension")}, {}}},
        {QStringLiteral("device_message_ack"), {{QStringLiteral("messageId")}, {}, {}, {}}},
        {QStringLiteral("device_message_read"), {{QStringLiteral("messageId")}, {}, {}, {}}},
        {QStringLiteral("device_message_reply"),
         {{QStringLiteral("messageId")},
          {QStringLiteral("responseText"), QStringLiteral("selectedOption")},
          {},
          {},
          true}},
    };
    return rules;
}

bool fail(QString *why, const QString &reason)
{
    if (why)
        *why = reason;
    return false;
}

const QRegularExpression &extensionRe()
{
    static const QRegularExpression re(QStringLiteral("^\\d{2,8}$"));
    return re;
}

// One allowed REST route: methods, and a path pattern with `:` segments
// standing for one id segment.
struct Route {
    QStringList methods;
    QString pattern;
};

// The routes the app surfaces use (desktop QML Phone tabs, web, CLI, the F13
// bridges and the L06/P09/S09 units), per phone/server/src/routes/http.ts.
// Deliberately absent: /api/audit, /api/agents/:id/tokens*, /api/setup/dev-seed,
// POST /api/extensions, the agent-only /api/agents/{register,onboard,:id/*},
// /api/sessions writes, POST /api/memory, /mcp*, /dashboard, /static, /enroll,
// /onboard, /commands. Core's own calls (identity sync) do not go through here.
const QList<Route> &routes()
{
    const QStringList get{QStringLiteral("GET")};
    const QStringList post{QStringLiteral("POST")};
    const QStringList getPost{QStringLiteral("GET"), QStringLiteral("POST")};
    static const QList<Route> list = {
        {get, QStringLiteral("/health")},
        {get, QStringLiteral("/api/setup/status")},
        {get, QStringLiteral("/api/extensions")},
        {get, QStringLiteral("/api/extensions/:")},
        {{QStringLiteral("GET"), QStringLiteral("PUT"), QStringLiteral("PATCH")}, QStringLiteral("/api/extensions/:/voice")},
        {{QStringLiteral("GET"), QStringLiteral("PUT"), QStringLiteral("PATCH")}, QStringLiteral("/api/extensions/:/model")},
        {post, QStringLiteral("/api/dial")},
        {get, QStringLiteral("/api/calls")},
        {get, QStringLiteral("/api/calls/:")},
        {get, QStringLiteral("/api/calls/:/transcript")},
        {get, QStringLiteral("/api/calls/:/summary")},
        {post, QStringLiteral("/api/calls/:/accept")},
        {post, QStringLiteral("/api/calls/:/reject")},
        {post, QStringLiteral("/api/calls/:/end")},
        {get, QStringLiteral("/api/missed-calls")},
        {get, QStringLiteral("/api/agents")},
        {get, QStringLiteral("/api/agents/:")},
        // Phone > Agents > Add agent (desktop QML, web): the user's own UI gets
        // the new agent's connect command. Owed to P09 (PLAN F13 Outcome).
        {post, QStringLiteral("/api/agents/enroll")},
        {get, QStringLiteral("/api/sessions")},
        {get, QStringLiteral("/api/sessions/:")},
        {get, QStringLiteral("/api/sessions/:/calls")},
        {get, QStringLiteral("/api/sessions/:/summary")},
        {get, QStringLiteral("/api/memory/search")},
        {post, QStringLiteral("/api/audio/stt")},
        {post, QStringLiteral("/api/audio/tts")},
        {post, QStringLiteral("/api/approvals/:/approve")},
        {post, QStringLiteral("/api/approvals/:/deny")},
        {getPost, QStringLiteral("/api/messages")},
        {get, QStringLiteral("/api/messages/:")},
        {post, QStringLiteral("/api/messages/:/read")},
        {post, QStringLiteral("/api/messages/:/reply")},
        {get, QStringLiteral("/api/message-threads")},
        {{QStringLiteral("GET"), QStringLiteral("DELETE")}, QStringLiteral("/api/message-threads/:")},
        {get, QStringLiteral("/api/mistral-health")},
        {getPost, QStringLiteral("/api/screening")},
        {getPost, QStringLiteral("/api/sms-agent")},
        {get, QStringLiteral("/api/voices")},
        {get, QStringLiteral("/api/voices/:/sample")},
        {get, QStringLiteral("/api/local-voices")},
        {get, QStringLiteral("/api/local-voices/:")},
        {get, QStringLiteral("/api/local-voices/:/:")},
        {get, QStringLiteral("/api/conversation")},
        {post, QStringLiteral("/api/red-alert")},
        {post, QStringLiteral("/api/conference")},
        {post, QStringLiteral("/api/group-chat")},
        {get, QStringLiteral("/api/group-chat/:")},
        {post, QStringLiteral("/api/group-chat/:/post")},
    };
    return list;
}

bool matches(const QString &pattern, const QStringList &segments)
{
    const QStringList want = pattern.mid(1).split(QLatin1Char('/'));
    if (want.size() != segments.size())
        return false;
    for (int i = 0; i < want.size(); ++i)
        if (want[i] != QStringLiteral(":") && want[i] != segments[i])
            return false;
    return true;
}

} // namespace

QStringList phoneWsSendTypes()
{
    QStringList types = frameRules().keys();
    types.sort();
    return types;
}

bool phoneWsFrameAllowed(const QJsonObject &frame, const QString &socketExtension, QString *why)
{
    const QJsonValue typeValue = frame.value(QStringLiteral("type"));
    if (!typeValue.isString())
        return fail(why, QStringLiteral("frame.type (a string) is required"));
    const QString type = typeValue.toString();
    const auto rule = frameRules().constFind(type);
    if (rule == frameRules().constEnd())
        return fail(why, QStringLiteral("phone.ws.send cannot send %1 (allowed: %2)")
                             .arg(type, phoneWsSendTypes().join(QStringLiteral(", "))));
    for (auto it = frame.constBegin(); it != frame.constEnd(); ++it) {
        const QString &key = it.key();
        if (key == QStringLiteral("type"))
            continue;
        if (!rule->required.contains(key) && !rule->optional.contains(key))
            return fail(why, QStringLiteral("%1 has no field %2").arg(type, key));
        if (!it.value().isString())
            return fail(why, QStringLiteral("%1.%2 must be a string").arg(type, key));
    }
    for (const QString &key : rule->required)
        if (frame.value(key).toString().isEmpty())
            return fail(why, QStringLiteral("%1.%2 is required").arg(type, key));
    for (const QString &key : rule->extensions)
        if (frame.contains(key) && !extensionRe().match(frame.value(key).toString()).hasMatch())
            return fail(why, QStringLiteral("%1.%2 is not an extension").arg(type, key));
    for (const QString &key : rule->self)
        if (frame.value(key).toString() != socketExtension)
            return fail(why, QStringLiteral("%1.%2 must be %3 (Core's phone socket is extension %3)")
                                 .arg(type, key, socketExtension));
    if (rule->needsReplyBody) {
        const bool text = !frame.value(QStringLiteral("responseText")).toString().trimmed().isEmpty();
        const bool option = !frame.value(QStringLiteral("selectedOption")).toString().trimmed().isEmpty();
        if (!text && !option)
            return fail(why, QStringLiteral("a reply needs responseText or selectedOption"));
    }
    return true;
}

bool phoneHttpAllowed(const QString &method, const QString &path, QString *why)
{
    const QString m = method.toUpper();
    const QString p = path.section(QLatin1Char('?'), 0, 0);
    if (!p.startsWith(QLatin1Char('/')) || p.startsWith(QStringLiteral("//")) || p.contains(QLatin1Char('\\')))
        return fail(why, QStringLiteral("path must be an absolute path on the phone server"));
    const QStringList segments = p.mid(1).split(QLatin1Char('/'));
    for (const QString &raw : segments) {
        const QString seg = QUrl::fromPercentEncoding(raw.toUtf8());
        if (seg.isEmpty() || seg == QStringLiteral(".") || seg == QStringLiteral("..") || seg.contains(QLatin1Char('/'))
            || seg.contains(QLatin1Char('\\')))
            return fail(why, QStringLiteral("path has an empty, dot or encoded-slash segment"));
    }
    for (const Route &r : routes())
        if (r.methods.contains(m) && matches(r.pattern, segments))
            return true;
    return fail(why, QStringLiteral("phone.http does not forward %1 %2").arg(m, p));
}

bool phoneMcpHttpError(int status, const QByteArray &body, QString *code, QString *message)
{
    if (status < 400 || status >= 500)
        return false;
    const QJsonObject o = QJsonDocument::fromJson(body).object();
    QString said;
    const QJsonValue err = o.value(QStringLiteral("error"));
    if (err.isObject())
        said = err.toObject().value(QStringLiteral("message")).toString();
    else if (err.isString())
        said = err.toString();
    if (said.isEmpty())
        said = QStringLiteral("phone server refused the tool call (HTTP %1)").arg(status);
    if (code)
        *code = QStringLiteral("phone_tool_error");
    if (message)
        *message = said;
    return true;
}

} // namespace jarvis
