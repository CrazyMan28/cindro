#include "jarvis/Redactor.h"

#include <QHash>
#include <QMutex>
#include <QMutexLocker>
#include <QRegularExpression>
#include <QSet>

#include <algorithm>

namespace jarvis {

namespace {

QMutex &secretsMutex()
{
    static QMutex m;
    return m;
}

QSet<QString> &secrets()
{
    static QSet<QString> s;
    return s;
}

const QRegularExpression &rx(const char *pattern,
                             QRegularExpression::PatternOptions opts = QRegularExpression::NoPatternOption)
{
    // Callers pass string literals; cache one compiled regex per literal.
    static QMutex m;
    static QHash<const char *, QRegularExpression *> cache;
    QMutexLocker lock(&m);
    auto it = cache.find(pattern);
    if (it == cache.end())
        it = cache.insert(pattern, new QRegularExpression(QString::fromLatin1(pattern), opts));
    return **it;
}

// A run of [A-Za-z0-9_-] that mixes upper, lower and digits looks like a
// random token (ordinary words, snake_case names and paths do not).
bool looksRandom(const QString &s)
{
    bool up = false, low = false, dig = false;
    for (const QChar c : s) {
        if (c.isUpper()) up = true;
        else if (c.isLower()) low = true;
        else if (c.isDigit()) dig = true;
    }
    return up && low && dig;
}

} // namespace

void Redactor::registerSecret(const QString &value)
{
    const QString v = value.trimmed();
    if (v.size() < 8)
        return;
    QMutexLocker lock(&secretsMutex());
    secrets().insert(v);
}

void Redactor::clearRegisteredSecrets()
{
    QMutexLocker lock(&secretsMutex());
    secrets().clear();
}

QString Redactor::redact(const QString &text)
{
    if (text.isEmpty())
        return text;
    QString out = text;
    const QString R = marker();

    // 1) Exact values the daemon knows are secret (longest first so a secret
    //    that contains another is masked whole).
    {
        QStringList vals;
        {
            QMutexLocker lock(&secretsMutex());
            vals = QStringList(secrets().cbegin(), secrets().cend());
        }
        std::sort(vals.begin(), vals.end(),
                  [](const QString &a, const QString &b) { return a.size() > b.size(); });
        for (const QString &v : std::as_const(vals))
            out.replace(v, R);
    }

    // 2) PEM private keys (whole block).
    out.replace(rx("-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----"),
                R);

    // 3) URL userinfo: scheme://user:password@host -> scheme://user:[REDACTED]@host
    out.replace(rx("([A-Za-z][A-Za-z0-9+.-]*://[^/\\s:@]+):[^/\\s@]+@"),
                QStringLiteral("\\1:") + R + QStringLiteral("@"));

    // 4) Authorization schemes.
    out.replace(rx("\\b(Bearer|Basic)\\s+[A-Za-z0-9._~+/=-]{8,}",
                   QRegularExpression::CaseInsensitiveOption),
                QStringLiteral("\\1 ") + R);
    // "Token <value>" (HTTP Token auth) only with a long value, so prose such
    // as "token exchange ok" is left alone.
    out.replace(rx("\\b(Token)\\s+[A-Za-z0-9._~+/=-]{20,}"), QStringLiteral("\\1 ") + R);

    // 5) key=value / key: value / "key": "value" where the key names a secret.
    out.replace(rx("([\"']?)\\b([A-Za-z0-9_.-]*(?:passw(?:or)?d|passwd|pwd|secret|token|api[_-]?key|apikey|"
                   "access[_-]?key|private[_-]?key|auth[_-]?code|credential|session[_-]?key|cookie)"
                   "[A-Za-z0-9_.-]*)\\1(\\s*[:=]\\s*)([\"']?)(?!\\[REDACTED\\])[^\"'\\s,;&}\\]]+\\4",
                   QRegularExpression::CaseInsensitiveOption),
                QStringLiteral("\\1\\2\\1\\3\\4") + R + QStringLiteral("\\4"));

    // 6) Well-known credential formats.
    static const char *const kFormats[] = {
        "\\bsk-(?:ant-|proj-|live-)?[A-Za-z0-9_-]{16,}",
        "\\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}",
        "\\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}",
        "\\bgithub_pat_[A-Za-z0-9_]{20,}",
        "\\bglpat-[A-Za-z0-9_-]{20,}",
        "\\bxox[abprs]-[A-Za-z0-9-]{10,}",
        "\\bAKIA[0-9A-Z]{16}\\b",
        "\\bAIza[0-9A-Za-z_-]{35}",
        "\\bhf_[A-Za-z0-9]{30,}",
        "\\bAGE-SECRET-KEY-1[0-9A-Z]{50,}",
        "\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}",
    };
    for (const char *f : kFormats)
        out.replace(rx(f), R);

    // 7) Raw keys: long hex runs (>= 48: longer than a git SHA-1) and long
    //    url-safe random-looking runs.
    out.replace(rx("\\b[0-9a-fA-F]{48,}\\b"), R);
    {
        const QRegularExpression &tok = rx("[A-Za-z0-9_-]{40,}");
        QString res;
        qsizetype last = 0;
        auto it = tok.globalMatch(out);
        while (it.hasNext()) {
            const auto m = it.next();
            if (!looksRandom(m.captured(0)))
                continue;
            res += out.mid(last, m.capturedStart(0) - last);
            res += R;
            last = m.capturedEnd(0);
        }
        if (last > 0) {
            res += out.mid(last);
            out = res;
        }
    }
    return out;
}

} // namespace jarvis
