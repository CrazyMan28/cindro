// CLI coding workers on a laptop (docs/CODING_WORKERS.md).
//
// The talker starts Claude Code, Codex or Cursor directly as a job's worker:
// no in-daemon worker session sits in between. The CLI runs on the user's
// computer under its device provider's "coding" environment (the Linux
// cindro-coding-provider or the Windows engine). Core drives it with ordinary
// signed device calls (coding_start, coding_send, coding_allow/deny,
// coding_stop) and the provider streams the session back as protocol-1.1
// "event" frames, which become the job's steps, status line, permission
// prompt and result, exactly like an in-daemon worker's.
//
// Every coding_* call is made by Core itself, never by a model: the coding
// environment is left out of every model-facing device catalog, and
// callRemoteDevice refuses it unless m_codingInternalCall is set here. Each
// call is still a normal Action under the talker bot's device grant, the
// device's lending settings, policy and the catalog pin.

#include "ControlServer.h"

#include "jarvis/MemoryStore.h"
#include "jarvis/Redactor.h"

#include <QDateTime>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QScopedValueRollback>
#include <QTimer>
#include <QUuid>

namespace jarvis {

namespace {

constexpr int kMaxCodingEventBytes = 16 * 1024;
constexpr int kMaxCodingEventsPerSecond = 50;
constexpr int kCodingSnapshotMax = 20;          // the provider sends its newest 20 sessions
constexpr qint64 kCodingMissingGraceMs = 30000; // a snapshot may predate a session just started
constexpr int kCodingTailLines = 3;
constexpr int kCodingCallTimeoutMs = 10 * 60 * 1000;

const QStringList &codingAgents()
{
    static const QStringList agents{QStringLiteral("claude_code"), QStringLiteral("codex"), QStringLiteral("cursor")};
    return agents;
}

const QStringList &codingModes()
{
    static const QStringList modes{QStringLiteral("plan"), QStringLiteral("ask"), QStringLiteral("edit"),
                                   QStringLiteral("full")};
    return modes;
}

QString agentLabel(const QString &agent)
{
    if (agent == QStringLiteral("claude_code"))
        return QStringLiteral("Claude Code");
    if (agent == QStringLiteral("codex"))
        return QStringLiteral("Codex");
    if (agent == QStringLiteral("cursor"))
        return QStringLiteral("Cursor");
    return agent;
}

QString compactJson(const QJsonObject &o)
{
    return QString::fromUtf8(QJsonDocument(o).toJson(QJsonDocument::Compact));
}

// Device text is untrusted: redact it and keep it to one bounded line.
QString line(const QJsonValue &v, int max)
{
    return Redactor::redact(v.toString()).simplified().left(max);
}

QString text(const QJsonValue &v, int max)
{
    return JobStore::truncate(Redactor::redact(v.toString()).trimmed(), max);
}

bool validId(const QString &id)
{
    static const QRegularExpression pattern(QStringLiteral("\\A[A-Za-z0-9_.:-]{1,80}\\z"));
    return pattern.match(id).hasMatch();
}

bool hasCodingEnvironment(const QJsonObject &report)
{
    for (const auto &env : report.value(QStringLiteral("environments")).toArray())
        if (env.toObject().value(QStringLiteral("id")).toString() == QLatin1String(ControlServer::kCodingEnvironment))
            return true;
    return false;
}

QJsonObject redactObject(const QJsonObject &o)
{
    const QString raw = compactJson(o);
    const QString red = Redactor::redact(raw);
    if (red == raw)
        return o;
    const auto doc = QJsonDocument::fromJson(red.toUtf8());
    return doc.isObject() ? doc.object() : QJsonObject{{QStringLiteral("redacted"), red.left(JobStore::kMaxArgsChars)}};
}

QJsonArray cleanAgents(const QJsonArray &in)
{
    QJsonArray out;
    for (const auto &value : in) {
        const auto a = value.toObject();
        const QString agent = a.value(QStringLiteral("agent")).toString();
        if (!codingAgents().contains(agent) || out.size() >= 8)
            continue;
        QJsonObject o{{QStringLiteral("agent"), agent}, {QStringLiteral("label"), agentLabel(agent)},
                      {QStringLiteral("installed"), a.value(QStringLiteral("installed")).toBool()},
                      {QStringLiteral("version"), line(a.value(QStringLiteral("version")), 40)},
                      {QStringLiteral("install"), line(a.value(QStringLiteral("install")), 40)}};
        // signed_in is true, false or null (unknown).
        const auto signedIn = a.value(QStringLiteral("signed_in"));
        o.insert(QStringLiteral("signed_in"), signedIn.isBool() ? signedIn : QJsonValue(QJsonValue::Null));
        out.append(o);
    }
    return out;
}

QJsonArray cleanSessions(const QJsonArray &in)
{
    QJsonArray out;
    for (const auto &value : in) {
        if (out.size() >= 64)
            break;
        const auto s = value.toObject();
        const QString id = s.value(QStringLiteral("id")).toString();
        if (!validId(id))
            continue;
        QJsonArray tail;
        for (const auto &l : s.value(QStringLiteral("tail")).toArray())
            if (tail.size() < kCodingTailLines)
                tail.append(line(l, 200));
        out.append(QJsonObject{
            {QStringLiteral("id"), id},
            {QStringLiteral("agent"), line(s.value(QStringLiteral("agent")), 20)},
            {QStringLiteral("repo"), line(s.value(QStringLiteral("repo")), 200)},
            {QStringLiteral("state"), line(s.value(QStringLiteral("state")), 20)},
            {QStringLiteral("status"), line(s.value(QStringLiteral("status")), 160)},
            {QStringLiteral("title"), line(s.value(QStringLiteral("title")), 80)},
            {QStringLiteral("mode"), line(s.value(QStringLiteral("mode")), 10)},
            {QStringLiteral("job_id"), line(s.value(QStringLiteral("job_id")), 64)},
            {QStringLiteral("branch"), line(s.value(QStringLiteral("branch")), 120)},
            {QStringLiteral("updated"), s.value(QStringLiteral("updated")).toDouble()},
            {QStringLiteral("tail"), tail}});
    }
    return out;
}

// What the laptop answered, as a Response: {"ok":true,...} or {"ok":false,"error":{code,message}}.
Response codingOutcome(const ActionRow &a)
{
    if (a.status == QStringLiteral("completed")) {
        const auto data = a.result.value(QStringLiteral("data")).toObject();
        if (data.value(QStringLiteral("content_withheld")).toBool())
            return Response::failure(0, QStringLiteral("withheld"),
                                     QStringLiteral("The laptop's answer was withheld by the injection guard."));
        if (data.value(QStringLiteral("ok")).toBool()) {
            auto result = data;
            result.remove(QStringLiteral("ok"));
            return Response::success(0, result);
        }
        const auto error = data.value(QStringLiteral("error")).toObject();
        return Response::failure(0, line(error.value(QStringLiteral("code")), 40).isEmpty()
                                        ? QStringLiteral("failed") : line(error.value(QStringLiteral("code")), 40),
                                 line(error.value(QStringLiteral("message")), 400).isEmpty()
                                        ? QStringLiteral("The laptop refused the request.")
                                        : line(error.value(QStringLiteral("message")), 400));
    }
    if (a.status == QStringLiteral("denied"))
        return Response::failure(0, QStringLiteral("denied"), QStringLiteral("The user denied it."));
    if (a.status == QStringLiteral("expired"))
        return Response::failure(0, QStringLiteral("expired"), QStringLiteral("The approval expired."));
    if (a.status == QStringLiteral("canceled"))
        return Response::failure(0, QStringLiteral("canceled"), QStringLiteral("It was canceled."));
    return Response::failure(0, a.status.isEmpty() ? QStringLiteral("failed") : a.status,
                             a.error.isEmpty() ? QStringLiteral("The laptop did not confirm the request.") : a.error);
}

} // namespace

// ---------------------------------------------------------------------------
// calls to the laptop

ControlServer::CodingCallStart ControlServer::codingCall(const SessionRow &row, const QString &deviceId,
                                                        const QString &tool, const QJsonObject &arguments,
                                                        std::function<void(const Response &)> done,
                                                        std::function<void(const QString &)> awaiting)
{
    // What callRemoteDevice answered: a refusal or an Action that already
    // finished settles now; otherwise Core waits on the Action (its outcome
    // comes through codingActionUpdated).
    const auto settle = [this](const Response &r, CodingCallStart *start) {
        if (!r.ok) {
            start->settled = r;
            return;
        }
        const QString actionId = r.result.value(QStringLiteral("action_id")).toString();
        const auto action = actionId.isEmpty() ? std::nullopt : m_actions.get(actionId);
        if (!action) {
            start->settled = Response::failure(0, QStringLiteral("unavailable"),
                                               QStringLiteral("Core could not track the laptop call."));
        } else if (action->terminal()) {
            m_actions.acknowledge(actionId);
            start->settled = codingOutcome(*action);
        } else {
            start->actionId = actionId;
            if (action->status == QStringLiteral("awaiting_approval"))
                start->approvalId = action->approvalId;
        }
    };
    const auto wait = [this](const CodingCallStart &start, CodingWaiter waiter) {
        if (!start.approvalId.isEmpty() && waiter.awaiting) {
            waiter.announced = true;
            waiter.awaiting(start.approvalId);
        }
        const QString actionId = start.actionId;
        m_codingCalls.insert(actionId, std::move(waiter));
        QTimer::singleShot(kCodingCallTimeoutMs, this, [this, actionId] {
            if (m_codingCalls.contains(actionId))
                if (auto waiter = m_codingCalls.take(actionId); waiter.done)
                    waiter.done(Response::failure(0, QStringLiteral("timeout"),
                                                  QStringLiteral("The laptop did not answer in time.")));
        });
    };
    CodingWaiter waiter{std::move(done), std::move(awaiting)};
    // A security review answers later: the same settling, then. `fired` keeps
    // done to exactly once should both paths ever answer.
    auto fired = std::make_shared<bool>(false);
    const auto later = [settle, wait, waiter, fired](const Response &r) {
        if (std::exchange(*fired, true))
            return;
        CodingCallStart start;
        settle(r, &start);
        if (start.settled)
            waiter.done(*start.settled);
        else
            wait(start, waiter);
    };
    ActorScope caller(this, QStringLiteral("gateway:") + row.id);
    QScopedValueRollback<bool> flat(m_flatDeviceCall, true);
    QScopedValueRollback<bool> internal(m_codingInternalCall, true);
    const Response r = callRemoteDevice(row, tool,
        {{QStringLiteral("device_id"), deviceId}, {QStringLiteral("environment"), QLatin1String(kCodingEnvironment)},
         {QStringLiteral("arguments"), arguments}, {QStringLiteral("continuation"), QStringLiteral("silent")}},
        nullptr, later);
    CodingCallStart start;
    if (r.deferred || std::exchange(*fired, true))
        return start; // nothing settled, no Action yet: `later` takes it from here
    settle(r, &start);
    if (start.settled)
        waiter.done(*start.settled);
    else
        wait(start, std::move(waiter));
    return start;
}

void ControlServer::codingActionUpdated(const ActionRow &a)
{
    const auto it = m_codingCalls.find(a.id);
    if (it == m_codingCalls.end())
        return;
    if (!a.terminal()) {
        // An Action can come to wait for the user's OK after it was created.
        if (a.status == QStringLiteral("awaiting_approval") && !a.approvalId.isEmpty() && !it->announced &&
            it->awaiting) {
            it->announced = true;
            const auto awaiting = it->awaiting;
            awaiting(a.approvalId);
        }
        return;
    }
    auto waiter = m_codingCalls.take(a.id);
    // Core consumed the outcome: it must not also wake the talker as an Action result.
    m_actions.acknowledge(a.id);
    if (waiter.done)
        waiter.done(codingOutcome(a));
}

QStringList ControlServer::codingDevicesFor(const SessionRow &row)
{
    QStringList out;
    for (auto it = m_deviceProviders.cbegin(); it != m_deviceProviders.cend(); ++it) {
        if (it->report.isEmpty() || !hasCodingEnvironment(it->report))
            continue;
        const auto lend = m_lend.get(it.key());
        const QString mode = lend.providerEnvironments.value(QLatin1String(kCodingEnvironment)).toString();
        if (lend.paused || (mode != QStringLiteral("on") && mode != QStringLiteral("ask")))
            continue;
        if (remoteDeviceGrant(row, it.key()).isEmpty())
            continue;
        out << it.key();
    }
    std::sort(out.begin(), out.end());
    return out;
}

QJsonArray ControlServer::codingInventory(const SessionRow *row)
{
    QJsonArray out;
    QStringList ids = row ? codingDevicesFor(*row) : QStringList();
    if (!row) {
        for (auto it = m_codingDevices.cbegin(); it != m_codingDevices.cend(); ++it)
            ids << it.key();
        for (auto it = m_deviceProviders.cbegin(); it != m_deviceProviders.cend(); ++it)
            if (hasCodingEnvironment(it->report) && !ids.contains(it.key()))
                ids << it.key();
        std::sort(ids.begin(), ids.end());
    }
    // For the user's own view (no row): which laptops some bot may already
    // code on, so Settings offers "Let bots code on <name>" instead of an
    // Install that would only be refused. Read-only: no standing session is
    // created for this.
    QSet<QString> shared;
    if (!row)
        for (const BotRow &bot : m_team.bots(false, false))
            if (const QString sid = m_store.standingSession(bot.id); !sid.isEmpty())
                if (const auto standing = m_store.get(sid))
                    for (const auto &id : codingDevicesFor(*standing))
                        shared.insert(id);
    for (const auto &id : std::as_const(ids)) {
        const auto device = m_deviceReg.get(id);
        if (!device)
            continue;
        const auto live = m_deviceProviders.value(id);
        const auto snap = m_codingDevices.value(id);
        QJsonObject o{{QStringLiteral("device_id"), id},
                      {QStringLiteral("name"), Redactor::redact(device->name)},
                      {QStringLiteral("online"), !live.report.isEmpty() && hasCodingEnvironment(live.report)},
                      {QStringLiteral("agents"), snap.agents},
                      {QStringLiteral("sessions"), snap.sessions}};
        if (!row)
            o.insert(QStringLiteral("shared"), shared.contains(id));
        out.append(o);
    }
    return out;
}

// ---------------------------------------------------------------------------
// Settings' Install / Sign in buttons (coding.install / coding.login)

Response ControlServer::codingSetupRequest(const Request &req)
{
    // dispatchJobs already refused the engine token and the gateway: this is
    // the user's own app (the admin desktop, a paired desktop or the phone).
    const bool login = req.method == QStringLiteral("coding.login");
    const QString deviceId = req.params.value(QStringLiteral("device_id")).toString();
    const QString agent = req.params.value(QStringLiteral("agent")).toString();
    if (!codingAgents().contains(agent))
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("agent is claude_code, codex or cursor."));
    const auto device = deviceId.isEmpty() ? std::nullopt : m_deviceReg.get(deviceId);
    const auto live = m_deviceProviders.value(deviceId);
    if (!device || (!m_codingDevices.contains(deviceId) && !hasCodingEnvironment(live.report) &&
                    !hasCodingEnvironment(device->providerReport)))
        return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("No such computer with coding agents."));
    const QString name = Redactor::redact(device->name);
    if (live.report.isEmpty() || !hasCodingEnvironment(live.report))
        return Response::failure(req.id, QStringLiteral("offline"),
                                 QStringLiteral("%1 is offline. Turn on Cindro on %1.").arg(name));

    // The call goes out like every other laptop call: as a bot this laptop's
    // coding is shared with (its grant, the lending, policy and the catalog
    // pin all still apply).
    QString busyBot;
    const auto row = codingSetupRow(deviceId, &busyBot);
    if (!row && !busyBot.isEmpty())
        return Response::failure(req.id, QStringLiteral("busy"),
                                 QStringLiteral("%1 is busy right now. Try again in a moment.").arg(busyBot));
    if (!row)
        return Response::failure(req.id, QStringLiteral("not_shared"),
                                 QStringLiteral("Bots can't code on %1 yet. Choose which bots may.").arg(name));
    const QString action = login ? QStringLiteral("login") : QStringLiteral("install");
    // Who pressed it: the admin app, a paired desktop or the phone.
    m_audit.record(req.method, true, QStringLiteral("low"),
                   QStringLiteral("%1 %2 on %3").arg(action, agentLabel(agent), deviceId), row->id);

    // This click is its own small task: the signed intent the policy and the
    // security reviewer read is fixed wording (the agent and the computer's
    // id, never the name the laptop chose for itself), and it is not the bot's
    // conversation task: what was there before comes back once the call ends.
    const QString intentId = beginCodingSetupScope(*row,
        QStringLiteral("%1 %2 on computer %3 (the user pressed %4 in Cindro's coding agents settings).")
            .arg(login ? QStringLiteral("Open the sign-in of") : QStringLiteral("Install"), agentLabel(agent), deviceId,
                 login ? QStringLiteral("Sign in") : QStringLiteral("Install")));
    if (intentId.isEmpty())
        return Response::failure(req.id, QStringLiteral("unavailable"),
                                 QStringLiteral("Cindro couldn't start this. Try again."));

    // Every app shows the row as busy at once; the laptop's own install events
    // (running / done / failed) follow. Sign-in has no events of its own, so
    // Core reports when the laptop opened it.
    broadcastCodingInstall(deviceId, agent, action, QStringLiteral("running"), QString());
    const QString sessionId = row->id;
    const auto start = codingCall(*row, deviceId, login ? QStringLiteral("coding_login") : QStringLiteral("coding_install"),
        {{QStringLiteral("agent"), agent}},
        [this, deviceId, agent, action, login, name, sessionId, intentId](const Response &r) {
            endCodingSetupScope(sessionId, intentId);
            if (!r.ok) {
                broadcastCodingInstall(deviceId, agent, action, QStringLiteral("failed"), r.errorMessage);
                return;
            }
            if (login) {
                const bool opened = r.result.value(QStringLiteral("opened")).toBool();
                broadcastCodingInstall(deviceId, agent, action, opened ? QStringLiteral("done") : QStringLiteral("failed"),
                                       opened ? QString() : QStringLiteral("%1 couldn't open a sign-in window.").arg(name));
            }
        },
        // Policy wants the user's OK (Ask mode, no security reviewer, or the
        // reviewer escalated, possibly after this returned): the apps show
        // that card right on the row, not elsewhere.
        [this, deviceId, agent, action](const QString &approvalId) {
            broadcastCodingInstall(deviceId, agent, action, QStringLiteral("running"),
                                   QStringLiteral("Waiting for your OK."), approvalId);
        });
    if (start.settled && !start.settled->ok)
        return Response::failure(req.id, start.settled->errorCode, Redactor::redact(start.settled->errorMessage));
    QJsonObject result{{QStringLiteral("started"), true}, {QStringLiteral("device_id"), deviceId},
                       {QStringLiteral("agent"), agent}, {QStringLiteral("action"), action}};
    if (!start.approvalId.isEmpty())
        result.insert(QStringLiteral("approval_id"), start.approvalId);
    return Response::success(req.id, result);
}

std::optional<SessionRow> ControlServer::codingSetupRow(const QString &deviceId, QString *busyBot)
{
    // Deterministic: the executive first, then the other bots oldest first
    // (TeamStore::bots' order), the first one this laptop's coding is shared
    // with. A bot in the middle of a turn, or already waiting on another
    // Install, is skipped: its own task must stay its own.
    for (const BotRow &bot : m_team.bots(false, false)) {
        const QString sid = ensureStanding(bot.id);
        const auto row = sid.isEmpty() ? std::nullopt : m_store.get(sid);
        if (!row || !codingDevicesFor(*row).contains(deviceId))
            continue;
        const Brain *brain = m_brains.value(sid, nullptr);
        if ((brain && brain->isBusy()) || m_codingSetupScopes.contains(sid)) {
            if (busyBot && busyBot->isEmpty())
                *busyBot = bot.name.isEmpty() ? bot.id : bot.name;
            continue;
        }
        return row;
    }
    return std::nullopt;
}

QString ControlServer::beginCodingSetupScope(const SessionRow &row, const QString &text)
{
    const QString sid = row.id;
    CodingSetupScope scope;
    if (m_intents.contains(sid))
        scope.intent = m_intents.value(sid);
    if (m_actionTasks.contains(sid))
        scope.task = m_actionTasks.value(sid);
    if (m_actionObjectives.contains(sid))
        scope.objective = m_actionObjectives.value(sid);
    if (m_actionOrigins.contains(sid))
        scope.origin = m_actionOrigins.value(sid);
    if (m_actionIntent.contains(sid))
        scope.actionIntent = m_actionIntent.value(sid);
    // A fresh, complete scope: nothing of an older (maybe unrelated) task
    // carries over into what the reviewer reads.
    noteIntent(sid, text, QStringLiteral("user"), QString(), true);
    const auto intent = effectiveIntent(sid);
    if (intent.intentId.isEmpty() || intent.intentId == (scope.intent ? scope.intent->intentId : QString())) {
        if (scope.intent)
            m_intents.insert(sid, *scope.intent);
        return {};
    }
    m_actionTasks.insert(sid, intent.intentId);
    m_actionObjectives.insert(sid, intent.objective);
    m_actionOrigins.insert(sid, intent.trigger);
    m_actionIntent.insert(sid, intent);
    scope.intentId = intent.intentId;
    m_codingSetupScopes.insert(sid, scope);
    return intent.intentId;
}

void ControlServer::endCodingSetupScope(const QString &sid, const QString &intentId)
{
    if (m_codingSetupScopes.value(sid).intentId != intentId)
        return;
    const CodingSetupScope scope = m_codingSetupScopes.take(sid);
    // Only undo what is still ours: a turn the bot started meanwhile keeps its own task.
    if (m_intents.value(sid).intentId == intentId) {
        if (scope.intent)
            m_intents.insert(sid, *scope.intent);
        else
            m_intents.remove(sid);
        saveIntents();
    }
    if (m_actionTasks.value(sid) != intentId)
        return;
    const auto put = [sid](auto &hash, const auto &value) {
        if (value)
            hash.insert(sid, *value);
        else
            hash.remove(sid);
    };
    put(m_actionTasks, scope.task);
    put(m_actionObjectives, scope.objective);
    put(m_actionOrigins, scope.origin);
    put(m_actionIntent, scope.actionIntent);
}

void ControlServer::broadcastCodingInstall(const QString &deviceId, const QString &agent, const QString &action,
                                           const QString &state, const QString &message, const QString &approvalId)
{
    QJsonObject data{{QStringLiteral("device_id"), deviceId}, {QStringLiteral("agent"), agent},
                     {QStringLiteral("state"), state}};
    if (!action.isEmpty())
        data.insert(QStringLiteral("action"), action);
    if (!approvalId.isEmpty())
        data.insert(QStringLiteral("approval_id"), approvalId);
    // Laptop and policy text alike: redacted, one bounded line.
    if (const QString text = line(message, 300); !text.isEmpty())
        data.insert(QStringLiteral("message"), text);
    broadcastAdminEvent(QStringLiteral("coding.install"), data);
}

QString ControlServer::presentCodingSetupCard(const SessionRow &row, const QString &need, const QString &deviceId,
                                              const QString &agent)
{
    const auto device = deviceId.isEmpty() ? std::nullopt : m_deviceReg.get(deviceId);
    const QString deviceName = device ? Redactor::redact(device->name).left(80) : QString();
    const QString purpose = need == QStringLiteral("share")
        ? QStringLiteral("Let your bots code on a computer.")
        : need == QStringLiteral("install") ? QStringLiteral("Install %1 so bots can use it.").arg(agentLabel(agent))
                                             : QStringLiteral("Sign in to %1 so bots can use it.").arg(agentLabel(agent));
    // One card per need and computer, not one per retry in a loop.
    const QString key = row.id + QLatin1Char('|') + need + QLatin1Char('|') + deviceId + QLatin1Char('|') + agent;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    bool shown = now - m_codingCardsShown.value(key, 0) < 60000;
    if (!shown) {
        QJsonObject card{{QStringLiteral("need"), need}, {QStringLiteral("purpose"), purpose}};
        if (!deviceId.isEmpty()) {
            card.insert(QStringLiteral("device_id"), deviceId);
            card.insert(QStringLiteral("device_name"), deviceName);
        }
        if (!agent.isEmpty())
            card.insert(QStringLiteral("agent"), agent);
        shown = publishLifecycleEvent(row.id, NormalizedBrainEvent(NormalizedBrainEvent::Kind::ChatCard,
            {{QStringLiteral("card_id"), QUuid::createUuid().toString(QUuid::WithoutBraces)},
             {QStringLiteral("card_type"), QStringLiteral("coding_setup")}, {QStringLiteral("card"), card}})) >= 0;
        if (shown) {
            m_codingCardsShown.insert(key, now);
            m_cardPresentedThisTurn.insert(row.id);
        }
    }
    const QString where = QStringLiteral("(the same buttons are in Settings → Devices → Coding agents in this app, "
                                         "from any computer)");
    if (!shown)
        return QStringLiteral("The user sets this up in Settings → Devices → Coding agents in this app, from any computer.");
    return QStringLiteral("A coding setup card with the buttons is now in this chat %1. Tell the user in one short "
                          "line to use it; do not list steps.").arg(where);
}

// ---------------------------------------------------------------------------
// events from the laptop

bool ControlServer::codingEventFrame(const QString &deviceId, const QJsonObject &event)
{
    const auto live = m_deviceProviders.value(deviceId);
    if (live.report.isEmpty() || !hasCodingEnvironment(live.report))
        return false; // events before a report, or from a provider without coding: protocol violation
    if (QJsonDocument(event).toJson(QJsonDocument::Compact).size() > kMaxCodingEventBytes)
        return true;  // dropped
    auto &dev = m_codingDevices[deviceId];
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (now - dev.windowStart >= 1000) {
        dev.windowStart = now;
        dev.windowEvents = 0;
    }
    if (++dev.windowEvents > kMaxCodingEventsPerSecond)
        return true;  // over the rate: dropped (snapshots repair the picture)

    const QString kind = event.value(QStringLiteral("kind")).toString();
    if (kind == QStringLiteral("agents")) {
        dev.agents = cleanAgents(event.value(QStringLiteral("agents")).toArray());
        broadcastAdminEvent(QStringLiteral("coding.changed"), {{QStringLiteral("device_id"), deviceId}});
        return true;
    }
    if (kind == QStringLiteral("sessions")) {
        dev.sessions = cleanSessions(event.value(QStringLiteral("sessions")).toArray());
        dev.sessionsKnown = true;
        // A session that stopped while Core was not looking (the provider
        // restarted) ends its job: it can be resumed with a new start_job.
        // A snapshot can be older than a session that was just started (it was
        // sent before coding_start answered), and the provider sends at most
        // its 20 newest sessions: "missing" only counts for a job older than a
        // grace period and when the snapshot was not cut off.
        const auto snapshot = event.value(QStringLiteral("sessions")).toArray();
        const bool complete = snapshot.size() < kCodingSnapshotMax;
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        if (m_jobs.isOpen()) {
            for (const auto &job : m_jobs.activeCliJobs(deviceId)) {
                if (job.externalSession.isEmpty())
                    continue;
                QString state;
                bool found = false;
                for (const auto &value : std::as_const(dev.sessions)) {
                    const auto s = value.toObject();
                    if (s.value(QStringLiteral("id")).toString() == job.externalSession) {
                        found = true;
                        state = s.value(QStringLiteral("state")).toString();
                        break;
                    }
                }
                if (!found && complete && now - std::max(job.started, job.created) > kCodingMissingGraceMs)
                    failJob(job.id, QStringLiteral("The coding session is gone from the laptop."));
                else if (state == QStringLiteral("stopped") || state == QStringLiteral("failed"))
                    failJob(job.id, QStringLiteral("The coding session stopped before it finished. It can be resumed: "
                                                   "start_job with resume_session \"%1\".").arg(job.externalSession));
            }
        }
        broadcastAdminEvent(QStringLiteral("coding.changed"), {{QStringLiteral("device_id"), deviceId}});
        return true;
    }
    if (kind == QStringLiteral("install")) {
        const QString agent = event.value(QStringLiteral("agent")).toString();
        const QString state = event.value(QStringLiteral("state")).toString();
        if (!codingAgents().contains(agent) ||
            !QStringList{QStringLiteral("running"), QStringLiteral("done"), QStringLiteral("failed")}.contains(state))
            return true;
        // The provider puts the failure text (or the installed version) in
        // `detail`; `message` is the older name.
        const QJsonValue text = event.contains(QStringLiteral("message")) ? event.value(QStringLiteral("message"))
                                                                          : event.value(QStringLiteral("detail"));
        broadcastCodingInstall(deviceId, agent, QString(), state, text.isString() ? text.toString() : QString());
        return true;
    }

    // Session events belong to a job on this laptop.
    if (!m_jobs.isOpen())
        return true;
    const QString sessionId = event.value(QStringLiteral("session_id")).toString();
    const QString claimedJob = event.value(QStringLiteral("job_id")).toString();
    std::optional<JobRow> job;
    if (!claimedJob.isEmpty())
        if (auto j = m_jobs.job(claimedJob); j && j->isCli() && j->deviceId == deviceId &&
            (j->externalSession.isEmpty() || j->externalSession == sessionId))
            job = j;
    if (!job && validId(sessionId))
        job = m_jobs.jobForExternal(deviceId, sessionId);
    if (!job || !job->active() || !validId(sessionId))
        return true;
    if (job->externalSession.isEmpty())
        m_jobs.setCliSession(job->id, sessionId, QString());
    const QString jobId = job->id;
    auto &tail = m_codingTails[jobId];
    const auto pushTail = [&tail](const QString &l) {
        if (l.isEmpty())
            return;
        tail.append(l.left(200));
        while (tail.size() > kCodingTailLines)
            tail.removeFirst();
    };

    if (kind == QStringLiteral("step")) {
        const QString callId = line(event.value(QStringLiteral("call_id")), 80);
        const QString tool = line(event.value(QStringLiteral("tool")), 60);
        const QString status = line(event.value(QStringLiteral("status")), JobStore::kMaxStatusChars);
        if (callId.isEmpty() || tool.isEmpty())
            return true;
        m_jobs.addStep(jobId, callId, tool, status.isEmpty() ? tool : status,
                       redactObject(event.value(QStringLiteral("input")).toObject()));
        pushTail(QStringLiteral("▸ ") + (status.isEmpty() ? tool : status));
    } else if (kind == QStringLiteral("step_result")) {
        const QString callId = line(event.value(QStringLiteral("call_id")), 80);
        const QString output = text(event.value(QStringLiteral("output")), JobStore::kMaxOutputChars);
        m_jobs.finishStep(jobId, callId, event.value(QStringLiteral("ok")).toBool(true), output);
        const QString first = output.section(QLatin1Char('\n'), 0, 0).simplified();
        if (!first.isEmpty())
            pushTail(QStringLiteral("  ") + first);
    } else if (kind == QStringLiteral("text")) {
        const QString body = text(event.value(QStringLiteral("text")), JobStore::kMaxOutputChars);
        if (body.isEmpty())
            return true;
        const QString callId = QStringLiteral("msg_%1").arg(event.value(QStringLiteral("seq")).toInteger(now));
        const QString first = body.section(QLatin1Char('\n'), 0, 0).simplified().left(JobStore::kMaxStatusChars);
        m_jobs.addStep(jobId, callId, QStringLiteral("message"), first, {});
        m_jobs.finishStep(jobId, callId, true, body);
        pushTail(first);
    } else if (kind == QStringLiteral("session")) {
        const QString state = event.value(QStringLiteral("state")).toString();
        const QString status = line(event.value(QStringLiteral("status")), JobStore::kMaxStatusChars);
        if (state == QStringLiteral("running") && job->state == QStringLiteral("needs_input")) {
            m_codingPermissions.remove(jobId);
            m_jobs.clearNeedsInput(jobId);
        }
        if (!status.isEmpty() && state != QStringLiteral("waiting"))
            m_jobs.setStatusLine(jobId, status);
        if (state == QStringLiteral("failed")) {
            failJob(jobId, status.isEmpty() ? QStringLiteral("The coding CLI failed.") : status);
            return true;
        }
        if (state == QStringLiteral("stopped")) {
            failJob(jobId, QStringLiteral("The coding session stopped before it finished. It can be resumed: "
                                          "start_job with resume_session \"%1\".").arg(sessionId));
            return true;
        }
    } else if (kind == QStringLiteral("permission")) {
        const QString requestId = event.value(QStringLiteral("request_id")).toString();
        const QString summary = line(event.value(QStringLiteral("summary")), 200);
        if (!validId(requestId))
            return true;
        m_codingPermissions.insert(jobId, {requestId, sessionId,
            summary.isEmpty() ? line(event.value(QStringLiteral("tool")), 60) : summary, now});
        const QString question = QStringLiteral("%1 wants to: %2").arg(agentLabel(job->agent),
            m_codingPermissions.value(jobId).summary);
        const QStringList options{QStringLiteral("Allow"), QStringLiteral("Deny")};
        m_jobs.setNeedsInput(jobId, question, options);
        m_jobs.enqueueEvent(job->chatSessionId, QStringLiteral("job_needs_input"),
            {{QStringLiteral("job_id"), jobId}, {QStringLiteral("title"), job->title},
             {QStringLiteral("question"), question}, {QStringLiteral("options"), QJsonArray::fromStringList(options)},
             {QStringLiteral("permission"), true}});
        pushTail(QStringLiteral("? ") + question);
        announceJob(jobId);
        const QString chat = job->chatSessionId;
        QTimer::singleShot(0, this, [this, chat] { drainTalker(chat); });
        return true;
    } else if (kind == QStringLiteral("result")) {
        const bool ok = event.value(QStringLiteral("ok")).toBool(true);
        QString body = InternalMarkers::strip(text(event.value(QStringLiteral("text")), 8000)).text;
        if (body.trimmed().isEmpty())
            body = ok ? QStringLiteral("(the coding agent returned no text)") : QStringLiteral("The coding CLI stopped with an error.");
        m_codingPermissions.remove(jobId);
        m_jobs.finish(jobId, ok ? QStringLiteral("done") : QStringLiteral("failed"), body,
                      ok ? QString() : QStringLiteral("The coding CLI reported an error."));
        m_audit.record(QStringLiteral("jobs.finish"), ok, QStringLiteral("low"),
                       QStringLiteral("coding job %1 %2").arg(jobId, ok ? QStringLiteral("done") : QStringLiteral("failed")),
                       job->chatSessionId);
        m_jobs.enqueueEvent(job->chatSessionId, QStringLiteral("job_result"),
            {{QStringLiteral("job_id"), jobId}, {QStringLiteral("title"), job->title},
             {QStringLiteral("state"), ok ? QStringLiteral("done") : QStringLiteral("failed")},
             {QStringLiteral("result"), body.left(3000)}, {QStringLiteral("agent"), job->agent},
             {QStringLiteral("session_id"), sessionId},
             {QStringLiteral("follow_up"), QStringLiteral("To continue this session, start_job with resume_session \"%1\".")
                                               .arg(sessionId)}});
        announceJob(jobId);
        const QString chat = job->chatSessionId;
        QTimer::singleShot(0, this, [this, chat] { drainTalker(chat); });
        return true;
    } else {
        return true; // unknown kinds from a newer provider are ignored
    }
    announceJob(jobId);
    return true;
}

void ControlServer::codingDeviceOffline(const QString &deviceId)
{
    if (!m_jobs.isOpen())
        return;
    for (const auto &job : m_jobs.activeCliJobs(deviceId)) {
        m_jobs.setStatusLine(job.id, QStringLiteral("Laptop offline: waiting for it to come back"));
        announceJob(job.id);
    }
    if (m_codingDevices.contains(deviceId))
        broadcastAdminEvent(QStringLiteral("coding.changed"), {{QStringLiteral("device_id"), deviceId}});
}

QJsonObject ControlServer::decorateJob(const JobRow &job, QJsonObject o) const
{
    if (!job.isCli()) {
        // Its worker waits on an approval (shown in the bot's chat).
        for (auto it = m_jobApprovals.cbegin(); it != m_jobApprovals.cend() && job.active(); ++it)
            if (it->jobId == job.id && !it->decided) {
                o.insert(QStringLiteral("approval"), QJsonObject{{QStringLiteral("approval_id"), it.key()},
                                                                 {QStringLiteral("summary"), it->summary}});
                break;
            }
        return o;
    }
    const auto live = m_deviceProviders.value(job.deviceId);
    const auto device = m_deviceReg.get(job.deviceId);
    o.insert(QStringLiteral("agent_label"), agentLabel(job.agent));
    o.insert(QStringLiteral("device_name"), device ? Redactor::redact(device->name) : job.deviceHint);
    o.insert(QStringLiteral("device_online"), !live.report.isEmpty());
    o.insert(QStringLiteral("tail"), QJsonArray::fromStringList(m_codingTails.value(job.id)));
    if (const auto it = m_codingPermissions.constFind(job.id); it != m_codingPermissions.cend() && job.active())
        o.insert(QStringLiteral("permission"), QJsonObject{{QStringLiteral("summary"), it->summary}});
    return o;
}

// ---------------------------------------------------------------------------
// talker tools

bool ControlServer::startCodingJob(const SessionRow &row, const QJsonObject &args, QString *reply, bool *isError,
                                   const std::function<void(const QString &, bool)> &later, bool *deferred)
{
    const auto fail = [&](const QString &message) {
        *reply = message;
        *isError = true;
        return true;
    };
    const QString agent = args.value(QStringLiteral("agent")).toString();
    const QString title = InternalMarkers::strip(args.value(QStringLiteral("title")).toString()).text.simplified().left(80);
    const QString instructions = args.value(QStringLiteral("instructions")).toString().trimmed();
    const QString repo = args.value(QStringLiteral("repo")).toString().trimmed().left(400);
    const QString mode = args.value(QStringLiteral("mode")).toString();
    const QString wanted = args.value(QStringLiteral("device")).toString().simplified().left(80);
    const QString resume = args.value(QStringLiteral("resume_session")).toString().trimmed();
    if (!codingAgents().contains(agent))
        return fail(QStringLiteral("agent is claude_code, codex or cursor."));
    if (title.isEmpty() || instructions.isEmpty())
        return fail(QStringLiteral("title and instructions are required."));
    if (repo.isEmpty())
        return fail(QStringLiteral("repo is required for a coding agent: a shared folder on the laptop, by name or path. "
                                   "list_worker_sessions shows the laptops."));
    if (!mode.isEmpty() && !codingModes().contains(mode))
        return fail(QStringLiteral("mode is plan, ask, edit or full."));
    if (!resume.isEmpty() && !validId(resume))
        return fail(QStringLiteral("resume_session is a session id from list_worker_sessions."));
    if (!later || !deferred)
        return fail(QStringLiteral("Coding agents cannot be started from here."));
    if (MemoryStore::looksLikeCredential(instructions) || Redactor::redact(instructions) != instructions)
        return fail(QStringLiteral("The instructions contain a credential. Remove it and try again."));

    const QStringList devices = codingDevicesFor(row);
    if (devices.isEmpty())
        return fail(QStringLiteral("No laptop with coding agents is online and shared with this bot. ") +
                    presentCodingSetupCard(row, QStringLiteral("share"), QString(), QString()));
    QString deviceId;
    if (!wanted.isEmpty()) {
        for (const auto &id : devices) {
            const auto device = m_deviceReg.get(id);
            if (id == wanted || (device && device->name.compare(wanted, Qt::CaseInsensitive) == 0))
                deviceId = id;
        }
        if (deviceId.isEmpty())
            return fail(QStringLiteral("No such laptop is online. list_worker_sessions shows the laptops."));
    } else {
        // Prefer a laptop that reports this CLI installed.
        for (const auto &id : devices)
            for (const auto &a : m_codingDevices.value(id).agents)
                if (deviceId.isEmpty() && a.toObject().value(QStringLiteral("agent")).toString() == agent &&
                    a.toObject().value(QStringLiteral("installed")).toBool())
                    deviceId = id;
        if (deviceId.isEmpty() && devices.size() == 1)
            deviceId = devices.first();
        if (deviceId.isEmpty())
            return fail(QStringLiteral("Several laptops are online and none reports %1 installed. Name one in device.")
                            .arg(agentLabel(agent)));
    }
    for (const auto &a : m_codingDevices.value(deviceId).agents) {
        const auto info = a.toObject();
        if (info.value(QStringLiteral("agent")).toString() != agent)
            continue;
        if (!info.value(QStringLiteral("installed")).toBool())
            return fail(QStringLiteral("%1 is not installed on that laptop. ").arg(agentLabel(agent)) +
                        presentCodingSetupCard(row, QStringLiteral("install"), deviceId, agent));
        if (info.value(QStringLiteral("signed_in")) == QJsonValue(false))
            return fail(QStringLiteral("%1 is not signed in on that laptop. ").arg(agentLabel(agent)) +
                        presentCodingSetupCard(row, QStringLiteral("login"), deviceId, agent));
    }
    const auto device = m_deviceReg.get(deviceId);
    const QString deviceName = device ? Redactor::redact(device->name) : deviceId;
    const QString jobId = m_jobs.createJob(row.id, title, instructions, deviceName);
    if (jobId.isEmpty())
        return fail(QStringLiteral("The job could not be created."));
    m_jobs.setCliWorker(jobId, agent, deviceId, mode, repo);
    m_jobs.setStatusLine(jobId, QStringLiteral("Starting %1 on %2").arg(agentLabel(agent), deviceName));
    announceJob(jobId);

    QJsonObject call{{QStringLiteral("agent"), agent}, {QStringLiteral("repo"), repo},
                     {QStringLiteral("task"), instructions}, {QStringLiteral("title"), title},
                     {QStringLiteral("job_id"), jobId}};
    if (!mode.isEmpty())
        call.insert(QStringLiteral("mode"), mode);
    if (!resume.isEmpty())
        call.insert(QStringLiteral("resume"), resume);
    *deferred = true;
    codingCall(row, deviceId, QStringLiteral("coding_start"), call,
               [this, jobId, later, agent, deviceName, mode, chat = row.id](const Response &r) {
        const auto job = m_jobs.job(jobId);
        if (!r.ok) {
            if (job && job->active())
                m_jobs.finish(jobId, QStringLiteral("failed"), QString(), r.errorMessage);
            announceJob(jobId);
            later(QStringLiteral("%1 could not start: %2").arg(agentLabel(agent), r.errorMessage), true);
            return;
        }
        const auto session = r.result.value(QStringLiteral("session")).toObject();
        const QString sid = session.value(QStringLiteral("id")).toString();
        if (!validId(sid)) {
            if (job && job->active())
                m_jobs.finish(jobId, QStringLiteral("failed"), QString(), QStringLiteral("The laptop gave no session."));
            announceJob(jobId);
            later(QStringLiteral("The laptop did not start a session."), true);
            return;
        }
        m_jobs.setCliSession(jobId, sid, line(session.value(QStringLiteral("worktree")), 400),
                             line(session.value(QStringLiteral("repo")), 400));
        if (!job || !job->active()) {
            // Cancelled while the laptop was starting it.
            if (const auto stopped = m_jobs.job(jobId))
                stopCodingSession(*stopped, QStringLiteral("stop"));
            later(QStringLiteral("The job was stopped before it started."), true);
            return;
        }
        m_jobs.markStarted(jobId, QString());
        m_audit.record(QStringLiteral("jobs.start"), true, QStringLiteral("low"),
                       QStringLiteral("started %1 job %2 on %3").arg(agentLabel(agent), jobId, deviceName), chat);
        announceJob(jobId);
        QJsonObject out{{QStringLiteral("job_id"), jobId}, {QStringLiteral("state"), QStringLiteral("running")},
                        {QStringLiteral("agent"), agent}, {QStringLiteral("laptop"), deviceName},
                        {QStringLiteral("session_id"), sid}};
        const QString effectiveMode = line(session.value(QStringLiteral("mode")), 10);
        if (!effectiveMode.isEmpty() || !mode.isEmpty())
            out.insert(QStringLiteral("mode"), effectiveMode.isEmpty() ? mode : effectiveMode);
        later(compactJson(out), false);
    });
    return true;
}

bool ControlServer::messageCodingJob(const SessionRow &row, const JobRow &job, const QString &body, bool fromUser,
                                     QString *reply, bool *isError,
                                     const std::function<void(const QString &, bool)> &later, bool *deferred,
                                     std::optional<bool> decision)
{
    const auto fail = [&](const QString &message) {
        *reply = message;
        *isError = true;
        return true;
    };
    if (!later || !deferred)
        return fail(QStringLiteral("This job cannot be messaged from here."));
    if (job.externalSession.isEmpty())
        return fail(QStringLiteral("The coding session has not started yet. Try again in a moment."));
    const QString jobId = job.id;
    if (job.state == QStringLiteral("needs_input") && m_codingPermissions.contains(jobId)) {
        const auto permission = m_codingPermissions.value(jobId);
        // Allow only on an answer that is nothing but an allow word ("yes",
        // "ok!"); "ok, but don't run that" is guidance, so it denies. A card's
        // Allow/Deny button passes its decision explicitly.
        static const QRegularExpression yes(QStringLiteral("\\A\\s*(allow|yes|y|approve|approved|ok|okay|go ahead|do it|sure)[\\s.!]*\\z"),
                                            QRegularExpression::CaseInsensitiveOption);
        const bool allow = decision ? *decision : yes.match(body).hasMatch();
        // Only the user's own answer can allow: a talker relay needs a user
        // message that arrived after the prompt was raised AND says yes itself.
        // Any other message (a "Not now" chip, a question) is not consent.
        if (allow && !fromUser && (m_talkerUserAt.value(row.id) <= permission.raisedAt ||
                                   !yes.match(m_talkerUserText.value(row.id)).hasMatch()))
            return fail(QStringLiteral("Ask the user first: only their own yes can allow this. "
                                       "Offer suggested_replies Allow / Deny."));
        QJsonObject call{{QStringLiteral("session_id"), permission.sessionId},
                         {QStringLiteral("request_id"), permission.requestId}};
        const bool plainDeny = QRegularExpression(QStringLiteral("\\A\\s*(deny|no|n|reject|don'?t|stop)\\W*\\z"),
                                                  QRegularExpression::CaseInsensitiveOption).match(body).hasMatch();
        if (!allow && !plainDeny && !body.trimmed().isEmpty() && body.trimmed() != QStringLiteral("deny"))
            call.insert(QStringLiteral("message"), body.trimmed().left(400)); // the user's guidance instead
        *deferred = true;
        codingCall(row, job.deviceId, allow ? QStringLiteral("coding_allow") : QStringLiteral("coding_deny"), call,
                   [this, jobId, allow, later](const Response &r) {
            if (!r.ok) {
                later(QStringLiteral("The answer did not reach the coding agent: ") + r.errorMessage, true);
                return;
            }
            m_codingPermissions.remove(jobId);
            m_jobs.clearNeedsInput(jobId);
            announceJob(jobId);
            later(allow ? QStringLiteral("Allowed. The coding agent continues.")
                        : QStringLiteral("Denied. The coding agent was told no."), false);
        });
        return true;
    }
    if (body.isEmpty() || body.size() > 8000)
        return fail(QStringLiteral("text is required (at most 8000 characters)."));
    if (MemoryStore::looksLikeCredential(body) || Redactor::redact(body) != body)
        return fail(QStringLiteral("The message contains a credential. Remove it and try again."));
    *deferred = true;
    codingCall(row, job.deviceId, QStringLiteral("coding_send"),
               {{QStringLiteral("session_id"), job.externalSession}, {QStringLiteral("text"), body}},
               [this, jobId, later, body](const Response &r) {
        if (!r.ok) {
            later(QStringLiteral("The message did not reach the coding agent: ") + r.errorMessage, true);
            return;
        }
        // The terminal log shows what was said to the CLI (tool "user").
        const QString callId = QStringLiteral("user_%1").arg(QDateTime::currentMSecsSinceEpoch());
        m_jobs.addStep(jobId, callId, QStringLiteral("user"),
                       body.section(QLatin1Char('\n'), 0, 0).simplified().left(JobStore::kMaxStatusChars), {});
        m_jobs.finishStep(jobId, callId, true, JobStore::truncate(body, JobStore::kMaxOutputChars));
        announceJob(jobId);
        later(r.result.value(QStringLiteral("delivered")).toBool()
                  ? QStringLiteral("Sent to the coding agent.")
                  : QStringLiteral("Queued: the coding agent sees it when its current turn ends."), false);
    });
    return true;
}

void ControlServer::stopCodingSession(const JobRow &job, const QString &how)
{
    m_codingPermissions.remove(job.id);
    if (!job.isCli() || job.externalSession.isEmpty())
        return;
    const auto row = m_store.get(job.chatSessionId);
    if (!row)
        return;
    codingCall(*row, job.deviceId, QStringLiteral("coding_stop"),
               {{QStringLiteral("session_id"), job.externalSession}, {QStringLiteral("how"), how}},
               [](const Response &) {});
}

} // namespace jarvis
