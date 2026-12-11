#include "jarvis/ApiBrain.h"
#include "jarvis/ContextCompiler.h"
#include "jarvis/Redactor.h"

#include <QPointer>
#include <memory>

#include <QEventLoop>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QJsonValue>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QRandomGenerator>
#include <QTimer>
#include <QUrl>

namespace jarvis {

namespace {

QString genThreadId()
{
    auto *rng = QRandomGenerator::system();
    quint64 a = (quint64(rng->generate()) << 32) | rng->generate();
    return QStringLiteral("api_%1").arg(a, 0, 16);
}

// --- MCP JSON-RPC request builders (mirror McpRegistry.cpp) -----------------

QByteArray mcpInitializeRequest(int id)
{
    QJsonObject params;
    params.insert(QStringLiteral("protocolVersion"), QStringLiteral("2025-06-18"));
    params.insert(QStringLiteral("capabilities"), QJsonObject{});
    QJsonObject clientInfo;
    clientInfo.insert(QStringLiteral("name"), QStringLiteral("jarvis-api-brain"));
    clientInfo.insert(QStringLiteral("version"), QStringLiteral("1.0"));
    params.insert(QStringLiteral("clientInfo"), clientInfo);
    QJsonObject req;
    req.insert(QStringLiteral("jsonrpc"), QStringLiteral("2.0"));
    req.insert(QStringLiteral("id"), id);
    req.insert(QStringLiteral("method"), QStringLiteral("initialize"));
    req.insert(QStringLiteral("params"), params);
    return QJsonDocument(req).toJson(QJsonDocument::Compact);
}

QByteArray mcpInitializedNotification()
{
    QJsonObject req;
    req.insert(QStringLiteral("jsonrpc"), QStringLiteral("2.0"));
    req.insert(QStringLiteral("method"), QStringLiteral("notifications/initialized"));
    return QJsonDocument(req).toJson(QJsonDocument::Compact);
}

QByteArray mcpToolsListRequest(int id)
{
    QJsonObject req;
    req.insert(QStringLiteral("jsonrpc"), QStringLiteral("2.0"));
    req.insert(QStringLiteral("id"), id);
    req.insert(QStringLiteral("method"), QStringLiteral("tools/list"));
    req.insert(QStringLiteral("params"), QJsonObject{});
    return QJsonDocument(req).toJson(QJsonDocument::Compact);
}

QByteArray mcpToolsCallRequest(int id, const QString &name, const QJsonObject &args)
{
    QJsonObject params;
    params.insert(QStringLiteral("name"), name);
    params.insert(QStringLiteral("arguments"), args);
    QJsonObject req;
    req.insert(QStringLiteral("jsonrpc"), QStringLiteral("2.0"));
    req.insert(QStringLiteral("id"), id);
    req.insert(QStringLiteral("method"), QStringLiteral("tools/call"));
    req.insert(QStringLiteral("params"), params);
    return QJsonDocument(req).toJson(QJsonDocument::Compact);
}

// Pull a JSON-RPC result object out of a body that may be raw JSON or SSE
// ("data: {json}"). Matches `wantId` (or any result if wantId<0). Mirrors
// McpRegistry's extractRpcResult.
std::optional<QJsonObject> mcpExtractRpcResult(const QByteArray &body, int wantId)
{
    auto tryParse = [&](const QByteArray &chunk) -> std::optional<QJsonObject> {
        QJsonParseError perr{};
        const QJsonDocument d = QJsonDocument::fromJson(chunk, &perr);
        if (perr.error != QJsonParseError::NoError || !d.isObject())
            return std::nullopt;
        const QJsonObject o = d.object();
        if (!o.contains(QStringLiteral("result")) && !o.contains(QStringLiteral("error")))
            return std::nullopt;
        if (wantId >= 0 && o.value(QStringLiteral("id")).toInt(-9999) != wantId)
            return std::nullopt;
        return o;
    };
    if (auto r = tryParse(body.trimmed()))
        return r;
    for (const QByteArray &raw : body.split('\n')) {
        QByteArray line = raw.trimmed();
        if (!line.startsWith("data:"))
            continue;
        if (auto r = tryParse(line.mid(5).trimmed()))
            return r;
    }
    return std::nullopt;
}

// Per-tool MCP call budget. Generous: a blocking computer-use tool (agent_wait)
// can take a while, and codex gives these a 7200s timeout (see McpRegistry).
constexpr int kMcpTimeoutMs = 7200 * 1000;
// Max tool-loop iterations per turn before we stop and tell the user.
constexpr int kMaxToolIterations = 12;
// Tool-image messages that keep their pixels (older screenshots are stale and
// expensive: each is ~1-2k tokens, resent on every request).
constexpr int kKeepToolImageMessages = 2;
// Token weight of one image part for estimateHistoryTokens (its base64 bytes
// would wildly overstate it and trigger compression on every screenshot).
constexpr qint64 kImagePartBytes = 1600 * 4;

} // namespace

ApiBrain::ApiBrain(Options opts, QObject *parent)
    : Brain(parent), m_opts(std::move(opts))
{
    m_nam = new QNetworkAccessManager(this);
    m_provider = resolveProvider(m_opts);
    m_toolsEnabled = !m_opts.mcpEndpoint.isEmpty();
    m_toolImages = m_toolsEnabled && m_opts.toolImages &&
                   m_provider != QStringLiteral("mistral");
}

ApiBrain::~ApiBrain()
{
    if (m_reply) {
        m_reply->disconnect(this);
        m_reply->abort();
        m_reply->deleteLater();
    }
    if (m_backoffTimer) {
        m_backoffTimer->stop();
        m_backoffTimer->deleteLater();
    }
}

bool ApiBrain::isBusy() const
{
    return m_busy;
}

QString ApiBrain::resolveProvider(const Options &opts)
{
    if (!opts.provider.isEmpty())
        return opts.provider;
    const QString m = opts.model.toLower();
    if (m.startsWith(QStringLiteral("claude")) || m.contains(QStringLiteral("anthropic")))
        return QStringLiteral("anthropic");
    // Mistral chat models (mistral-large-latest, mistral-small-*, ministral-*,
    // open-mistral-*, magistral-*, codestral-*, pixtral-*) speak the
    // OpenAI-compatible dialect at api.mistral.ai.
    if (m.startsWith(QStringLiteral("mistral")) ||
        m.startsWith(QStringLiteral("ministral")) ||
        m.startsWith(QStringLiteral("magistral")) ||
        m.startsWith(QStringLiteral("open-mistral")) ||
        m.startsWith(QStringLiteral("open-mixtral")) ||
        m.startsWith(QStringLiteral("codestral")) ||
        m.startsWith(QStringLiteral("pixtral")))
        return QStringLiteral("mistral");
    // New provider families (jarvis#76 item 11) — all expose an OpenAI-
    // compatible /chat/completions, so only the base URL + key differ. These
    // MUST come before the ollama colon heuristic (gemini ids are colon-free
    // but keyless setups would otherwise misroute grok/deepseek ids too).
    if (m.startsWith(QStringLiteral("gemini")))
        return QStringLiteral("gemini");
    if (m.startsWith(QStringLiteral("grok")))
        return QStringLiteral("xai");
    if (m.startsWith(QStringLiteral("deepseek")))
        return QStringLiteral("deepseek");
    // Ollama tags look like "qwen2.5:3b", "llama3.2:latest" — a colon with a
    // non-numeric right side and no provider key is the ollama heuristic.
    if (m.contains(QLatin1Char(':')) && opts.apiKey.isEmpty())
        return QStringLiteral("ollama");
    return QStringLiteral("openai");
}

QString ApiBrain::defaultBaseUrl(const QString &provider)
{
    if (provider == QStringLiteral("anthropic"))
        return QStringLiteral("https://api.anthropic.com/v1");
    if (provider == QStringLiteral("ollama"))
        return QStringLiteral("http://127.0.0.1:11434/v1");
    // Mistral is OpenAI-compatible (/v1/chat/completions, SSE deltas).
    if (provider == QStringLiteral("mistral"))
        return QStringLiteral("https://api.mistral.ai/v1");
    // OpenAI-compatible endpoints for the jarvis#76 item 11 providers.
    if (provider == QStringLiteral("gemini"))
        return QStringLiteral("https://generativelanguage.googleapis.com/v1beta/openai");
    if (provider == QStringLiteral("xai"))
        return QStringLiteral("https://api.x.ai/v1");
    if (provider == QStringLiteral("deepseek"))
        return QStringLiteral("https://api.deepseek.com/v1");
    return QStringLiteral("https://api.openai.com/v1");
}

QString ApiBrain::activeApiKey() const
{
    if (m_opts.apiKeyPool.isEmpty())
        return m_opts.apiKey;
    return m_opts.apiKeyPool.at(m_keyIndex % m_opts.apiKeyPool.size());
}

// --- pure tool-loop helpers (unit-tested) -----------------------------------

QJsonArray ApiBrain::mcpToolsToOpenAiTools(const QJsonArray &mcpTools)
{
    QJsonArray out;
    for (const QJsonValue &tv : mcpTools) {
        const QJsonObject t = tv.toObject();
        const QString name = t.value(QStringLiteral("name")).toString();
        if (name.isEmpty())
            continue;
        QJsonObject fn;
        fn.insert(QStringLiteral("name"), name);
        const QString desc = t.value(QStringLiteral("description")).toString();
        if (!desc.isEmpty())
            fn.insert(QStringLiteral("description"), desc);
        // OpenAI `parameters` IS the MCP `inputSchema` (both JSON Schema objects).
        const QJsonValue schema = t.value(QStringLiteral("inputSchema"));
        if (schema.isObject()) {
            fn.insert(QStringLiteral("parameters"), schema.toObject());
        } else {
            QJsonObject empty;
            empty.insert(QStringLiteral("type"), QStringLiteral("object"));
            empty.insert(QStringLiteral("properties"), QJsonObject{});
            fn.insert(QStringLiteral("parameters"), empty);
        }
        QJsonObject tool;
        tool.insert(QStringLiteral("type"), QStringLiteral("function"));
        tool.insert(QStringLiteral("function"), fn);
        out.append(tool);
    }
    return out;
}

void ApiBrain::accumulateToolCallDeltas(QMap<int, StreamedToolCall> &acc,
                                        const QJsonArray &deltaToolCalls)
{
    for (const QJsonValue &dv : deltaToolCalls) {
        const QJsonObject d = dv.toObject();
        // OpenAI + Mistral stream tool_calls with a stable per-call `index`.
        const int index = d.value(QStringLiteral("index")).toInt(0);
        StreamedToolCall &slot = acc[index];
        const QString id = d.value(QStringLiteral("id")).toString();
        if (!id.isEmpty())
            slot.id = id;
        const QString type = d.value(QStringLiteral("type")).toString();
        if (!type.isEmpty())
            slot.type = type;
        const QJsonObject fn = d.value(QStringLiteral("function")).toObject();
        const QString name = fn.value(QStringLiteral("name")).toString();
        if (!name.isEmpty())
            slot.name = name;
        if (fn.contains(QStringLiteral("arguments")))
            slot.arguments += fn.value(QStringLiteral("arguments")).toString();
    }
}

QJsonArray ApiBrain::finalizeToolCalls(const QMap<int, StreamedToolCall> &acc)
{
    QJsonArray out;
    // QMap iterates in ascending key (index) order — preserve the model's order.
    for (auto it = acc.constBegin(); it != acc.constEnd(); ++it) {
        const StreamedToolCall &tc = it.value();
        if (tc.id.isEmpty() && tc.name.isEmpty())
            continue;
        QJsonObject fn;
        fn.insert(QStringLiteral("name"), tc.name);
        fn.insert(QStringLiteral("arguments"),
                  tc.arguments.isEmpty() ? QStringLiteral("{}") : tc.arguments);
        QJsonObject o;
        o.insert(QStringLiteral("id"), tc.id);
        o.insert(QStringLiteral("type"),
                 tc.type.isEmpty() ? QStringLiteral("function") : tc.type);
        o.insert(QStringLiteral("function"), fn);
        out.append(o);
    }
    return out;
}

QString ApiBrain::finishReasonFromChunk(const QJsonObject &chunk)
{
    const QJsonArray choices = chunk.value(QStringLiteral("choices")).toArray();
    for (const QJsonValue &cv : choices) {
        const QString fr = cv.toObject().value(QStringLiteral("finish_reason")).toString();
        if (!fr.isEmpty())
            return fr;
    }
    return QString();
}

qint64 ApiBrain::backoffDelayMs(int attempt, int baseMs, int maxMs)
{
    if (baseMs < 1)
        baseMs = 1;
    if (maxMs < baseMs)
        maxMs = baseMs;
    const int safeAttempt = qMax(0, attempt);
    // base * 2^attempt, capped BEFORE jitter (loop instead of pow() to dodge
    // overflow on a runaway attempt count — a few iterations past the cap and
    // it stops mattering since we clamp each step).
    double exp = double(baseMs);
    for (int i = 0; i < safeAttempt && exp < double(maxMs); ++i)
        exp *= 2.0;
    exp = qMin(exp, double(maxMs));
    // Full jitter in [0.5, 1.0] so several rotating/backing-off agents don't
    // all retry in lockstep.
    const double jitter = 0.5 + QRandomGenerator::global()->generateDouble() * 0.5;
    return qint64(exp * jitter);
}

QJsonValue ApiBrain::userContent(const QString &text, const QStringList &images) const
{
    // Keep readable image files only; the daemon already decoded the phone's
    // {mime,b64} attachments to on-disk paths.
    QStringList valid;
    for (const QString &p : images)
        if (!p.isEmpty() && QFile::exists(p))
            valid << p;
    if (valid.isEmpty())
        return QJsonValue(text);   // plain string (unchanged behavior)

    const bool anthropic = (m_provider == QStringLiteral("anthropic"));
    QJsonArray content;
    QJsonObject t;
    t.insert(QStringLiteral("type"), QStringLiteral("text"));
    t.insert(QStringLiteral("text"), text);
    content.append(t);
    for (const QString &path : std::as_const(valid)) {
        QFile f(path);
        if (!f.open(QIODevice::ReadOnly))
            continue;
        const QString b64 = QString::fromLatin1(f.readAll().toBase64());
        f.close();
        const QString ext = QFileInfo(path).suffix().toLower();
        const QString mime = (ext == QStringLiteral("jpg") || ext == QStringLiteral("jpeg"))
                                 ? QStringLiteral("image/jpeg")
                             : (ext == QStringLiteral("webp")) ? QStringLiteral("image/webp")
                             : (ext == QStringLiteral("gif"))  ? QStringLiteral("image/gif")
                                                               : QStringLiteral("image/png");
        if (anthropic) {
            QJsonObject src;
            src.insert(QStringLiteral("type"), QStringLiteral("base64"));
            src.insert(QStringLiteral("media_type"), mime);
            src.insert(QStringLiteral("data"), b64);
            QJsonObject img;
            img.insert(QStringLiteral("type"), QStringLiteral("image"));
            img.insert(QStringLiteral("source"), src);
            content.append(img);
        } else {
            QJsonObject url;
            url.insert(QStringLiteral("url"),
                       QStringLiteral("data:") + mime + QStringLiteral(";base64,") + b64);
            QJsonObject img;
            img.insert(QStringLiteral("type"), QStringLiteral("image_url"));
            img.insert(QStringLiteral("image_url"), url);
            content.append(img);
        }
    }
    return content;
}

void ApiBrain::send(const QString &text, const QStringList &images)
{
    if (m_busy) {
        emitEvent(NormalizedBrainEvent::error(
            QStringLiteral("brain is busy; cancel the current turn first")));
        return;
    }
    m_toolsFetched = false;
    m_toolsCatalog = {};
    m_busy = true;
    m_emittedFinal = false;
    m_anySent = false;
    m_cancelled = false;
    m_buf.clear();
    m_pendingText.clear();
    m_streamCompleted = false;
    m_streamTerminalSuccess = false;
    m_lastUsage = QJsonObject();
    // Reset per-turn tool-loop state (the tools/list catalog + MCP session are
    // cached across turns; the streamed-call accumulator + counters are not).
    m_toolAccum.clear();
    m_finishReason.clear();
    m_toolIterations = 0;
    // A fresh turn gets the full credential pool again (the cursor itself is
    // sticky — a key that just 429'd stays skipped until the pool wraps).
    m_keyRotations = 0;
    m_backoffRetries = 0;
    if (m_backoffTimer)
        m_backoffTimer->stop();

    // Synthetic thread id on the first turn so the UI/history has a thread.
    if (m_history.isEmpty())
        emitEvent(NormalizedBrainEvent::threadStarted(genThreadId()));
    emitEvent(NormalizedBrainEvent::turnStarted());

    // Append the user turn to the running history. With images, `content` becomes
    // a vision array (text + base64 image parts) in the provider's format so the
    // model actually SEES the photo the phone/desktop attached.
    QJsonObject userMsg;
    userMsg.insert(QStringLiteral("role"), QStringLiteral("user"));
    userMsg.insert(QStringLiteral("content"), userContent(text, images));
    m_history.append(userMsg);

    // Context compression (jarvis#76 item 6): keep the prompt under budget
    // before it ever reaches the wire.
    compressIfNeeded();

    startRequest();
}

void ApiBrain::invalidateGatewayTools()
{
    if (m_opts.coreNativeGateway) {
        m_toolsFetched = false;
        m_toolsCatalog = {};
    }
}

// --- context compression (jarvis#76 item 6) ---------------------------------

int ApiBrain::estimateHistoryTokens(const QJsonArray &history)
{
    qint64 bytes = 0;
    for (const QJsonValue &v : history) {
        QJsonObject m = v.toObject();
        const QJsonValue content = m.value(QStringLiteral("content"));
        if (content.isArray()) {
            // Count image parts at a flat per-image weight, not their base64 size.
            QJsonArray parts;
            for (const QJsonValue &pv : content.toArray()) {
                const QString type = pv.toObject().value(QStringLiteral("type")).toString();
                if (type == QStringLiteral("image_url") || type == QStringLiteral("image"))
                    bytes += kImagePartBytes;
                else
                    parts.append(pv);
            }
            m.insert(QStringLiteral("content"), parts);
        }
        bytes += QJsonDocument(m).toJson(QJsonDocument::Compact).size();
    }
    return int(bytes / 4);
}

// --- tool-result images ------------------------------------------------------

const QString ApiBrain::kToolImageMarker = QStringLiteral("[tool image output");

QJsonArray ApiBrain::mcpImageParts(const QJsonArray &mcpContent)
{
    QJsonArray out;
    for (const QJsonValue &cv : mcpContent) {
        const QJsonObject c = cv.toObject();
        if (c.value(QStringLiteral("type")).toString() != QStringLiteral("image"))
            continue;
        const QString data = c.value(QStringLiteral("data")).toString();
        if (data.isEmpty())
            continue;
        QJsonObject img;
        img.insert(QStringLiteral("data"), data);
        img.insert(QStringLiteral("mimeType"),
                   c.value(QStringLiteral("mimeType")).toString(QStringLiteral("image/png")));
        out.append(img);
    }
    return out;
}

QJsonObject ApiBrain::toolImagesMessage(const QStringList &toolNames, const QJsonArray &images,
                                       bool anthropic)
{
    QJsonArray content;
    QJsonObject t;
    t.insert(QStringLiteral("type"), QStringLiteral("text"));
    t.insert(QStringLiteral("text"),
             kToolImageMarker + QStringLiteral(" from %1 — images for your own inspection and coordinate measurements. "
                                               "Receiving these images does not attach them in the user's chat.]")
                                    .arg(toolNames.join(QStringLiteral(", "))));
    content.append(t);
    for (const QJsonValue &iv : images) {
        const QJsonObject img = iv.toObject();
        if (anthropic) {
            content.append(QJsonObject{
                {QStringLiteral("type"), QStringLiteral("image")},
                {QStringLiteral("source"), QJsonObject{
                    {QStringLiteral("type"), QStringLiteral("base64")},
                    {QStringLiteral("media_type"), img.value(QStringLiteral("mimeType"))},
                    {QStringLiteral("data"), img.value(QStringLiteral("data"))}}}});
            continue;
        }
        QJsonObject url;
        url.insert(QStringLiteral("url"),
                   QStringLiteral("data:") + img.value(QStringLiteral("mimeType")).toString() +
                       QStringLiteral(";base64,") + img.value(QStringLiteral("data")).toString());
        QJsonObject part;
        part.insert(QStringLiteral("type"), QStringLiteral("image_url"));
        part.insert(QStringLiteral("image_url"), url);
        content.append(part);
    }
    QJsonObject msg;
    msg.insert(QStringLiteral("role"), QStringLiteral("user"));
    msg.insert(QStringLiteral("content"), content);
    return msg;
}

namespace {
bool isToolImageMessage(const QJsonObject &m)
{
    if (m.value(QStringLiteral("role")).toString() != QStringLiteral("user"))
        return false;
    const QJsonValue c = m.value(QStringLiteral("content"));
    QString first;
    if (c.isArray())
        first = c.toArray().first().toObject().value(QStringLiteral("text")).toString();
    else
        first = c.toString();
    return first.startsWith(ApiBrain::kToolImageMarker);
}
} // namespace

bool ApiBrain::historyHasToolImages(const QJsonArray &history)
{
    for (const QJsonValue &v : history) {
        const QJsonObject m = v.toObject();
        if (isToolImageMessage(m) && m.value(QStringLiteral("content")).isArray())
            return true;
    }
    return false;
}

int ApiBrain::pruneToolImages(QJsonArray &history, int keepLatest, bool removeAll)
{
    int changed = 0;
    int seen = 0;
    for (int i = history.size() - 1; i >= 0; --i) {
        const QJsonObject m = history.at(i).toObject();
        if (!isToolImageMessage(m))
            continue;
        if (removeAll) {
            history.removeAt(i);
            ++changed;
            continue;
        }
        if (!m.value(QStringLiteral("content")).isArray())
            continue; // already collapsed
        if (++seen <= keepLatest)
            continue;
        QJsonObject collapsed = m;
        const QString note = m.value(QStringLiteral("content")).toArray().first().toObject()
                                 .value(QStringLiteral("text")).toString();
        collapsed.insert(QStringLiteral("content"),
                         note + QStringLiteral(" (older screenshot omitted)"));
        history.replace(i, collapsed);
        ++changed;
    }
    return changed;
}

QString ApiBrain::systemText() const
{
    QStringList blocks{m_botInstructions, m_opts.systemPrompt, m_opts.immutableRules};
    blocks.removeAll(QString());
    return blocks.join(QStringLiteral("\n\n"));
}

QJsonArray ApiBrain::historyFromTranscript(const QJsonArray &transcript)
{
    QJsonArray out;
    for (const QJsonValue &v : transcript) {
        const QJsonObject t = v.toObject();
        const QString role = t.value(QStringLiteral("role")).toString();
        const QString text = t.value(QStringLiteral("text")).toString();
        if ((role != QStringLiteral("user") && role != QStringLiteral("assistant")) || text.trimmed().isEmpty())
            continue;
        if (out.isEmpty() && role == QStringLiteral("assistant"))
            continue; // a conversation starts with the user
        if (!out.isEmpty() && out.last().toObject().value(QStringLiteral("role")).toString() == role) {
            QJsonObject last = out.last().toObject();
            last.insert(QStringLiteral("content"), last.value(QStringLiteral("content")).toString() + QStringLiteral("\n\n") + text);
            out.replace(out.size() - 1, last);
            continue;
        }
        out.append(QJsonObject{{QStringLiteral("role"), role}, {QStringLiteral("content"), text}});
    }
    if (!out.isEmpty() && out.last().toObject().value(QStringLiteral("role")).toString() == QStringLiteral("user"))
        out.removeLast();
    return out;
}

void ApiBrain::seedHistory(const QJsonArray &transcript)
{
    if (m_busy)
        return;
    m_history = historyFromTranscript(transcript);
}

int ApiBrain::compressHistory(QJsonArray &history, int keepTail, const QString &digest)
{
    if (keepTail < 1)
        keepTail = 1;
    if (history.size() <= keepTail + 1)
        return 0; // nothing meaningful to collapse

    int cut = history.size() - keepTail;
    // Never start the kept tail on a {role:"tool"} row — an orphaned tool
    // result without its preceding assistant tool_calls message is a hard API
    // error on every OpenAI-compatible backend.
    while (cut < history.size() &&
           history.at(cut).toObject().value(QStringLiteral("role")).toString()
               == QStringLiteral("tool"))
        ++cut;
    // The digest itself is a user turn: if the kept tail ALSO starts with a
    // user message, anthropic's strict role alternation rejects the request
    // (400) — slide past it so the tail opens on the assistant reply.
    if (cut < history.size() &&
        history.at(cut).toObject().value(QStringLiteral("role")).toString()
            == QStringLiteral("user"))
        ++cut;
    while (cut < history.size() &&
           history.at(cut).toObject().value(QStringLiteral("role")).toString()
               == QStringLiteral("tool"))
        ++cut;
    if (cut <= 1 || cut > history.size())
        return 0;

    QString summary = digest.trimmed();
    if (summary.isEmpty()) {
        // E16.15 compaction contract: decisions, constraints, unfinished work
        // and evidence references survive verbatim; the rest becomes a gist.
        QJsonArray dropped;
        for (int i = 0; i < cut; ++i)
            dropped.append(history.at(i));
        summary = Compactor::compact(dropped, 6000).digest;
    }
    if (summary.isEmpty()) {
        // Built-in heuristic digest: one clipped line per dropped entry. A
        // PreCompact hook can replace this with a real LLM summary.
        QStringList lines;
        for (int i = 0; i < cut; ++i) {
            const QJsonObject m = history.at(i).toObject();
            const QString role = m.value(QStringLiteral("role")).toString();
            QString text;
            const QJsonValue content = m.value(QStringLiteral("content"));
            if (content.isString())
                text = content.toString();
            else if (m.contains(QStringLiteral("tool_calls")))
                text = QStringLiteral("[requested tool calls]");
            else if (content.isArray())
                text = QStringLiteral("[attached image(s)]");
            text = text.simplified();
            if (text.size() > 200)
                text = text.left(200) + QStringLiteral("…");
            if (!text.isEmpty())
                lines << role + QStringLiteral(": ") + text;
        }
        summary = lines.join(QLatin1Char('\n'));
        if (summary.size() > 4000)
            summary = summary.left(4000) + QStringLiteral("…");
    }

    QJsonArray kept;
    QJsonObject digestMsg;
    digestMsg.insert(QStringLiteral("role"), QStringLiteral("user"));
    digestMsg.insert(QStringLiteral("content"),
                     QStringLiteral("[CONTEXT DIGEST — %1 earlier message(s) were "
                                    "compressed to stay within the context budget. "
                                    "Summary of what happened (history_expand "
                                    "returns the exact original turns):]\n%2")
                         .arg(cut).arg(summary));
    kept.append(digestMsg);
    for (int i = cut; i < history.size(); ++i)
        kept.append(history.at(i));
    const int dropped = cut;
    history = kept;
    return dropped;
}

void ApiBrain::compressIfNeeded()
{
    if (m_opts.contextMaxTokens <= 0)
        return;
    // Cheap guard before the O(history) re-serialization: a short history
    // can't exceed any sane budget, and compressHistory would no-op anyway.
    if (m_history.size() <= 9)
        return;
    const int estimated = estimateHistoryTokens(m_history);
    if (estimated <= m_opts.contextMaxTokens)
        return;

    // PreCompact hook (previously registered but never fired): a configured
    // hook script may inject a proper summary via its injectedContext output.
    QString hookDigest;
    if (m_opts.hooks) {
        QJsonObject hin;
        hin.insert(QStringLiteral("session_id"), m_opts.sessionId);
        hin.insert(QStringLiteral("history_length"), m_history.size());
        hin.insert(QStringLiteral("estimated_tokens"), estimated);
        hin.insert(QStringLiteral("budget_tokens"), m_opts.contextMaxTokens);
        const HookOutcome ho = m_opts.hooks->run(QStringLiteral("PreCompact"), hin);
        hookDigest = ho.injectedContext;
    }

    // One compaction pass (the contract's digest) used for both the history and
    // the record — the Compactor is not cheap on big tool outputs.
    CompactionResult cr;
    if (hookDigest.isEmpty()) {
        QJsonArray gone;
        for (int i = 0; i + 8 < m_history.size(); ++i)
            gone.append(m_history.at(i));
        cr = Compactor::compact(gone, 6000);
    }
    const int dropped = compressHistory(m_history, 8, hookDigest.isEmpty() ? cr.digest : hookDigest);
    if (dropped > 0) {
        qInfo("ApiBrain: compressed %d old message(s) (~%d tokens > %d budget)",
              dropped, estimated, m_opts.contextMaxTokens);
        if (m_opts.onCompacted)
            m_opts.onCompacted(QJsonObject{{QStringLiteral("before_tokens"), estimated},
                                           {QStringLiteral("after_tokens"), estimateHistoryTokens(m_history)},
                                           {QStringLiteral("dropped"), dropped},
                                           {QStringLiteral("kept"), cr.keptJson()},
                                           {QStringLiteral("summary"), hookDigest.isEmpty() ? cr.digest : hookDigest}});
    }
}

void ApiBrain::startRequest()
{
    if (m_provider == QStringLiteral("anthropic"))
        startAnthropic();
    else
        startOpenAi();
}

void ApiBrain::startOpenAi()
{
    const QString base = m_opts.baseUrl.isEmpty() ? defaultBaseUrl(m_provider)
                                                   : m_opts.baseUrl;
    QNetworkRequest rq(QUrl(base + QStringLiteral("/chat/completions")));
    rq.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    const QString key = activeApiKey();
    if (!key.isEmpty())
        rq.setRawHeader("Authorization", QByteArray("Bearer ") + key.toUtf8());

    QJsonArray messages;
    if (!systemText().isEmpty()) {
        QJsonObject sys;
        sys.insert(QStringLiteral("role"), QStringLiteral("system"));
        sys.insert(QStringLiteral("content"), systemText());
        messages.append(sys);
    }
    for (const QJsonValue &m : m_history)
        messages.append(m);

    QJsonObject body;
    body.insert(QStringLiteral("model"), m_opts.model);
    if (m_provider == QStringLiteral("openai") && !m_opts.effort.isEmpty())
        body.insert(QStringLiteral("reasoning_effort"), m_opts.effort);
    body.insert(QStringLiteral("messages"), messages);
    body.insert(QStringLiteral("stream"), true);
    // Advertise the computer-use tool catalog so the model can call it. Fetched +
    // converted once (cached on the brain); only when the tool loop is enabled
    // (mcpEndpoint set, OpenAI-compatible provider). An empty/failed catalog just
    // omits `tools`, degrading to pure chat.
    if (m_toolsEnabled) {
        const QJsonArray tools = fetchMcpTools();
        if (!tools.isEmpty())
            body.insert(QStringLiteral("tools"), tools);
    }
    // Ask for usage in the final SSE chunk (OpenAI streaming option). Mistral
    // (and other strict OpenAI-compatible backends) reject unknown fields, so
    // only attach it for the canonical openai provider.
    if (m_provider == QStringLiteral("openai")) {
        QJsonObject streamOpts;
        streamOpts.insert(QStringLiteral("include_usage"), true);
        body.insert(QStringLiteral("stream_options"), streamOpts);
    }

    m_reply = m_nam->post(rq, QJsonDocument(body).toJson(QJsonDocument::Compact));
    connect(m_reply, &QNetworkReply::readyRead, this, &ApiBrain::onReadyRead);
    connect(m_reply, &QNetworkReply::finished, this, &ApiBrain::onFinished);
}

QJsonArray ApiBrain::anthropicMessages() const
{
    QJsonArray messages;
    for (qsizetype i = 0; i < m_history.size(); ++i) {
        QJsonObject message = m_history.at(i).toObject();
        if (!message.contains(QStringLiteral("anthropic_blocks"))) {
            messages.append(message);
            continue;
        }
        const QJsonArray blocks = message.take(QStringLiteral("anthropic_blocks")).toArray();
        const QJsonArray calls = message.take(QStringLiteral("tool_calls")).toArray();
        message.insert(QStringLiteral("content"), blocks);
        messages.append(message);

        QMap<QString, QJsonObject> results;
        while (i + 1 < m_history.size()) {
            const QJsonObject result = m_history.at(i + 1).toObject();
            if (result.value(QStringLiteral("role")) != QStringLiteral("tool"))
                break;
            results.insert(result.value(QStringLiteral("tool_call_id")).toString(), result);
            ++i;
        }
        QJsonArray content;
        for (const QJsonValue &call : calls) {
            const QString id = call.toObject().value(QStringLiteral("id")).toString();
            const auto result = results.constFind(id);
            const bool missing = result == results.constEnd();
            content.append(QJsonObject{
                {QStringLiteral("type"), QStringLiteral("tool_result")},
                {QStringLiteral("tool_use_id"), id},
                {QStringLiteral("content"), missing ? QStringLiteral("Tool call was cancelled.")
                                                      : result->value(QStringLiteral("content")).toString()},
                {QStringLiteral("is_error"), missing || result->value(QStringLiteral("is_error")).toBool()}});
        }
        if (i + 1 < m_history.size() && isToolImageMessage(m_history.at(i + 1).toObject())) {
            const QJsonValue imageContent = m_history.at(++i).toObject().value(QStringLiteral("content"));
            if (imageContent.isArray()) {
                for (const QJsonValue &part : imageContent.toArray())
                    content.append(part);
            } else {
                content.append(QJsonObject{{QStringLiteral("type"), QStringLiteral("text")},
                                           {QStringLiteral("text"), imageContent}});
            }
        }
        messages.append(QJsonObject{{QStringLiteral("role"), QStringLiteral("user")},
                                   {QStringLiteral("content"), content}});
    }
    return messages;
}

void ApiBrain::startAnthropic()
{
    m_anthropicBlocks.clear();
    m_anthropicMessageStopped = false;
    const QString base = m_opts.baseUrl.isEmpty() ? defaultBaseUrl(m_provider)
                                                   : m_opts.baseUrl;
    QNetworkRequest rq(QUrl(base + QStringLiteral("/messages")));
    rq.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    rq.setRawHeader("x-api-key", activeApiKey().toUtf8());
    rq.setRawHeader("anthropic-version", "2023-06-01");

    QJsonObject body;
    body.insert(QStringLiteral("model"), m_opts.model);
    // Give the model headroom for thinking + the actual answer inside one
    // max_tokens ceiling (not mutating m_opts.maxTokens itself — other code,
    // e.g. context-budget estimation, reads that field for a different purpose).
    static const int kThinkingHeadroomTokens = 32000;
    const int effectiveMaxTokens = qMax(m_opts.maxTokens, kThinkingHeadroomTokens);
    body.insert(QStringLiteral("max_tokens"), effectiveMaxTokens);
    // Extended thinking, adaptive mode. The modern request surface (Fable 5,
    // Opus 4.6-4.8, Sonnet 5, Sonnet 4.6) accepts ONLY {type:"adaptive"} —
    // the older {type:"enabled", budget_tokens:N} shape is REJECTED WITH A 400
    // on Sonnet 5 / Opus 4.7 / Opus 4.8 / Fable 5. These same models also
    // default thinking.display to "omitted" (the thinking block streams with
    // empty text) unless display:"summarized" is requested explicitly.
    // Skipped for Haiku: adaptive-thinking support isn't documented there and
    // a sibling parameter (effort) is documented to error on Haiku 4.5.
    if (!m_opts.model.contains(QStringLiteral("haiku"), Qt::CaseInsensitive)) {
        QJsonObject thinking;
        thinking.insert(QStringLiteral("type"), QStringLiteral("adaptive"));
        thinking.insert(QStringLiteral("display"), QStringLiteral("summarized"));
        body.insert(QStringLiteral("thinking"), thinking);
    }
    body.insert(QStringLiteral("messages"), anthropicMessages());
    body.insert(QStringLiteral("stream"), true);
    if (!systemText().isEmpty())
        body.insert(QStringLiteral("system"), systemText());
    if (m_toolsEnabled) {
        QJsonArray tools;
        for (const QJsonValue &tool : fetchMcpTools()) {
            QJsonObject definition = tool.toObject().value(QStringLiteral("function")).toObject();
            definition.insert(QStringLiteral("input_schema"), definition.take(QStringLiteral("parameters")));
            tools.append(definition);
        }
        if (!tools.isEmpty())
            body.insert(QStringLiteral("tools"), tools);
    }
    if (m_cancelled)
        return;

    m_reply = m_nam->post(rq, QJsonDocument(body).toJson(QJsonDocument::Compact));
    connect(m_reply, &QNetworkReply::readyRead, this, &ApiBrain::onReadyRead);
    connect(m_reply, &QNetworkReply::finished, this, &ApiBrain::onFinished);
}

void ApiBrain::onReadyRead()
{
    if (!m_reply)
        return;
    m_buf += m_reply->readAll();
    drainSse();
}

void ApiBrain::drainSse()
{
    int nl;
    while ((nl = m_buf.indexOf('\n')) >= 0) {
        QByteArray line = m_buf.left(nl);
        m_buf.remove(0, nl + 1);
        line = line.trimmed();
        if (line.isEmpty())
            continue;
        if (!line.startsWith("data:"))
            continue; // skip SSE "event:" lines etc.
        QByteArray data = line.mid(5).trimmed();
        if (m_opts.requireStreamCompletion && m_streamCompleted) {
            emitEvent(NormalizedBrainEvent::error(QStringLiteral("api sent data after stream completion")));
            return;
        }
        if (data == "[DONE]") {
            m_streamCompleted = true;
            continue;
        }
        handleSseData(data);
    }
}

void ApiBrain::handleSseData(const QByteArray &data)
{
    QJsonParseError err{};
    const QJsonDocument doc = QJsonDocument::fromJson(data, &err);
    if (err.error != QJsonParseError::NoError || !doc.isObject()) {
        if (m_opts.requireStreamCompletion)
            emitEvent(NormalizedBrainEvent::error(QStringLiteral("api returned an invalid stream event")));
        return;
    }
    const QJsonObject obj = doc.object();

    if (m_provider == QStringLiteral("anthropic")) {
        handleAnthropicEvent(obj);
        return;
    }

    // OpenAI-compatible (and Ollama /v1) streaming.
    if (obj.contains(QStringLiteral("error"))) {
        // Keep the old streaming order: partial text renders BEFORE the error.
        flushPendingText();
        const QJsonObject e = obj.value(QStringLiteral("error")).toObject();
        emitEvent(NormalizedBrainEvent::error(
            e.value(QStringLiteral("message")).toString(QStringLiteral("api error"))));
        return;
    }
    const QJsonArray choices = obj.value(QStringLiteral("choices")).toArray();
    for (const QJsonValue &cv : choices) {
        const QJsonObject choice = cv.toObject();
        if (m_opts.requireStreamCompletion) {
            const QString finish = choice.value(QStringLiteral("finish_reason")).toString();
            if (finish == QStringLiteral("stop")) m_streamTerminalSuccess = true;
            else if (!finish.isEmpty() && finish != QStringLiteral("tool_calls") && finish != QStringLiteral("function_call")) {
                emitEvent(NormalizedBrainEvent::error(QStringLiteral("api reply ended without a complete answer")));
                return;
            }
        }
        const QJsonObject delta = choice.value(QStringLiteral("delta")).toObject();
        const QString content = delta.value(QStringLiteral("content")).toString();
        if (!content.isEmpty()) {
            if (m_opts.maxResponseChars > 0 && content.size() > m_opts.maxResponseChars - m_pendingText.size()) {
                emitEvent(NormalizedBrainEvent::error(QStringLiteral("api reply exceeded its response limit")));
                return;
            }
            m_anySent = true;
            // Buffer, don't emit (see the anthropic text_delta note above).
            m_pendingText += content;
            if (m_opts.streamTextDeltas)
                emitEvent(NormalizedBrainEvent(NormalizedBrainEvent::Kind::MessageDelta,
                    {{QStringLiteral("text"), content}}));
        }
        // reasoning_content (some OpenAI-compatible reasoning models / Ollama).
        const QString reasoning = delta.value(QStringLiteral("reasoning_content")).toString();
        if (!reasoning.isEmpty())
            emitEvent(NormalizedBrainEvent::thinking(reasoning));
        // Streamed function calls: accumulate `delta.tool_calls` fragments per
        // index (the agentic loop runs in onFinished when finish_reason fires).
        const QJsonValue unexpectedCalls = delta.value(QStringLiteral("tool_calls"));
        if (!m_toolsEnabled && m_opts.failOnUnexpectedTools &&
            ((!unexpectedCalls.isUndefined() && !unexpectedCalls.isNull() &&
              (!unexpectedCalls.isArray() || !unexpectedCalls.toArray().isEmpty())) ||
             delta.value(QStringLiteral("function_call")).isObject() ||
             choice.value(QStringLiteral("finish_reason")) == QStringLiteral("tool_calls") ||
             choice.value(QStringLiteral("finish_reason")) == QStringLiteral("function_call"))) {
            emitEvent(NormalizedBrainEvent::toolCall(QStringLiteral("unexpected"), QStringLiteral("unexpected_tool"), {}));
            return;
        }
        if (m_toolsEnabled) {
            const QJsonArray tcs = delta.value(QStringLiteral("tool_calls")).toArray();
            if (!tcs.isEmpty())
                accumulateToolCallDeltas(m_toolAccum, tcs);
        }
    }
    if (m_toolsEnabled) {
        const QString fr = finishReasonFromChunk(obj);
        if (!fr.isEmpty())
            m_finishReason = fr;
    }
    const QJsonObject usage = obj.value(QStringLiteral("usage")).toObject();
    if (!usage.isEmpty())
        m_lastUsage = usage;
}

void ApiBrain::handleAnthropicEvent(const QJsonObject &event)
{
    const QString type = event.value(QStringLiteral("type")).toString();
    const int index = event.value(QStringLiteral("index")).toInt();
    if (!m_toolsEnabled && m_opts.failOnUnexpectedTools &&
        ((type == QStringLiteral("content_block_start") &&
          event.value(QStringLiteral("content_block")).toObject().value(QStringLiteral("type")) == QStringLiteral("tool_use")) ||
         (type == QStringLiteral("message_delta") &&
          event.value(QStringLiteral("delta")).toObject().value(QStringLiteral("stop_reason")) == QStringLiteral("tool_use")))) {
        emitEvent(NormalizedBrainEvent::toolCall(QStringLiteral("unexpected"), QStringLiteral("unexpected_tool"), {}));
        return;
    }
    if (type == QStringLiteral("content_block_start") && m_toolsEnabled) {
        const QJsonObject block = event.value(QStringLiteral("content_block")).toObject();
        m_anthropicBlocks.insert(index, block);
        if (block.value(QStringLiteral("type")) == QStringLiteral("tool_use")) {
            auto &call = m_toolAccum[index];
            call.id = block.value(QStringLiteral("id")).toString();
            call.name = block.value(QStringLiteral("name")).toString();
        }
    } else if (type == QStringLiteral("content_block_delta")) {
        const QJsonObject delta = event.value(QStringLiteral("delta")).toObject();
        const QString dtype = delta.value(QStringLiteral("type")).toString();
        QString field;
        if (dtype == QStringLiteral("text_delta"))
            field = QStringLiteral("text");
        else if (dtype == QStringLiteral("thinking_delta"))
            field = QStringLiteral("thinking");
        else if (dtype == QStringLiteral("signature_delta"))
            field = QStringLiteral("signature");
        else if (dtype == QStringLiteral("input_json_delta") && m_toolAccum.contains(index))
            m_toolAccum[index].arguments += delta.value(QStringLiteral("partial_json")).toString();
        if (field.isEmpty())
            return;
        const QString fragment = delta.value(field).toString();
        if (m_anthropicBlocks.contains(index)) {
            QJsonObject &block = m_anthropicBlocks[index];
            block.insert(field, block.value(field).toString() + fragment);
        }
        if (field == QStringLiteral("text") && !fragment.isEmpty()) {
            if (m_opts.maxResponseChars > 0 && fragment.size() > m_opts.maxResponseChars - m_pendingText.size()) {
                emitEvent(NormalizedBrainEvent::error(QStringLiteral("api reply exceeded its response limit")));
                return;
            }
            m_anySent = true;
            m_pendingText += fragment;
            if (m_opts.streamTextDeltas)
                emitEvent(NormalizedBrainEvent(NormalizedBrainEvent::Kind::MessageDelta,
                    {{QStringLiteral("text"), fragment}}));
        } else if (field == QStringLiteral("thinking") && !fragment.isEmpty()) {
            emitEvent(NormalizedBrainEvent::thinking(fragment));
        }
    } else if (type == QStringLiteral("message_delta")) {
        const QJsonObject delta = event.value(QStringLiteral("delta")).toObject();
        if (m_opts.requireStreamCompletion) {
            const QString stop = delta.value(QStringLiteral("stop_reason")).toString();
            if (stop == QStringLiteral("end_turn") || stop == QStringLiteral("stop_sequence")) m_streamTerminalSuccess = true;
            else if (!stop.isEmpty() && stop != QStringLiteral("tool_use"))
                emitEvent(NormalizedBrainEvent::error(QStringLiteral("api reply ended without a complete answer")));
        }
        if (delta.value(QStringLiteral("stop_reason")) == QStringLiteral("tool_use"))
            m_finishReason = QStringLiteral("tool_calls");
        const QJsonObject usage = event.value(QStringLiteral("usage")).toObject();
        for (auto it = usage.constBegin(); it != usage.constEnd(); ++it)
            m_lastUsage.insert(it.key(), it.value());
    } else if (type == QStringLiteral("message_start")) {
        m_lastUsage = event.value(QStringLiteral("message")).toObject()
                          .value(QStringLiteral("usage")).toObject();
    } else if (type == QStringLiteral("error")) {
        m_finishReason.clear();
        flushPendingText();
        emitEvent(NormalizedBrainEvent::error(event.value(QStringLiteral("error")).toObject()
            .value(QStringLiteral("message")).toString(QStringLiteral("api error"))));
    } else if (type == QStringLiteral("message_stop")) {
        m_streamCompleted = true;
        m_anthropicMessageStopped = true;
        if (m_opts.requireStreamCompletion && !m_streamTerminalSuccess)
            emitEvent(NormalizedBrainEvent::error(QStringLiteral("api reply ended before a complete answer")));
        if (!m_toolsEnabled || m_finishReason != QStringLiteral("tool_calls"))
            finishTurn();
    }
}

void ApiBrain::onFinished()
{
    bool hadError = false;
    if (m_reply) {
        if (m_reply->error() != QNetworkReply::NoError && (!m_anySent || m_opts.requireStreamCompletion) && !m_emittedFinal) {
            // Credential-pool rotation (jarvis#76 item 5): on HTTP 429 with
            // untried pool keys left, advance the cursor and re-issue the SAME
            // request instead of failing the turn. The raw Qt error enum never
            // says "429" — read the real HTTP status off the reply.
            const int httpStatus =
                m_reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
            if (httpStatus == 429 && !m_cancelled &&
                m_opts.apiKeyPool.size() > 1 &&
                m_keyRotations < m_opts.apiKeyPool.size() - 1) {
                ++m_keyIndex;
                ++m_keyRotations;
                qWarning("ApiBrain: 429 rate-limited — rotating to credential %d/%d",
                         (m_keyIndex % m_opts.apiKeyPool.size()) + 1,
                         int(m_opts.apiKeyPool.size()));
                m_reply->deleteLater();
                m_reply = nullptr;
                m_buf.clear();
                m_toolAccum.clear();
                m_finishReason.clear();
                startRequest();
                return;
            }
            // Backoff retry (jarvis-proxmox-agent): the credential pool is
            // exhausted (or has <=1 key) but the caller opted into resilience
            // via maxBackoffRetries — e.g. a scheduled headless agent that must
            // not just die on a transient rate limit. Wait with exponential
            // backoff + jitter, then give the whole pool another shot (a key
            // that just 429'd may well work again by the time we retry).
            if (httpStatus == 429 && !m_cancelled &&
                m_opts.maxBackoffRetries > 0 &&
                m_backoffRetries < m_opts.maxBackoffRetries) {
                ++m_backoffRetries;
                const qint64 delay = backoffDelayMs(m_backoffRetries - 1,
                                                     m_opts.backoffBaseMs,
                                                     m_opts.backoffMaxMs);
                qWarning("ApiBrain: 429 rate-limited — pool exhausted, backing off "
                         "%lld ms (retry %d/%d)",
                         static_cast<long long>(delay), m_backoffRetries,
                         m_opts.maxBackoffRetries);
                m_reply->deleteLater();
                m_reply = nullptr;
                m_buf.clear();
                m_toolAccum.clear();
                m_finishReason.clear();
                // Only reset the rotation counter, NOT m_keyIndex — the cursor
                // is deliberately sticky (see send()'s comment); the backoff
                // wait is the "give it time to recover" part, not a reason to
                // re-favor the key that just 429'd first on the retry.
                m_keyRotations = 0;
                if (!m_backoffTimer) {
                    // Connected exactly ONCE, here, for the timer's whole
                    // lifetime — connecting again on every retry (as an
                    // earlier version of this code did) would leave a stale,
                    // never-fired connection alive whenever a wait is cut
                    // short by cancel()/a fresh send(), so a LATER retry's
                    // fire would run two connections at once (double request).
                    m_backoffTimer = new QTimer(this);
                    m_backoffTimer->setSingleShot(true);
                    connect(m_backoffTimer, &QTimer::timeout, this, [this]() {
                        if (m_cancelled)
                            return;
                        startRequest();
                    });
                }
                m_backoffTimer->start(int(delay));
                return;
            }
            // A backend that can't take images (non-vision model, or a strict
            // dialect) rejects the forwarded tool screenshots: drop them for the
            // rest of this brain's life and retry the same round once without.
            if ((httpStatus == 400 || httpStatus == 413 || httpStatus == 422) &&
                !m_cancelled && m_toolImages && historyHasToolImages(m_history)) {
                m_toolImages = false;
                pruneToolImages(m_history, 0, /*removeAll=*/true);
                qWarning("ApiBrain: HTTP %d with tool images attached — retrying without "
                         "them (model/backend likely lacks vision)", httpStatus);
                m_reply->deleteLater();
                m_reply = nullptr;
                m_buf.clear();
                m_toolAccum.clear();
                m_finishReason.clear();
                startRequest();
                return;
            }
            const QByteArray body = m_reply->readAll();
            QString msg = m_reply->errorString();
            // Surface an API error body if present (e.g. invalid key / model).
            const QJsonDocument doc = QJsonDocument::fromJson(body);
            if (doc.isObject()) {
                const QJsonObject e = doc.object().value(QStringLiteral("error")).toObject();
                if (!e.isEmpty())
                    msg = e.value(QStringLiteral("message")).toString(msg);
            }
            if (httpStatus == 429) {
                msg += QStringLiteral(" (rate-limited; all %1 configured key(s) exhausted")
                           .arg(qMax(1, int(m_opts.apiKeyPool.size())));
                if (m_opts.maxBackoffRetries > 0)
                    msg += QStringLiteral(", %1 backoff retries also exhausted")
                               .arg(m_backoffRetries);
                msg += QStringLiteral(")");
            }
            emitEvent(NormalizedBrainEvent::error(
                QStringLiteral("api request failed: ") + msg));
            hadError = true;
        } else {
            // Drain any trailing buffered SSE.
            m_buf += m_reply->readAll();
            drainSse();
        }
        m_reply->deleteLater();
        m_reply = nullptr;
    }
    if (!hadError && !m_cancelled && !m_emittedFinal && m_opts.requireStreamCompletion &&
        (!m_streamCompleted || !m_streamTerminalSuccess)) {
        emitEvent(NormalizedBrainEvent::error(QStringLiteral("api reply ended before stream completion")));
        hadError = true;
    }
    // Function-calling loop: the model asked to call tools. Execute them and
    // re-issue the chat request (handled entirely in runToolCallsAndContinue,
    // which either re-posts — no final yet — or finishTurn()s at the cap).
    if (!hadError && !m_cancelled && m_toolsEnabled &&
        m_finishReason == QStringLiteral("tool_calls") && !m_toolAccum.isEmpty() &&
        (m_provider != QStringLiteral("anthropic") || m_anthropicMessageStopped)) {
        runToolCallsAndContinue();
        return;
    }
    finishTurn();
}

void ApiBrain::runToolCallsAndContinue()
{
    // Any text streamed before the tool_calls finish becomes its own bubble now,
    // and lands in m_history so the attach-to-last-assistant logic below sees it.
    flushPendingText();

    QJsonArray anthropicBlocks;
    if (m_provider == QStringLiteral("anthropic")) {
        for (auto it = m_toolAccum.begin(); it != m_toolAccum.end(); ++it) {
            QJsonObject &block = m_anthropicBlocks[it.key()];
            if (it->arguments.isEmpty())
                it->arguments = QString::fromUtf8(QJsonDocument(block.value(QStringLiteral("input")).toObject())
                                                       .toJson(QJsonDocument::Compact));
            const QJsonDocument input = QJsonDocument::fromJson(it->arguments.toUtf8());
            if (it->id.isEmpty() || it->name.isEmpty() || !input.isObject()) {
                emitEvent(NormalizedBrainEvent::error(QStringLiteral("Invalid Anthropic tool call")));
                finishTurn();
                return;
            }
            block.insert(QStringLiteral("input"), input.object());
        }
        // The thinking and signature blocks must return in their original order.
        for (const QJsonObject &block : std::as_const(m_anthropicBlocks))
            anthropicBlocks.append(block);
    }
    const QJsonArray toolCalls = finalizeToolCalls(m_toolAccum);
    if (toolCalls.isEmpty()) {
        finishTurn();
        return;
    }

    // Append the assistant turn carrying the tool_calls. If the model also
    // streamed text, emitEvent() already appended a {role:assistant,content:text}
    // entry — attach tool_calls to it; otherwise add a fresh assistant message
    // with content:null (OpenAI/Mistral require content or tool_calls).
    QJsonObject assistantMsg;
    bool replaceLast = false;
    if (!m_history.isEmpty()) {
        const QJsonObject last = m_history.last().toObject();
        if (last.value(QStringLiteral("role")).toString() == QStringLiteral("assistant") &&
            !last.contains(QStringLiteral("tool_calls"))) {
            assistantMsg = last;
            replaceLast = true;
        }
    }
    if (!replaceLast)
        assistantMsg.insert(QStringLiteral("role"), QStringLiteral("assistant"));
    if (assistantMsg.value(QStringLiteral("content")).toString().isEmpty())
        assistantMsg.insert(QStringLiteral("content"), QJsonValue(QJsonValue::Null));
    assistantMsg.insert(QStringLiteral("tool_calls"), toolCalls);
    if (!anthropicBlocks.isEmpty())
        assistantMsg.insert(QStringLiteral("anthropic_blocks"), anthropicBlocks);
    if (replaceLast)
        m_history.replace(m_history.size() - 1, assistantMsg);
    else
        m_history.append(assistantMsg);

    // Execute each call against the computer-use MCP endpoint, threading results
    // back into history as {role:"tool",tool_call_id,content}. One call at a
    // time (runNextToolCall) so an async permission gate can pause the round.
    m_roundCalls = toolCalls;
    m_roundIdx = 0;
    m_roundSuspended = false;
    m_roundImages = QJsonArray();
    m_roundImageTools.clear();
    ++m_roundGen;
    runNextToolCall();
}

void ApiBrain::runNextToolCall()
{
    while (m_roundIdx < m_roundCalls.size()) {
        if (m_cancelled)
            return;
        const QJsonObject tc = m_roundCalls.at(m_roundIdx).toObject();
        const QJsonObject fn = tc.value(QStringLiteral("function")).toObject();
        const QString name = fn.value(QStringLiteral("name")).toString();
        const QJsonDocument argDoc = QJsonDocument::fromJson(fn.value(QStringLiteral("arguments")).toString().toUtf8());
        const QJsonObject args = argDoc.isObject() ? argDoc.object() : QJsonObject{};
        emitEvent(NormalizedBrainEvent::toolCall(tc.value(QStringLiteral("id")).toString(), name, args,
                                                 QStringLiteral("computer-use")));
        if (m_opts.approveToolAsync) {
            // Permission gate (daemon-owned, e.g. the Proxmox operator): it may
            // ask the user; the round resumes when it answers.
            const quint64 gen = m_roundGen;
            QPointer<ApiBrain> self(this);
            auto answered = std::make_shared<bool>(false);
            m_opts.approveToolAsync(name, args, [self, gen, tc, answered](int decision) {
                if (*answered)
                    return;
                *answered = true;
                // Always continue from the event loop, never inside the caller.
                if (!self)
                    return; // the brain is gone (session closed) — nothing to resume
                QMetaObject::invokeMethod(self.data(), [self, gen, tc, decision] {
                    if (!self || self->m_cancelled || gen != self->m_roundGen)
                        return;
                    self->runGatedToolCall(tc, decision);
                    ++self->m_roundIdx;
                    self->runNextToolCall();
                }, Qt::QueuedConnection);
            });
            return; // paused until the gate answers
        }
        // Synchronous gate (legacy); non-zero == deny. Null gate = ungated.
        const int decision = m_opts.approveTool ? m_opts.approveTool(name, args) : 0;
        if (m_cancelled)
            return; // cancel() raced in while the gate was blocking
        runGatedToolCall(tc, decision);
        ++m_roundIdx;
    }
    finishToolRound();
}

void ApiBrain::runGatedToolCall(const QJsonObject &tc, int gateDecision)
{
    const QString id = tc.value(QStringLiteral("id")).toString();
    const QJsonObject fn = tc.value(QStringLiteral("function")).toObject();
    const QString name = fn.value(QStringLiteral("name")).toString();
    const QJsonDocument argDoc = QJsonDocument::fromJson(fn.value(QStringLiteral("arguments")).toString().toUtf8());
    const QJsonObject args = argDoc.isObject() ? argDoc.object() : QJsonObject{};
    QString output;
    if (gateDecision == 0 && m_opts.authorizeToolAtDispatch && !m_opts.authorizeToolAtDispatch(name, args))
        gateDecision = 1;
    if (gateDecision != 0) {
        // The model gets a denial result and moves on; the tool never runs.
        output = QStringLiteral(
            "{\"status\":\"denied\",\"reason\":\"blocked by the permission "
            "policy or denied by the user\"}");
        emitEvent(NormalizedBrainEvent::toolResult(id, false, output, name, args,
                                                   QStringLiteral("computer-use")));
        QJsonObject deniedMsg;
        deniedMsg.insert(QStringLiteral("role"), QStringLiteral("tool"));
        deniedMsg.insert(QStringLiteral("tool_call_id"), id);
        deniedMsg.insert(QStringLiteral("content"), output);
        if (m_provider == QStringLiteral("anthropic"))
            deniedMsg.insert(QStringLiteral("is_error"), true);
        m_history.append(deniedMsg);
        return;
    }
    QJsonArray images;
    bool ok = callMcpTool(name, args, &output, m_toolImages ? &images : nullptr);
    if (m_opts.authorizeToolResult && !m_opts.authorizeToolResult(name, args)) {
        ok = false;
        images = {};
        output = QStringLiteral("Authorization changed during execution. The outcome is uncertain; inspect it before retrying. Private results were withheld.");
    }
    if (m_cancelled)
        return; // cancel() raced in during the (blocking) MCP call
    if (!images.isEmpty()) {
        for (const QJsonValue &iv : std::as_const(images))
            m_roundImages.append(iv);
        m_roundImageTools << name;
        if (output.isEmpty())
            output = QStringLiteral("[image returned for model inspection only]");
    }
    if (ok && (name == QStringLiteral("remote__select_target") || name == QStringLiteral("remote__use_personal_core"))) {
        invalidateGatewayTools(); // the next request uses the current target's schemas
    }
    if (ok && m_opts.coreNativeGateway && (name.startsWith(QStringLiteral("native__")) ||
        name.startsWith(QStringLiteral("computer_use__")) || name.startsWith(QStringLiteral("remote__")))) {
        const auto action = QJsonDocument::fromJson(output.toUtf8()).object();
        const auto status = action.value(QStringLiteral("status")).toString();
        if (action.value(QStringLiteral("action_id")).toString().startsWith(QStringLiteral("act_")) &&
            action.value(QStringLiteral("continuation")).toString() == QStringLiteral("wait") &&
            (status == QStringLiteral("awaiting_approval") || status == QStringLiteral("authorized") ||
             status == QStringLiteral("queued") || status == QStringLiteral("executing")))
            m_roundSuspended = true;
    }
    emitEvent(NormalizedBrainEvent::toolResult(id, ok, output, name, args,
                                               QStringLiteral("computer-use")));
    QJsonObject toolMsg;
    toolMsg.insert(QStringLiteral("role"), QStringLiteral("tool"));
    toolMsg.insert(QStringLiteral("tool_call_id"), id);
    toolMsg.insert(QStringLiteral("content"), output);
    if (m_provider == QStringLiteral("anthropic"))
        toolMsg.insert(QStringLiteral("is_error"), !ok);
    m_history.append(toolMsg);
}

void ApiBrain::finishToolRound()
{
    if (m_cancelled)
        return;
    // `tool` messages are text-only on the OpenAI wire: hand the round's images
    // to the model in one follow-up user message so it can actually SEE them.
    if (m_toolImages && !m_roundImages.isEmpty()) {
        pruneToolImages(m_history, kKeepToolImageMessages - 1);
        m_history.append(toolImagesMessage(m_roundImageTools, m_roundImages,
                                           m_provider == QStringLiteral("anthropic")));
    }

    // All tools in this round have returned, including any other dependencies.
    // The persisted Core action owns the next turn; release this request now.
    if (m_roundSuspended) {
        finishTurn();
        return;
    }

    // Iteration cap: stop runaway loops.
    if (++m_toolIterations >= kMaxToolIterations) {
        emitEvent(NormalizedBrainEvent::message(
            QStringLiteral("assistant"),
            QStringLiteral("\n[stopped: reached the %1-iteration tool-call limit for this turn]")
                .arg(kMaxToolIterations)));
        finishTurn();
        return;
    }

    // Re-issue the chat request with the updated history (new tool round). Reset
    // per-request stream state; the turn is NOT finished yet.
    m_finishReason.clear();
    m_toolAccum.clear();
    m_buf.clear();
    m_anySent = false;
    startRequest();
}

void ApiBrain::flushPendingText()
{
    if (m_pendingText.isEmpty())
        return;
    const QString text = m_pendingText;
    m_pendingText.clear();
    // emitEvent() also folds the text into m_history's trailing assistant row,
    // which runToolCallsAndContinue() relies on when attaching tool_calls.
    emitEvent(NormalizedBrainEvent::message(QStringLiteral("assistant"), text));
}

void ApiBrain::finishTurn()
{
    if (m_emittedFinal)
        return;
    m_emittedFinal = true;

    flushPendingText();

    if (!m_lastUsage.isEmpty()) {
        // Normalize anthropic/openai usage shapes to {input_tokens,output_tokens}.
        QJsonObject u = m_lastUsage;
        if (!u.contains(QStringLiteral("input_tokens")) &&
            u.contains(QStringLiteral("prompt_tokens")))
            u.insert(QStringLiteral("input_tokens"),
                     u.value(QStringLiteral("prompt_tokens")));
        if (!u.contains(QStringLiteral("output_tokens")) &&
            u.contains(QStringLiteral("completion_tokens")))
            u.insert(QStringLiteral("output_tokens"),
                     u.value(QStringLiteral("completion_tokens")));
        emitEvent(NormalizedBrainEvent::usage(u));
    }
    emitEvent(NormalizedBrainEvent::final_());

    m_busy = false;
    emit turnFinished(m_sessionId);
}

// --- synchronous MCP HTTP client (mirrors McpRegistry::testHttp) -------------

bool ApiBrain::mcpPost(const QByteArray &body, int wantId, std::optional<QJsonObject> *out)
{
    QNetworkRequest req{QUrl(m_opts.mcpEndpoint)};
    req.setHeader(QNetworkRequest::ContentTypeHeader, QByteArray("application/json"));
    req.setRawHeader("Accept", "application/json, text/event-stream");
    if (!m_opts.mcpBearer.isEmpty())
        req.setRawHeader("Authorization", QByteArray("Bearer ") + m_opts.mcpBearer.toUtf8());
    if (!m_mcpSessionId.isEmpty())
        req.setRawHeader("Mcp-Session-Id", m_mcpSessionId.toUtf8());

    QEventLoop loop;
    QTimer timer;
    timer.setSingleShot(true);
    QNetworkReply *reply = m_nam->post(req, body);
    m_mcpReply = reply;
    m_mcpLoop = &loop;
    QObject::connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
    QObject::connect(&timer, &QTimer::timeout, &loop, [&]() {
        reply->abort();
        loop.quit();
    });
    timer.start(kMcpTimeoutMs);
    loop.exec();
    timer.stop();
    m_mcpReply = nullptr;
    m_mcpLoop = nullptr;

    if (reply->error() != QNetworkReply::NoError &&
        reply->error() != QNetworkReply::OperationCanceledError) {
        reply->deleteLater();
        return false;
    }
    const QByteArray sid = reply->rawHeader("Mcp-Session-Id");
    if (!sid.isEmpty())
        m_mcpSessionId = QString::fromUtf8(sid);
    const QByteArray payload = reply->readAll();
    reply->deleteLater();
    if (out)
        *out = mcpExtractRpcResult(payload, wantId);
    return true;
}

bool ApiBrain::ensureMcpInitialized()
{
    if (m_mcpInitDone)
        return true;
    if (m_opts.mcpEndpoint.isEmpty())
        return false;
    std::optional<QJsonObject> initResult;
    const int id = ++m_mcpRpcId;
    if (!mcpPost(mcpInitializeRequest(id), id, &initResult))
        return false;
    if (!initResult || initResult->contains(QStringLiteral("error")))
        return false;
    std::optional<QJsonObject> ignore;
    mcpPost(mcpInitializedNotification(), -1, &ignore);
    m_mcpInitDone = true;
    return true;
}

QJsonArray ApiBrain::fetchMcpTools()
{
    if (m_toolsFetched)
        return m_toolsCatalog; // cached (attempted once, success or not)
    m_toolsFetched = true;
    if (!ensureMcpInitialized())
        return m_toolsCatalog; // empty
    std::optional<QJsonObject> toolsResult;
    const int id = ++m_mcpRpcId;
    if (!mcpPost(mcpToolsListRequest(id), id, &toolsResult))
        return m_toolsCatalog;
    if (!toolsResult || toolsResult->contains(QStringLiteral("error")))
        return m_toolsCatalog;
    const QJsonArray mcpTools = toolsResult->value(QStringLiteral("result"))
                                    .toObject()
                                    .value(QStringLiteral("tools"))
                                    .toArray();
    m_toolsCatalog = mcpToolsToOpenAiTools(mcpTools);
    return m_toolsCatalog;
}

bool ApiBrain::callMcpTool(const QString &name, const QJsonObject &args, QString *output,
                           QJsonArray *images)
{
    if (!ensureMcpInitialized()) {
        if (output)
            *output = QStringLiteral("computer-use MCP endpoint is not available");
        return false;
    }
    std::optional<QJsonObject> result;
    const int id = ++m_mcpRpcId;
    if (!mcpPost(mcpToolsCallRequest(id, name, args), id, &result)) {
        if (output)
            *output = QStringLiteral("tool call request failed");
        return false;
    }
    if (!result) {
        if (output)
            *output = QStringLiteral("no JSON-RPC result for tools/call");
        return false;
    }
    if (result->contains(QStringLiteral("error"))) {
        if (output)
            *output = Redactor::redact(result->value(QStringLiteral("error"))
                          .toObject()
                          .value(QStringLiteral("message"))
                          .toString(QStringLiteral("tool error")));
        return false;
    }
    const QJsonObject r = result->value(QStringLiteral("result")).toObject();
    // Concatenate the text parts of the MCP content[] block.
    QString text;
    const QJsonArray content = r.value(QStringLiteral("content")).toArray();
    for (const QJsonValue &cv : content) {
        const QJsonObject c = cv.toObject();
        if (c.value(QStringLiteral("type")).toString() == QStringLiteral("text"))
            text += c.value(QStringLiteral("text")).toString();
    }
    if (output)
        *output = Redactor::redact(text);
    if (images)
        *images = mcpImageParts(content);
    // MCP marks a tool-level failure with isError:true (result still 200/no error).
    return !r.value(QStringLiteral("isError")).toBool(false);
}

void ApiBrain::cancel()
{
    m_cancelled = true;
    ++m_roundGen; // E08.08: a gate answer arriving later resumes nothing
    if (m_backoffTimer)
        m_backoffTimer->stop();
    if (m_reply) {
        m_reply->disconnect(this);
        m_reply->abort();
        m_reply->deleteLater();
        m_reply = nullptr;
    }
    // Unblock any in-flight synchronous MCP call so the tool loop can bail out.
    if (m_mcpReply)
        m_mcpReply->abort();
    if (m_mcpLoop)
        m_mcpLoop->quit();
    if (m_busy && !m_emittedFinal) {
        // Show whatever streamed before the Stop as a (partial) bubble.
        flushPendingText();
        m_emittedFinal = true;
        m_busy = false;
        emit turnFinished(m_sessionId);
    }
}

void ApiBrain::emitEvent(const NormalizedBrainEvent &ev)
{
    // Accumulate assistant text into history so multi-turn context is preserved.
    if (ev.kind == NormalizedBrainEvent::Kind::Message) {
        const QString text = ev.fields.value(QStringLiteral("text")).toString();
        if (!m_history.isEmpty()) {
            QJsonObject last = m_history.last().toObject();
            if (last.value(QStringLiteral("role")).toString() == QStringLiteral("assistant")) {
                last.insert(QStringLiteral("content"),
                            last.value(QStringLiteral("content")).toString() + text);
                m_history.replace(m_history.size() - 1, last);
            } else {
                QJsonObject a;
                a.insert(QStringLiteral("role"), QStringLiteral("assistant"));
                a.insert(QStringLiteral("content"), text);
                m_history.append(a);
            }
        }
    }
    emit event(m_sessionId, ev);
}

} // namespace jarvis
