#include "jarvis/ActionCanon.h"

#include <QCryptographicHash>
#include <QJsonArray>
#include <QStringList>

#include <algorithm>
#include <charconv>
#include <cmath>
#include <string>

namespace jarvis {

namespace {

void appendString(QByteArray &out, const QString &s)
{
    out.append('"');
    QString run; // literal characters, flushed as UTF-8 (keeps surrogate pairs whole)
    auto flush = [&] {
        out.append(run.toUtf8());
        run.clear();
    };
    for (const QChar c : s) {
        const ushort u = c.unicode();
        const char *esc = nullptr;
        switch (u) {
        case '"': esc = "\\\""; break;
        case '\\': esc = "\\\\"; break;
        case '\b': esc = "\\b"; break;
        case '\f': esc = "\\f"; break;
        case '\n': esc = "\\n"; break;
        case '\r': esc = "\\r"; break;
        case '\t': esc = "\\t"; break;
        default: break;
        }
        if (esc) {
            flush();
            out.append(esc);
        } else if (u < 0x20) {
            flush();
            char buf[8];
            std::snprintf(buf, sizeof buf, "\\u%04x", u);
            out.append(buf);
        } else {
            run.append(c);
        }
    }
    flush();
    out.append('"');
}

void appendValue(QByteArray &out, const QJsonValue &v);

void appendObject(QByteArray &out, const QJsonObject &o)
{
    QStringList keys = o.keys();
    // UTF-16 code-unit order (QString's operator< compares code units).
    std::sort(keys.begin(), keys.end(), [](const QString &a, const QString &b) {
        return QString::compare(a, b, Qt::CaseSensitive) < 0;
    });
    out.append('{');
    bool first = true;
    for (const QString &k : keys) {
        if (!first)
            out.append(',');
        first = false;
        appendString(out, k);
        out.append(':');
        appendValue(out, o.value(k));
    }
    out.append('}');
}

void appendValue(QByteArray &out, const QJsonValue &v)
{
    switch (v.type()) {
    case QJsonValue::Null:
    case QJsonValue::Undefined:
        out.append("null");
        break;
    case QJsonValue::Bool:
        out.append(v.toBool() ? "true" : "false");
        break;
    case QJsonValue::Double:
        out.append(ActionCanon::formatNumber(v.toDouble()).toUtf8());
        break;
    case QJsonValue::String:
        appendString(out, v.toString());
        break;
    case QJsonValue::Array: {
        out.append('[');
        const QJsonArray a = v.toArray();
        for (int i = 0; i < a.size(); ++i) {
            if (i)
                out.append(',');
            appendValue(out, a.at(i));
        }
        out.append(']');
        break;
    }
    case QJsonValue::Object:
        appendObject(out, v.toObject());
        break;
    }
}

} // namespace

QString ActionCanon::formatNumber(double d)
{
    if (std::isnan(d) || std::isinf(d))
        return QStringLiteral("null"); // JSON has no NaN/Infinity (JCS forbids them)
    if (d == 0)
        return QStringLiteral("0"); // also -0
    // Shortest round-trip digits in scientific form, e.g. "1.2345e+02".
    char buf[64];
    auto res = std::to_chars(buf, buf + sizeof buf, d, std::chars_format::scientific);
    std::string sci(buf, res.ptr);
    const bool neg = sci[0] == '-';
    if (neg)
        sci.erase(0, 1);
    const auto ePos = sci.find('e');
    std::string mant = sci.substr(0, ePos);
    const int exp10 = std::stoi(sci.substr(ePos + 1));
    std::string digits;
    for (char c : mant)
        if (c != '.')
            digits.push_back(c);
    // ES6: k = number of digits, n = exponent such that value = 0.digits * 10^n
    const int k = int(digits.size());
    const int n = exp10 + 1;
    std::string out;
    if (k <= n && n <= 21) {
        out = digits + std::string(size_t(n - k), '0');
    } else if (0 < n && n <= 21) {
        out = digits.substr(0, size_t(n)) + "." + digits.substr(size_t(n));
    } else if (-6 < n && n <= 0) {
        out = "0." + std::string(size_t(-n), '0') + digits;
    } else {
        const int e = n - 1;
        const std::string es = (e >= 0 ? "+" : "-") + std::to_string(std::abs(e));
        out = (k == 1 ? digits : digits.substr(0, 1) + "." + digits.substr(1)) + "e" + es;
    }
    return QString::fromStdString((neg ? "-" : "") + out);
}

QByteArray ActionCanon::canonicalize(const QJsonValue &v)
{
    QByteArray out;
    appendValue(out, v);
    return out;
}

QString ActionCanon::hash(const QJsonValue &v)
{
    return QString::fromLatin1(
        QCryptographicHash::hash(canonicalize(v), QCryptographicHash::Sha256).toHex());
}

} // namespace jarvis
