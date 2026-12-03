#include "jarvis/ModelCatalog.h"

#include <QJsonDocument>
#include <QJsonObject>
#include <QJsonValue>
#include <QSet>
#include <QString>

namespace jarvis {

namespace {
QJsonArray reasoningEfforts(const QJsonArray &values)
{
    QJsonArray out;
    const QStringList known{QStringLiteral("none"), QStringLiteral("minimal"), QStringLiteral("low"),
        QStringLiteral("medium"), QStringLiteral("high"), QStringLiteral("xhigh"), QStringLiteral("max"), QStringLiteral("ultra")};
    for (const auto &v : values) {
        const QJsonObject o = v.toObject();
        const QString effort = v.isString() ? v.toString() : o.value(QStringLiteral("reasoningEffort")).toString(
            o.value(QStringLiteral("effort")).toString());
        if (known.contains(effort) && !out.contains(effort)) out.append(effort);
    }
    return out;
}
}

ModelCatalogResult parseCodexModelCatalog(const QByteArray &processStdout)
{
    ModelCatalogResult result;
    const QJsonDocument doc = QJsonDocument::fromJson(processStdout);
    if (!doc.isObject() || !doc.object().value(QStringLiteral("models")).isArray())
        return result; // ok stays false: unexpected shape, don't trust it
    for (const QJsonValue &v : doc.object().value(QStringLiteral("models")).toArray()) {
        const QJsonObject o = v.toObject();
        if (o.value(QStringLiteral("visibility")).toString() == QStringLiteral("hide"))
            continue;
        const QString slug = o.value(QStringLiteral("slug")).toString();
        if (!slug.isEmpty()) {
            result.models.append(slug);
            QJsonObject cap{{QStringLiteral("id"), slug}};
            if (o.value(QStringLiteral("supported_reasoning_levels")).isArray())
                cap.insert(QStringLiteral("efforts"), reasoningEfforts(o.value(QStringLiteral("supported_reasoning_levels")).toArray()));
            result.capabilities.append(cap);
        }
    }
    result.ok = true;
    return result;
}

ModelCatalogResult parseClaudeModelCatalog(const QByteArray &body)
{
    ModelCatalogResult result;
    if (body.size() > 2 * 1024 * 1024) return result;
    const QJsonDocument doc = QJsonDocument::fromJson(body);
    if (!doc.isObject() || !doc.object().value(QStringLiteral("data")).isArray())
        return result;
    if (doc.object().value(QStringLiteral("data")).toArray().size() > 2000) return result;
    for (const QJsonValue &v : doc.object().value(QStringLiteral("data")).toArray()) {
        const QString id = v.toObject().value(QStringLiteral("id")).toString();
        if (!id.isEmpty())
            result.models.append(id);
    }
    result.ok = true;
    return result;
}

ModelCatalogResult parseCodexAccountModelCatalog(const QJsonObject &body)
{
    ModelCatalogResult result;
    if (!body.value(QStringLiteral("data")).isArray() || body.value(QStringLiteral("data")).toArray().size() > 1000 ||
        QJsonDocument(body).toJson(QJsonDocument::Compact).size() > 2 * 1024 * 1024 ||
        body.value(QStringLiteral("nextCursor")).toString().size() > 512) return result;
    for (const auto &v : body.value(QStringLiteral("data")).toArray()) {
        const auto o = v.toObject();
        const QString id = o.value(QStringLiteral("model")).toString(o.value(QStringLiteral("id")).toString()).trimmed();
        if (id.isEmpty() || o.value(QStringLiteral("hidden")).toBool() || o.value(QStringLiteral("visibility")).toString() == QStringLiteral("hide")) continue;
        result.models.append(id);
        QJsonObject cap{{QStringLiteral("id"), id},
            {QStringLiteral("display_name"), o.value(QStringLiteral("displayName")).toString(id)}};
        if (o.value(QStringLiteral("supportedReasoningEfforts")).isArray())
            cap.insert(QStringLiteral("efforts"), reasoningEfforts(o.value(QStringLiteral("supportedReasoningEfforts")).toArray()));
        result.capabilities.append(cap);
    }
    result.nextCursor = body.value(QStringLiteral("nextCursor")).toString();
    result.ok = true;
    return result;
}

ModelCatalogResult parseApiModelCatalog(const QByteArray &body, bool ollama)
{
    if (body.size() > 2 * 1024 * 1024) return {};
    if (!ollama) {
        const auto parsed = parseClaudeModelCatalog(body);
        if (!parsed.ok) return parsed;
        const auto doc = QJsonDocument::fromJson(body);
        QJsonArray rows;
        for (const auto &value : doc.object().value(QStringLiteral("data")).toArray()) {
            const auto row = value.toObject();
            const auto id = row.value(QStringLiteral("id")).toString();
            const auto capabilities = row.value(QStringLiteral("capabilities")).toObject();
            if ((capabilities.contains(QStringLiteral("completion_chat")) && !capabilities.value(QStringLiteral("completion_chat")).toBool()) ||
                id.contains(QStringLiteral("embedding")) || id.contains(QStringLiteral("embed")) ||
                id.contains(QStringLiteral("transcrib")) || id.contains(QStringLiteral("realtime")) ||
                id.startsWith(QStringLiteral("tts-")) || id.startsWith(QStringLiteral("whisper")) ||
                id.startsWith(QStringLiteral("dall-e")) || id.startsWith(QStringLiteral("gpt-image")) || id.startsWith(QStringLiteral("sora"))) continue;
            rows.append(value);
        }
        return parseClaudeModelCatalog(QJsonDocument(QJsonObject{{QStringLiteral("data"), rows}}).toJson(QJsonDocument::Compact));
    }
    ModelCatalogResult result;
    const auto doc = QJsonDocument::fromJson(body);
    if (!doc.isObject() || !doc.object().value(QStringLiteral("models")).isArray()) return result;
    for (const auto &v : doc.object().value(QStringLiteral("models")).toArray()) {
        const auto id = v.toObject().value(QStringLiteral("name")).toString().trimmed();
        if (!id.isEmpty() && !result.models.contains(id)) result.models.append(id);
    }
    result.ok = true;
    return result;
}

QJsonArray mergeModelCatalogs(const QJsonArray &baseline, const QJsonArray &live)
{
    QJsonArray result = baseline;
    QSet<QString> seen;
    for (const QJsonValue &v : result)
        seen.insert(v.toString().trimmed().toLower());
    for (const QJsonValue &v : live) {
        const QString s = v.toString().trimmed();
        const QString key = s.toLower();
        if (s.isEmpty() || seen.contains(key))
            continue;
        seen.insert(key);
        result.append(s);
    }
    return result;
}

} // namespace jarvis
