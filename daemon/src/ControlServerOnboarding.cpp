// M4 / E21.02: the first-run conversation's state, on the server, resumable.
//
//   onboarding.get                 -> state
//   onboarding.answer {stage, answer}
//                                  -> applies the answer for real, advances, persists,
//                                     broadcasts onboarding.changed {state, card}
//   onboarding.reset               -> start the first-run chat again (idempotent)
//
// Nine stages, in the prototype's order (Onboarding()):
//   look         {body, colour}           the executive's face           (bots.identity)
//   names        {bot_name, user_name}    its name + what to call you    (identity + settings.user_name)
//   personality  {vibe}                   how it talks and moves         (identity.personality)
//   life         {areas: [...]}           what's on your plate -> a proposed team (bots.propose)
//   connect      {grants: [scope...]}     E21.03: your own accounts (connector.* sign-in happens
//                                         client side); the reviewed scopes go to the main bot
//   facts        {keep: [text...]}        E21.08: the first ingestion — candidate facts from the
//                                         answers + the connected accounts; only what the user
//                                         keeps (maybe edited) goes into memory, tagged reviewed
//   pair         {}                       phone paired (the QR is devices.pair_start, client side)
//   voice        {voice?: slug}           Optional spoken voice for the executive.
//   brief        {time: "HH:MM"}          the morning briefing — creates the schedule
// then "done". Every stage's effect is idempotent, so re-answering after a
// restart (or from another device) never duplicates anything.
//
// The main bot's line for the next stage rides along as a structured card
// {stage, card, text} so desktop, phone and web render the same conversation.

#include "ControlServer.h"
#include "jarvis/DataPaths.h"

#include <QDateTime>
#include <QFile>
#include <QSet>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QSaveFile>

using namespace jarvis;

namespace {
const QStringList kStages = {QStringLiteral("look"), QStringLiteral("names"), QStringLiteral("personality"),
                             QStringLiteral("life"), QStringLiteral("connect"), QStringLiteral("facts"),
                             QStringLiteral("pair"), QStringLiteral("voice"), QStringLiteral("brief")};

QJsonObject cardFor(const QString &stage, const QString &botName, const QString &userName)
{
    const QString n = botName.isEmpty() ? QStringLiteral("Cindro") : botName;
    QString text;
    if (stage == QStringLiteral("look"))
        text = QStringLiteral("Hey. I just woke up on cindro-core. 👋 Before anything else: what should I look like?");
    else if (stage == QStringLiteral("names"))
        text = QStringLiteral("Love it. What should I call myself? And what should I call you?");
    else if (stage == QStringLiteral("personality"))
        text = QStringLiteral("Nice to meet you%1. Pick my personality. It changes how I talk and how I move.")
                   .arg(userName.isEmpty() ? QString() : QStringLiteral(", ") + userName);
    else if (stage == QStringLiteral("life"))
        text = QStringLiteral("What’s on your plate right now? Pick everything that applies.");
    else if (stage == QStringLiteral("connect"))
        text = QStringLiteral("Want me to see your calendar, mail and code? Sign in with your own accounts. "
                              "The tokens stay on the server; I only ever get the data you allow.");
    else if (stage == QStringLiteral("facts"))
        text = QStringLiteral("Here’s what I picked up so far. Keep what’s right, fix what isn’t. "
                              "Only what you keep goes into my memory.");
    else if (stage == QStringLiteral("voice"))
        text = QStringLiteral("Want me to listen and talk out loud? We can set up Mistral speech and try a few voices.");
    else if (stage == QStringLiteral("pair"))
        text = QStringLiteral("Your server is running. Let’s pair your phone so I can reach you and you can approve things with your fingerprint.");
    else if (stage == QStringLiteral("brief"))
        text = QStringLiteral("Last thing: when should I brief you each morning? I’ll send it to your phone even if the laptop is off.");
    else
        text = QStringLiteral("All set. I’ll keep an eye on everything. Say hi anytime.");
    return QJsonObject{{QStringLiteral("stage"), stage}, {QStringLiteral("card"), stage}, {QStringLiteral("text"), text},
                       {QStringLiteral("from"), n}};
}
QJsonObject fact(const QString &text, const QString &source)
{
    return QJsonObject{{QStringLiteral("text"), text}, {QStringLiteral("source"), source}};
}
} // namespace

// E21.08: the first ingestion. Candidate facts from what the user already told
// the first-run chat and from the accounts they connected — never stored until
// the user reviews them (the facts card).
QJsonArray ControlServer::onboardingFactCandidates()
{
    QJsonArray out;
    const QJsonObject ans = m_onboarding.value(QStringLiteral("answers")).toObject();
    const QString user = ans.value(QStringLiteral("names")).toObject().value(QStringLiteral("user_name")).toString();
    if (!user.isEmpty())
        out.append(fact(QStringLiteral("The user's name is %1.").arg(user), QStringLiteral("you")));
    for (const QJsonValue &v : ans.value(QStringLiteral("life")).toObject().value(QStringLiteral("areas")).toArray())
        out.append(fact(QStringLiteral("%1 is busy with: %2.").arg(user.isEmpty() ? QStringLiteral("The user") : user, v.toString()),
                        QStringLiteral("you")));
    for (const Connection &c : m_broker.connections()) {
        if (c.status != QStringLiteral("connected"))
            continue;
        if (!c.account.isEmpty())
            out.append(fact(QStringLiteral("%1 account: %2.").arg(c.provider == QStringLiteral("github") ? QStringLiteral("GitHub")
                                                                    : c.provider.left(1).toUpper() + c.provider.mid(1), c.account),
                            c.provider));
        for (const QJsonValue &r : c.config.value(QStringLiteral("watch_repos")).toArray())
            out.append(fact(QStringLiteral("Works on the %1 repository.").arg(r.toString()), c.provider));
    }
    // Calendar: what repeats is a routine; otherwise the next few events.
    QHash<QString, int> seen;
    for (const QJsonValue &v : m_calendarCache)
        ++seen[v.toObject().value(QStringLiteral("title")).toString()];
    int upcoming = 0;
    QSet<QString> done;
    for (const QJsonValue &v : m_calendarCache) {
        const QJsonObject e = v.toObject();
        const QString t = e.value(QStringLiteral("title")).toString();
        if (t.isEmpty() || done.contains(t))
            continue;
        done.insert(t);
        if (seen.value(t) > 1)
            out.append(fact(QStringLiteral("Has \"%1\" regularly.").arg(t), QStringLiteral("calendar")));
        else if (upcoming++ < 3)
            out.append(fact(QStringLiteral("Has \"%1\" on %2.").arg(t, QDateTime::fromMSecsSinceEpoch(qint64(e.value(QStringLiteral("start")).toDouble()))
                                                                      .toString(QStringLiteral("ddd d MMM"))),
                            QStringLiteral("calendar")));
    }
    return out;
}

bool ControlServer::isOnboardingMethod(const QString &m)
{
    return m == QStringLiteral("onboarding.get") || m == QStringLiteral("onboarding.answer")
        || m == QStringLiteral("onboarding.reset");
}

QJsonObject ControlServer::onboardingState()
{
    if (m_onboarding.isEmpty()) {
        QFile f(dataDir() + QStringLiteral("/onboarding.json"));
        if (f.open(QIODevice::ReadOnly))
            m_onboarding = QJsonDocument::fromJson(f.readAll()).object();
        if (m_onboarding.isEmpty())
            m_onboarding = QJsonObject{{QStringLiteral("stage"), kStages.first()}, {QStringLiteral("answers"), QJsonObject()},
                                       {QStringLiteral("done"), false}, {QStringLiteral("rev"), 0}};
    }
    QJsonObject s = m_onboarding;
    s.insert(QStringLiteral("stages"), QJsonArray::fromStringList(kStages));
    s.insert(QStringLiteral("native_phone"), nativePhoneStatus());
    const auto ex = m_team.isOpen() ? m_team.bot(QStringLiteral("exec")) : std::nullopt;
    s.insert(QStringLiteral("card"), cardFor(s.value(QStringLiteral("done")).toBool() ? QStringLiteral("done")
                                                                                       : s.value(QStringLiteral("stage")).toString(),
                                             ex ? ex->name : QString(), m_settings.userName()));
    if (ex)
        s.insert(QStringLiteral("executive"), QJsonObject{{QStringLiteral("name"), ex->name}, {QStringLiteral("face"), botFaceJson(*ex)},
                                                          {QStringLiteral("personality"), ex->personality}});
    return s;
}

void ControlServer::saveOnboarding()
{
    QSaveFile f(dataDir() + QStringLiteral("/onboarding.json"));
    if (f.open(QIODevice::WriteOnly)) {
        f.write(QJsonDocument(m_onboarding).toJson(QJsonDocument::Compact));
        f.commit();
    }
}

Response ControlServer::dispatchOnboarding(const Request &req)
{
    const QJsonObject p = req.params;
    auto fail = [&](const QString &c, const QString &why) { return Response::failure(req.id, c, why); };
    const QString actor = currentActor();
    const bool human = actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"));
    if (req.method == QStringLiteral("onboarding.get"))
        return Response::success(req.id, onboardingState());
    if (!human)
        return fail(QStringLiteral("forbidden"), QStringLiteral("only the user answers the first-run chat"));

    onboardingState(); // load
    if (req.method == QStringLiteral("onboarding.reset") && actor.startsWith(QStringLiteral("device:"))) {
        const auto row = m_deviceReg.get(actor.mid(7));
        if (!(row && row->role == QStringLiteral("client")))
            return fail(QStringLiteral("forbidden"), QStringLiteral("restart the first-run chat from the desktop app"));
    }
    if (req.method == QStringLiteral("onboarding.reset")) {
        // Run the first-run chat again: back to the first question. What was set
        // (face, names, team, briefing) stays until it's answered differently.
        m_onboarding.insert(QStringLiteral("stage"), kStages.first());
        m_onboarding.insert(QStringLiteral("done"), false);
        m_onboarding.insert(QStringLiteral("rev"), m_onboarding.value(QStringLiteral("rev")).toInt() + 1);
        saveOnboarding();
        const QJsonObject s = onboardingState();
        broadcastAdminEvent(QStringLiteral("onboarding.changed"), s);
        emit onboardingChanged(s);
        return Response::success(req.id, s);
    }

    // onboarding.answer
    const QString stage = p.value(QStringLiteral("stage")).toString();
    const int at = kStages.indexOf(stage);
    const int cur = m_onboarding.value(QStringLiteral("done")).toBool() ? int(kStages.size())
                                                                         : kStages.indexOf(m_onboarding.value(QStringLiteral("stage")).toString());
    if (at < 0)
        return fail(QStringLiteral("bad_request"), QStringLiteral("stage must be one of: ") + kStages.join(QStringLiteral(", ")));
    if (at > cur)
        return fail(QStringLiteral("out_of_order"), QStringLiteral("answer the earlier questions first"));
    // Review fix: the phone's device channel only needs the action tier for this
    // RPC, but some stages grant authority the phone otherwise needs a fingerprint
    // for (connector scopes, the unattended briefing schedule) — and a finished
    // first-run chat must not become a back door to re-set them. A phone may answer
    // the conversational stages while the chat is open; the rest is for your own
    // desktop app (admin) or a paired client desktop.
    if (actor.startsWith(QStringLiteral("device:"))) {
        const auto row = m_deviceReg.get(actor.mid(7));
        const bool client = row && row->role == QStringLiteral("client");
        if (!client && (m_onboarding.value(QStringLiteral("done")).toBool()
                        || stage == QStringLiteral("connect") || stage == QStringLiteral("brief")))
            return fail(QStringLiteral("forbidden"), QStringLiteral("answer this one in the desktop app"));
    }
    QJsonObject a = p.value(QStringLiteral("answer")).toObject();
    auto exec = m_team.isOpen() ? m_team.bot(QStringLiteral("exec")) : std::nullopt;

    if (stage == QStringLiteral("look")) {
        const QString body = a.value(QStringLiteral("body")).toString();
        const QString colour = a.value(QStringLiteral("colour")).toString();
        if (body.isEmpty() || !colour.startsWith(QLatin1Char('#')))
            return fail(QStringLiteral("bad_request"), QStringLiteral("look needs a body and a #colour"));
        if (exec) { exec->body = body; exec->colour = colour; m_team.upsertBot(*exec); }
    } else if (stage == QStringLiteral("names")) {
        const QString bn = a.value(QStringLiteral("bot_name")).toString().trimmed().left(40);
        const QString un = a.value(QStringLiteral("user_name")).toString().trimmed().left(60);
        if (bn.isEmpty() || un.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("names needs bot_name and user_name"));
        if (exec) { exec->name = bn; m_team.upsertBot(*exec); }
        m_settings.setAssistantName(bn);
        m_settings.setUserName(un);
        m_settings.saveConfig();
    } else if (stage == QStringLiteral("personality")) {
        const QString vibe = a.value(QStringLiteral("vibe")).toString().trimmed().left(60);
        if (vibe.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("personality needs a vibe"));
        if (exec) { exec->personality = vibe; m_team.upsertBot(*exec); }
    } else if (stage == QStringLiteral("life")) {
        QStringList areas;
        for (const QJsonValue &v : a.value(QStringLiteral("areas")).toArray())
            if (!v.toString().trimmed().isEmpty())
                areas << v.toString().trimmed().left(60);
        if (areas.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("pick at least one thing"));
        m_onboarding.insert(QStringLiteral("team_proposals"), proposeSpecialists(areas.join(QStringLiteral(", "))));
    } else if (stage == QStringLiteral("connect")) {
        // The sign-in itself is connector.google.oauth.* / connector.github.* from the
        // client; here the user's scope review lands: each reviewed scope whose
        // provider is actually connected is granted to the main bot. Specialists get
        // theirs one by one later (Settings › Connections). Skippable.
        QStringList connected;
        for (const Connection &c : m_broker.connections())
            if (c.status == QStringLiteral("connected"))
                connected << c.provider;
        // Validate every scope first so a bad one never leaves a partial grant.
        for (const QJsonValue &v : a.value(QStringLiteral("grants")).toArray()) {
            const QString scope = v.toString();
            if (!ConnectorBroker::knownScopes().contains(scope))
                return fail(QStringLiteral("bad_request"), QStringLiteral("unknown scope: ") + scope);
            if (!connected.contains(ConnectorBroker::providerOfScope(scope)))
                return fail(QStringLiteral("not_connected"), QStringLiteral("connect %1 first").arg(ConnectorBroker::providerOfScope(scope)));
        }
        QJsonArray granted;
        for (const QJsonValue &v : a.value(QStringLiteral("grants")).toArray())
            if (m_broker.grant(QStringLiteral("exec"), v.toString()))
                granted.append(v.toString());
        if (!granted.isEmpty())
            m_audit.record(QStringLiteral("connector.grant"), true, QStringLiteral("medium"),
                           QStringLiteral("first-run chat: exec <- ") + QJsonDocument(granted).toJson(QJsonDocument::Compact));
    } else if (stage == QStringLiteral("facts")) {
        // Only what the user kept (maybe edited) goes into memory, tagged reviewed.
        // Idempotent: a fact already stored by the first-run chat isn't stored twice.
        QJsonObject stored = m_onboarding.value(QStringLiteral("fact_ids")).toObject();
        QStringList keep;
        for (const QJsonValue &v : a.value(QStringLiteral("keep")).toArray()) {
            const QString t = (v.isObject() ? v.toObject().value(QStringLiteral("text")).toString() : v.toString()).trimmed();
            if (t.isEmpty())
                continue;
            if (t.size() > 500)
                return fail(QStringLiteral("bad_request"), QStringLiteral("keep each fact short (500 characters at most)"));
            keep << t;
        }
        for (const QString &t : std::as_const(keep)) {
            if (stored.contains(t))
                continue;
            const QString id = m_memory.add(t, {QStringLiteral("onboarding"), QStringLiteral("reviewed")});
            if (id.isEmpty())
                return fail(QStringLiteral("store_error"), m_memory.lastError());
            stored.insert(t, id);
        }
        m_onboarding.insert(QStringLiteral("fact_ids"), stored);
        if (!keep.isEmpty())
            m_audit.record(QStringLiteral("memory.add"), true, QStringLiteral("low"),
                           QStringLiteral("first-run chat: %1 reviewed facts").arg(keep.size()));
    } else if (stage == QStringLiteral("voice")) {
        const QString v = a.value(QStringLiteral("voice")).toString().trimmed();
        a = {};
        if (!v.isEmpty()) {
            if (!isConfiguredVoice(v))
                return fail(QStringLiteral("bad_request"), QStringLiteral("unknown voice"));
            if (!exec)
                return fail(QStringLiteral("unavailable"), QStringLiteral("executive is unavailable"));
            exec->voiceId = v;
            if (!m_team.upsertBot(*exec))
                return fail(QStringLiteral("unavailable"), QStringLiteral("could not save the executive’s voice"));
            a.insert(QStringLiteral("voice"), v);
            broadcastAdminEvent(QStringLiteral("bots.changed"), QJsonObject{{QStringLiteral("id"), exec->id}});
        }
    } else if (stage == QStringLiteral("pair")) {
        // The QR / pairing itself is devices.pair_start on the client; this just
        // records the step (skippable: pairing later from Settings › Devices).
    } else if (stage == QStringLiteral("brief")) {
        const QString t = a.value(QStringLiteral("time")).toString();
        static const QRegularExpression hhmm(QStringLiteral("^([01]\\d|2[0-3]):[0-5]\\d$"));
        if (!hhmm.match(t).hasMatch())
            return fail(QStringLiteral("bad_request"), QStringLiteral("time must be HH:MM"));
        m_proactiveCfg.insert(QStringLiteral("briefing_time"), t);
        saveProactiveCfg();
        syncBriefingSchedules(); // creates / moves the morning briefing schedule
    }

    QJsonObject answers = m_onboarding.value(QStringLiteral("answers")).toObject();
    answers.insert(stage, a);
    m_onboarding.insert(QStringLiteral("answers"), answers);
    if (at == cur) {
        if (at + 1 < kStages.size()) {
            m_onboarding.insert(QStringLiteral("stage"), kStages.at(at + 1));
            if (kStages.at(at + 1) == QStringLiteral("facts"))
                m_onboarding.insert(QStringLiteral("fact_candidates"), onboardingFactCandidates());
        } else {
            m_onboarding.insert(QStringLiteral("done"), true);
            m_settings.setSetupComplete(true);
            m_settings.saveConfig();
        }
    }
    m_onboarding.insert(QStringLiteral("rev"), m_onboarding.value(QStringLiteral("rev")).toInt() + 1);
    saveOnboarding();
    const QJsonObject s = onboardingState();
    broadcastAdminEvent(QStringLiteral("onboarding.changed"), s);
    emit onboardingChanged(s);
    return Response::success(req.id, s);
}
