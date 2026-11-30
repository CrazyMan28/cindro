// M4 / E21.02: the first-run conversation's state, on the server, resumable.
//
//   onboarding.get                 -> state
//   onboarding.answer {stage, answer}
//                                  -> applies the answer for real, advances, persists,
//                                     broadcasts onboarding.changed {state, card}
//   onboarding.reset               -> start the first-run chat again (idempotent)
//
// Seven stages, in the prototype's order (Onboarding()):
//   look         {body, colour}           the executive's face           (bots.identity)
//   names        {bot_name, user_name}    its name + what to call you    (identity + settings.user_name)
//   personality  {vibe}                   how it talks and moves         (identity.personality)
//   life         {areas: [...]}           what's on your plate -> a proposed team (bots.propose)
//   connect      {grants: [scope...]}     E21.03: your own accounts (connector.* sign-in happens
//                                         client side); the reviewed scopes go to the main bot
//   pair         {}                       phone paired (the QR is devices.pair_start, client side)
//   brief        {time: "HH:MM"}          the morning briefing — creates the schedule
// then "done". Every stage's effect is idempotent, so re-answering after a
// restart (or from another device) never duplicates anything.
//
// The main bot's line for the next stage rides along as a structured card
// {stage, card, text} so desktop, phone and web render the same conversation.

#include "ControlServer.h"
#include "jarvis/DataPaths.h"

#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QSaveFile>

using namespace jarvis;

namespace {
const QStringList kStages = {QStringLiteral("look"), QStringLiteral("names"), QStringLiteral("personality"),
                             QStringLiteral("life"), QStringLiteral("connect"), QStringLiteral("pair"),
                             QStringLiteral("brief")};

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
    else if (stage == QStringLiteral("pair"))
        text = QStringLiteral("Your server is running. Let’s pair your phone so I can reach you and you can approve things with your fingerprint.");
    else if (stage == QStringLiteral("brief"))
        text = QStringLiteral("Last thing: when should I brief you each morning? I’ll send it to your phone even if the laptop is off.");
    else
        text = QStringLiteral("All set. I’ll keep an eye on everything. Say hi anytime.");
    return QJsonObject{{QStringLiteral("stage"), stage}, {QStringLiteral("card"), stage}, {QStringLiteral("text"), text},
                       {QStringLiteral("from"), n}};
}
} // namespace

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
    const QJsonObject a = p.value(QStringLiteral("answer")).toObject();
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
        QJsonArray granted;
        for (const QJsonValue &v : a.value(QStringLiteral("grants")).toArray()) {
            const QString scope = v.toString();
            if (!ConnectorBroker::knownScopes().contains(scope))
                return fail(QStringLiteral("bad_request"), QStringLiteral("unknown scope: ") + scope);
            if (!connected.contains(ConnectorBroker::providerOfScope(scope)))
                return fail(QStringLiteral("not_connected"), QStringLiteral("connect %1 first").arg(ConnectorBroker::providerOfScope(scope)));
            if (m_broker.grant(QStringLiteral("exec"), scope))
                granted.append(scope);
        }
        if (!granted.isEmpty())
            m_audit.record(QStringLiteral("connector.grant"), true, QStringLiteral("medium"),
                           QStringLiteral("first-run chat: exec <- ") + QJsonDocument(granted).toJson(QJsonDocument::Compact));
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
        if (at + 1 < kStages.size())
            m_onboarding.insert(QStringLiteral("stage"), kStages.at(at + 1));
        else {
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
