#include "jarvis/WidgetSpec.h"

#include "jarvis/MemoryStore.h"

#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QSet>
#include <QUrl>
#include <QXmlStreamReader>
#include <QtEndian>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <utility>

using namespace Qt::StringLiterals;

namespace jarvis::WidgetSpec {
namespace {
constexpr int kMaxSpecBytes = 48 * 1024;
constexpr int kMaxNodes = 96;
constexpr int kMaxDepth = 10;
constexpr int kMaxExpressionNodes = 128;

bool string(const QJsonValue &value, qsizetype max = 2500)
{
    if (!value.isString())
        return false;
    const QString text = value.toString();
    return text.size() <= max && !text.contains(QChar::Null) && !MemoryStore::looksLikeCredential(text);
}

bool number(const QJsonValue &value, double min = -1000000000, double max = 1000000000)
{
    return value.isDouble() && std::isfinite(value.toDouble()) && value.toDouble() >= min && value.toDouble() <= max;
}

bool integer(const QJsonValue &value, int min, int max)
{
    return number(value, min, max) && std::floor(value.toDouble()) == value.toDouble();
}

bool primitive(const QJsonValue &value)
{
    return string(value, 512) || number(value) || value.isBool() || value.isNull();
}

bool color(const QJsonValue &value)
{
    static const QRegularExpression hex(u"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$"_s);
    return value.isString() && (value.toString() == u"transparent"_s || hex.match(value.toString()).hasMatch());
}

bool only(const QJsonObject &obj, const QSet<QString> &keys)
{
    for (auto it = obj.constBegin(); it != obj.constEnd(); ++it)
        if (!keys.contains(it.key()))
            return false;
    return true;
}

bool knownKey(const QString &key)
{
    static const QRegularExpression pattern(u"\\A[A-Za-z][A-Za-z0-9_]{0,31}\\z"_s);
    static const QSet<QString> reserved{u"constructor"_s, u"prototype"_s, u"toString"_s,
        u"toLocaleString"_s, u"valueOf"_s, u"hasOwnProperty"_s, u"isPrototypeOf"_s, u"propertyIsEnumerable"_s};
    return pattern.match(key).hasMatch() && !reserved.contains(key);
}

// Template-looking strings were previously accepted in live display fields.
// Both clients evaluate JSON expression objects only.
bool templateText(const QJsonValue &value)
{
    static const QRegularExpression pattern(
        uR"(\$\{[^{}\n]+\}|\{\{[^{}\n]+\}\}|\{\s*["']?(?:get|op)["']?\s*:)"_s);
    return value.isString() && pattern.match(value.toString()).hasMatch();
}

const QString &templateHint()
{
    static const QString hint = u" uses template text. Pass a JSON expression object, such as {\"get\":\"uptime\"}. Combine text and a reading with concat."_s;
    return hint;
}

const QStringList &liveSources()
{
    static const QStringList sources{u"core.cpu_percent"_s, u"core.memory_percent"_s,
        u"core.storage_percent"_s, u"core.uptime_hours"_s, u"bot.status"_s,
        u"core.cpu_samples"_s, u"core.memory_samples"_s};
    return sources;
}

bool href(const QJsonValue &value)
{
    if (!string(value, 1024))
        return false;
    const QUrl url(value.toString(), QUrl::StrictMode);
    return url.isValid() && url.scheme() == u"https"_s && !url.host().isEmpty() && url.userInfo().isEmpty();
}

bool inlineImage(const QJsonValue &value)
{
    if (!value.isString())
        return false;
    const QString uri = value.toString();
    const QString prefix = u"data:image/png;base64,"_s;
    if (uri.size() > 24000 || !uri.startsWith(prefix))
        return false;
    const auto bytes = QByteArray::fromBase64Encoding(uri.mid(prefix.size()).toLatin1(),
                                                     QByteArray::AbortOnBase64DecodingErrors);
    return bytes && isBoundedPng(bytes.decoded, 1024, 1024 * 1024);
}

bool svg(const QJsonValue &value)
{
    if (!string(value, 10000))
        return false;
    const QString body = value.toString();
    static const QSet<QString> elements{u"svg"_s, u"g"_s, u"path"_s, u"rect"_s, u"circle"_s,
        u"ellipse"_s, u"line"_s, u"polyline"_s, u"polygon"_s, u"title"_s, u"desc"_s};
    static const QSet<QString> attributes{u"viewBox"_s, u"width"_s, u"height"_s, u"x"_s, u"y"_s,
        u"cx"_s, u"cy"_s, u"r"_s, u"rx"_s, u"ry"_s, u"x1"_s, u"y1"_s, u"x2"_s, u"y2"_s,
        u"d"_s, u"points"_s, u"transform"_s, u"fill"_s, u"fill-rule"_s, u"fill-opacity"_s,
        u"stroke"_s, u"stroke-width"_s, u"stroke-linecap"_s, u"stroke-linejoin"_s, u"stroke-opacity"_s, u"opacity"_s};
    static const QRegularExpression geometry(u"^[a-zA-Z0-9,.+%()\\s#-]*$"_s);
    static const QRegularExpression coordinates(u"[-+]?(?:[0-9]*\\.)?[0-9]+(?:[eE][-+]?[0-9]+)?"_s);
    QXmlStreamReader reader(body);
    int depth = 0;
    int count = 0;
    while (!reader.atEnd()) {
        const auto token = reader.readNext();
        if (token == QXmlStreamReader::DTD || token == QXmlStreamReader::ProcessingInstruction ||
            token == QXmlStreamReader::EntityReference)
            return false;
        if (token == QXmlStreamReader::StartElement) {
            const QString name = reader.name().toString();
            if (++depth > 8 || ++count > 80 || !elements.contains(name) ||
                (depth == 1 && name != u"svg"_s) ||
                (!reader.namespaceUri().isEmpty() && reader.namespaceUri() != u"http://www.w3.org/2000/svg"_s))
                return false;
            for (const auto &attr : reader.attributes()) {
                const QString data = attr.value().toString();
                if (!attr.namespaceUri().isEmpty() || !attributes.contains(attr.name().toString()) ||
                    data.size() > 2500 || data.contains(u"url"_s, Qt::CaseInsensitive) ||
                    !geometry.match(data).hasMatch())
                    return false;
                if (attr.name() == u"fill"_s || attr.name() == u"stroke"_s)
                    continue; // literal paint values, with external references already rejected
                auto numbers = coordinates.globalMatch(data);
                while (numbers.hasNext()) {
                    bool ok = false;
                    const double n = numbers.next().captured().toDouble(&ok);
                    if (!ok || !std::isfinite(n) || std::abs(n) > 4096)
                        return false;
                }
            }
        } else if (token == QXmlStreamReader::EndElement) {
            --depth;
        }
    }
    return !reader.hasError() && count > 0;
}

const QHash<QString, QStringList> &componentProperties()
{
    static const QHash<QString, QStringList> properties{
        {u"column"_s, {u"children"_s}}, {u"row"_s, {u"children"_s}}, {u"grid"_s, {u"children"_s, u"cols"_s}},
        {u"card"_s, {u"children"_s, u"title"_s}}, {u"section"_s, {u"children"_s, u"title"_s}},
        {u"form"_s, {u"children"_s, u"title"_s}},
        {u"text"_s, {u"text"_s, u"bold"_s, u"weight"_s, u"italic"_s, u"spacing"_s, u"line"_s, u"mono"_s, u"display"_s, u"maxLines"_s}},
        {u"heading"_s, {u"text"_s, u"level"_s}}, {u"markdown"_s, {u"text"_s}},
        {u"badge"_s, {u"text"_s}}, {u"icon"_s, {u"name"_s, u"text"_s}},
        {u"rect"_s, {}}, {u"spacer"_s, {}}, {u"divider"_s, {u"vertical"_s}},
        {u"progress"_s, {u"value"_s, u"label"_s, u"track"_s, u"min"_s, u"max"_s, u"unit"_s}},
        {u"gauge"_s, {u"value"_s, u"label"_s, u"track"_s, u"min"_s, u"max"_s, u"unit"_s}},
        {u"list"_s, {u"rows"_s}}, {u"timeline"_s, {u"rows"_s}}, {u"table"_s, {u"rows"_s, u"headers"_s}},
        {u"link"_s, {u"text"_s, u"url"_s}}, {u"image"_s, {u"url"_s, u"alt"_s}},
        {u"svg"_s, {u"svg"_s}}, {u"canvas"_s, {u"ops"_s}},
        {u"button"_s, {u"text"_s, u"textColor"_s, u"action"_s}},
        {u"pager"_s, {u"pages"_s, u"page"_s, u"dots"_s}}, {u"tabs"_s, {u"pages"_s, u"page"_s, u"labels"_s}},
        {u"accordion"_s, {u"pages"_s, u"page"_s, u"labels"_s}},
        {u"carousel"_s, {u"pages"_s, u"page"_s, u"labels"_s, u"dots"_s}},
        {u"checkbox"_s, {u"label"_s, u"bind"_s, u"value"_s, u"required"_s}},
        {u"switch"_s, {u"label"_s, u"bind"_s, u"value"_s, u"required"_s}},
        {u"slider"_s, {u"label"_s, u"bind"_s, u"value"_s, u"min"_s, u"max"_s, u"step"_s, u"unit"_s, u"required"_s}},
        {u"input"_s, {u"label"_s, u"bind"_s, u"value"_s, u"required"_s, u"minLength"_s, u"maxLength"_s, u"placeholder"_s}},
        {u"textarea"_s, {u"label"_s, u"bind"_s, u"value"_s, u"required"_s, u"minLength"_s, u"maxLength"_s, u"placeholder"_s}},
        {u"select"_s, {u"label"_s, u"bind"_s, u"value"_s, u"required"_s, u"options"_s}},
        {u"radio"_s, {u"label"_s, u"bind"_s, u"value"_s, u"required"_s, u"options"_s}},
        {u"segmented"_s, {u"label"_s, u"bind"_s, u"value"_s, u"required"_s, u"options"_s}},
        {u"date"_s, {u"label"_s, u"bind"_s, u"value"_s, u"required"_s}},
        {u"time"_s, {u"label"_s, u"bind"_s, u"value"_s, u"required"_s}},
        {u"chart"_s, {u"kind"_s, u"labels"_s, u"series"_s, u"title"_s}}
    };
    return properties;
}

class Validator {
public:
    QJsonObject state;
    QJsonObject bindings;
    int nodes = 0;
    int expressions = 0;
    bool readsLiveSource = false;
    QString error;

    bool reject(const QString &reason)
    {
        error = reason;
        return false;
    }

    bool expression(const QJsonValue &value, const QString &path, bool numeric = false, int depth = 0)
    {
        if (++expressions > kMaxExpressionNodes || depth > 6)
            return reject(path + u" exceeds the widget expression limit."_s);
        if (primitive(value)) {
            if (!bindings.isEmpty() && templateText(value))
                return reject(path + templateHint());
            if (numeric && !value.isNull() && !number(value))
                return reject(path + u" needs a numeric reading or expression."_s);
            return true;
        }
        if (!value.isObject())
            return reject(path + u" must be a scalar or a JSON expression object."_s);
        const QJsonObject obj = value.toObject();
        if (obj.contains(u"get"_s)) {
            const QString key = obj.value(u"get"_s).toString();
            if (obj.size() != 1 || !state.contains(key))
                return reject(path + u" must read a key declared in spec.state with {\"get\":\"key\"}."_s);
            if (bindings.value(key).toString().endsWith(u"_samples"_s))
                return reject(path + u" reads a sample array. Use it in chart series.values."_s);
            if (numeric && (bindings.value(key) == u"bot.status"_s ||
                (!state.value(key).isNull() && !number(state.value(key)))))
                return reject(path + u" needs a numeric state key or a numeric live source."_s);
            readsLiveSource = readsLiveSource || bindings.contains(key);
            return true;
        }
        static const QHash<QString, QPair<int, int>> arity{
            {u"add"_s, {2, 8}}, {u"subtract"_s, {2, 2}}, {u"multiply"_s, {2, 8}}, {u"divide"_s, {2, 2}},
            {u"min"_s, {2, 8}}, {u"max"_s, {2, 8}}, {u"eq"_s, {2, 2}}, {u"lt"_s, {2, 2}}, {u"gt"_s, {2, 2}},
            {u"and"_s, {2, 8}}, {u"or"_s, {2, 8}}, {u"not"_s, {1, 1}},
            {u"round"_s, {1, 2}}, {u"concat"_s, {2, 8}}, {u"if"_s, {3, 3}}, {u"format_duration"_s, {1, 1}}
        };
        const QString operation = obj.value(u"op"_s).toString();
        const auto op = arity.constFind(operation);
        const QJsonArray args = obj.value(u"args"_s).toArray();
        if (obj.size() != 2 || op == arity.constEnd())
            return reject(path + u" must be {\"op\":\"supported operation\",\"args\":[...]} or {\"get\":\"key\"}."_s);
        if (args.size() < op->first || args.size() > op->second)
            return reject(path + u" has the wrong number of arguments for "_s + operation + u"."_s);
        static const QSet<QString> arithmetic{u"add"_s, u"subtract"_s, u"multiply"_s, u"divide"_s,
            u"min"_s, u"max"_s, u"round"_s};
        const bool numericResult = arithmetic.contains(operation);
        if (numeric && !numericResult && operation != u"if"_s)
            return reject(path + u" needs an expression that returns a number."_s);
        const bool numericArgs = numericResult || operation == u"lt"_s || operation == u"gt"_s ||
            operation == u"format_duration"_s;
        for (qsizetype i = 0; i < args.size(); ++i)
            if (!expression(args.at(i), path + u".args[%1]"_s.arg(i),
                            numericArgs || (numeric && operation == u"if"_s && i > 0), depth + 1))
                return false;
        return true;
    }

    bool action(const QJsonValue &value, const QString &path)
    {
        static const QSet<QString> allowed{u"next"_s, u"prev"_s, u"goto"_s, u"correct"_s,
            u"validate"_s, u"set"_s};
        const QJsonObject obj = value.toObject();
        if (obj.isEmpty() || !only(obj, allowed))
            return false;
        for (auto it = obj.constBegin(); it != obj.constEnd(); ++it) {
            if (it.key() == u"set"_s) {
                const QJsonObject changes = it.value().toObject();
                if (changes.isEmpty() || changes.size() > 12)
                    return false;
                for (auto change = changes.constBegin(); change != changes.constEnd(); ++change)
                    if (!state.contains(change.key()) || bindings.contains(change.key()) ||
                        !expression(change.value(), path + u".set."_s + change.key()))
                        return false;
            } else if (it.key() == u"goto"_s ? !integer(it.value(), 0, 31) : !it.value().isBool()) {
                return false;
            }
        }
        return true;
    }

    bool rowText(const QJsonValue &value, const QString &path)
    {
        if (value.isObject())
            return expression(value, path);
        if (!bindings.isEmpty() && templateText(value))
            return reject(path + templateHint());
        return string(value, 500);
    }

    bool rows(const QJsonValue &value, bool table, const QString &path)
    {
        if (!value.isArray() || value.toArray().size() > 40)
            return false;
        const QJsonArray entries = value.toArray();
        for (qsizetype i = 0; i < entries.size(); ++i) {
            const auto entry = entries.at(i);
            const QString rowPath = path + u"[%1]"_s.arg(i);
            if (table) {
                if (!entry.isArray() || entry.toArray().size() > 8)
                    return false;
                const auto cells = entry.toArray();
                for (qsizetype j = 0; j < cells.size(); ++j) {
                    const auto cell = cells.at(j);
                    if (!number(cell) && !cell.isBool() && !rowText(cell, rowPath + u"[%1]"_s.arg(j)))
                        return false;
                }
            } else {
                const QJsonObject row = entry.toObject();
                if (!only(row, {u"text"_s, u"sub"_s, u"badge"_s, u"color"_s}) || !row.contains(u"text"_s))
                    return false;
                for (auto it = row.constBegin(); it != row.constEnd(); ++it)
                    if (it.key() == u"color"_s ? !color(it.value()) : !rowText(it.value(), rowPath + u'.' + it.key()))
                        return false;
            }
        }
        return true;
    }

    bool chartSeries(const QJsonValue &value, bool scatter)
    {
        const QJsonArray series = value.toArray();
        if (series.isEmpty() || series.size() > 6)
            return false;
        for (const auto &entry : series) {
            const QJsonObject one = entry.toObject();
            if (!only(one, {u"label"_s, u"values"_s, u"color"_s}) || !string(one.value(u"label"_s), 80) ||
                (one.contains(u"color"_s) && !color(one.value(u"color"_s))))
                return false;
            const auto values = one.value(u"values"_s);
            if (!scatter && values.isObject()) {
                const auto ref = values.toObject();
                if (ref.size() != 1 || !bindings.value(ref.value(u"get"_s).toString()).toString().endsWith(u"_samples"_s))
                    return false;
                readsLiveSource = true;
                continue;
            }
            const QJsonArray points = values.toArray();
            if (points.isEmpty() || points.size() > 96)
                return false;
            for (const auto &point : points) {
                const QJsonObject xy = point.toObject();
                if (scatter ? (xy.size() != 2 || !number(xy.value(u"x"_s)) || !number(xy.value(u"y"_s)))
                            : !number(point))
                    return false;
            }
        }
        return true;
    }

    bool canvas(const QJsonValue &value)
    {
        const QJsonArray ops = value.toArray();
        if (ops.isEmpty() || ops.size() > 80)
            return false;
        static const QHash<QString, QStringList> xy{
            {u"circle"_s, {u"x"_s, u"y"_s, u"r"_s}},
            {u"ellipse"_s, {u"x"_s, u"y"_s, u"rx"_s, u"ry"_s}},
            {u"rect"_s, {u"x"_s, u"y"_s, u"w"_s, u"h"_s}},
            {u"line"_s, {u"x1"_s, u"y1"_s, u"x2"_s, u"y2"_s}},
            {u"path"_s, {}}
        };
        for (const auto &entry : ops) {
            const QJsonObject obj = entry.toObject();
            const QString kind = obj.value(u"op"_s).toString();
            const auto shape = xy.constFind(kind);
            if (shape == xy.constEnd())
                return false;
            for (const QString &key : *shape)
                if (!number(obj.value(key), -2048, 2048) ||
                    (QStringList{u"w"_s, u"h"_s, u"r"_s, u"rx"_s, u"ry"_s}.contains(key) && obj.value(key).toDouble() < 0))
                    return false;
            for (auto it = obj.constBegin(); it != obj.constEnd(); ++it) {
                const QString key = it.key();
                if (key == u"op"_s || shape->contains(key))
                    continue;
                if ((key == u"fill"_s || key == u"stroke"_s) && color(it.value()))
                    continue;
                if ((key == u"width"_s || key == u"radius"_s) && number(it.value(), 0, 64))
                    continue;
                if (key == u"close"_s && kind == u"path"_s && it.value().isBool())
                    continue;
                if (key == u"points"_s && kind == u"path"_s) {
                    const QJsonArray points = it.value().toArray();
                    if (points.size() < 2 || points.size() > 160)
                        return false;
                    for (const auto &element : points) {
                        const QJsonArray pt = element.toArray();
                        if (pt.size() != 2 || !number(pt.at(0), -2048, 2048) || !number(pt.at(1), -2048, 2048))
                            return false;
                    }
                    continue;
                }
                return false;
            }
            if (kind == u"path"_s && !obj.contains(u"points"_s))
                return false;
        }
        return true;
    }

    bool options(const QJsonValue &value)
    {
        const QJsonArray entries = value.toArray();
        if (entries.isEmpty() || entries.size() > 24)
            return false;
        for (const auto &entry : entries) {
            const QJsonObject obj = entry.toObject();
            if (!string(entry, 100) && (obj.size() != 2 || !string(obj.value(u"label"_s), 100) ||
                !primitive(obj.value(u"value"_s))))
                return false;
        }
        return true;
    }

    bool node(const QJsonValue &value, const QString &path, int depth)
    {
        if (!value.isObject() || depth > kMaxDepth || ++nodes > kMaxNodes)
            return reject(u"Widget exceeds its node or depth limit, or a node is not an object."_s);
        const auto &properties = componentProperties();
        const QJsonObject obj = value.toObject();
        const QString type = obj.value(u"type"_s).toString();
        const auto supported = properties.constFind(type);
        if (supported == properties.constEnd())
            return reject(u"Unknown widget component."_s);
        static const QSet<QString> charts{u"line"_s, u"bar"_s, u"area"_s, u"pie"_s, u"donut"_s, u"scatter"_s};
        const QString chartKind = obj.value(u"kind"_s).toString();
        if (type == u"chart"_s && (!charts.contains(chartKind) || !obj.contains(u"series"_s)))
            return reject(u"Charts need a supported kind and data series."_s);
        // Require structural properties the renderer depends on.
        for (const QString &required : {u"children"_s, u"pages"_s, u"rows"_s, u"options"_s})
            if (supported->contains(required) && !obj.contains(required))
                return reject(u"Missing widget property: "_s + required);
        if (supported->contains(u"bind"_s) && (!obj.contains(u"bind"_s) || !obj.contains(u"label"_s)))
            return reject(u"Local controls need a label and bind key declared in root spec.state."_s);
        for (const QString &required : {u"action"_s, u"text"_s, u"url"_s, u"svg"_s, u"ops"_s})
            if (type != u"icon"_s && supported->contains(required) && !obj.contains(required))
                return reject(u"Missing widget property: "_s + required);
        if ((type == u"gauge"_s || type == u"progress"_s) && !obj.contains(u"value"_s))
            return reject(u"Indicators need a value."_s);

        static const QSet<QString> common{u"w"_s, u"h"_s, u"gap"_s, u"pad"_s, u"bg"_s, u"radius"_s,
            u"border"_s, u"borderW"_s, u"fill"_s, u"grow"_s, u"align"_s, u"color"_s, u"size"_s,
            u"anim"_s, u"visibleWhen"_s};
        static const QSet<QString> colors{u"bg"_s, u"border"_s, u"color"_s, u"textColor"_s, u"track"_s};
        static const QSet<QString> flags{u"fill"_s, u"grow"_s, u"bold"_s, u"italic"_s, u"mono"_s, u"display"_s,
            u"vertical"_s, u"dots"_s, u"required"_s};
        static const QSet<QString> expressionsAllowed{u"text"_s, u"value"_s, u"label"_s, u"title"_s, u"visibleWhen"_s};

        for (auto it = obj.constBegin(); it != obj.constEnd(); ++it) {
            const QString key = it.key();
            const QJsonValue data = it.value();
            const QString propertyPath = path + u'.' + (knownKey(key) ? key : u"<property>"_s);
            if (key == u"type"_s || (depth == 0 && (key == u"state"_s || key == u"bindings"_s)))
                continue;
            if (!common.contains(key) && !supported->contains(key)) {
                QString message = propertyPath + u" is unsupported for the "_s + type + u" component."_s;
                if (!supported->isEmpty())
                    message += u" Its component-specific fields are "_s + supported->join(u", "_s) + u'.';
                return reject(message);
            }

            if (!bindings.isEmpty() && expressionsAllowed.contains(key) && templateText(data))
                return reject(propertyPath + templateHint());
            const bool numeric = key == u"value"_s && (type == u"gauge"_s || type == u"progress"_s);

            bool ok = false;
            if (key == u"children"_s || key == u"pages"_s) {
                const auto children = data.toArray();
                if (!data.isArray() || children.isEmpty() || children.size() > 24)
                    return reject(u"Each layout needs 1 to 24 child components."_s);
                for (qsizetype i = 0; i < children.size(); ++i)
                    if (!node(children.at(i), propertyPath + u"[%1]"_s.arg(i), depth + 1))
                        return false;
                ok = true;
            } else if (expressionsAllowed.contains(key) && (data.isObject() || key == u"visibleWhen"_s) &&
                       !(type == u"markdown"_s && key == u"text"_s)) {
                ok = expression(data, propertyPath, numeric);
            } else if (flags.contains(key)) {
                ok = data.isBool();
            } else if (colors.contains(key)) {
                ok = color(data);
            } else if (key == u"action"_s) {
                ok = action(data, propertyPath);
            } else if (key == u"bind"_s) {
                ok = data.isString() && state.contains(data.toString()) && !bindings.contains(data.toString());
                if (!ok)
                    return reject(u"For each control bind, declare the matching key and its initial value in the root spec.state object. Live keys are read-only."_s);
            } else if (key == u"rows"_s) {
                ok = rows(data, type == u"table"_s, propertyPath);
            } else if (key == u"series"_s) {
                ok = chartSeries(data, chartKind == u"scatter"_s);
            } else if (key == u"ops"_s) {
                ok = canvas(data);
            } else if (key == u"svg"_s) {
                ok = svg(data);
            } else if (key == u"url"_s) {
                ok = type == u"image"_s ? inlineImage(data) : href(data);
            } else if (key == u"options"_s) {
                ok = options(data);
            } else if (key == u"labels"_s || key == u"headers"_s) {
                const QJsonArray values = data.toArray();
                ok = data.isArray() && values.size() <= (key == u"headers"_s ? 8 : 96);
                for (const auto &entry : values)
                    ok = ok && string(entry, 100);
            } else if (key == u"anim"_s) {
                const QJsonObject anim = data.toObject();
                static const QSet<QString> styles{u"pulse"_s, u"fade"_s, u"spin"_s, u"float"_s};
                ok = only(anim, {u"type"_s, u"duration"_s, u"loop"_s}) && styles.contains(anim.value(u"type"_s).toString()) &&
                    (!anim.contains(u"duration"_s) || integer(anim.value(u"duration"_s), 500, 8000)) &&
                    (!anim.contains(u"loop"_s) || anim.value(u"loop"_s) == QJsonValue(false));
            } else if (key == u"value"_s) {
                ok = numeric ? number(data) || data.isNull() : primitive(data);
            } else if (key == u"align"_s) {
                ok = QStringList{u"left"_s, u"center"_s, u"right"_s}.contains(data.toString());
            } else if (key == u"cols"_s || key == u"level"_s) {
                ok = integer(data, 1, 6);
            } else if (key == u"page"_s || key == u"maxLines"_s) {
                ok = integer(data, 0, 32);
            } else if (key == u"minLength"_s || key == u"maxLength"_s) {
                ok = integer(data, 0, 512);
            } else if (key == u"w"_s || key == u"h"_s) {
                ok = number(data, 0, 1600);
            } else if (key == u"weight"_s) {
                ok = integer(data, 100, 900);
            } else if (key == u"min"_s || key == u"max"_s) {
                ok = number(data);
            } else if (key == u"step"_s) {
                ok = number(data, 0.000001, 1000000000);
            } else if (key == u"line"_s || key == u"spacing"_s) {
                ok = number(data, 0, 8);
            } else if (key == u"size"_s || key == u"gap"_s || key == u"pad"_s || key == u"radius"_s || key == u"borderW"_s) {
                ok = number(data, 0, 64);
            } else {
                ok = string(data, type == u"markdown"_s || key == u"text"_s ? 2500 : 240);
                if (ok && type == u"markdown"_s && key == u"text"_s) {
                    // Generative cards cannot fetch remote media or render HTML. The renderer
                    // still sanitizes ordinary chat Markdown independently.
                    const auto markdown = data.toString();
                    ok = !markdown.contains(u"!["_s) && !markdown.contains(QLatin1Char('<'));
                }
            }
            if (!ok)
                return error.isEmpty() ? reject(propertyPath + u" has an invalid value."_s) : false;
        }
        if (obj.contains(u"min"_s) && obj.contains(u"max"_s) && obj.value(u"min"_s).toDouble() >= obj.value(u"max"_s).toDouble())
            return reject(u"The maximum must exceed the minimum."_s);
        if (obj.contains(u"minLength"_s) && obj.contains(u"maxLength"_s) &&
            obj.value(u"minLength"_s).toInt() > obj.value(u"maxLength"_s).toInt())
            return reject(u"The maximum field length must be at least the minimum."_s);
        return true;
    }
};
} // namespace

bool validId(const QString &id)
{
    static const QRegularExpression pattern(u"\\A[A-Za-z0-9][A-Za-z0-9_-]{0,63}\\z"_s);
    return pattern.match(id).hasMatch();
}

bool isBoundedPng(const QByteArray &bytes, quint32 maxDimension, quint64 maxPixels)
{
    static constexpr char signature[] = "\x89PNG\r\n\x1a\n";
    static constexpr char end[] = "\0\0\0\0IEND\xae\x42\x60\x82";
    if (bytes.size() < 45 || !bytes.startsWith(signature) ||
        qFromBigEndian<quint32>(bytes.constData() + 8) != 13 || bytes.mid(12, 4) != "IHDR" ||
        std::memcmp(bytes.constData() + bytes.size() - (sizeof(end) - 1), end, sizeof(end) - 1) != 0)
        return false;
    const quint32 width = qFromBigEndian<quint32>(bytes.constData() + 16);
    const quint32 height = qFromBigEndian<quint32>(bytes.constData() + 20);
    return width > 0 && height > 0 && width <= maxDimension && height <= maxDimension &&
        quint64(width) * height <= maxPixels;
}

QString validate(const QJsonObject &spec)
{
    if (spec.isEmpty() || QJsonDocument(spec).toJson(QJsonDocument::Compact).size() > kMaxSpecBytes)
        return u"Widget is empty or exceeds 48 KiB."_s;
    Validator validator;
    const QJsonValue state = spec.value(u"state"_s);
    if (!state.isUndefined()) {
        if (!state.isObject() || state.toObject().size() > 32)
            return u"Widget state must declare at most 32 named values."_s;
        validator.state = state.toObject();
        for (auto it = validator.state.constBegin(); it != validator.state.constEnd(); ++it)
            if (!knownKey(it.key()) || !primitive(it.value()))
                return u"Widget state keys and initial values must be simple and bounded."_s;
    }
    const QJsonValue bindings = spec.value(u"bindings"_s);
    if (!bindings.isUndefined()) {
        validator.bindings = bindings.toObject();
        if (!bindings.isObject() || validator.bindings.isEmpty() || validator.bindings.size() > 8)
            return u"Live bindings must declare 1 to 8 state keys."_s;
        for (auto it = validator.bindings.constBegin(); it != validator.bindings.constEnd(); ++it) {
            if (!validator.state.contains(it.key()) || !validator.state.value(it.key()).isNull() ||
                !liveSources().contains(it.value().toString()))
                return u"Each spec.bindings key needs a supported source and the same key in spec.state set to null."_s;
        }
    }
    if (!validator.node(spec, u"spec"_s, 0))
        return validator.error;
    if (!validator.bindings.isEmpty() && !validator.readsLiveSource)
        return u"spec.bindings needs a live reading in the widget. Put {\"get\":\"%1\"} in a value, text, or chart series.values."_s
            .arg(validator.bindings.keys().first());
    return {};
}

QJsonObject renderTool()
{
    const auto type = [](const QString &name) { return QJsonObject{{u"type"_s, name}}; };
    const auto array = [](const QJsonObject &items = {}) {
        return QJsonObject{{u"type"_s, u"array"_s}, {u"items"_s, items}};
    };
    const QJsonObject object = type(u"object"_s);
    const QJsonObject text = type(u"string"_s);
    const QJsonArray scalars{text, type(u"number"_s), type(u"boolean"_s), type(u"null"_s)};
    QJsonArray expressionTypes = scalars;
    expressionTypes.append(object);
    const QJsonObject expression{{u"anyOf"_s, expressionTypes}};
    const QJsonObject textExpression{{u"anyOf"_s, QJsonArray{text, object}}};
    QJsonObject properties{{u"type"_s, text}, {u"text"_s, textExpression}, {u"title"_s, textExpression},
        {u"value"_s, expression}, {u"label"_s, textExpression}, {u"visibleWhen"_s, expression},
        {u"action"_s, object}, {u"bind"_s, text}, {u"kind"_s, text}, {u"options"_s, array()},
        {u"rows"_s, array()}, {u"headers"_s, array(text)}, {u"series"_s, array(object)}, {u"labels"_s, array(text)}};
    const auto node = [&properties]() {
        return QJsonObject{{u"type"_s, u"object"_s}, {u"properties"_s, properties},
            {u"required"_s, QJsonArray{u"type"_s}}, {u"additionalProperties"_s, true}};
    };
    // Advertise structural fields without repeating a recursive schema in every
    // model context. Deeper descendants use the same validator and component rules.
    const QJsonObject children = array(node());
    properties.insert(u"children"_s, children);
    properties.insert(u"pages"_s, children);
    QStringList componentTypes = componentProperties().keys();
    std::sort(componentTypes.begin(), componentTypes.end());
    properties.insert(u"type"_s, QJsonObject{{u"type"_s, u"string"_s},
        {u"enum"_s, QJsonArray::fromStringList(componentTypes)}});
    properties.insert(u"state"_s, QJsonObject{{u"type"_s, u"object"_s}, {u"maxProperties"_s, 32},
        {u"additionalProperties"_s, QJsonObject{{u"anyOf"_s, scalars}}}});
    properties.insert(u"bindings"_s, QJsonObject{{u"type"_s, u"object"_s}, {u"minProperties"_s, 1},
        {u"maxProperties"_s, 8}, {u"additionalProperties"_s, QJsonObject{{u"type"_s, u"string"_s},
            {u"enum"_s, QJsonArray::fromStringList(liveSources())}}}});
    const QJsonObject specSchema = node();
    return {{u"name"_s, u"render_widget"_s},
        {u"description"_s, uR"(Publish a real, interactive widget inline in this permanent conversation.
Use a visual when it helps: dashboards, comparisons, timelines, quizzes, checklists, calculators and forms.
For ordinary conversation use text. On success the tool confirms publication and returns an id; reuse that
id to replace the same card in place. No code, command, credential prompts, or approval controls.
Every spec node has a type. Layouts: card, section, form, column, row, grid with children; pager, tabs,
accordion, carousel with pages and optional labels. Visuals: heading/text/markdown/badge/icon (text),
table (headers, rows of cell arrays), list/timeline (rows of {text,sub,badge}), progress/gauge (value),
chart (kind=line/bar/area/pie/donut/scatter, labels, series=[{label,values,color}], scatter point={x,y}),
rect, divider, spacer, safe SVG/vector canvas, inline PNG, and explicit HTTPS links.
Charts scale their axes automatically. Gauges and progress bars accept numeric min and max.
Local controls: checkbox, switch, slider, input, textarea, select, radio, segmented, date, time.
Declare initial primitive state in spec.state and bind controls to keys by bind. Use JSON objects
{"get":"key"} or {"op":"operation","args":[...]} for text, label, title, value or visibleWhen.
Table cells and list row text, sub and badge also accept expressions.
Operations: add, subtract, multiply, divide, min, max, eq, lt, gt, and, or, not, round, concat, if, format_duration.
Do not quote expressions or put interpolation such as {{uptime}} or ${uptime} into strings. Use concat to join text and a value.
Buttons use action={set:{key:expression},validate:true}
or local quiz/navigation keys correct,next,prev,goto. Changes within a widget never send a chat message.
Example checklist spec: {"type":"card","state":{"charger":false},"children":[{"type":"checkbox","label":"Pack charger","bind":"charger"}]}.
For a compact dashboard use one title, a grid of short labels and readings, and at most one primary chart.
Use the tool's title for the overall title and responsive grid with cols:2. Avoid fixed dimensions and repeated titles.
Group related readings with consistent labels, spacing and a restrained color palette.
For live metrics declare state keys initially null and map them in spec.bindings to core.cpu_percent,
core.memory_percent, core.storage_percent, core.uptime_hours or bot.status. The server fills these read-only keys.
Use {"get":"key"} in the widget node that shows each reading.
Use gauge min:0, max:100 and unit:"%" for percentages. For uptime use format_duration with one numeric hours argument.
Example uptime spec: {"type":"column","state":{"uptime":null},"bindings":{"uptime":"core.uptime_hours"},"children":[{"type":"text","text":"Uptime"},{"type":"text","text":{"op":"format_duration","args":[{"get":"uptime"}]},"size":20,"bold":true}]}.
Bound text shows a waiting state until its reading arrives. Never invent live data.
To chart a real live history, bind a null state key to core.cpu_samples or core.memory_samples and use
series:[{label:"Memory",values:{get:"boundHistoryKey"}}]. The server supplies bounded numeric time series.
Example quiz spec: {"type":"pager","pages":[{"type":"column","children":[{"type":"heading","text":"Which protocol encrypts traffic?"},{"type":"button","text":"HTTPS","action":{"correct":true,"next":true}},{"type":"button","text":"HTTP","action":{"correct":false}}]},{"type":"text","text":"Correct! HTTPS adds TLS encryption."}]}.)"_s},
        {u"inputSchema"_s, QJsonObject{
            {u"type"_s, u"object"_s},
            {u"properties"_s, QJsonObject{
                {u"spec"_s, specSchema},
                {u"title"_s, QJsonObject{{u"type"_s, u"string"_s}, {u"maxLength"_s, 100}}},
                {u"id"_s, QJsonObject{{u"type"_s, u"string"_s}, {u"description"_s, u"Optional widget id to use or update within this conversation."_s}, {u"maxLength"_s, 64}}}
            }},
            {u"required"_s, QJsonArray{u"spec"_s}},
            {u"additionalProperties"_s, false}
        }}
    };
}

} // namespace jarvis::WidgetSpec
