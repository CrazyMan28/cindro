#pragma once

// ActionCanon — one canonical byte form for an action (E08.02).
//
// An approval, a policy decision and an audit row all bind to the SAME action
// hash, computed identically by the daemon (C++) and the computer-use engine
// (Python, computer_use_mcp/action_canon.py):
//
//   canonical = RFC 8785 JSON Canonicalization Scheme (JCS) of the action object
//   action_hash = lowercase hex SHA-256(canonical UTF-8 bytes)
//
// JCS: no whitespace; object members sorted by their keys' UTF-16 code units;
// strings with the minimal JSON escapes (\" \\ \b \f \n \r \t, other control
// characters as \u00xx, everything else literal UTF-8); numbers in the
// ECMAScript Number.prototype.toString form (shortest round-trip digits,
// fixed notation for 1e-7 <= |x| < 1e21, otherwise d.ddde±n).
//
// Shared fixture: core/tests/fixtures/action_canon_vectors.json (both
// languages must reproduce every canonical string and hash).

#include <QByteArray>
#include <QJsonObject>
#include <QJsonValue>
#include <QString>

namespace jarvis {

class ActionCanon {
public:
    static QByteArray canonicalize(const QJsonValue &v);
    static QString hash(const QJsonValue &v);           // hex sha256 of canonicalize()
    static QString formatNumber(double d);              // ES6 Number#toString
};

} // namespace jarvis
