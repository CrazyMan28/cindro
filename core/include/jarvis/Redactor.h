#pragma once

// Redactor — masks secrets in free text before it is persisted to an audit
// trail, an export or a log (E07.01).
//
// Pattern-based (no model): PEM private-key blocks, Authorization/Bearer
// values, `key=value` / `"key": "value"` pairs whose key names a secret
// (password, token, api_key, secret, ...), URL userinfo and secret-ish query
// parameters, well-known credential formats (sk-..., ghp_..., github_pat_...,
// xox?-..., AKIA..., AIza..., glpat-..., JWTs) and long hex/base64 runs that
// look like raw keys. On top of the patterns, the daemon registers the exact
// secret values it holds (e.g. the control token) with registerSecret(), and
// any occurrence of those is masked too.
//
// The replacement is "[REDACTED]" (or "<key>=[REDACTED]" for pairs), so the
// audit line stays readable: "connectors.oauth: client_secret=[REDACTED]".
// Redaction is lossy on purpose; never run it over data that must round-trip.

#include <QString>
#include <QStringList>

namespace jarvis {

class Redactor {
public:
    static QString redact(const QString &text);
    // Exact-value secrets to mask everywhere (process-wide). Values shorter than
    // 8 characters are ignored (too likely to collide with ordinary words).
    static void registerSecret(const QString &value);
    static void clearRegisteredSecrets(); // tests
    // True if redact() would change `text` (cheap check for callers/tests).
    static bool containsSecret(const QString &text) { return redact(text) != text; }

    static QString marker() { return QStringLiteral("[REDACTED]"); }
};

} // namespace jarvis
