#pragma once

// PhoneBridgeRules — what a Contract A client may do through Core's hold on the
// agent-phone server (the token never leaves the daemon). Pure logic (no I/O)
// so the daemon and its tests share one rule set:
//
//   phone.ws.send  writes ONE frame on Core's already-authenticated ext-100
//                  phone socket. Only the user's own call and message verbs are
//                  allowed (dial, call_accept/reject/end, call_message,
//                  screening_take_over/end, device_message_ack/read/reply), with
//                  exactly the fields the phone server parses, every extension
//                  field equal to the socket's extension. Never auth,
//                  agent_hello, webrtc_offer or anything else.
//   phone.http     reaches only the REST routes the app surfaces use (an
//                  allow-list of method + path). Core's admin token must not
//                  reach the server's admin routes (tokens, audit, dev seed, the
//                  raw /mcp endpoint, which would skip Phone Permissions).
//   phone.mcp      a tool the server refuses (HTTP 4xx with a JSON-RPC error)
//                  is phone_tool_error with the server's message, not
//                  phone_unreachable.

#include <QByteArray>
#include <QJsonObject>
#include <QString>
#include <QStringList>

namespace jarvis {

// The frame types phone.ws.send accepts, sorted.
QStringList phoneWsSendTypes();

// True when `frame` may be written on the phone socket authenticated as
// `socketExtension`; otherwise false with the reason in *why.
bool phoneWsFrameAllowed(const QJsonObject &frame, const QString &socketExtension, QString *why);

// True when phone.http may forward `method` `path` (the query string is ignored
// for matching); otherwise false with the reason in *why.
bool phoneHttpAllowed(const QString &method, const QString &path, QString *why);

// For a phone.mcp reply that is an HTTP error: true with Core's error code and
// the server's own message when the phone server refused the call (4xx).
// False for a 2xx/3xx reply, a 5xx or no status (the server is unreachable).
bool phoneMcpHttpError(int status, const QByteArray &body, QString *code, QString *message);

} // namespace jarvis
