// E13 — the team: bot identities, specialists/workers, standing sessions,
// durable agent inboxes with ACLs, priority holds, tool activity labels and
// per-tool detail records, the bot panel. See docs/redesign/TEAM_DESIGN.md.

#include "ControlServer.h"

#include "jarvis/Brain.h"
#include "jarvis/Config.h"
#include "jarvis/DataPaths.h"
#include "jarvis/PolicyEngine.h"
#include "jarvis/Redactor.h"
#include "jarvis/ToolLabeler.h"

#include <algorithm>
#include <QDateTime>
#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QScopedValueRollback>
#include <QTimer>
#include <QUuid>
#include <sodium.h>

namespace jarvis {

namespace {
constexpr int kWorkerCap = 3;
constexpr int kInboxBatchSize = 8;
constexpr int kInboxWakeLimit = 4;
constexpr int kInboxHourLimit = 20;
constexpr int kInboxThreadLimit = 12;
bool isHumanActor(const QString &a) { return a == QStringLiteral("admin") || a.startsWith(QStringLiteral("device:")); }
QString str(const QJsonObject &o, const char *k) { return o.value(QString::fromLatin1(k)).toString(); }
std::optional<QStringList> queuedImageHashes(const QStringList &paths)
{
    QStringList hashes;
    for (const QString &path : paths) {
        const QFileInfo info(path);
        if (!info.isFile() || info.isSymLink() || info.size() > 32LL * 1024 * 1024)
            return std::nullopt;
        QFile file(path);
        if (!file.open(QIODevice::ReadOnly))
            return std::nullopt;
        QCryptographicHash hash(QCryptographicHash::Sha256);
        if (!hash.addData(&file))
            return std::nullopt;
        hashes << QString::fromLatin1(hash.result().toHex());
    }
    return hashes;
}
} // namespace

bool ControlServer::isTeamMethod(const QString &m)
{
    return m.startsWith(QStringLiteral("bots.")) || m.startsWith(QStringLiteral("inbox."))
           || m.startsWith(QStringLiteral("ledger.")) || m.startsWith(QStringLiteral("team."));
}

void ControlServer::initTeam()
{
    if (!m_team.open(dataDir() + QStringLiteral("/team.db"))) {
        qWarning("jarvisd: team store unavailable: %s", qPrintable(m_team.lastError()));
        return;
    }
    m_team.ensureExecutive();
    if (!m_team.recoverDeliveries())
        qWarning("jarvisd: could not recover interrupted inbox deliveries");
    // Existing AGENT.md agents become specialists (they were already in use, so
    // they keep normal policy: inherited global approval behavior).
    QSet<QString> templates;
    for (const auto &[slug, v] : m_team.held(QStringLiteral("worker_template")))
        templates.insert(slug);
    for (const AgentRow &a : m_agents.list()) {
        const QString slug = AgentStore::slug(a.fm.name);
        if (m_team.bot(slug) || templates.contains(slug))
            continue;
        BotRow b;
        b.slug = slug;
        b.name = a.fm.name;
        b.kind = QStringLiteral("specialist");
        b.parentId = QStringLiteral("exec");
        b.colour = a.fm.color.isEmpty() ? QStringLiteral("#9AA0A6") : a.fm.color;
        b.personality = a.fm.description.left(160);
        b.stage = QStringLiteral("inherit");
        m_team.upsertBot(b);
    }
    // Adopt the newest surviving E13 standing session for each bot. Other
    // transcripts keep their original session IDs, events and search index.
    QSet<QString> migrated;
    for (const auto &[id, value] : m_team.held(QStringLiteral("standing_migrated")))
        if (value.value(QStringLiteral("done")).toBool())
            migrated.insert(id);
    for (const BotRow &b : m_team.bots(/*includeArchived=*/true, /*includeWorkers=*/false)) {
        if (migrated.contains(b.id))
            continue;
        if (m_store.standingSession(b.id).isEmpty()) {
            for (const QString &sid : m_team.legacyStandingSessions(b.id)) {
                if (m_store.adoptStandingSession(b.id, sid))
                    break;
            }
        }
        m_team.putHeld(QStringLiteral("standing_migrated"), b.id, QJsonObject{{QStringLiteral("done"), true}});
    }
    // Server mode: never mirror agents into the server user's ~/.claude/agents.
    if (m_config.isServer())
        m_agents.setMirrorToCli(false);
    for (const auto &[bot, v] : m_team.held(QStringLiteral("hidden_suggestions")))
        for (const QJsonValue &x : v.value(QStringLiteral("ids")).toArray())
            m_hiddenSuggestions[bot] << x.toString();
    restoreHeldQueues();
    reportStoppedPendingTurns();
    auto *t = new QTimer(this);
    t->setInterval(2000);
    connect(t, &QTimer::timeout, this, [this] {
        syncHeldQueues();
        reportStoppedPendingTurns();
        deliverInbox();
        reapResolvedApprovals();
    });
    t->start();
}

QString ControlServer::botOf(const QString &sid)
{
    if (sid.isEmpty() || !m_team.isOpen())
        return QString();
    const QString standing = m_store.standingBot(sid);
    return standing.isEmpty() ? m_team.botForSession(sid) : standing;
}

std::optional<BotRow> ControlServer::botRowOf(const QString &sid)
{
    const QString id = botOf(sid);
    return id.isEmpty() ? std::nullopt : m_team.bot(id);
}

void ControlServer::bindSessionBot(const QString &sid, const QString &agentName, const QString &parentSid,
                                   const QString &standingBotId)
{
    if (!m_team.isOpen())
        return;
    if (!parentSid.isEmpty()) {
        // A dispatched child = a temporary WORKER of the parent's bot.
        const auto parent = botRowOf(parentSid);
        BotRow w;
        w.kind = QStringLiteral("worker");
        w.parentId = parent ? parent->id : QStringLiteral("exec");
        w.name = agentName.isEmpty() ? QStringLiteral("worker") : agentName;
        w.slug = AgentStore::slug(agentName);
        w.body = QStringLiteral("blob");
        w.colour = parent ? parent->colour : QStringLiteral("#9AA0A6");
        w.stage = parent ? parent->stage : QStringLiteral("inherit");
        w.stageSource = parent ? parent->stageSource : QStringLiteral("global");
        w.trustDomain = parent ? parent->trustDomain : QStringLiteral("personal");
        w.memoryScope = parent ? parent->memoryScope : QStringLiteral("bot:exec"); // reads the parent's memory
        w.id = TeamStore::newBotId();
        m_team.upsertBot(w);
        m_team.bindSession(sid, w.id, QStringLiteral("worker"));
        return;
    }
    std::optional<BotRow> b;
    if (!agentName.isEmpty())
        b = m_team.bot(AgentStore::slug(agentName));
    const QString botId = standingBotId.isEmpty() ? (b ? b->id : QStringLiteral("exec")) : standingBotId;
    m_team.bindSession(sid, botId, standingBotId.isEmpty() ? QStringLiteral("chat") : QStringLiteral("standing"));
}

QString ControlServer::ensureStanding(const QString &botId, QString *err)
{
    const auto b = m_team.bot(botId);
    if (!b || b->archived || b->kind == QStringLiteral("worker")) {
        if (err)
            *err = QStringLiteral("only an active executive or specialist has a standing session");
        return QString();
    }
    const QString existing = m_store.standingSession(b->id);
    if (!existing.isEmpty())
        return existing;
    QString profile = QStringLiteral("coder");
    if (!b->slug.isEmpty())
        if (auto def = m_agents.get(b->slug); def && !def->fm.profile.isEmpty())
            profile = def->fm.profile;
    const QString sid = createSession(profile, {}, {}, b->workspaceRoot, b->name, err, QStringLiteral("agent"), {},
                                      b->kind == QStringLiteral("executive") ? QString() : b->slug,
                                      {}, {}, false, b->id);
    // The unique index arbitrates any overlapping inserts. A failed brain or
    // desktop initialization also leaves the standing transcript available.
    return sid.isEmpty() ? m_store.standingSession(b->id) : sid;
}

// Who may message whom (TEAM_DESIGN §5): parent <-> child, anyone <-> the
// executive, or an explicit link the user made. The user may message anyone.
QString ControlServer::inboxRefusal(const QString &from, const QString &to)
{
    const auto t = to == QStringLiteral("user") ? std::optional<BotRow>{} : m_team.bot(to);
    if (to != QStringLiteral("user") && (!t || t->archived))
        return QStringLiteral("that bot is unavailable");
    if (from == QStringLiteral("user") || from == QStringLiteral("system"))
        return QString();
    const auto f = m_team.bot(from);
    if (!f || f->archived || from == to)
        return QStringLiteral("choose a different active teammate");
    if (to == QStringLiteral("user"))
        return QString();
    const QString fromDomain = inboxDomain(f->id);
    if (fromDomain != QStringLiteral("executive") && fromDomain != inboxDomain(t->id))
        return QStringLiteral("this teammate belongs to another trust domain");
    if (to == QStringLiteral("exec") || from == QStringLiteral("exec") ||
        f->parentId == t->id || t->parentId == f->id || m_team.linked(f->id, t->id))
        return QString();
    return QStringLiteral("%1 and %2 aren't linked — ask the user to link them").arg(f->name, t->name);
}

QString ControlServer::inboxDomain(const QString &id)
{
    const QString standing = m_store.standingSession(id);
    if (!standing.isEmpty())
        return agentDesktopDomain(standing);
    const QString domain = m_domains.domainOf(QStringLiteral("agent"), id);
    if (!domain.isEmpty())
        return domain;
    const auto bot = m_team.bot(id);
    return bot && !bot->trustDomain.isEmpty() ? bot->trustDomain : QStringLiteral("personal");
}

void ControlServer::deliverInbox()
{
    if (!m_team.isOpen() || m_emergency.isEngaged() || m_deliveringInbox)
        return;
    const QScopedValueRollback delivering(m_deliveringInbox, true);
    QHash<QString, QVector<InboxMessage>> batches;
    QStringList targets;
    const bool quietHours = ProactiveStore::quietUntil(deliveryPolicy(), QDateTime::currentMSecsSinceEpoch()) > 0;
    constexpr int pageSize = 100;
    auto messages = m_team.queued(pageSize, m_inboxCursor);
    m_inboxCursor = messages.size() == pageSize ? messages.back().id : 0;
    const auto urgent = [](const InboxMessage &message) {
        return message.from == QStringLiteral("user") && message.wake == QStringLiteral("urgent");
    };
    std::stable_sort(messages.begin(), messages.end(), [&](const InboxMessage &left, const InboxMessage &right) {
        return urgent(left) && !urgent(right);
    });
    for (const InboxMessage &m : messages) {
        if (!inboxRefusal(m.from, m.toAgent).isEmpty()) {
            m_team.holdDelivery(m.id);
            continue;
        }
        if (m.toAgent == QStringLiteral("user")) {
            // Escalations / messages for the user: the surfaces show them.
            if (!m_team.markDelivered(m.id))
                continue;
            broadcastAdminEvent(QStringLiteral("inbox.message"), m.toJson());
            m_notify.notify(QStringLiteral("Message from %1").arg(m_team.bot(m.from) ? m_team.bot(m.from)->name : m.from),
                            m.body.left(200));
            continue;
        }
        if (m.wake == QStringLiteral("quiet")) {
            if (m_team.markDelivered(m.id)) {
                auto event = m.toJson();
                event.insert(QStringLiteral("state"), QStringLiteral("delivered"));
                broadcastAdminEvent(QStringLiteral("inbox.delivered"), event);
            }
            continue;
        }
        if (quietHours && !urgent(m))
            continue;
        QString target = m.toSession;
        if (target.isEmpty()) {
            QString err;
            target = ensureStanding(m.toAgent, &err);
            if (target.isEmpty())
                continue;
        }
        if (botOf(target) != m.toAgent || m_userStopped.contains(target))
            continue;
        Brain *brain = m_brains.value(target, nullptr);
        if ((brain && brain->isBusy()) || m_injectionHeld.contains(target) || isActiveOnboarding(target))
            continue;
        if (!batches.contains(target))
            targets << target;
        auto &batch = batches[target];
        if (batch.size() < kInboxBatchSize)
            batch << m;
    }
    int wakes = 0;
    for (const QString &target : std::as_const(targets)) {
        if (wakes >= kInboxWakeLimit)
            break;
        const auto &batch = batches[target];
        const QString bot = batch.first().toAgent;
        if (!admitWork(urgent(batch.first()) ? QStringLiteral("urgent") : QStringLiteral("background"), bot,
                       QStringLiteral("Teammate inbox"), nullptr).admit)
            continue;
        QJsonArray events;
        for (const auto &m : batch) {
            if (!m_team.claimDelivery(m.id, bot))
                continue;
            const auto sender = m_team.bot(m.from);
            auto event = m.toJson();
            event.insert(QStringLiteral("message_id"), m.id);
            event.insert(QStringLiteral("id"), QStringLiteral("teammate:%1").arg(m.id));
            event.insert(QStringLiteral("type"), QStringLiteral("teammate.message.received"));
            event.insert(QStringLiteral("source"), m.from == QStringLiteral("user") ? QStringLiteral("human_inbox")
                                                : m.from == QStringLiteral("system") ? QStringLiteral("core")
                                                : QStringLiteral("teammate"));
            event.insert(QStringLiteral("sender_name"), Redactor::redact(sender ? sender->name : m.from));
            event.insert(QStringLiteral("state"), QStringLiteral("dispatching"));
            const bool workspaceConflict = m.from == QStringLiteral("system") &&
                m.thread.startsWith(QStringLiteral("workspace-conflicts:"));
            if (!workspaceConflict && !m_store.hasTeammateMessage(target, m.id) &&
                !m_store.hasUserMessage(target, QStringLiteral("inbox-%1").arg(m.id))) {
                auto transcript = NormalizedBrainEvent::message(QStringLiteral("teammate"), Redactor::redact(m.body));
                for (const char *key : {"sender_name", "from", "to_agent", "thread", "task_id", "source"})
                    transcript.fields.insert(QLatin1String(key), event.value(QLatin1String(key)));
                transcript.fields.insert(QStringLiteral("sender_id"), m.from);
                transcript.fields.insert(QStringLiteral("inbox_message_id"), m.id);
                transcript.fields.insert(QStringLiteral("inbox_kind"), m.kind);
                if (publishLifecycleEvent(target, transcript) < 0) {
                    m_team.finishDelivery(m.id, bot, false);
                    continue;
                }
            }
            events.append(event);
        }
        if (events.isEmpty())
            continue;
        QString error;
        if (sendStructuredTurn(target, events, &error))
            ++wakes;
        else
            finishInboxStructuredTurn(target, events, false);
    }
}

void ControlServer::finishInboxStructuredTurn(const QString &sid, const QJsonArray &events, bool success)
{
    const QString bot = botOf(sid);
    if (bot.isEmpty())
        return;
    for (const auto &value : events) {
        auto event = value.toObject();
        if (str(event, "type") != QStringLiteral("teammate.message.received") || str(event, "to_agent") != bot)
            continue;
        const qint64 id = event.value(QStringLiteral("message_id")).toInteger();
        const QString state = m_team.finishDelivery(id, bot, success);
        if (state != QStringLiteral("delivered") && state != QStringLiteral("acked") && state != QStringLiteral("held"))
            continue;
        event.insert(QStringLiteral("event_id"), event.value(QStringLiteral("id")));
        event.insert(QStringLiteral("id"), id);
        event.insert(QStringLiteral("state"), state);
        if (state != QStringLiteral("held"))
            broadcastAdminEvent(QStringLiteral("inbox.delivered"), event);
        else {
            broadcastAdminEvent(QStringLiteral("inbox.delivery.held"), event);
            m_audit.record(QStringLiteral("inbox.delivery"), false, QStringLiteral("low"),
                           QStringLiteral("Message %1 remains available in the bot's inbox after repeated provider errors").arg(id), sid);
        }
    }
}

QJsonObject ControlServer::heldTurnPayload(const QString &sessionId, const HeldTurn &turn) const
{
    QJsonObject data{{QStringLiteral("text"), turn.text},
                     {QStringLiteral("images"), QJsonArray::fromStringList(turn.images)},
                     {QStringLiteral("source"), turn.source},
                     {QStringLiteral("schedule_id"), turn.scheduleId},
                     {QStringLiteral("message_id"), turn.messageId},
                     {QStringLiteral("time_zone"), turn.clientTimeZone},
                     {QStringLiteral("queue_id"), turn.queueId}};
    // Omit defaults so existing v1 signatures remain valid after upgrade.
    if (!turn.actor.isEmpty()) data.insert(QStringLiteral("actor"), turn.actor);
    if (turn.replaceTaskScope) data.insert(QStringLiteral("replace_task_scope"), true);
    if (!turn.browserContext.isEmpty()) data.insert(QStringLiteral("browser_context"), turn.browserContext);
    if (!turn.author.isEmpty()) {
        data.insert(QStringLiteral("proof_version"), 1);
        data.insert(QStringLiteral("session_id"), sessionId);
        data.insert(QStringLiteral("author"), turn.author);
        data.insert(QStringLiteral("image_sha256"), QJsonArray::fromStringList(turn.imageHashes));
    }
    return data;
}

bool ControlServer::sealHeldTurn(const QString &sessionId, HeldTurn &turn)
{
    if (turn.source != QStringLiteral("user"))
        return true;
    const QString actor = currentActor();
    const auto device = actor.startsWith(QStringLiteral("device:")) ? m_deviceReg.get(actor.mid(7)) : std::nullopt;
    const bool human = actor == QStringLiteral("admin") || (device && (device->role == QStringLiteral("phone") || device->role == QStringLiteral("client")));
    if (!human)
        return false;
    const auto hashes = queuedImageHashes(turn.images);
    if (!hashes)
        return false;
    turn.imageHashes = *hashes;
    turn.author = actor;
    const QJsonObject signedData{{QStringLiteral("domain"), QStringLiteral("cindro.pending-user-turn.v1")},
                                 {QStringLiteral("turn"), heldTurnPayload(sessionId, turn)}};
    turn.proof = QString::fromLatin1(m_deviceReg.signWithIdentity(QJsonDocument(signedData).toJson(QJsonDocument::Compact)).toBase64());
    return !turn.proof.isEmpty();
}

std::optional<QString> ControlServer::verifiedHeldTurnActor(const QString &sessionId, const QJsonObject &data) const
{
    const QString author = data.value(QStringLiteral("author")).toString();
    const QString proof = data.value(QStringLiteral("proof")).toString();
    if (author.isEmpty() && proof.isEmpty() && !data.contains(QStringLiteral("proof_version")))
        return data.value(QStringLiteral("source")).toString() == QStringLiteral("user")
            ? std::optional<QString>{} : std::optional<QString>{QString()};
    if (author.isEmpty() || proof.isEmpty() || data.value(QStringLiteral("proof_version")).toInt() != 1 ||
        data.value(QStringLiteral("session_id")).toString() != sessionId || data.value(QStringLiteral("source")).toString() != QStringLiteral("user"))
        return std::nullopt;
    const auto device = author.startsWith(QStringLiteral("device:")) ? m_deviceReg.get(author.mid(7)) : std::nullopt;
    if (author != QStringLiteral("admin") && !(device && (device->role == QStringLiteral("phone") || device->role == QStringLiteral("client"))))
        return std::nullopt;
    QJsonObject payload = data;
    payload.remove(QStringLiteral("proof"));
    const QJsonObject signedData{{QStringLiteral("domain"), QStringLiteral("cindro.pending-user-turn.v1")},
                                 {QStringLiteral("turn"), payload}};
    const QByteArray bytes = QJsonDocument(signedData).toJson(QJsonDocument::Compact);
    const QByteArray sig = QByteArray::fromBase64(proof.toLatin1());
    const QByteArray pk = m_deviceReg.identityPublicKey();
    if (sig.size() != crypto_sign_BYTES || pk.size() != crypto_sign_PUBLICKEYBYTES ||
        crypto_sign_verify_detached(reinterpret_cast<const unsigned char *>(sig.constData()),
                                    reinterpret_cast<const unsigned char *>(bytes.constData()),
                                    static_cast<unsigned long long>(bytes.size()),
                                    reinterpret_cast<const unsigned char *>(pk.constData())) != 0)
        return std::nullopt;
    QStringList images;
    for (const auto &item : data.value(QStringLiteral("images")).toArray())
        images << item.toString();
    const auto hashes = queuedImageHashes(images);
    if (!hashes || QJsonArray::fromStringList(*hashes) != data.value(QStringLiteral("image_sha256")).toArray())
        return std::nullopt;
    return author;
}

void ControlServer::notifyHeldTurnUnverified(const QString &sessionId, const QJsonObject &data)
{
    const QByteArray digest = QCryptographicHash::hash(QJsonDocument(data).toJson(QJsonDocument::Compact), QCryptographicHash::Sha256).toHex();
    const QString id = QStringLiteral("queue-unverified:") + QString::fromLatin1(digest);
    const auto exists = m_store.userMessageExists(sessionId, id);
    if (!exists.has_value() || *exists)
        return;
    auto warning = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral(
        "A queued message could not be verified or its sending device was removed. It remains saved; cancel it and send it again if needed."));
    warning.fields.insert(QStringLiteral("source"), QStringLiteral("queue_recovery"));
    warning.fields.insert(QStringLiteral("message_id"), id);
    warning.fields.insert(QStringLiteral("recovery_state"), QStringLiteral("unverified"));
    QString raw;
    bool found = false;
    if (m_team.readHeldRaw(QStringLiteral("pending_turn"), sessionId, &raw, &found) && found &&
        QJsonDocument::fromJson(raw.toUtf8()).object() == data)
        warning.fields.insert(QStringLiteral("queue_token"), pendingTurnToken(sessionId, raw));
    publishLifecycleEvent(sessionId, warning);
    notifyPendingTurnChanged(sessionId);
}

QString ControlServer::pendingTurnToken(const QString &sessionId, const QString &raw) const
{
    QByteArray material("cindro.pending-turn.v1\0", 23);
    material += sessionId.toUtf8();
    material += '\0';
    material += raw.toUtf8();
    return QString::fromLatin1(QCryptographicHash::hash(material, QCryptographicHash::Sha256).toHex());
}

void ControlServer::notifyPendingTurnChanged(const QString &sessionId)
{
    broadcastAdminEvent(QStringLiteral("session.pending.changed"), {{QStringLiteral("session_id"), sessionId}});
}

bool ControlServer::persistPendingTurn(const QString &sessionId)
{
    const auto it = m_pendingTurns.constFind(sessionId);
    if (!m_team.isOpen() || it == m_pendingTurns.cend())
        return false;
    const auto &turn = it.value();
    QJsonObject data = heldTurnPayload(sessionId, turn);
    if (!turn.proof.isEmpty())
        data.insert(QStringLiteral("proof"), turn.proof);
    if (m_heldTurnData.value(sessionId) != data &&
        !m_team.putHeld(QStringLiteral("pending_turn"), sessionId, data))
        return false;
    m_heldTurnData.insert(sessionId, data);
    m_heldSyncedTurns.insert(sessionId);
    return true;
}

void ControlServer::syncHeldQueues()
{
    if (!m_team.isOpen() || m_emergency.isEngaged())
        return;
    // Held follow-up turns + subagent wakes survive a restart (E13.03).
    QSet<QString> turns, wakes;
    for (auto it = m_pendingTurns.cbegin(); it != m_pendingTurns.cend(); ++it) {
        turns.insert(it.key());
        if (!persistPendingTurn(it.key()))
            qWarning("jarvisd: could not persist queued turn for %s", qPrintable(it.key()));
    }
    for (auto it = m_injectionHeld.cbegin(); it != m_injectionHeld.cend(); ++it)
        if (!it->queueId.isEmpty())
            turns.insert(it.key()); // approval must not discard a durable queued turn
    turns.unite(m_flushingPendingTurns);
    turns.unite(m_recoveryHeldSessions);
    for (const QString &k : std::as_const(m_heldSyncedTurns))
        if (!turns.contains(k)) {
            const bool removed = m_heldTurnData.contains(k) && m_team.dropHeldIfEquals(QStringLiteral("pending_turn"), k, m_heldTurnData.value(k));
            const auto exists = removed ? std::optional<bool>(false) : m_team.heldExists(QStringLiteral("pending_turn"), k);
            if (exists.has_value() && !*exists) {
                m_heldTurnData.remove(k);
                if (removed) notifyPendingTurnChanged(k);
            } else {
                turns.insert(k); // retain tracking and retry rather than forget a stale record
            }
        }
    for (auto it = m_subagentPendingWake.cbegin(); it != m_subagentPendingWake.cend(); ++it) {
        wakes.insert(it.key());
        if (!m_heldSyncedWakes.contains(it.key()))
            m_team.putHeld(QStringLiteral("subagent_wake"), it.key(), QJsonObject{{QStringLiteral("parent"), it.value()}});
    }
    for (const QString &k : std::as_const(m_heldSyncedWakes))
        if (!wakes.contains(k) && !m_team.dropHeld(QStringLiteral("subagent_wake"), k))
            wakes.insert(k);
    m_heldSyncedTurns = turns;
    m_heldSyncedWakes = wakes;
}

void ControlServer::reportStoppedPendingTurns()
{
    const auto stopped = m_team.unreportedStoppedTurns();
    if (!stopped) return;
    for (const auto &[id, sid] : *stopped) {
        if (!m_store.get(sid)) continue;
        const QString messageId = QStringLiteral("emergency-queued:") + QString::number(id);
        const auto exists = m_store.userMessageExists(sid, messageId);
        if (!exists) continue;
        if (!*exists) {
            auto notice = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral(
                "Emergency stop retired a queued message. If it may already have started, check its work before retrying."));
            notice.fields.insert(QStringLiteral("source"), QStringLiteral("queue_recovery"));
            notice.fields.insert(QStringLiteral("message_id"), messageId);
            if (publishLifecycleEvent(sid, notice) < 0) continue;
        }
        if (m_team.markStoppedTurnReported(id)) notifyPendingTurnChanged(sid);
    }
}

void ControlServer::restoreHeldQueues()
{
    for (const auto &[child, v] : m_team.held(QStringLiteral("subagent_wake"))) {
        m_subagentPendingWake.insert(child, v.value(QStringLiteral("parent")).toString());
        m_heldSyncedWakes.insert(child);
    }
    const auto turns = m_team.held(QStringLiteral("pending_turn"));
    if (turns.isEmpty())
        return;
    for (const auto &[sid, value] : turns) {
        m_heldTurnData.insert(sid, value);
        m_heldSyncedTurns.insert(sid);
        m_recoveryHeldSessions.insert(sid);
    }
    // Keep a held turn when dispatch fails. It can be retried on a later
    // restart instead of being silently discarded before admission.
    QTimer::singleShot(3000, this, [this, turns] {
        for (const auto &[sid, v] : turns) {
            if (m_userStopped.contains(sid))
                continue;
            if (!m_team.heldEquals(QStringLiteral("pending_turn"), sid, v)) {
                // A noncanonical stored value cannot pass the compare-and-swap
                // check. Distinguish it from a genuinely replaced entry so the
                // user sees why the unchanged entry remains held.
                for (const auto &[key, current] : m_team.held(QStringLiteral("pending_turn")))
                    if (key == sid && current == v) {
                        notifyHeldTurnUnverified(sid, v);
                        break;
                    }
                continue;
            }
            if (!m_store.get(sid)) {
                if (m_team.dropHeldIfEquals(QStringLiteral("pending_turn"), sid, v))
                    m_recoveryHeldSessions.remove(sid);
                continue;
            }
            const auto author = verifiedHeldTurnActor(sid, v);
            if (!author.has_value()) {
                qWarning("jarvisd: held turn for %s has invalid or revoked provenance", qPrintable(sid));
                notifyHeldTurnUnverified(sid, v);
                continue;
            }
            const QString queueId = str(v, "queue_id");
            const QString originalId = str(v, "message_id");
            const bool trackedUserTurn = str(v, "source") == QStringLiteral("user") && !queueId.isEmpty();
            const QString trackedId = originalId.isEmpty() ? QStringLiteral("queue:") + queueId : originalId;
            const auto recorded = trackedUserTurn ? m_store.userMessageExists(sid, trackedId) : std::optional<bool>(false);
            if (!recorded.has_value()) {
                qWarning("jarvisd: could not check held turn identity for %s", qPrintable(sid));
                continue;
            }
            if (!trackedUserTurn || *recorded) {
                // An older/untracked entry, or one whose user event was already
                // committed, may have reached the provider before Core stopped.
                // Never repeat its side effects automatically.
                auto warning = NormalizedBrainEvent::error(QStringLiteral(
                    "A queued message may have started before Core stopped. Check its actual work before retrying."));
                warning.fields.insert(QStringLiteral("recovery_state"), QStringLiteral("uncertain"));
                if (publishLifecycleEvent(sid, warning) >= 0 &&
                    m_team.dropHeldIfEquals(QStringLiteral("pending_turn"), sid, v)) {
                    m_recoveryHeldSessions.remove(sid);
                    m_heldTurnData.remove(sid);
                    m_heldSyncedTurns.remove(sid);
                    notifyPendingTurnChanged(sid);
                }
                continue;
            }
            QStringList images;
            for (const QJsonValue &x : v.value(QStringLiteral("images")).toArray())
                images << x.toString();
            QString err, disposition;
            if (m_flushingPendingTurns.contains(sid))
                continue;
            m_flushingPendingTurns.insert(sid);
            ActorScope actor(this, author->isEmpty() ? QStringLiteral("daemon") : *author);
            const bool sent = sendToSession(sid, str(v, "text"), images, &err, str(v, "source"), str(v, "schedule_id"),
                                            false, originalId, str(v, "time_zone"), &disposition, true, queueId,
                                            v.value(QStringLiteral("replace_task_scope")).toBool(), v.value(QStringLiteral("browser_context")).toObject());
            m_flushingPendingTurns.remove(sid);
            if (!sent) {
                qWarning("jarvisd: held turn for %s could not be restored: %s", qPrintable(sid), qPrintable(err));
                continue;
            }
            if (disposition == QStringLiteral("started") || disposition == QStringLiteral("already_recorded")) {
                if (m_team.dropHeldIfEquals(QStringLiteral("pending_turn"), sid, v)) {
                    m_recoveryHeldSessions.remove(sid);
                    m_heldTurnData.remove(sid);
                    m_heldSyncedTurns.remove(sid);
                    notifyPendingTurnChanged(sid);
                }
            } else if (disposition == QStringLiteral("queued")) {
                // The live pending queue now owns the newly saved record.
                m_recoveryHeldSessions.remove(sid);
            }
        }
    });
}

QJsonObject ControlServer::botFaceJson(const BotRow &b)
{
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QString state = QStringLiteral("idle");
    if (b.kind == QStringLiteral("executive")) {
        state = executiveFaceState();
    } else {
        static const QStringList urgency = {QStringLiteral("alert"), QStringLiteral("approval"), QStringLiteral("blocked"),
                                            QStringLiteral("using_tool"), QStringLiteral("working"),
                                            QStringLiteral("talking"), QStringLiteral("thinking"), QStringLiteral("listening"),
                                            QStringLiteral("surprised"), QStringLiteral("happy"), QStringLiteral("idle"),
                                            QStringLiteral("sleeping")};
        int best = urgency.indexOf(QStringLiteral("idle"));
        for (const QString &sid : m_team.sessionsForBot(b.id).mid(0, 20)) {
            const int i = urgency.indexOf(faceStateFor(sid, now));
            if (i >= 0)
                best = qMin(best, i);
        }
        state = urgency.value(best);
    }
    return QJsonObject{{QStringLiteral("body"), b.body}, {QStringLiteral("colour"), b.colour}, {QStringLiteral("state"), state}};
}

QJsonObject ControlServer::botPanel(const BotRow &b)
{
    // Everything here comes from the server; clients never invent panel data.
    QJsonObject p;
    p.insert(QStringLiteral("bot"), b.toJson());
    p.insert(QStringLiteral("face"), botFaceJson(b));
    const QStringList sids = m_team.sessionsForBot(b.id);
    const QString standing = m_store.standingSession(b.id);
    p.insert(QStringLiteral("standing_session_id"), standing);
    // Current activity: the newest tool label in any of its sessions.
    QJsonObject activity{{QStringLiteral("label"), QStringLiteral("Idle")}};
    for (const QString &sid : sids)
        if (Brain *br = m_brains.value(sid, nullptr); br && br->isBusy()) {
            activity = QJsonObject{{QStringLiteral("label"), m_lastToolLabel.value(sid, QStringLiteral("Thinking"))},
                                   {QStringLiteral("session_id"), sid}};
            break;
        }
    p.insert(QStringLiteral("activity"), activity);
    // Computer state + app (its own nested desktop when one is up).
    QJsonObject computer{{QStringLiteral("state"), QStringLiteral("none")}};
    for (const QString &sid : sids) {
        const AgentDesktopInfo d = agentDesktopFor(sid);
        if (d.up) {
            computer = QJsonObject{{QStringLiteral("state"), QStringLiteral("awake")},
                                   {QStringLiteral("session_id"), sid},
                                   {QStringLiteral("app"), m_lastToolLabel.value(sid)}};
            break;
        }
    }
    p.insert(QStringLiteral("computer"), computer);
    // Tasks: queue items its sessions run.
    QJsonArray tasks;
    const QSet<QString> sidSet(sids.cbegin(), sids.cend());
    for (const WorkItem &w : m_kanban.list(QString(), 200))
        if (!w.sessionId.isEmpty() && sidSet.contains(w.sessionId))
            tasks.append(QJsonObject{{QStringLiteral("id"), w.id}, {QStringLiteral("title"), w.title},
                                     {QStringLiteral("status"), w.status}});
    p.insert(QStringLiteral("tasks"), tasks);
    // Library: files (workspace root), memories (its private scope), skills.
    QJsonObject lib;
    QJsonArray files;
    if (!b.workspaceRoot.isEmpty())
        for (const QFileInfo &fi : QDir(b.workspaceRoot).entryInfoList(QDir::Files | QDir::Dirs | QDir::NoDotAndDotDot,
                                                                     QDir::Time).mid(0, 30))
            files.append(QJsonObject{{QStringLiteral("name"), fi.fileName()}, {QStringLiteral("dir"), fi.isDir()}});
    lib.insert(QStringLiteral("files"), files);
    lib.insert(QStringLiteral("root"), b.workspaceRoot); // E18.13 Files page
    int mems = 0;
    for (const MemoryRow &mr : m_memory.list(5000))
        if ((mr.scope == QStringLiteral("agent") && mr.entityRef == b.id) || mr.tags.contains(b.memoryScope))
            ++mems;
    lib.insert(QStringLiteral("memories"), mems);
    QJsonArray skills;
    for (const SkillRow &s : m_skills.list())
        skills.append(s.fm.name);
    lib.insert(QStringLiteral("skills"), skills);
    p.insert(QStringLiteral("library"), lib);
    // Voice & brain.
    QJsonObject vb;
    if (auto row = m_store.get(standing.isEmpty() ? sids.value(0) : standing)) {
        vb.insert(QStringLiteral("brain"), row->brain);
        vb.insert(QStringLiteral("model"), row->model);
    }
    const QJsonObject brainSettings = botModelSettings(b);
    vb.insert(QStringLiteral("profile_ref"), b.profileRef);
    vb.insert(QStringLiteral("provider"), brainSettings.value(QStringLiteral("provider")));
    vb.insert(QStringLiteral("model"), brainSettings.value(QStringLiteral("model")));
    vb.insert(QStringLiteral("voice"), b.voiceId.isEmpty() ? m_settings.ttsVoice() : b.voiceId);
    p.insert(QStringLiteral("voice_brain"), vb);
    // Suggestions: real pending work for this bot (queued messages, its asks),
    // minus those the user hid.
    const QStringList hidden = m_hiddenSuggestions.value(b.id);
    QJsonArray sugg;
    for (const InboxMessage &m : m_team.messages(b.id, QStringLiteral("queued"), 10)) {
        const QString id = QStringLiteral("msg-%1").arg(m.id);
        if (!hidden.contains(id))
            sugg.append(QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("kind"), QStringLiteral("message")},
                                    {QStringLiteral("text"), QStringLiteral("Read a %1 from %2").arg(m.kind, m.from)}});
    }
    for (auto it = m_pendingApprovals.cbegin(); it != m_pendingApprovals.cend(); ++it)
        if (sidSet.contains(it->sessionId) && !hidden.contains(it.key()))
            sugg.append(QJsonObject{{QStringLiteral("id"), it.key()}, {QStringLiteral("kind"), QStringLiteral("approval")},
                                    {QStringLiteral("text"), it->question.left(160)}});
    p.insert(QStringLiteral("suggestions"), sugg);
    return p;
}

// The acting bot: the engine acts for its own session's bot; a human names one.
QString ControlServer::callerBot(const QJsonObject &p)
{
    if (isHumanActor(currentActor()))
        return QStringLiteral("user");
    // Fail closed: an agent with no real, bound session is nobody (never the
    // executive). dispatchTeam refuses it everything but reading the roster.
    return botOf(str(p, "session_id"));
}

bool ControlServer::gatewayTeamAllowed(const SessionRow &row)
{
    return row.standingBotId == QStringLiteral("exec") &&
           m_store.standingSession(QStringLiteral("exec")) == row.id;
}

Response ControlServer::dispatchBrainTeam(const QString &sid, const QString &tool, const QJsonObject &args)
{
    const auto invalid = [](const QString &message) {
        return Response::failure(0, QStringLiteral("bad_request"), message);
    };
    if (tool == QStringLiteral("list_bots") && args.isEmpty())
        return dispatchTeam({0, QStringLiteral("bots.list"), {}});
    const auto validate = [&](const QStringList &fields) {
        for (auto it = args.constBegin(); it != args.constEnd(); ++it)
            if (!fields.contains(it.key()) || !it.value().isString() || Redactor::redact(it.value().toString()) != it.value().toString() ||
                MemoryStore::looksLikeCredential(it.value().toString()))
                return false;
        return true;
    };
    const QString personality = str(args, "personality").trimmed();
    if (personality.size() > 240)
        return invalid(QStringLiteral("Keep the personality under 240 characters."));
    if (tool == QStringLiteral("propose_specialist")) {
        const QString name = str(args, "name").trimmed();
        const QString duties = str(args, "responsibilities").trimmed();
        if (!validate({QStringLiteral("name"), QStringLiteral("personality"), QStringLiteral("responsibilities")}) ||
            name.isEmpty() || name.size() > 40 || name.contains(QLatin1Char('\n')) ||
            duties.isEmpty() || duties.size() > 4000)
            return invalid(QStringLiteral("Choose a name (up to 40 characters) and responsibilities (up to 4,000 characters)."));
        const QString slug = AgentStore::slug(name);
        if (slug.isEmpty() || m_team.bot(name) || m_team.bot(slug) || m_agents.get(slug))
            return invalid(QStringLiteral("Choose a unique specialist name."));
        const QJsonObject bot{{QStringLiteral("name"), name}, {QStringLiteral("personality"), personality}};
        const QJsonObject definition{{QStringLiteral("description"), personality},
                                     {QStringLiteral("system_prompt"), duties},
                                     {QStringLiteral("profile"), QStringLiteral("coder")}};
        return dispatchTeam({0, QStringLiteral("bots.hire"), {{QStringLiteral("session_id"), sid},
                             {QStringLiteral("bot"), bot}, {QStringLiteral("agent_def"), definition}}});
    }
    if (tool == QStringLiteral("set_specialist_model")) {
        if (!validate({QStringLiteral("id"), QStringLiteral("provider"), QStringLiteral("model"), QStringLiteral("effort")}))
            return invalid(QStringLiteral("Supply the specialist ID, provider, model and optional effort."));
        const auto bot = m_team.bot(str(args, "id"));
        if (!bot || bot->archived || bot->kind != QStringLiteral("specialist"))
            return invalid(QStringLiteral("Choose an active specialist."));
        ModelProfile profile;
        profile.roleKey = QStringLiteral("agent:") + bot->id;
        profile.provider = str(args, "provider");
        profile.model = str(args, "model");
        profile.effort = str(args, "effort");
        const auto capability = m_caps.find(profile.provider, profile.model);
        if (!capability)
            return invalid(QStringLiteral("Choose a model and provider available in Cindro."));
        profile.chatOnly = !capability->tools;
        return dispatchIntel({0, QStringLiteral("profile.propose"), {{QStringLiteral("session_id"), sid},
                              {QStringLiteral("profile"), profile.toJson()}}});
    }
    if (tool == QStringLiteral("configure_specialist")) {
        if (!validate({QStringLiteral("id"), QStringLiteral("personality")}) ||
            !args.contains(QStringLiteral("personality")))
            return invalid(QStringLiteral("Supply the specialist's ID and new personality."));
        const auto bot = m_team.bot(str(args, "id"));
        if (!bot || bot->archived || bot->kind != QStringLiteral("specialist"))
            return invalid(QStringLiteral("Choose an active specialist."));
        const QJsonObject action{{QStringLiteral("op"), QStringLiteral("specialist_identity")},
            {QStringLiteral("id"), bot->id}, {QStringLiteral("personality"), personality}};
        const QString aid = askTeamApproval(sid, QStringLiteral("Update %1's personality to “%2”?").arg(bot->name, personality),
                                           action, QStringLiteral("bots.identity.set"));
        if (aid.isEmpty())
            return Response::failure(0, QStringLiteral("approval_unavailable"), QStringLiteral("The approval could not be queued."));
        return Response::success(0, {{QStringLiteral("approval_id"), aid},
                                    {QStringLiteral("state"), QStringLiteral("needs_approval")}});
    }
    return invalid(QStringLiteral("Unknown team tool or invalid arguments."));
}

void ControlServer::applyTeamApproval(const QJsonObject &action, const QString &approvalId)
{
    const QString op = str(action, "op");
    if (op == QStringLiteral("hire")) {
        BotRow b = BotRow::fromJson(action.value(QStringLiteral("bot")).toObject());
        const bool fromBrain = action.value(QStringLiteral("brain_proposal")).toBool();
        const QString slug = AgentStore::slug(b.name);
        if (fromBrain && (m_team.bot(b.name) || m_team.bot(slug) || m_agents.get(slug))) {
            m_audit.record(QStringLiteral("bots.hire"), false, QStringLiteral("medium"),
                           QStringLiteral("The specialist name is already in use (approval %1)").arg(approvalId));
            return;
        }
        b.kind = QStringLiteral("specialist");
        b.parentId = QStringLiteral("exec");
        b.archived = false;
        if (b.stage != QStringLiteral("observe") && b.stage != QStringLiteral("supervised"))
            b.stage = QStringLiteral("inherit");
        b.stageSource = b.stage == QStringLiteral("inherit") ? QStringLiteral("global") : QStringLiteral("user");
        const QJsonObject def = action.value(QStringLiteral("agent_def")).toObject();
        if (!def.isEmpty()) {
            if (m_agents.create(b.name, str(def, "description"), str(def, "when_to_use"), str(def, "system_prompt"),
                                str(def, "brain"), str(def, "model"), str(def, "profile"), {}, b.colour).isEmpty()) {
                m_audit.record(QStringLiteral("bots.hire"), false, QStringLiteral("medium"), m_agents.lastError());
                return;
            }
            b.slug = slug;
        }
        if (b.id.isEmpty())
            b.id = TeamStore::newBotId();
        if (!m_team.upsertBot(b)) {
            if (fromBrain && !def.isEmpty())
                m_agents.remove(slug);
            m_audit.record(QStringLiteral("bots.hire"), false, QStringLiteral("medium"), m_team.lastError());
            return;
        }
        schedulePhoneIdentitySync();
        m_audit.record(QStringLiteral("bots.hire"), true, QStringLiteral("high"),
                       QStringLiteral("hired %1 (%2) from approval %3").arg(b.name, b.stage, approvalId));
        broadcastAdminEvent(QStringLiteral("bots.changed"), QJsonObject{{QStringLiteral("id"), b.id}});
    } else if (op == QStringLiteral("specialist_identity")) {
        auto bot = m_team.bot(str(action, "id"));
        if (!bot || bot->archived || bot->kind != QStringLiteral("specialist"))
            return;
        bot->personality = str(action, "personality");
        if (!m_team.upsertBot(*bot))
            return;
        m_audit.record(QStringLiteral("bots.identity.set"), true, QStringLiteral("medium"),
                       QStringLiteral("%1 (approval %2)").arg(bot->name, approvalId));
        broadcastAdminEvent(QStringLiteral("bots.changed"), {{QStringLiteral("id"), bot->id}});
    } else if (op == QStringLiteral("stage")) {
        if (auto b = m_team.bot(str(action, "id"))) {
            QString policyError;
            if (!m_policy.advanceRevision(&policyError)) {
                m_audit.record(QStringLiteral("bots.stage"), false, QStringLiteral("high"), policyError);
                return;
            }
            b->stage = str(action, "stage");
            b->stageSource = b->stage == QStringLiteral("inherit") ? QStringLiteral("global") : QStringLiteral("user");
            if (!m_team.upsertBot(*b)) {
                m_audit.record(QStringLiteral("bots.stage"), false, QStringLiteral("high"), m_team.lastError());
                return;
            }
            onPolicyChanged(QStringLiteral("bots.stage.set"));
            m_audit.record(QStringLiteral("bots.stage"), true, QStringLiteral("high"),
                           QStringLiteral("%1 -> %2 (approval %3)").arg(b->name, b->stage, approvalId));
            broadcastAdminEvent(QStringLiteral("bots.changed"), QJsonObject{{QStringLiteral("id"), b->id}});
        }
    }
}

QString ControlServer::askTeamApproval(const QString &sid, const QString &question, const QJsonObject &action,
                                       const QString &tool)
{
    CanonicalAction a;
    a.tool = tool;
    a.actor = QStringLiteral("you");
    a.actorKind = QStringLiteral("user");
    a.args = action;
    Decision d;
    d.decision = QStringLiteral("ask");
    d.reason = question;
    d.policyRev = m_policy.rev();
    const auto row = m_store.get(sid);
    const QJsonObject payload{{QStringLiteral("team_action"), action},
                              {QStringLiteral("chat_transcript"), row && gatewayTeamAllowed(*row)},
                              {QStringLiteral("binding"), QJsonObject{{QStringLiteral("action"), a.toJson()},
                                                                      {QStringLiteral("action_hash"), a.hash()},
                                                                      {QStringLiteral("actor"), a.actor},
                                                                      {QStringLiteral("policy_rev"), d.policyRev}}},
                              {QStringLiteral("card"), PolicyEngine::approvalCard(a, d, QStringLiteral("medium"))}};
    return registerAsk(QStringLiteral("ask"), QStringLiteral("team"), sid, question,
                       QJsonArray{QStringLiteral("Approve"), QStringLiteral("Deny")}, QStringLiteral("medium"), payload,
                       24LL * 3600 * 1000);
}

// E13.09: specialists proposed from the life-interview answers (deterministic,
// keyword-driven; the user picks which to hire during onboarding).
QJsonArray ControlServer::proposeSpecialists(const QString &answers)
{
    struct Role {
        const char *name, *body, *colour, *personality, *keywords, *why;
    };
    static const Role roles[] = {
        {"Forge", "star", "#F28B50", "Focused engineer who ships with tests", "code|repo|github|program|develop|bug|app|game|software",
         "you write software"},
        {"Scholar", "flower", "#8AB4F8", "Patient tutor who tracks every deadline", "school|class|homework|exam|study|course|canvas|assignment",
         "you have classes and assignments"},
        {"Ledger", "circle", "#81C995", "Careful bookkeeper", "money|budget|bill|invoice|tax|finance|bank|pay",
         "you track money and bills"},
        {"Herald", "drop", "#FDD663", "Brief, polite correspondent", "email|mail|inbox|message|reply|newsletter",
         "you handle a lot of email"},
        {"Warden", "clover", "#C58AF9", "Calm operator who keeps servers healthy", "server|proxmox|homelab|vm|network|docker|backup|nas",
         "you run servers or a homelab"},
        {"Atlas", "cloud", "#78D9EC", "Organised planner", "travel|trip|flight|event|calendar|meeting|schedule|plan",
         "you plan trips, events and meetings"},
        {"Vital", "blob", "#F28B82", "Encouraging coach", "gym|workout|health|run|diet|sleep|fitness",
         "you care about health and fitness"},
    };
    QJsonArray out;
    const QString low = answers.toLower();
    for (const Role &r : roles) {
        const QRegularExpression rx(QStringLiteral("\\b(%1)").arg(QString::fromLatin1(r.keywords)));
        const auto m = rx.match(low);
        if (!m.hasMatch())
            continue;
        out.append(QJsonObject{{QStringLiteral("name"), QString::fromLatin1(r.name)},
                               {QStringLiteral("identity"), QJsonObject{{QStringLiteral("name"), QString::fromLatin1(r.name)},
                                                                        {QStringLiteral("body"), QString::fromLatin1(r.body)},
                                                                        {QStringLiteral("colour"), QString::fromLatin1(r.colour)},
                                                                        {QStringLiteral("personality"), QString::fromLatin1(r.personality)}}},
                               {QStringLiteral("why"), QStringLiteral("Because %1 (you said “%2”)")
                                                           .arg(QString::fromLatin1(r.why), m.captured(1))},
                               {QStringLiteral("stage"), QStringLiteral("inherit")}});
    }
    return out;
}

void ControlServer::annotateToolEvent(const QString &sid, NormalizedBrainEvent &ev)
{
    using K = NormalizedBrainEvent::Kind;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const QString cid = ev.fields.value(QStringLiteral("call_id")).toString();
    if (ev.kind == K::ToolCall) {
        const QString name = ev.fields.value(QStringLiteral("name")).toString();
        const QString label = ToolLabeler::label(name, ev.fields.value(QStringLiteral("args")).toObject());
        if (!ev.fields.contains(QStringLiteral("label")))
            ev.fields.insert(QStringLiteral("label"), label);
        m_lastToolLabel.insert(sid, label);
        if (!cid.isEmpty())
            m_toolCallStart.insert(sid + QLatin1Char('|') + cid, qMakePair(now, name));
        return;
    }
    if (ev.kind == K::ToolResult) {
        // E13.10: the per-tool detail record — policy layer + rule IDs, route +
        // reason, duration, model/provider, evidence refs (tokens ride on usage).
        const auto start = m_toolCallStart.take(sid + QLatin1Char('|') + cid);
        const QString name = ev.fields.value(QStringLiteral("name")).toString(start.second);
        if (name == QStringLiteral("native__action_get") || name.endsWith(QStringLiteral("__native__action_get")))
            ev.fields.insert(QStringLiteral("output"), ev.fields.value(QStringLiteral("ok")).toBool()
                ? QStringLiteral("Read the action status and result.") : QStringLiteral("Could not read the action."));
        QJsonObject detail;
        if (start.first > 0)
            detail.insert(QStringLiteral("duration_ms"), now - start.first);
        const QString bare = name.section(QStringLiteral("__"), -1).section(QLatin1Char('.'), -1);
        const QList<QJsonObject> recent = m_recentDecisions.value(sid);
        for (auto it = recent.crbegin(); it != recent.crend(); ++it) {
            const QString t = it->value(QStringLiteral("tool")).toString();
            if (!bare.isEmpty() && (t.endsWith(bare) || t.section(QLatin1Char('.'), -1) == bare)) {
                detail.insert(QStringLiteral("policy"), *it);
                break;
            }
        }
        if (!detail.contains(QStringLiteral("policy")))
            detail.insert(QStringLiteral("policy"),
                          QJsonObject{{QStringLiteral("layer"), QStringLiteral("brain")},
                                      {QStringLiteral("note"), QStringLiteral("decided inside the brain's own tool loop")}});
        if (auto row = m_store.get(sid)) {
            detail.insert(QStringLiteral("model"), row->model);
            detail.insert(QStringLiteral("provider"), row->brain);
            detail.insert(QStringLiteral("route"), QJsonObject{{QStringLiteral("brain"), row->brain},
                                                               {QStringLiteral("reason"), m_routeReason.value(sid, QStringLiteral("session default"))}});
        }
        detail.insert(QStringLiteral("tokens"), m_sessionTokens.value(sid));
        detail.insert(QStringLiteral("evidence"), QJsonArray{QStringLiteral("event:%1/%2").arg(sid, cid)});
        ev.fields.insert(QStringLiteral("detail"), detail);
        if (!ev.fields.contains(QStringLiteral("label")) && !name.isEmpty())
            ev.fields.insert(QStringLiteral("label"), ToolLabeler::label(name));
        return;
    }
    if (ev.kind == K::Usage) {
        QJsonObject t = m_sessionTokens.value(sid);
        for (const char *k : {"input_tokens", "output_tokens"}) {
            const QString key = QString::fromLatin1(k);
            t.insert(key, t.value(key).toInteger() + ev.fields.value(key).toInteger());
        }
        m_sessionTokens.insert(sid, t);
    }
    if (ev.kind == K::Final)
        m_lastToolLabel.remove(sid);
}

void ControlServer::noteDecisionForDetail(const QString &sid, const CanonicalAction &a, const Decision &d)
{
    if (sid.isEmpty())
        return;
    QList<QJsonObject> &l = m_recentDecisions[sid];
    l.append(QJsonObject{{QStringLiteral("tool"), a.tool},
                         {QStringLiteral("decision"), d.decision},
                         {QStringLiteral("layer"), d.layer},
                         {QStringLiteral("rule_ids"), QJsonArray::fromStringList(d.ruleIds)},
                         {QStringLiteral("policy_rev"), d.policyRev}});
    while (l.size() > 12)
        l.removeFirst();
}

Response ControlServer::dispatchTeam(const Request &req, bool fromNativeGateway)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    const bool human = isHumanActor(currentActor());
    if (!m_team.isOpen())
        return Response::failure(req.id, QStringLiteral("unavailable"), QStringLiteral("team store unavailable"));
    auto fail = [&](const QString &c, const QString &w) { return Response::failure(req.id, c, w); };
    auto ok = [&](const QJsonObject &o) { return Response::success(req.id, o); };
    static const QSet<QString> agentAllowed = {
        QStringLiteral("bots.list"), QStringLiteral("bots.get"), QStringLiteral("bots.panel"), QStringLiteral("bots.propose"),
        QStringLiteral("bots.hire"), QStringLiteral("inbox.send"), QStringLiteral("inbox.list"), QStringLiteral("inbox.ack"),
        QStringLiteral("inbox.threads"), QStringLiteral("inbox.thread"), QStringLiteral("ledger.list"), QStringLiteral("ledger.hold"),
        QStringLiteral("ledger.release"), QStringLiteral("team.links.list")};
    if (!human && !agentAllowed.contains(m))
        return fail(QStringLiteral("forbidden"), QStringLiteral("forbidden: %1 is the user's").arg(m));
    if (!human && !fromNativeGateway && m_config.isServer() && m.startsWith(QStringLiteral("inbox.")))
        return fail(QStringLiteral("forbidden"), QStringLiteral("Use the session-bound native inbox tools on Cindro Core."));
    if (!human && callerBot(p).isEmpty() && m != QStringLiteral("bots.list") && m != QStringLiteral("bots.get"))
        return fail(QStringLiteral("forbidden"), QStringLiteral("this call needs the session it runs in (session_id)"));

    if (m == QStringLiteral("bots.list")) {
        QJsonArray arr;
        const bool detailed = p.value(QStringLiteral("detailed")).toBool(); // workers only in Detailed
        for (const BotRow &b : m_team.bots(p.value(QStringLiteral("archived")).toBool(), detailed)) {
            QJsonObject o = b.toJson();
            if (m_phoneAuthenticated && m_phoneBotExtensions.contains(b.id))
                o.insert(QStringLiteral("phone_extension"), m_phoneBotExtensions.value(b.id));
            o.insert(QStringLiteral("face"), botFaceJson(b));
            o.insert(QStringLiteral("standing_session_id"), m_store.standingSession(b.id));
            arr.append(o);
        }
        return ok(QJsonObject{{QStringLiteral("bots"), arr}});
    }
    if (m == QStringLiteral("bots.get") || m == QStringLiteral("bots.panel")) {
        const auto b = m_team.bot(str(p, "id"));
        if (!b)
            return fail(QStringLiteral("not_found"), QStringLiteral("no such bot"));
        if (m == QStringLiteral("bots.panel"))
            return ok(botPanel(*b));
        QJsonObject o = b->toJson();
        if (m_phoneAuthenticated && m_phoneBotExtensions.contains(b->id))
            o.insert(QStringLiteral("phone_extension"), m_phoneBotExtensions.value(b->id));
        o.insert(QStringLiteral("face"), botFaceJson(*b));
        o.insert(QStringLiteral("sessions"), QJsonArray::fromStringList(m_team.sessionsForBot(b->id)));
        return ok(o);
    }
    if (m == QStringLiteral("bots.preferences.get") || m == QStringLiteral("bots.preferences.set")) {
        const auto bot = m_team.bot(str(p, "id"));
        if (!bot || bot->archived || bot->kind == QStringLiteral("worker"))
            return fail(QStringLiteral("not_found"), QStringLiteral("no active permanent bot found"));
        if (m == QStringLiteral("bots.preferences.set")) {
            if (!p.value(QStringLiteral("preferences")).isObject() ||
                !m_team.setCompanionPreferences(bot->id, p.value(QStringLiteral("preferences")).toObject()))
                return fail(QStringLiteral("bad_request"), QStringLiteral("invalid companion preferences or settings could not be saved"));
            broadcastAdminEvent(QStringLiteral("bots.changed"), QJsonObject{{QStringLiteral("id"), bot->id}});
            processCompanionInvestigations();
        }
        return ok({{QStringLiteral("id"), bot->id},
                   {QStringLiteral("preferences"), m_team.companionPreferences(bot->id)}});
    }
    if (m == QStringLiteral("bots.voice.set")) {
        auto bot = m_team.bot(str(p, "id"));
        const QJsonValue voice = p.value(QStringLiteral("voice_id"));
        if (!bot || bot->archived || bot->kind == QStringLiteral("worker"))
            return fail(QStringLiteral("not_found"), QStringLiteral("no active permanent bot found"));
        if (!voice.isString() || !isConfiguredVoice(voice.toString()))
            return fail(QStringLiteral("bad_request"), QStringLiteral("choose an available voice or inherit the default"));
        bot->voiceId = voice.toString();
        if (!m_team.upsertBot(*bot))
            return fail(QStringLiteral("unavailable"), QStringLiteral("could not save the bot voice"));
        broadcastAdminEvent(QStringLiteral("bots.changed"), QJsonObject{{QStringLiteral("id"), bot->id}});
        return ok(bot->toJson());
    }
    if (m == QStringLiteral("bots.identity.set")) {
        auto b = m_team.bot(str(p, "id"));
        if (!b)
            return fail(QStringLiteral("not_found"), QStringLiteral("no such bot"));
        const QJsonObject id = p.value(QStringLiteral("identity")).toObject();
        if (id.contains(QStringLiteral("name")) && !str(id, "name").trimmed().isEmpty())
            b->name = str(id, "name").trimmed(); // the id stays: history, memory and grants stay linked
        if (id.contains(QStringLiteral("body")))
            b->body = str(id, "body");
        if (id.contains(QStringLiteral("colour")))
            b->colour = str(id, "colour");
        if (id.contains(QStringLiteral("personality")))
            b->personality = str(id, "personality").left(240);
        if (p.contains(QStringLiteral("voice_id"))) {
            const QString voice = str(p, "voice_id");
            if (!isConfiguredVoice(voice))
                return fail(QStringLiteral("bad_request"), QStringLiteral("choose an available voice"));
            b->voiceId = voice;
        }
        if (p.contains(QStringLiteral("workspace_root")) && str(p, "workspace_root") != b->workspaceRoot)
            return fail(QStringLiteral("approval_required"),
                        QStringLiteral("use workspace.request_root to add an approved folder"));
        for (const char *k : {"profile_ref", "trust_domain"})
            if (p.contains(QString::fromLatin1(k))) {
                const QString v = str(p, k);
                if (QByteArray(k) == "profile_ref")
                    b->profileRef = v;
                else
                    b->trustDomain = v;
            }
        if (!m_team.upsertBot(*b))
            return fail(QStringLiteral("store_error"), m_team.lastError());
        if (p.contains(QStringLiteral("trust_domain"))) {
            revalidateAgentDesktopBindings();
            for (const auto &session : m_store.list())
                if (m_agentDesktops.info(session.id).up || m_agentDesktops.info(session.id).suspended)
                    configureDesktopWorkspaces(session.id);
        }
        broadcastAdminEvent(QStringLiteral("bots.changed"), QJsonObject{{QStringLiteral("id"), b->id}});
        return ok(b->toJson());
    }
    if (m == QStringLiteral("bots.propose")) {
        // E13.09: from the life interview's answers.
        return ok(QJsonObject{{QStringLiteral("proposals"), proposeSpecialists(str(p, "answers"))}});
    }
    if (m == QStringLiteral("bots.hire")) {
        // E13.02: the user hires directly; the executive (or a specialist) can
        // only PROPOSE — that becomes a fingerprint approval. Workers can't.
        BotRow b = BotRow::fromJson(p.value(QStringLiteral("bot")).toObject());
        if (b.name.trimmed().isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("a bot needs a name"));
        if (!isConfiguredVoice(b.voiceId))
            return fail(QStringLiteral("bad_request"), QStringLiteral("choose an available voice"));
        if (human && !b.workspaceRoot.isEmpty())
            return fail(QStringLiteral("approval_required"),
                        QStringLiteral("hire the bot first, then use workspace.request_root to approve a folder"));
        b.id.clear();
        if (b.stage != QStringLiteral("observe") && b.stage != QStringLiteral("supervised"))
            b.stage = QStringLiteral("inherit");
        b.stageSource = b.stage == QStringLiteral("inherit") ? QStringLiteral("global") : QStringLiteral("user");
        if (!human) {
            // A proposal can't pick another bot's memory, a workspace or a
            // model profile; its trust domain is shown on the card (bound).
            b.memoryScope.clear();
            b.workspaceRoot.clear();
            b.profileRef.clear();
            b.slug.clear();
            if (b.trustDomain.isEmpty())
                b.trustDomain = QStringLiteral("personal");
        }
        const QJsonObject action{{QStringLiteral("op"), QStringLiteral("hire")},
                                 {QStringLiteral("brain_proposal"), !human},
                                 {QStringLiteral("bot"), b.toJson()},
                                 {QStringLiteral("agent_def"), p.value(QStringLiteral("agent_def")).toObject()}};
        if (human) {
            applyTeamApproval(action, QStringLiteral("direct"));
            const auto hired = m_team.bot(b.name);
            return ok(QJsonObject{{QStringLiteral("bot"), hired ? hired->toJson() : QJsonObject()}});
        }
        const QString caller = callerBot(p);
        const auto cb = m_team.bot(caller);
        if (!cb || cb->kind == QStringLiteral("worker"))
            return fail(QStringLiteral("forbidden"), QStringLiteral("workers can't hire; only the executive proposes specialists"));
        if (cb->kind != QStringLiteral("executive"))
            return fail(QStringLiteral("forbidden"),
                        QStringLiteral("a specialist can only spawn temporary workers (agent_start); ask the executive"));
        const QString aid = askTeamApproval(str(p, "session_id"),
                                            QStringLiteral("Hire a new specialist “%1” (%2)? It starts %3, in the %4 domain.")
                                                .arg(b.name, b.personality.isEmpty() ? QStringLiteral("no description") : b.personality, b.stage,
                                                     b.trustDomain),
                                            action, QStringLiteral("bots.hire"));
        if (aid.isEmpty())
            return fail(QStringLiteral("approval_unavailable"), QStringLiteral("The approval could not be queued."));
        return ok(QJsonObject{{QStringLiteral("approval_id"), aid}, {QStringLiteral("state"), QStringLiteral("needs_approval")}});
    }
    if (m == QStringLiteral("bots.archive") || m == QStringLiteral("bots.restore")) {
        const auto b = m_team.bot(str(p, "id"));
        if (!b)
            return fail(QStringLiteral("not_found"), QStringLiteral("no such bot"));
        const bool arch = m == QStringLiteral("bots.archive");
        if (arch && b->kind != QStringLiteral("executive")) {
            QString error;
            if (!revokeWorkspaceSync(b->id, {}, &error) ||
                !m_workspaces.open(&error) || !m_workspaces.revokeShares(b->id, &error))
                return fail(QStringLiteral("workspace_unavailable"), error);
        }
        if (!m_team.setArchived(b->id, arch))
            return fail(QStringLiteral("bad_request"), QStringLiteral("the executive can't be archived"));
        if (arch)
            revalidateWorkerWorkspaces();
        if (!arch)
            schedulePhoneIdentitySync();
        if (arch) {
            // Archiving revokes execution as well as future tool admission.
            // Retain persistent profiles/files while stopping every owned session.
            QSet<QString> archivedSessions;
            for (const QString &sid : m_team.sessionsForBot(b->id)) archivedSessions.insert(sid);
            // A parent can be idle while descendants are still running. Scan
            // explicitly instead of depending on cancelSession's active brain.
            const auto descendantRows = m_store.list();
            bool discovered = true;
            while (discovered) {
                discovered = false;
                for (const auto &child : descendantRows) {
                    if (archivedSessions.contains(child.parentSessionId) && !archivedSessions.contains(child.id)) {
                        archivedSessions.insert(child.id);
                        discovered = true;
                    }
                }
            }
            for (const QString &sid : archivedSessions) {
                cancelSession(sid, nullptr);
                releaseWorkerDesktop(sid);
#ifdef Q_OS_LINUX
                m_agentDesktops.revokeNetwork(sid);
#endif
                if (!m_workerDesktopReleasing.contains(sid)) m_agentDesktops.releaseSession(sid);
                notifyGatewayToolsChanged(sid);
            }
            // Archive lifecycle (TEAM_DESIGN §9): grants revoked; memories stay.
            m_policy.revokeAgentGroup(b->slug.isEmpty() ? b->name : b->slug, QStringLiteral("*"));
            for (const auto &group : {QStringLiteral("ci"), QStringLiteral("dev"), QStringLiteral("school"),
                                      QStringLiteral("business"), QStringLiteral("lab"), QStringLiteral("production")})
                m_policy.revokeAgentGroup(b->id, QStringLiteral("fleet:") + group);
        }
        // Outgoing shares of an archived owner also lose OS visibility.
        for (const auto &session : m_store.list())
            if (m_agentDesktops.info(session.id).up || m_agentDesktops.info(session.id).suspended)
                configureDesktopWorkspaces(session.id);
        m_audit.record(m, true, QStringLiteral("medium"), b->name);
        broadcastAdminEvent(QStringLiteral("bots.changed"), QJsonObject{{QStringLiteral("id"), b->id}});
        return ok(QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("bots.stage.set")) {
        // Raising a stage needs a fingerprint; lowering is immediate.
        auto b = m_team.bot(str(p, "id"));
        const QString stage = str(p, "stage");
        static const QStringList order = {QStringLiteral("observe"), QStringLiteral("supervised"), QStringLiteral("trusted"), QStringLiteral("inherit")};
        if (!b || !order.contains(stage))
            return fail(QStringLiteral("bad_request"), QStringLiteral("stage must be observe, supervised or inherit (trusted is a legacy alias)"));
        if (order.indexOf(stage) <= order.indexOf(b->stage)) {
            b->stage = stage;
            b->stageSource = stage == QStringLiteral("inherit") ? QStringLiteral("global") : QStringLiteral("user");
            if (!m_team.upsertBot(*b))
                return fail(QStringLiteral("storage_error"), m_team.lastError());
            QString policyError;
            const bool persisted = m_policy.advanceRevision(&policyError);
            onPolicyChanged(QStringLiteral("bots.stage.set"));
            broadcastAdminEvent(QStringLiteral("bots.changed"), {{QStringLiteral("id"), b->id}});
            if (!persisted)
                return fail(QStringLiteral("storage_error"),
                            QStringLiteral("Restriction saved, but the policy revision could not be persisted: %1").arg(policyError));
            return ok(QJsonObject{{QStringLiteral("stage"), stage}});
        }
        const QString aid = askTeamApproval(QString(), QStringLiteral("Raise %1 to %2?").arg(b->name, stage),
                                            QJsonObject{{QStringLiteral("op"), QStringLiteral("stage")},
                                                        {QStringLiteral("id"), b->id},
                                                        {QStringLiteral("stage"), stage}},
                                            QStringLiteral("bots.stage.set"));
        return ok(QJsonObject{{QStringLiteral("approval_id"), aid}, {QStringLiteral("state"), QStringLiteral("needs_approval")}});
    }
    if (m == QStringLiteral("bots.standing")) {
        // E13.06: one canonical chat per permanent bot.
        QString err;
        const QString sid = ensureStanding(str(p, "id"), &err);
        if (sid.isEmpty())
            return fail(QStringLiteral("bad_request"), err);
        const auto bot = m_team.bot(m_store.standingBot(sid));
        QJsonObject result{{QStringLiteral("session_id"), sid}};
        if (bot) {
            QJsonObject identity = bot->toJson();
            identity.insert(QStringLiteral("face"), botFaceJson(*bot));
            result.insert(QStringLiteral("bot"), identity);
            result.insert(QStringLiteral("bot_id"), bot->id);
        }
        return ok(result);
    }
    if (m == QStringLiteral("bots.suggestion.hide")) {
        QStringList &h = m_hiddenSuggestions[str(p, "id")];
        h << str(p, "suggestion_id");
        m_team.putHeld(QStringLiteral("hidden_suggestions"), str(p, "id"),
                       QJsonObject{{QStringLiteral("ids"), QJsonArray::fromStringList(h)}});
        return ok(QJsonObject{{QStringLiteral("ok"), true}});
    }

    // ---- inbox ---------------------------------------------------------------------
    if (m == QStringLiteral("inbox.send")) {
        const QString from = human ? QStringLiteral("user") : callerBot(p);
        QString to = str(p, "to");
        if (const auto t = m_team.bot(to))
            to = t->id;
        else if (to != QStringLiteral("user"))
            return fail(QStringLiteral("not_found"), QStringLiteral("no such bot"));
        QString kind = str(p, "kind").isEmpty() ? QStringLiteral("msg") : str(p, "kind");
        static const QStringList kinds = {QStringLiteral("msg"), QStringLiteral("status"), QStringLiteral("escalation"),
                                          QStringLiteral("deferral"), QStringLiteral("result"), QStringLiteral("task_request"),
                                          QStringLiteral("clarification")};
        if (!kinds.contains(kind))
            return fail(QStringLiteral("bad_request"), QStringLiteral("Unknown message kind."));
        if (kind == QStringLiteral("escalation"))
            to = QStringLiteral("exec"); // escalations always go to the executive (and the user sees them)
        if (const QString why = inboxRefusal(from, to); !why.isEmpty())
            return fail(QStringLiteral("forbidden"), why);
        QString previousThread = str(p, "thread");
        qint64 replyId = !human && fromNativeGateway ? p.value(QStringLiteral("reply_id")).toInteger() : 0;
        if (!human) {
            bool receiving = false;
            qint64 matching = 0;
            for (const auto &entry : m_structuredTurnEvents.value(str(p, "session_id"))) {
                const auto event = entry.toObject();
                if (str(event, "type") != QStringLiteral("teammate.message.received"))
                    continue;
                receiving = true;
                if (str(event, "from") == to && str(event, "to_agent") == from &&
                    (previousThread.isEmpty() || str(event, "thread") == previousThread))
                    matching = event.value(QStringLiteral("message_id")).toInteger();
                if (matching > 0)
                    break;
            }
            if (receiving && (kind == QStringLiteral("escalation") || (replyId == 0 && matching == 0)))
                return fail(QStringLiteral("forbidden"), QStringLiteral("A teammate turn can reply to its sender. Other messages need their own task."));
            if (replyId == 0)
                replyId = matching;
            if (replyId > 0) {
                const auto original = m_team.message(replyId);
                if (!original || original->from != to || original->toAgent != from ||
                    (!previousThread.isEmpty() && original->thread != previousThread))
                    return fail(QStringLiteral("forbidden"), QStringLiteral("That receipt does not match this reply."));
                previousThread = original->thread;
            }
        }
        if (!previousThread.isEmpty() && !m_team.threadBetween(previousThread, from, to))
            return fail(QStringLiteral("not_found"), QStringLiteral("That reply thread does not exist for this pair."));
        const QString taskId = str(p, "task_id");
        if (!taskId.isEmpty()) {
            const auto task = m_kanban.get(taskId);
            if (!task || (!human && task->ownerAgent != from && task->ownerAgent != to))
                return fail(QStringLiteral("not_found"), QStringLiteral("No task is available to associate with this message."));
        }
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        int threadCount = 0;
        if (!human) {
            const int sent = m_team.messageCountSince(from, now - 60 * 60 * 1000);
            threadCount = previousThread.isEmpty() ? 0 : m_team.threadMessageCount(previousThread);
            if (sent < 0 || threadCount < 0)
                return fail(QStringLiteral("unavailable"), QStringLiteral("Could not verify messaging limits."));
            if (sent >= kInboxHourLimit)
                return fail(QStringLiteral("rate_limited"), QStringLiteral("This bot reached its hourly teammate messaging limit."));
        }
        InboxMessage msg;
        msg.toAgent = to;
        msg.from = from;
        msg.thread = previousThread.isEmpty() ? QStringLiteral("t-") + QUuid::createUuid().toString(QUuid::Id128) : previousThread;
        msg.kind = kind;
        msg.body = str(p, "body").left(8000);
        msg.taskId = taskId;
        msg.wake = str(p, "wake");
        if (msg.wake.isEmpty())
            msg.wake = kind == QStringLiteral("status") ? QStringLiteral("quiet") : QStringLiteral("normal");
        if (msg.wake != QStringLiteral("normal") && msg.wake != QStringLiteral("quiet") && msg.wake != QStringLiteral("urgent"))
            return fail(QStringLiteral("bad_request"), QStringLiteral("Wake preference must be quiet, normal or urgent."));
        if (!human && threadCount >= kInboxThreadLimit)
            return fail(QStringLiteral("thread_limit"), QStringLiteral("This exchange reached its reply limit. Wait for the user to start a new request."));
        if (const auto worker = m_team.bot(to); worker && worker->kind == QStringLiteral("worker")) {
            const auto sessions = m_team.sessionsForBot(worker->id);
            if (sessions.isEmpty())
                return fail(QStringLiteral("not_found"), QStringLiteral("That worker has no active session."));
            msg.toSession = sessions.first();
        }
        if (msg.body.trimmed().isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("body is required"));
        const QString key = str(p, "dedupe_key").left(200);
        if (replyId > 0) {
            msg.dedupeKey = QStringLiteral("inbox-reply:%1").arg(replyId);
        } else if (!key.isEmpty() || !human) {
            const QJsonArray identity = key.isEmpty()
                ? QJsonArray{from, to, previousThread, taskId, kind, msg.wake, msg.body, now / 300000}
                : QJsonArray{from, to, key};
            msg.dedupeKey = QStringLiteral("inbox:") + QString::fromLatin1(QCryptographicHash::hash(
                QJsonDocument(identity).toJson(QJsonDocument::Compact), QCryptographicHash::Sha256).toHex());
        }
        bool dup = false;
        const qint64 id = m_team.send(msg, &dup);
        if (!id) {
            if (dup)
                if (const auto prior = m_team.messageWithKey(msg.dedupeKey))
                    return ok(QJsonObject{{QStringLiteral("id"), prior->id}, {QStringLiteral("thread"), prior->thread},
                                          {QStringLiteral("duplicate"), true}, {QStringLiteral("wake"), prior->wake}});
            return fail(QStringLiteral("unavailable"), m_team.lastError());
        }
        if (kind == QStringLiteral("escalation")) {
            InboxMessage u = msg;
            u.toAgent = QStringLiteral("user");
            u.dedupeKey = msg.dedupeKey.isEmpty() ? QString() : msg.dedupeKey + QStringLiteral(":user");
            m_team.send(u);
        }
        QTimer::singleShot(0, this, [this] { deliverInbox(); });
        return ok(QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("thread"), msg.thread},
                              {QStringLiteral("wake"), msg.wake}});
    }
    if (m == QStringLiteral("inbox.list")) {
        const QString who = human ? (str(p, "agent").isEmpty() ? QStringLiteral("user") : str(p, "agent")) : callerBot(p);
        QJsonArray arr;
        const int limit = qBound(1, p.value(QStringLiteral("limit")).toInt(100), 200);
        for (const InboxMessage &x : m_team.messages(who, str(p, "state"), limit)) {
            if (!human && (x.state == QStringLiteral("queued") || x.state == QStringLiteral("held")) &&
                !inboxRefusal(x.from, x.toAgent).isEmpty())
                continue;
            QJsonObject message = x.toJson();
            if (human && who == QStringLiteral("user")) {
                if (auto sender = m_team.bot(x.from)) {
                    message.insert(QStringLiteral("sender_name"), sender->name);
                    if (sender->kind == QStringLiteral("worker"))
                        sender = m_team.bot(sender->parentId);
                    if (sender && !sender->archived && sender->kind != QStringLiteral("worker"))
                        message.insert(QStringLiteral("conversation_bot_id"), sender->id);
                }
            }
            arr.append(message);
        }
        return ok(QJsonObject{{QStringLiteral("messages"), arr}});
    }
    if (m == QStringLiteral("inbox.ack")) {
        const QString who = human ? QString() : callerBot(p);
        const qint64 id = p.value(QStringLiteral("id")).toInteger();
        const QString sid = str(p, "session_id");
        const auto message = m_team.message(id);
        if (!human && message && message->state == QStringLiteral("dispatching")) {
            const auto events = m_structuredTurnEvents.value(sid);
            const bool active = std::any_of(events.cbegin(), events.cend(), [&](const QJsonValue &entry) {
                const auto event = entry.toObject();
                return str(event, "type") == QStringLiteral("teammate.message.received") &&
                    str(event, "to_agent") == who && event.value(QStringLiteral("message_id")).toInteger() == id;
            });
            if (!active || m_injectionHeld.contains(sid))
                return ok(QJsonObject{{QStringLiteral("ok"), false}});
        }
        return ok(QJsonObject{{QStringLiteral("ok"), m_team.ack(id, who)}});
    }
    if (m == QStringLiteral("inbox.threads")) {
        const QString who = human ? (str(p, "agent").isEmpty() ? QStringLiteral("exec") : str(p, "agent")) : callerBot(p);
        return ok(QJsonObject{{QStringLiteral("threads"), m_team.threads(who)}});
    }
    if (m == QStringLiteral("inbox.thread")) {
        const QString who = human ? QString() : callerBot(p);
        QJsonArray arr;
        for (const InboxMessage &x : m_team.thread(str(p, "thread")))
            if (who.isEmpty() || x.from == who || (x.toAgent == who &&
                ((x.state != QStringLiteral("queued") && x.state != QStringLiteral("held")) ||
                 inboxRefusal(x.from, x.toAgent).isEmpty())))
                arr.append(x.toJson());
        return ok(QJsonObject{{QStringLiteral("messages"), arr}});
    }

    // ---- links (user only) -------------------------------------------------------
    if (m == QStringLiteral("team.links.set")) {
        const bool on = p.value(QStringLiteral("linked")).toBool(true);
        const auto a = m_team.bot(str(p, "a")), b = m_team.bot(str(p, "b"));
        if (!a || !b)
            return fail(QStringLiteral("not_found"), QStringLiteral("no such bot"));
        const bool r = on ? m_team.link(a->id, b->id) : m_team.unlink(a->id, b->id);
        m_audit.record(m, r, QStringLiteral("medium"), QStringLiteral("%1 %2 %3").arg(a->name, on ? "<->" : "x", b->name));
        return ok(QJsonObject{{QStringLiteral("ok"), r}});
    }
    if (m == QStringLiteral("team.links.list"))
        return ok(QJsonObject{{QStringLiteral("links"), m_team.links()}});

    // ---- priority ledger (E13.05) --------------------------------------------------
    if (m == QStringLiteral("ledger.hold")) {
        PriorityHold h;
        h.requester = human ? QStringLiteral("user") : callerBot(p);
        const auto t = m_team.bot(str(p, "target"));
        if (!t)
            return fail(QStringLiteral("not_found"), QStringLiteral("no such bot"));
        h.target = t->id;
        // Same ACL as a message: an unlinked / cross-domain bot can't hold (and
        // so can't push text into) another bot.
        if (!human)
            if (const QString why = inboxRefusal(h.requester, h.target); !why.isEmpty())
                return fail(QStringLiteral("forbidden"), why);
        h.scope = str(p, "scope");
        h.until = QDateTime::currentMSecsSinceEpoch() + qBound(60, p.value(QStringLiteral("minutes")).toInt(60), 24 * 60) * 60000LL;
        h.reason = str(p, "reason").left(240);
        const qint64 id = m_team.hold(h);
        // The deferral is visible to BOTH bots: a deferral to the target and a
        // status to the requester (when it is a bot).
        const auto req2 = m_team.bot(h.requester);
        InboxMessage d;
        d.toAgent = h.target;
        d.from = h.requester == QStringLiteral("user") ? QStringLiteral("user") : h.requester;
        d.kind = QStringLiteral("deferral");
        d.thread = QStringLiteral("hold-%1").arg(id);
        d.body = QStringLiteral("Defer work on %1 until %2: %3 has priority (%4).")
                     .arg(h.scope.isEmpty() ? QStringLiteral("everything") : h.scope,
                          QDateTime::fromMSecsSinceEpoch(h.until).toString(QStringLiteral("HH:mm")),
                          req2 ? req2->name : QStringLiteral("the user"), h.reason);
        d.dedupeKey = QStringLiteral("hold-%1-target").arg(id);
        m_team.send(d);
        if (req2) {
            InboxMessage s = d;
            s.toAgent = req2->id;
            s.from = QStringLiteral("system");
            s.kind = QStringLiteral("status");
            s.body = QStringLiteral("%1 was told to defer: %2").arg(t->name, d.body);
            s.dedupeKey = QStringLiteral("hold-%1-requester").arg(id);
            m_team.send(s);
        }
        QTimer::singleShot(0, this, [this] { deliverInbox(); });
        return ok(QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("until"), h.until}});
    }
    if (m == QStringLiteral("ledger.list")) {
        QJsonArray arr;
        for (const PriorityHold &h : m_team.holds(str(p, "target")))
            arr.append(h.toJson());
        return ok(QJsonObject{{QStringLiteral("holds"), arr}});
    }
    if (m == QStringLiteral("ledger.release")) {
        const qint64 id = p.value(QStringLiteral("id")).toInteger();
        if (!human) {
            const QString me = callerBot(p);
            bool mine = false;
            for (const PriorityHold &h : m_team.holds())
                mine |= h.id == id && h.requester == me;
            if (!mine)
                return fail(QStringLiteral("forbidden"), QStringLiteral("only the requester or the user releases a hold"));
        }
        return ok(QJsonObject{{QStringLiteral("ok"), m_team.release(id)}});
    }
    return fail(QStringLiteral("unknown_method"), m);
}

} // namespace jarvis
