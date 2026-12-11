#include "jarvis/ToolStatus.h"
#include "jarvis/ToolLabeler.h"

namespace jarvis {

namespace {
const char *kDescription =
    "Required. What you are doing with this call, in a few plain words for the user, "
    "for example \"Reading your notes\" or \"Checking tomorrow's calendar\". Not passed to the tool.";
} // namespace

bool ToolStatus::ownsStatus(const QJsonObject &tool)
{
    const QJsonObject schema = tool.value(QStringLiteral("inputSchema")).toObject();
    const QJsonObject props = schema.value(QStringLiteral("properties")).toObject();
    const QJsonValue existing = props.value(field());
    // Ours is marked so a re-injected list is not mistaken for a tool's own field.
    return existing.isObject() && !existing.toObject().value(QStringLiteral("x-cindro-status")).toBool();
}

QJsonObject ToolStatus::inject(const QJsonObject &tool)
{
    if (ownsStatus(tool))
        return tool;
    QJsonObject out = tool;
    QJsonObject schema = tool.value(QStringLiteral("inputSchema")).toObject();
    if (!schema.contains(QStringLiteral("type")))
        schema.insert(QStringLiteral("type"), QStringLiteral("object"));
    QJsonObject props = schema.value(QStringLiteral("properties")).toObject();
    props.insert(field(), QJsonObject{
        {QStringLiteral("type"), QStringLiteral("string")},
        {QStringLiteral("description"), QString::fromLatin1(kDescription)},
        {QStringLiteral("maxLength"), kMaxChars},
        {QStringLiteral("x-cindro-status"), true},
    });
    schema.insert(QStringLiteral("properties"), props);
    QJsonArray required = schema.value(QStringLiteral("required")).toArray();
    if (!required.contains(field()))
        required.prepend(field());
    schema.insert(QStringLiteral("required"), required);
    out.insert(QStringLiteral("inputSchema"), schema);
    return out;
}

QJsonArray ToolStatus::injectAll(const QJsonArray &tools)
{
    QJsonArray out;
    for (const QJsonValue &t : tools)
        out.append(t.isObject() ? QJsonValue(inject(t.toObject())) : t);
    return out;
}

QString ToolStatus::take(QJsonObject &args)
{
    const QJsonValue v = args.value(field());
    args.remove(field());
    if (!v.isString())
        return QString();
    return v.toString().simplified().left(kMaxChars);
}

QString ToolStatus::phrase(const QString &status, const QString &tool, const QJsonObject &args)
{
    const QString s = status.simplified();
    if (!s.isEmpty())
        return s.left(kMaxChars);
    return ToolLabeler::label(tool, args);
}

} // namespace jarvis
