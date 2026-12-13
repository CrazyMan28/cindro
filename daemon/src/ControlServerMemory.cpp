// M3 E16 — layered memory v1 in the daemon: the per-turn context compiler,
// episodes, usage / compaction records, the token meter, brain switch + handoff,
// and the memory.* v2 RPCs (typed, ACL'd from the SESSION ROW, revisable).
#include "ControlServer.h"

#include "jarvis/ApiBrain.h"
#include "jarvis/DataPaths.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRandomGenerator>
#include <QRegularExpression>

namespace jarvis {

namespace {
constexpr int kMaxMemoryChars = 2000; // same cap as ControlServer.cpp's legacy handlers
bool isHumanActor(const QString &a) { return a == QStringLiteral("admin") || a.startsWith(QStringLiteral("device:")); }
QString s_(const QJsonObject &o, const char *k) { return o.value(QLatin1String(k)).toString(); }

QStringList tagsOf(const QJsonObject &p)
{
    QStringList t;
    for (const QJsonValue &v : p.value(QStringLiteral("tags")).toArray())
        if (!v.toString().trimmed().isEmpty())
            t << v.toString().trimmed();
    return t;
}

const QStringList &knownKinds()
{
    static const QStringList k = {QStringLiteral("fact"), QStringLiteral("preference"), QStringLiteral("person"),
                                  QStringLiteral("project"), QStringLiteral("responsibility"), QStringLiteral("deadline"),
                                  QStringLiteral("goal"), QStringLiteral("procedure"), QStringLiteral("engineering"),
                                  QStringLiteral("instruction")};
    return k;
}

const QStringList &lifeKinds()
{
    static const QStringList k = {QStringLiteral("responsibility"), QStringLiteral("preference"), QStringLiteral("project"),
                                  QStringLiteral("deadline"), QStringLiteral("goal")};
    return k;
}
} // namespace

// ---- setup --------------------------------------------------------------------------

void ControlServer::initMemoryLayers()
{
    m_memSettingsPath = dataDir() + QStringLiteral("/memory.json");
    QFile f(m_memSettingsPath);
    if (f.open(QIODevice::ReadOnly))
        m_memSettings = QJsonDocument::fromJson(f.readAll()).object();
    if (!m_memSettings.contains(QStringLiteral("embeddings")))
        m_memSettings.insert(QStringLiteral("embeddings"), false);
    if (!m_memSettings.contains(QStringLiteral("retention_days")))
        m_memSettings.insert(QStringLiteral("retention_days"), 0); // 0 = keep forever
    m_memBootNonce = QString::number(QRandomGenerator::global()->generate(), 36);

    m_compiler = ContextCompiler();
    // Working memory: the session's goal, the executive's life model, the
    // active personal mode. Rebuilt per turn from live daemon state.
    m_compiler.addLayer(std::make_shared<FunctionLayer>(QStringLiteral("working"), [this](const LayerQuery &q) {
        QVector<ContextItem> out;
        if (auto row = m_store.get(q.sessionId); row && !row->goals.trimmed().isEmpty())
            out.push_back(ContextItem{QStringLiteral("goal"), QStringLiteral("working"),
                                      QStringLiteral("Goal: ") + row->goals.trimmed(), QStringLiteral("goal"), 1.0, false, true});
        // E16.14: the executive (and the user's own chats) keep the life model
        // in view: responsibilities, deadlines, goals, projects, preferences.
        if (q.access.bot.isEmpty() || q.access.bot == QStringLiteral("exec")) {
            for (const MemoryRow &r : m_memory.listFor(q.access, 10, lifeKinds()))
                out.push_back(ContextItem{r.id, QStringLiteral("working"),
                                          QStringLiteral("[%1] %2").arg(r.kind, r.text.simplified()), QStringLiteral("life"), 0.9, r.pinned});
        }
        const QJsonObject mode = activeModeJson(QDateTime::currentMSecsSinceEpoch());
        if (!mode.isEmpty() && s_(mode, "mode") != QStringLiteral("normal") && !s_(mode, "mode").isEmpty())
            out.push_back(ContextItem{QStringLiteral("mode"), QStringLiteral("working"),
                                      QStringLiteral("The user is in %1 mode (%2): keep interruptions minimal.")
                                          .arg(s_(mode, "label").isEmpty() ? s_(mode, "mode") : s_(mode, "label"), s_(mode, "reason")),
                                      QStringLiteral("mode"), 0.7, false, true});
        return out;
    }));
    auto semantic = std::make_shared<StoreLayer>(&m_memory, QStringLiteral("semantic"));
    auto procedural = std::make_shared<StoreLayer>(&m_memory, QStringLiteral("procedural"));
    auto hybrid = [this](const QString &query, const MemoryAccess &a, int limit, const QStringList &kinds) {
        if (m_memSettings.value(QStringLiteral("embeddings")).toBool())
            return hybridSearch(m_memory, m_embedder, query, a, limit, kinds);
        return m_memory.searchFor(query, a, limit, kinds);
    };
    semantic->hybrid = hybrid;
    procedural->hybrid = hybrid;
    m_compiler.addLayer(semantic);
    m_compiler.addLayer(procedural);
    // Procedural also covers skills: name + description of the ones the turn mentions.
    m_compiler.addLayer(std::make_shared<FunctionLayer>(QStringLiteral("procedural"), [this](const LayerQuery &q) {
        QVector<ContextItem> out;
        const QString lower = q.query.toLower();
        if (lower.size() < 4)
            return out;
        for (const SkillRow &s : m_skills.list()) {
            const QString n = s.fm.name.toLower();
            bool hit = n.size() >= 4 && lower.contains(n);
            for (const QString &t : s.fm.tags)
                hit = hit || (t.size() >= 4 && lower.contains(t.toLower()));
            if (hit)
                out.push_back(ContextItem{QStringLiteral("skill:") + s.fm.name, QStringLiteral("procedural"),
                                          QStringLiteral("Skill \"%1\": %2 (skills_invoke to use it)").arg(s.fm.name, s.fm.description.left(200)),
                                          QStringLiteral("skill"), 0.6});
            if (out.size() >= 3)
                break;
        }
        return out;
    }));
    m_compiler.addLayer(std::make_shared<EpisodicLayer>(&m_memory));
}

void ControlServer::saveMemorySettings()
{
    QDir().mkpath(QFileInfo(m_memSettingsPath).absolutePath());
    QFile f(m_memSettingsPath);
    if (f.open(QIODevice::WriteOnly | QIODevice::Truncate))
        f.write(QJsonDocument(m_memSettings).toJson(QJsonDocument::Indented));
}

// E16.04: who reads memory in this session — from the session row's bot and
// that bot's trust domain. Plain chats and the executive read every domain.
MemoryAccess ControlServer::memoryAccessForSession(const QString &sid)
{
    MemoryAccess a;
    const QString bot = sid.isEmpty() ? QString() : botOf(sid);
    a.bot = bot;
    if (bot.isEmpty() || bot == QStringLiteral("exec")) {
        a.domains = {QStringLiteral("*")};
        return a;
    }
    const auto b = m_team.bot(bot);
    a.domains = {b && !b->trustDomain.isEmpty() ? b->trustDomain : QStringLiteral("personal")};
    return a;
}

MemoryAccess ControlServer::memoryAccessForRequest(const Request &req)
{
    if (isHumanActor(currentActor()))
        return MemoryAccess::user();
    const QString sid = s_(req.params, "session_id");
    if (sid.isEmpty() || !m_store.get(sid)) {
        // An agent call that names no (real) session can't prove which bot it
        // is: general + personal memories only, never school/business.
        MemoryAccess a;
        a.bot = QStringLiteral("?");
        a.domains = {QStringLiteral("personal")};
        return a;
    }
    return memoryAccessForSession(sid);
}

QString ControlServer::memoryEpoch(const QString &sid)
{
    const auto row = m_store.get(sid);
    const QString brain = row ? row->brain : QString();
    const int gen = m_memSettings.value(QStringLiteral("epochs")).toObject().value(sid).toInt(0);
    QString e = QStringLiteral("%1:%2").arg(brain).arg(gen);
    // ApiBrain's history lives in the process; a restart rebuilds the text
    // turns but not the injected memory blocks, so a new process = new epoch.
    if (brain == QStringLiteral("api"))
        e += QStringLiteral(":") + m_memBootNonce;
    return e;
}

// ---- per turn ---------------------------------------------------------------------------

QString ControlServer::compileTurnContext(const QString &sid, const QString &text, const QSet<QString> &tools)
{
    // The memory header and the handoff package point at the expand tools;
    // drop those hints where the session does not have them.
    const auto withoutAbsentTools = [&tools](QString block) {
        if (!offersTool(tools, QStringLiteral("memory_expand")) || !offersTool(tools, QStringLiteral("history_expand")))
            block.replace(QLatin1String(kMemoryExpandHint), QString());
        if (!offersTool(tools, QStringLiteral("history_expand")))
            block.replace(QLatin1String(kHistoryExpandHint), QString());
        return block;
    };
    QString prefix;
    if (m_handoff.contains(sid))
        prefix = withoutAbsentTools(m_handoff.take(sid)) + QStringLiteral("\n---\n");
    if (!m_memory.isOpen())
        return prefix;
    const auto row = m_store.get(sid);
    const QString brain = row ? row->brain : m_config.defaultBrain;
    const QString model = row ? row->model : QString();
    const int window = TokenEstimator::contextWindow(brain, model);
    ContextBudget budget = ContextBudget::forWindow(window);
    if (auto profile = m_sessionProfile.constFind(sid); profile != m_sessionProfile.constEnd() && profile->ctxBudget > 0)
        budget.memoryTokens = qMin(budget.memoryTokens, profile->ctxBudget);
    LayerQuery q;
    q.sessionId = sid;
    q.query = text;
    q.access = memoryAccessForSession(sid);
    const QString epoch = memoryEpoch(sid);
    const CompiledContext c = m_compiler.compile(q, budget, m_memory.injectedIn(sid, epoch));
    const int turn = ++m_memTurn[sid];
    if (!c.used.isEmpty())
        m_memory.recordUsage(sid, epoch, turn, c.usageJson());
    m_lastUserText.insert(sid, text);
    // E16.05 token meter: what this turn costs as far as we can tell.
    if (!m_histTokens.contains(sid)) {
        int n = 0;
        for (const StoredEvent &e : m_store.listEvents(sid))
            if (e.ev.kind == NormalizedBrainEvent::Kind::Message)
                n += TokenEstimator::estimate(e.ev.fields.value(QStringLiteral("text")).toString()) + 4;
        m_histTokens.insert(sid, n);
    }
    m_histTokens[sid] += TokenEstimator::estimate(text) + 4;
    QJsonObject meter = m_ctxMeter.value(sid);
    meter.insert(QStringLiteral("session_id"), sid);
    meter.insert(QStringLiteral("window"), window);
    meter.insert(QStringLiteral("budget"), budget.toJson());
    meter.insert(QStringLiteral("memory_tokens"), c.tokens);
    meter.insert(QStringLiteral("memory_items"), int(c.used.size()));
    meter.insert(QStringLiteral("skipped_already_injected"), c.skippedAlreadyInjected);
    meter.insert(QStringLiteral("history_tokens_est"), m_histTokens.value(sid));
    const int used = meter.value(QStringLiteral("last_input_tokens")).toInt() > 0
                         ? meter.value(QStringLiteral("last_input_tokens")).toInt()
                         : m_histTokens.value(sid) + c.tokens;
    meter.insert(QStringLiteral("used_tokens"), used);
    meter.insert(QStringLiteral("percent"), window > 0 ? qMin(100, int(100.0 * used / window)) : 0);
    meter.insert(QStringLiteral("turn"), turn);
    m_ctxMeter.insert(sid, meter);
    broadcastAdminEvent(QStringLiteral("context.meter"), meter);
    return c.block.isEmpty() ? prefix : prefix + withoutAbsentTools(c.block);
}

void ControlServer::noteMemoryEvent(const QString &sid, const NormalizedBrainEvent &ev)
{
    if (ev.kind == NormalizedBrainEvent::Kind::Message &&
        ev.fields.value(QStringLiteral("role")).toString() == QStringLiteral("assistant")) {
        const QString t = ev.fields.value(QStringLiteral("text")).toString();
        m_turnAssistantText[sid] += t;
        if (m_histTokens.contains(sid))
            m_histTokens[sid] += TokenEstimator::estimate(t);
    } else if (ev.kind == NormalizedBrainEvent::Kind::Usage) {
        // Real prompt size when the provider reports it (input + cached).
        const int in = ev.fields.value(QStringLiteral("input_tokens")).toInt() +
                       ev.fields.value(QStringLiteral("cache_read_input_tokens")).toInt() +
                       ev.fields.value(QStringLiteral("cache_creation_input_tokens")).toInt();
        if (in > 0) {
            QJsonObject meter = m_ctxMeter.value(sid);
            meter.insert(QStringLiteral("last_input_tokens"), in);
            const int window = meter.value(QStringLiteral("window")).toInt();
            meter.insert(QStringLiteral("used_tokens"), in);
            if (window > 0)
                meter.insert(QStringLiteral("percent"), qMin(100, int(100.0 * in / window)));
            m_ctxMeter.insert(sid, meter);
        }
    } else if (ev.kind == NormalizedBrainEvent::Kind::Final) {
        noteTurnEpisode(sid);
    }
}

// E16.03: one episode per finished turn; decisions in the reply become their
// own (searchable) decision episodes with the session as evidence.
void ControlServer::noteTurnEpisode(const QString &sid)
{
    const QString reply = m_turnAssistantText.take(sid).trimmed();
    const QString asked = m_lastUserText.value(sid).trimmed();
    if (!m_memory.isOpen() || (reply.isEmpty() && asked.isEmpty()))
        return;
    if (asked.startsWith(QStringLiteral("[INBOX")) || asked.startsWith(QStringLiteral("[AUTO-CONTINUE")))
        return; // plumbing turns, not experiences
    const MemoryAccess a = memoryAccessForSession(sid);
    MemoryEpisode e;
    e.sessionId = sid;
    e.bot = a.bot;
    e.domain = a.domains.contains(QStringLiteral("*")) ? QString() : a.domains.value(0);
    e.kind = QStringLiteral("turn");
    e.title = asked.section(QLatin1Char('\n'), 0, 0).left(160);
    e.summary = reply.left(600);
    e.evidence = QJsonArray{QJsonObject{{QStringLiteral("type"), QStringLiteral("session")}, {QStringLiteral("ref"), sid}}};
    m_memory.addEpisode(e);
    QJsonArray msgs{QJsonObject{{QStringLiteral("role"), QStringLiteral("assistant")}, {QStringLiteral("content"), reply}}};
    const CompactionResult cr = Compactor::compact(msgs);
    for (const QString &d : cr.decisions.mid(0, 3)) {
        MemoryEpisode de = e;
        de.kind = QStringLiteral("decision");
        de.title = d.left(240);
        de.summary = asked.left(200);
        for (const QString &ev : cr.evidence.mid(0, 4))
            de.evidence.append(QJsonObject{{QStringLiteral("type"), ev.startsWith(QStringLiteral("http")) ? QStringLiteral("url") : QStringLiteral("ref")},
                                           {QStringLiteral("ref"), ev}});
        m_memory.addEpisode(de);
    }
}

void ControlServer::noteTaskEpisode(const QString &sid, const QString &itemId, const QString &title,
                                    const QString &summary, bool failed)
{
    if (!m_memory.isOpen())
        return;
    const MemoryAccess a = memoryAccessForSession(sid);
    MemoryEpisode e;
    e.sessionId = sid;
    e.bot = a.bot;
    e.domain = a.domains.contains(QStringLiteral("*")) ? QString() : a.domains.value(0);
    e.kind = failed ? QStringLiteral("mistake") : QStringLiteral("task");
    e.title = (failed ? QStringLiteral("Task failed: ") : QStringLiteral("Task done: ")) + title;
    e.summary = summary.left(1200);
    e.evidence = QJsonArray{QJsonObject{{QStringLiteral("type"), QStringLiteral("task")}, {QStringLiteral("ref"), itemId}},
                            QJsonObject{{QStringLiteral("type"), QStringLiteral("session")}, {QStringLiteral("ref"), sid}}};
    m_memory.addEpisode(e);
}

void ControlServer::configureApiBrainMemory(ApiBrain::Options &opts, const QString &sid)
{
    opts.onCompacted = [this, sid](const QJsonObject &c) {
        if (m_memory.isOpen())
            m_memory.recordCompaction(sid, c);
        // The dropped turns took their injected memories with them: start a new
        // injection epoch so the compiler offers them again.
        QJsonObject epochs = m_memSettings.value(QStringLiteral("epochs")).toObject();
        epochs.insert(sid, epochs.value(sid).toInt() + 1);
        m_memSettings.insert(QStringLiteral("epochs"), epochs);
        saveMemorySettings();
        broadcastAdminEvent(QStringLiteral("context.compacted"),
                            QJsonObject{{QStringLiteral("session_id"), sid}, {QStringLiteral("dropped"), c.value(QStringLiteral("dropped"))}});
    };
}

// E16.08: rebuild an API brain's conversation from the transcript on resume.
QJsonArray ControlServer::sessionTranscript(const QString &sid, int maxMessages)
{
    QJsonArray out;
    const QVector<StoredEvent> evs = m_store.listEvents(sid);
    for (const StoredEvent &e : evs) {
        if (e.ev.kind != NormalizedBrainEvent::Kind::Message)
            continue;
        const QString role = e.ev.fields.value(QStringLiteral("role")).toString();
        QString text = e.ev.fields.value(QStringLiteral("text")).toString();
        // The model must not relearn internal marker lines (CINDRO_CARD,
        // context headers) from its own history, e.g. via prior_conversation.
        if (role != QStringLiteral("user"))
            text = InternalMarkers::strip(text).text;
        if (text.trimmed().isEmpty())
            continue;
        // Streamed assistant chunks for one turn are joined.
        if (!out.isEmpty() && role == QStringLiteral("assistant") &&
            out.last().toObject().value(QStringLiteral("role")).toString() == role) {
            QJsonObject last = out.last().toObject();
            // a streamed delta continues the message; a separate message
            // (before / after a tool call) is its own paragraph
            // (persisted rows carry no delta flag: a chunk that follows a finished
            // sentence starts a paragraph, anything else continues the word)
            const QString prev = last.value(QStringLiteral("text")).toString();
            static const QRegularExpression ended(QStringLiteral("[.!?:)\\]`]\\s*$|\\n\\s*$"));
            const bool delta = !ended.match(prev).hasMatch();
            last.insert(QStringLiteral("text"), prev + (delta ? QString() : QStringLiteral("\n\n")) + text);
            out.replace(out.size() - 1, last);
            continue;
        }
        out.append(QJsonObject{{QStringLiteral("role"), role}, {QStringLiteral("text"), text}, {QStringLiteral("seq"), e.seq}});
    }
    if (maxMessages > 0 && out.size() > maxMessages) {
        QJsonArray tail;
        for (int i = out.size() - maxMessages; i < out.size(); ++i)
            tail.append(out.at(i));
        return tail;
    }
    return out;
}

void ControlServer::sweepMemoryRetention()
{
    const int days = m_memSettings.value(QStringLiteral("retention_days")).toInt();
    if (days <= 0 || !m_memory.isOpen())
        return;
    const qint64 cutoff = QDateTime::currentMSecsSinceEpoch() - qint64(days) * 86400000LL;
    int n = 0;
    // Only machine-captured, unpinned memories expire; what the user said stays.
    for (const MemoryRow &r : m_memory.listFor(MemoryAccess::user(), 0)) {
        if (r.pinned || r.updated >= cutoff)
            continue;
        if (r.provenance == QStringLiteral("auto") || r.provenance == QStringLiteral("model") ||
            r.provenance == QStringLiteral("dream") || r.provenance == QStringLiteral("claude_code") ||
            r.provenance == QStringLiteral("codex")) {
            m_memory.remove(r.id);
            ++n;
        }
    }
    if (n > 0)
        m_audit.record(QStringLiteral("memory.retention"), true, QStringLiteral("low"),
                       QStringLiteral("expired %1 machine-captured memories older than %2 days").arg(n).arg(days));
}

// ---- RPCs -----------------------------------------------------------------------------------

bool ControlServer::isMemoryV2Method(const QString &m)
{
    static const QSet<QString> s = {
        QStringLiteral("memory.add"), QStringLiteral("memory.edit"), QStringLiteral("memory.search"),
        QStringLiteral("memory.list"), QStringLiteral("memory.remove"), QStringLiteral("memory.get"),
        QStringLiteral("memory.supersede"), QStringLiteral("memory.revisions"), QStringLiteral("memory.pin"),
        QStringLiteral("memory.share"), QStringLiteral("memory.timeline"), QStringLiteral("memory.usage"),
        QStringLiteral("memory.compactions"), QStringLiteral("memory.expand"), QStringLiteral("memory.capture"),
        QStringLiteral("memory.session_context"), QStringLiteral("memory.project_instructions"),
        QStringLiteral("memory.life"), QStringLiteral("memory.life.set"), QStringLiteral("memory.settings.get"),
        QStringLiteral("memory.settings.set"), QStringLiteral("memory.export"), QStringLiteral("memory.bots"),
        QStringLiteral("history.expand"), QStringLiteral("context.budget"), QStringLiteral("session.switch_brain")};
    return s.contains(m);
}

Response ControlServer::dispatchMemoryV2(const Request &req, const QString &newMemoryId)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    const bool human = isHumanActor(currentActor());
    auto fail = [&](const QString &c, const QString &w) { return Response::failure(req.id, c, w); };
    auto ok = [&](const QJsonObject &o) { return Response::success(req.id, o); };
    if (!m_memory.isOpen() && m != QStringLiteral("session.switch_brain") && m != QStringLiteral("context.budget"))
        return fail(QStringLiteral("unavailable"), QStringLiteral("memory store unavailable"));
    static const QSet<QString> humanOnly = {QStringLiteral("memory.pin"), QStringLiteral("memory.share"),
                                            QStringLiteral("memory.settings.set"), QStringLiteral("memory.export"),
                                            QStringLiteral("session.switch_brain")};
    if (!human && humanOnly.contains(m))
        return fail(QStringLiteral("forbidden"), QStringLiteral("forbidden: %1 is the user's").arg(m));
    const MemoryAccess acc = memoryAccessForRequest(req);
    const QString callerSid = s_(p, "session_id");
    if (!human) {
        const auto worker = m_store.get(callerSid);
        if (worker && isManagedNativeWorker(*worker))
            return fail(QStringLiteral("forbidden"), QStringLiteral("Worker data requires its session-bound gateway."));
    }
    const QString by = human ? QStringLiteral("user") : (acc.bot.isEmpty() ? QStringLiteral("model") : acc.bot);
    auto rowsJson = [](const QVector<MemoryRow> &rows) {
        QJsonArray a;
        for (const MemoryRow &r : rows)
            a.append(r.toJson());
        return a;
    };
    auto readable = [&](const QString &id) -> std::optional<MemoryRow> {
        auto r = m_memory.get(id);
        if (!r)
            return std::nullopt;
        if (human)
            return r;
        if (!m_memory.canRead(*r, acc))
            return std::nullopt;
        return r;
    };
    // An agent may change the user's general rows and its own; another bot's never.
    auto writable = [&](const MemoryRow &r) { return human || r.owner.isEmpty() || r.owner == acc.bot; };
    auto refuse = [&](const QString &err) {
        if (err.startsWith(QStringLiteral("credential")))
            return fail(QStringLiteral("credential_refused"), err);
        return fail(QStringLiteral("store_error"), err);
    };
    auto neverStore = [&](const QString &text) {
        for (const QJsonValue &v : m_memSettings.value(QStringLiteral("never_store")).toArray())
            if (!v.toString().trimmed().isEmpty() && text.contains(v.toString().trimmed(), Qt::CaseInsensitive))
                return v.toString();
        return QString();
    };
    auto maybeEmbed = [&](const QString &id, const QString &text) {
        if (m_memSettings.value(QStringLiteral("embeddings")).toBool() && !id.isEmpty())
            m_memory.setEmbedding(id, m_embedder.embed(text));
    };

    if (m == QStringLiteral("memory.add") || m == QStringLiteral("memory.capture") || m == QStringLiteral("memory.life.set")) {
        const QString text = s_(p, "text").trimmed();
        if (text.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("text is required"));
        if (text.size() > kMaxMemoryChars)
            return fail(QStringLiteral("memory_too_large"),
                        QStringLiteral("memory text too long (%1 chars, max %2) — store a concise fact, not a document")
                            .arg(text.size()).arg(kMaxMemoryChars));
        if (const QString hit = neverStore(text); !hit.isEmpty())
            return fail(QStringLiteral("never_store"), QStringLiteral("you asked Cindro never to store things about \"%1\"").arg(hit));
        MemoryWrite w;
        w.kind = s_(p, "kind").isEmpty() ? QStringLiteral("fact") : s_(p, "kind");
        if (!knownKinds().contains(w.kind))
            return fail(QStringLiteral("bad_request"), QStringLiteral("kind must be one of ") + knownKinds().join(QStringLiteral(", ")));
        w.provenance = human ? QStringLiteral("user") : QStringLiteral("model");
        w.sourceRef = callerSid;
        w.evidence = p.value(QStringLiteral("evidence")).toArray();
        w.verified = p.value(QStringLiteral("verified")).toBool();
        w.pinned = human && p.value(QStringLiteral("pinned")).toBool();
        w.domain = s_(p, "domain");
        if (!human) {
            // A bot writes into its own domain (or general), privately when it
            // says so. An agent with no provable session writes general only.
            if (acc.bot == QStringLiteral("?"))
                w.domain.clear();
            else if (!acc.domains.contains(QStringLiteral("*")) && !acc.domains.contains(w.domain))
                w.domain = acc.domains.value(0);
            if (p.value(QStringLiteral("private")).toBool() && !acc.bot.isEmpty()) {
                w.owner = acc.bot;
                w.shared = false;
            }
            w.confidence = 0.8;
        } else if (!s_(p, "owner").isEmpty()) {
            w.owner = s_(p, "owner");
            w.shared = !p.value(QStringLiteral("private")).toBool();
        }
        if (!s_(p, "agent").isEmpty()) { // a paired machine's own memory (legacy)
            w.scope = QStringLiteral("agent");
            w.entityRef = s_(p, "agent");
        }
        if (m == QStringLiteral("memory.capture")) {
            // E16.19: what Claude Code / Codex learned on the laptop.
            const QString src = s_(p, "source");
            static const QStringList srcs = {QStringLiteral("claude_code"), QStringLiteral("codex"), QStringLiteral("cindro")};
            w.provenance = srcs.contains(src) ? src : QStringLiteral("claude_code");
            if (s_(p, "kind").isEmpty())
                w.kind = QStringLiteral("engineering");
            w.confidence = w.verified ? 0.9 : 0.6;
            w.sourceRef = s_(p, "source_ref").isEmpty() ? callerSid : s_(p, "source_ref");
            if (!s_(p, "project").isEmpty()) {
                w.scope = QStringLiteral("project");
                w.entityRef = s_(p, "project");
            }
            // Dedupe: the same finding twice is one memory.
            for (const MemoryRow &r : m_memory.searchFor(text, MemoryAccess::user(), 5))
                if (r.text.simplified() == text.simplified())
                    return ok(QJsonObject{{QStringLiteral("id"), r.id}, {QStringLiteral("duplicate"), true}});
        }
        if (m == QStringLiteral("memory.life.set")) {
            if (!human && acc.bot != QStringLiteral("exec") && !acc.bot.isEmpty())
                return fail(QStringLiteral("forbidden"), QStringLiteral("only the executive keeps the life model"));
            if (!lifeKinds().contains(w.kind))
                return fail(QStringLiteral("bad_request"), QStringLiteral("kind must be ") + lifeKinds().join(QStringLiteral(" | ")));
            w.owner = QStringLiteral("exec");
            w.shared = true;
            w.provenance = human ? QStringLiteral("user") : QStringLiteral("executive");
            // Updating an item supersedes it (history kept).
            if (!s_(p, "replaces").isEmpty()) {
                const auto old = readable(s_(p, "replaces"));
                if (!old)
                    return fail(QStringLiteral("not_found"), QStringLiteral("no such life item"));
                const QString nid = m_memory.supersede(old->id, text, tagsOf(p), by, QStringLiteral("life model update"));
                if (nid.isEmpty())
                    return refuse(m_memory.lastError());
                maybeEmbed(nid, text);
                return ok(QJsonObject{{QStringLiteral("id"), nid}, {QStringLiteral("superseded"), old->id}});
            }
        }
        const QString id = m_memory.addTyped(text, tagsOf(p), w, newMemoryId);
        if (id.isEmpty())
            return refuse(m_memory.lastError());
        maybeEmbed(id, text);
        broadcastAdminEvent(QStringLiteral("memory.changed"), QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("op"), QStringLiteral("add")}});
        return ok(QJsonObject{{QStringLiteral("id"), id}});
    }
    if (m == QStringLiteral("memory.edit") || m == QStringLiteral("memory.supersede")) {
        const auto r = readable(s_(p, "id"));
        if (!r)
            return fail(QStringLiteral("not_found"), QStringLiteral("memory not found: ") + s_(p, "id"));
        if (!writable(*r))
            return fail(QStringLiteral("forbidden"), QStringLiteral("that memory belongs to another bot"));
        const QString text = s_(p, "text").trimmed();
        if (text.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("text is required"));
        if (text.size() > kMaxMemoryChars)
            return fail(QStringLiteral("memory_too_large"), QStringLiteral("memory text too long"));
        if (const QString hit = neverStore(text); !hit.isEmpty())
            return fail(QStringLiteral("never_store"), QStringLiteral("you asked Cindro never to store things about \"%1\"").arg(hit));
        const QStringList tags = p.contains(QStringLiteral("tags")) ? tagsOf(p) : r->tags;
        if (m == QStringLiteral("memory.supersede")) {
            const QString nid = m_memory.supersede(r->id, text, tags, by, s_(p, "reason"));
            if (nid.isEmpty())
                return refuse(m_memory.lastError());
            maybeEmbed(nid, text);
            broadcastAdminEvent(QStringLiteral("memory.changed"), QJsonObject{{QStringLiteral("id"), nid}, {QStringLiteral("op"), QStringLiteral("supersede")}});
            return ok(QJsonObject{{QStringLiteral("id"), nid}, {QStringLiteral("superseded"), r->id}});
        }
        if (!m_memory.replace(r->id, text, tags, by, s_(p, "reason")))
            return refuse(m_memory.lastError());
        maybeEmbed(r->id, text);
        broadcastAdminEvent(QStringLiteral("memory.changed"), QJsonObject{{QStringLiteral("id"), r->id}, {QStringLiteral("op"), QStringLiteral("edit")}});
        return ok(QJsonObject{{QStringLiteral("ok"), true}, {QStringLiteral("id"), r->id}});
    }
    if (m == QStringLiteral("memory.remove")) {
        const auto r = readable(s_(p, "id"));
        if (!r)
            return fail(QStringLiteral("not_removed"), QStringLiteral("memory not found: ") + s_(p, "id"));
        if (!writable(*r))
            return fail(QStringLiteral("forbidden"), QStringLiteral("that memory belongs to another bot"));
        if (!m_memory.remove(r->id))
            return fail(QStringLiteral("not_removed"), m_memory.lastError());
        broadcastAdminEvent(QStringLiteral("memory.changed"), QJsonObject{{QStringLiteral("id"), r->id}, {QStringLiteral("op"), QStringLiteral("remove")}});
        return ok(QJsonObject{{QStringLiteral("ok"), true}, {QStringLiteral("traces"), m_memory.traceCount(r->id)}});
    }
    if (m == QStringLiteral("memory.search") || m == QStringLiteral("memory.list")) {
        const int limit = p.value(QStringLiteral("limit")).toInt(m == QStringLiteral("memory.search") ? 20 : 0);
        QStringList kinds;
        for (const QJsonValue &v : p.value(QStringLiteral("kinds")).toArray())
            kinds << v.toString();
        if (!s_(p, "kind").isEmpty())
            kinds << s_(p, "kind");
        QVector<MemoryRow> rows;
        if (!s_(p, "agent").isEmpty()) {
            rows = m_memory.search(s_(p, "q"), limit > 0 ? limit : 20, s_(p, "agent")); // paired machine (legacy)
            if (!human) {
                // Same domain + owner rules as every other read (scope=agent allowed here).
                QVector<MemoryRow> f;
                for (MemoryRow r : rows) {
                    r.scope = QStringLiteral("global");
                    if (m_memory.canRead(r, acc))
                        f.push_back(m_memory.get(r.id).value_or(r));
                }
                rows = f;
            }
        }
        else if (m == QStringLiteral("memory.search") && !s_(p, "q").trimmed().isEmpty())
            rows = m_memSettings.value(QStringLiteral("embeddings")).toBool()
                       ? hybridSearch(m_memory, m_embedder, s_(p, "q"), acc, limit, kinds)
                       : m_memory.searchFor(s_(p, "q"), acc, limit, kinds);
        else
            rows = m_memory.listFor(acc, limit, kinds, human ? s_(p, "owner") : QString(),
                                    human && p.value(QStringLiteral("include_superseded")).toBool());
        if (human && !s_(p, "provenance").isEmpty()) {
            QVector<MemoryRow> f;
            for (const MemoryRow &r : rows)
                if (r.provenance == s_(p, "provenance"))
                    f.push_back(r);
            rows = f;
        }
        return ok(QJsonObject{{QStringLiteral("memories"), rowsJson(rows)}});
    }
    if (m == QStringLiteral("memory.get") || m == QStringLiteral("memory.expand")) {
        const auto r = readable(s_(p, "id"));
        if (!r)
            return fail(QStringLiteral("not_found"), QStringLiteral("memory not found: ") + s_(p, "id"));
        QJsonObject o = r->toJson();
        if (m == QStringLiteral("memory.expand")) {
            // E16.16: everything behind a memory — its history, links, source.
            o.insert(QStringLiteral("revisions"), m_memory.revisions(r->id));
            QJsonArray related;
            for (const QString &nid : m_memory.neighborIds(r->id, 1))
                if (nid.startsWith(QStringLiteral("ent_")))
                    if (auto e = m_memory.getEntity(nid))
                        related.append(e->toJson());
            o.insert(QStringLiteral("entities"), related);
            if (!r->sourceRef.isEmpty() && (human || r->sourceRef == callerSid)) {
                if (m_store.get(r->sourceRef))
                    o.insert(QStringLiteral("source_session"), r->sourceRef);
            }
        }
        return ok(o);
    }
    if (m == QStringLiteral("memory.revisions")) {
        if (!readable(s_(p, "id")))
            return fail(QStringLiteral("not_found"), QStringLiteral("memory not found"));
        return ok(QJsonObject{{QStringLiteral("revisions"), m_memory.revisions(s_(p, "id"))}});
    }
    if (m == QStringLiteral("memory.pin")) {
        if (!m_memory.setPinned(s_(p, "id"), p.value(QStringLiteral("pinned")).toBool(true)))
            return fail(QStringLiteral("not_found"), QStringLiteral("memory not found (or superseded)"));
        return ok(QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("memory.share")) {
        if (!m_memory.setShared(s_(p, "id"), p.value(QStringLiteral("shared")).toBool(true)))
            return fail(QStringLiteral("not_found"), QStringLiteral("memory not found"));
        return ok(QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("memory.timeline")) {
        QJsonArray a;
        for (const MemoryEpisode &e : m_memory.timeline(acc, s_(p, "session"), s_(p, "kind"),
                                                        p.value(QStringLiteral("limit")).toInt(50), s_(p, "q")))
            a.append(e.toJson());
        return ok(QJsonObject{{QStringLiteral("episodes"), a}});
    }
    if (m == QStringLiteral("memory.usage") || m == QStringLiteral("memory.compactions")) {
        const QString sid = s_(p, "session").isEmpty() ? callerSid : s_(p, "session");
        if (!human && sid != callerSid)
            return fail(QStringLiteral("forbidden"), QStringLiteral("only this session's own records"));
        if (m == QStringLiteral("memory.compactions"))
            return ok(QJsonObject{{QStringLiteral("compactions"), m_memory.compactions(sid)}});
        // "Why did it know that?" — each injected item with its reason + text.
        QJsonArray rows;
        for (const QJsonValue &v : m_memory.usage(sid, p.value(QStringLiteral("limit")).toInt(200))) {
            QJsonObject o = v.toObject();
            const QString id = s_(o, "id");
            if (auto r = m_memory.get(id))
                o.insert(QStringLiteral("text"), r->text), o.insert(QStringLiteral("kind"), r->kind),
                    o.insert(QStringLiteral("provenance"), r->provenance);
            else if (id == QStringLiteral("goal"))
                o.insert(QStringLiteral("text"), QStringLiteral("the session goal"));
            rows.append(o);
        }
        return ok(QJsonObject{{QStringLiteral("usage"), rows}, {QStringLiteral("session_id"), sid}});
    }
    if (m == QStringLiteral("memory.life")) {
        QJsonObject groups;
        for (const MemoryRow &r : m_memory.listFor(human ? MemoryAccess::user() : acc, 0, lifeKinds())) {
            if (r.owner != QStringLiteral("exec") && r.owner != QString())
                continue;
            QJsonArray g = groups.value(r.kind).toArray();
            g.append(r.toJson());
            groups.insert(r.kind, g);
        }
        return ok(QJsonObject{{QStringLiteral("life"), groups}});
    }
    if (m == QStringLiteral("memory.session_context") || m == QStringLiteral("memory.project_instructions")) {
        // E16.18: project context for a laptop Claude Code / Codex session.
        // Only project-scoped and engineering/procedural memories go out —
        // never a bot's private memory, never the user's personal facts.
        const QString project = s_(p, "project");
        if (project.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("project is required"));
        QStringList lines, eng;
        for (const MemoryRow &r : m_memory.listFor(MemoryAccess::user(), 0)) {
            if (!r.shared || (!r.owner.isEmpty() && !r.shared))
                continue;
            const bool inProject = (r.scope == QStringLiteral("project") && r.entityRef.compare(project, Qt::CaseInsensitive) == 0) ||
                                   r.tags.contains(QStringLiteral("project:") + project, Qt::CaseInsensitive);
            if (!inProject)
                continue;
            if (r.domain == QStringLiteral("personal") || r.kind == QStringLiteral("person") || r.kind == QStringLiteral("preference"))
                continue;
            const QString line = (r.kind == QStringLiteral("engineering")
                                      ? (r.verified ? QStringLiteral("[verified] ") : QStringLiteral("[hypothesis] "))
                                      : QString()) + r.text.simplified();
            (r.kind == QStringLiteral("engineering") ? eng : lines) << QStringLiteral("- ") + line;
        }
        QString md = QStringLiteral("## Cindro project memory: %1\n").arg(project);
        if (!lines.isEmpty())
            md += QStringLiteral("\n### Project notes\n") + lines.join(QLatin1Char('\n')) + QLatin1Char('\n');
        if (!eng.isEmpty())
            md += QStringLiteral("\n### Engineering findings (check these before you change related code)\n") +
                  eng.join(QLatin1Char('\n')) + QLatin1Char('\n');
        if (lines.isEmpty() && eng.isEmpty())
            md += QStringLiteral("\n(nothing stored for this project yet — memory_capture what you learn)\n");
        if (m == QStringLiteral("memory.project_instructions"))
            md = QStringLiteral("<!-- cindro:memory:begin (generated from Cindro project memory; edits here are overwritten) -->\n") +
                 md + QStringLiteral("<!-- cindro:memory:end -->\n");
        return ok(QJsonObject{{QStringLiteral("markdown"), md}, {QStringLiteral("project"), project},
                              {QStringLiteral("items"), int(lines.size() + eng.size())}});
    }
    if (m == QStringLiteral("memory.settings.get")) {
        QJsonObject settings = m_memSettings;
        settings.remove(QStringLiteral("worker_workspaces"));
        return ok(settings);
    }
    if (m == QStringLiteral("memory.settings.set")) {
        const bool wasEmb = m_memSettings.value(QStringLiteral("embeddings")).toBool();
        for (const QString &k : {QStringLiteral("embeddings"), QStringLiteral("retention_days"), QStringLiteral("never_store")})
            if (p.contains(k))
                m_memSettings.insert(k, p.value(k));
        saveMemorySettings();
        if (!wasEmb && m_memSettings.value(QStringLiteral("embeddings")).toBool())
            for (const MemoryRow &r : m_memory.listFor(MemoryAccess::user(), 0))
                m_memory.setEmbedding(r.id, m_embedder.embed(r.text));
        sweepMemoryRetention();
        return ok(m_memSettings);
    }
    if (m == QStringLiteral("memory.export")) {
        QJsonArray eps;
        for (const MemoryEpisode &e : m_memory.timeline(MemoryAccess::user(), QString(), QString(), 100000))
            eps.append(e.toJson());
        return ok(QJsonObject{{QStringLiteral("version"), 2},
                              {QStringLiteral("exported_at"), QDateTime::currentMSecsSinceEpoch()},
                              {QStringLiteral("memories"), rowsJson(m_memory.listFor(MemoryAccess::user(), 0, {}, QString(), true))},
                              {QStringLiteral("episodes"), eps}});
    }
    if (m == QStringLiteral("memory.bots")) {
        // "What each bot remembers": counts per owner (private vs shared).
        QJsonObject per;
        for (const MemoryRow &r : m_memory.listFor(human ? MemoryAccess::user() : acc, 0)) {
            const QString o = r.owner.isEmpty() ? QStringLiteral("user") : r.owner;
            QJsonObject c = per.value(o).toObject();
            c.insert(r.shared ? QStringLiteral("shared") : QStringLiteral("private"),
                     c.value(r.shared ? QStringLiteral("shared") : QStringLiteral("private")).toInt() + 1);
            per.insert(o, c);
        }
        return ok(QJsonObject{{QStringLiteral("owners"), per}});
    }
    if (m == QStringLiteral("history.expand")) {
        // E16.16: the exact original turns / tool output behind a summary.
        const QString sid = s_(p, "session").isEmpty() ? callerSid : s_(p, "session");
        if (sid.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("session is required"));
        if (!human) {
            const auto row = m_store.get(sid);
            if ((row && isManagedNativeWorker(*row)) || (sid != callerSid && botOf(sid) != acc.bot))
                return fail(QStringLiteral("forbidden"), QStringLiteral("This conversation is private."));
        }
        const int from = p.value(QStringLiteral("from_seq")).toInt(-1);
        const int to = p.value(QStringLiteral("to_seq")).toInt(-1);
        const QString q = s_(p, "q").trimmed();
        const int limit = qBound(1, p.value(QStringLiteral("limit")).toInt(40), 200);
        QJsonArray out;
        for (const StoredEvent &e : m_store.listEvents(sid)) {
            if (from >= 0 && e.seq < from)
                continue;
            if (to >= 0 && e.seq > to)
                break;
            const auto k = e.ev.kind;
            if (k != NormalizedBrainEvent::Kind::Message && k != NormalizedBrainEvent::Kind::ToolCall &&
                k != NormalizedBrainEvent::Kind::ToolResult)
                continue;
            QJsonObject o = e.ev.fields;
            o.insert(QStringLiteral("seq"), e.seq);
            o.insert(QStringLiteral("kind"), NormalizedBrainEvent::kindToString(k));
            o.insert(QStringLiteral("ts"), e.ts);
            if (!q.isEmpty() && !QString::fromUtf8(QJsonDocument(o).toJson(QJsonDocument::Compact)).contains(q, Qt::CaseInsensitive))
                continue;
            out.append(o);
            if (out.size() >= limit)
                break;
        }
        return ok(QJsonObject{{QStringLiteral("session_id"), sid}, {QStringLiteral("events"), out}});
    }
    if (m == QStringLiteral("context.budget")) {
        const QString sid = s_(p, "session").isEmpty() ? callerSid : s_(p, "session");
        QJsonObject meter = m_ctxMeter.value(sid);
        if (meter.isEmpty()) {
            const auto row = m_store.get(sid);
            if (!row)
                return fail(QStringLiteral("not_found"), QStringLiteral("no such session"));
            const int window = TokenEstimator::contextWindow(row->brain, row->model);
            int hist = 0;
            for (const StoredEvent &e : m_store.listEvents(sid))
                if (e.ev.kind == NormalizedBrainEvent::Kind::Message)
                    hist += TokenEstimator::estimate(e.ev.fields.value(QStringLiteral("text")).toString()) + 4;
            meter = QJsonObject{{QStringLiteral("session_id"), sid}, {QStringLiteral("window"), window},
                                {QStringLiteral("budget"), ContextBudget::forWindow(window).toJson()},
                                {QStringLiteral("history_tokens_est"), hist}, {QStringLiteral("used_tokens"), hist},
                                {QStringLiteral("memory_tokens"), 0},
                                {QStringLiteral("percent"), window > 0 ? qMin(100, int(100.0 * hist / window)) : 0}};
        }
        meter.insert(QStringLiteral("compactions"), int(m_memory.isOpen() ? m_memory.compactions(sid).size() : 0));
        return ok(meter);
    }
    if (m == QStringLiteral("session.switch_brain")) {
        // E16.11: move a conversation to another brain without losing the task.
        const QString sid = s_(p, "session_id");
        const QString to = s_(p, "brain");
        static const QStringList brains = {QStringLiteral("claude"), QStringLiteral("codex"), QStringLiteral("api")};
        if (!brains.contains(to))
            return fail(QStringLiteral("bad_request"), QStringLiteral("brain must be claude | codex | api"));
        const auto row = m_store.get(sid);
        if (!row)
            return fail(QStringLiteral("not_found"), QStringLiteral("no such session"));
        if (isExecutiveSetup(*row))
            return fail(QStringLiteral("bad_request"), QStringLiteral("Switch models from the executive setup picker."));
        const QString model = s_(p, "model").isEmpty() ? coerceModelForBrain(to, {}) : s_(p, "model");
        if (row->brain == to && row->model == model)
            return ok(QJsonObject{{QStringLiteral("ok"), true}, {QStringLiteral("brain"), to},
                                  {QStringLiteral("model"), model}});
        if (Brain *b = m_brains.value(sid, nullptr); b && b->isBusy())
            return fail(QStringLiteral("busy"), QStringLiteral("wait for the current turn to finish (or stop it)"));
        if (!switchSessionModel(*row, to, model))
            return fail(QStringLiteral("store_error"), m_store.lastError());
        // A deliberate per-conversation switch stays in effect until the user
        // changes the bot's configured profile again.
        QJsonObject sessions = m_memSettings.value(QStringLiteral("session_profiles")).toObject();
        if (const auto bot = m_team.bot(row->standingBotId)) {
            const auto profile = profileForBot(*bot);
            sessions.insert(sid, QJsonObject{{QStringLiteral("manual"), profile ? profile->toJson() : QJsonObject()}});
        } else {
            sessions.remove(sid);
        }
        m_sessionProfile.remove(sid);
        m_memSettings.insert(QStringLiteral("session_profiles"), sessions);
        saveMemorySettings();
        const QString pkg = m_handoff.value(sid);
        return ok(QJsonObject{{QStringLiteral("ok"), true}, {QStringLiteral("brain"), to},
                              {QStringLiteral("model"), model}, {QStringLiteral("handoff"), pkg},
                              {QStringLiteral("handoff_tokens"), TokenEstimator::estimate(pkg)}});
    }
    return fail(QStringLiteral("unknown_method"), QStringLiteral("unknown method: ") + m);
}

bool ControlServer::switchSessionModel(const SessionRow &row, const QString &to, const QString &model)
{
    const QString sid = row.id;
    const QJsonArray transcript = sessionTranscript(sid, 0);
    QJsonArray asMsgs;
    for (const QJsonValue &v : transcript)
        asMsgs.append(QJsonObject{{QStringLiteral("role"), v.toObject().value(QStringLiteral("role"))},
                                  {QStringLiteral("content"), v.toObject().value(QStringLiteral("text"))}});
    HandoffInputs in;
    in.fromBrain = row.brain + (row.model.isEmpty() ? QString() : QStringLiteral(" (") + row.model + QStringLiteral(")"));
    in.toBrain = to + (model.isEmpty() ? QString() : QStringLiteral(" (") + model + QStringLiteral(")"));
    in.goal = row.goals;
    in.compacted = Compactor::compact(asMsgs);
    QJsonArray recent;
    for (int i = qMax(0, int(transcript.size()) - 12); i < transcript.size(); ++i)
        recent.append(transcript.at(i));
    in.recentMessages = recent;
    const int window = TokenEstimator::contextWindow(to, model);
    const QString pkg = buildHandoff(in, qBound(800, window / 20, 8000));
    if (!m_store.updateBrain(sid, to, model))
        return false;
    if (Brain *b = m_brains.take(sid)) {
        b->cancel();
        b->deleteLater();
    }
    m_policyGuided.remove(sid); // the new brain gets the rules again
    m_coworkGuided.remove(sid);
    QJsonObject epochs = m_memSettings.value(QStringLiteral("epochs")).toObject();
    epochs.insert(sid, epochs.value(sid).toInt() + 1);
    m_memSettings.insert(QStringLiteral("epochs"), epochs);
    saveMemorySettings();
    m_ctxMeter.remove(sid);
    m_handoff.insert(sid, pkg);
    MemoryEpisode e;
    e.sessionId = sid;
    e.bot = botOf(sid);
    e.kind = QStringLiteral("handoff");
    e.title = QStringLiteral("Switched %1 → %2").arg(in.fromBrain, in.toBrain);
    e.summary = in.goal;
    m_memory.addEpisode(e);
    return true;
}

} // namespace jarvis
