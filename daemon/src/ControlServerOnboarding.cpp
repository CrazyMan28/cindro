#include "ControlServer.h"

#include "jarvis/ApiBrain.h"
#include "jarvis/CodexAppServerBrain.h"
#include "jarvis/DataPaths.h"
#include "jarvis/Redactor.h"
#include "jarvis/ServerClaudePolicy.h"

#include <QDateTime>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QSaveFile>
#include <QScopeGuard>
#include <QStandardPaths>
#include <QUuid>

using namespace jarvis;

namespace {
const QString kSetup = QStringLiteral("executive-onboarding");
const QString kExec = QStringLiteral("exec");
const QStringList kObjectives = {
    QStringLiteral("identity"), QStringLiteral("preferences"), QStringLiteral("routines"),
    QStringLiteral("goals"), QStringLiteral("connections"), QStringLiteral("devices"),
    QStringLiteral("team"), QStringLiteral("memory"), QStringLiteral("proactivity")
};
const QStringList kBodies = {
    QStringLiteral("blob"), QStringLiteral("circle"), QStringLiteral("drop"),
    QStringLiteral("star"), QStringLiteral("flower"), QStringLiteral("cloud"), QStringLiteral("clover")
};

QString str(const QJsonObject &object, const char *key)
{
    return object.value(QLatin1String(key)).toString().trimmed();
}

QByteArray json(const QJsonObject &object)
{
    return QJsonDocument(object).toJson(QJsonDocument::Compact);
}

bool validColour(const QString &colour)
{
    static const QRegularExpression rgb(QStringLiteral("^#[0-9a-fA-F]{6}$"));
    return rgb.match(colour).hasMatch();
}

// Copy only the declared fields. In particular, a card never carries a method,
// URL, credential, workspace path to grant, or a ready-to-run command.
QJsonObject cleanCard(const QJsonObject &input, bool strict = false)
{
    static const QHash<QString, QStringList> fields = {
        {QStringLiteral("identity"), {QStringLiteral("name"), QStringLiteral("user_name"),
                                     QStringLiteral("personality"), QStringLiteral("body"), QStringLiteral("colour")}},
        {QStringLiteral("model"), {QStringLiteral("provider"), QStringLiteral("model"), QStringLiteral("effort")}},
        {QStringLiteral("bot"), {QStringLiteral("name"), QStringLiteral("personality"), QStringLiteral("body"),
                                QStringLiteral("colour"), QStringLiteral("provider"), QStringLiteral("model"),
                                QStringLiteral("effort"), QStringLiteral("voice_id"), QStringLiteral("reason"), QStringLiteral("responsibilities"),
                                QStringLiteral("tools"), QStringLiteral("permissions"), QStringLiteral("workspace"),
                                QStringLiteral("automations")}},
        {QStringLiteral("bot_update"), {QStringLiteral("bot_id"), QStringLiteral("name"),
            QStringLiteral("personality"), QStringLiteral("body"), QStringLiteral("colour"),
            QStringLiteral("provider"), QStringLiteral("model"), QStringLiteral("effort"),
            QStringLiteral("voice_id"), QStringLiteral("responsibilities")}},
        {QStringLiteral("bot_permission"), {QStringLiteral("bot_id"), QStringLiteral("tool"), QStringLiteral("decision")}},
        {QStringLiteral("connector_access"), {QStringLiteral("bot_id"), QStringLiteral("scope"), QStringLiteral("decision")}},
        {QStringLiteral("memory"), {QStringLiteral("text"), QStringLiteral("reason")}},
        {QStringLiteral("memory_edit"), {QStringLiteral("memory_id"), QStringLiteral("text"), QStringLiteral("reason")}},
        {QStringLiteral("memory_remove"), {QStringLiteral("memory_id"), QStringLiteral("reason")}},
        {QStringLiteral("briefing"), {QStringLiteral("time"), QStringLiteral("days"), QStringLiteral("tz")}},
        {QStringLiteral("objective"), {QStringLiteral("objective"), QStringLiteral("status")}},
        {QStringLiteral("connections"), {QStringLiteral("service"), QStringLiteral("bot_id"), QStringLiteral("purpose")}}, {QStringLiteral("pair"), {}}, {QStringLiteral("device"), {}},
        {QStringLiteral("voice"), {}}, {QStringLiteral("calls"), {}}, {QStringLiteral("workspace"), {}}, {QStringLiteral("permissions"), {}},
        {QStringLiteral("automation"), {}}, {QStringLiteral("memory_review"), {}}, {QStringLiteral("progress"), {}}
    };
    const QString kind = str(input, "kind");
    if (!fields.contains(kind))
        return {};
    if (strict)
        for (auto it = input.constBegin(); it != input.constEnd(); ++it)
            if (it.key() != QStringLiteral("kind") && !fields.value(kind).contains(it.key()))
                return {};
    QJsonObject card{{QStringLiteral("kind"), kind}};
    for (const QString &key : fields.value(kind)) {
        const auto value = input.value(key);
        if (value.isUndefined())
            continue;
        if (!value.isString())
            return {};
        const QString text = value.toString().trimmed();
        const qsizetype limit = key == QStringLiteral("responsibilities") ? 4000 : 500;
        if (text.size() > limit || Redactor::redact(text) != text || MemoryStore::looksLikeCredential(text))
            return {};
        card.insert(key, text);
    }
    return card;
}

bool secureSetupDevice(const std::optional<DeviceRow> &row)
{
    return row && (row->role == QStringLiteral("client") || row->role == QStringLiteral("phone"));
}
} // namespace

bool ControlServer::isExecutiveConversation(const SessionRow &row)
{
    return row.targetRef == kSetup;
}

bool ControlServer::isExecutiveSetup(const SessionRow &row) const
{
    return row.standingBotId == kExec && isActiveOnboarding(row.id);
}

bool ControlServer::isActiveOnboarding(const QString &sid) const
{
    return !sid.isEmpty() && str(m_onboarding, "session_id") == sid && str(m_onboarding, "phase") == QStringLiteral("active");
}

void ControlServer::refreshExecutiveConversation()
{
    onboardingState(); // Load the saved document after settings and TeamStore.
    const QString setupId = str(m_onboarding, "session_id");
    const auto setup = m_store.get(setupId);
    if (!setup || !isExecutiveConversation(*setup))
        return;

    // v0.12.147 changed sessions.standing_bot_id but retained TeamStore's
    // original standing binding. Restore that binding without touching events.
    if (setup->standingBotId == kExec) {
        for (const QString &priorId : m_team.legacyStandingSessions(kExec)) {
            const auto prior = m_store.get(priorId);
            if (!prior || isExecutiveConversation(*prior) || !prior->standingBotId.isEmpty() ||
                !prior->parentSessionId.isEmpty())
                continue;
            if (!m_store.restoreStandingExecutiveSession(setupId, priorId))
                qWarning("jarvisd: could not restore the executive's standing conversation");
            break;
        }
    }
    if (!m_store.promoteExecutiveSession(setupId))
        return;
    const QString sid = m_store.standingSession(kExec);
    const auto standing = m_store.get(sid);
    if (!standing)
        return;

    QJsonObject profiles = m_memSettings.value(QStringLiteral("session_profiles")).toObject();
    const auto executive = m_team.bot(kExec);
    const auto configured = executive ? profileForBot(*executive) : std::nullopt;
    const QJsonObject selection = m_onboarding.value(QStringLiteral("selection")).toObject();
    const bool selectionWasApplied = configured && configured->model == str(selection, "model") &&
        configured->provider == str(selection, "provider") && configured->effort == str(selection, "effort");
    if (sid == setupId && selectionWasApplied && !profiles.contains(sid) && configured->brainName() == standing->brain &&
        configured->model == standing->model) {
        profiles.insert(sid, configured->toJson());
        m_memSettings.insert(QStringLiteral("session_profiles"), profiles);
        saveMemorySettings();
    }
    if (sid == setupId)
        return;

    // Older setup wrote its selection to the bot's shared profile. Opening the
    // original chat must not switch providers and reset its live provider thread.
    loadSessionProfile(*standing);
    const ModelProfile prior = m_sessionProfile.value(sid);
    if (selectionWasApplied && (configured->brainName() != standing->brain || configured->model != standing->model ||
        (!prior.provider.isEmpty() && prior.provider != configured->provider))) {
        QJsonObject snapshot = profiles.value(sid).toObject();
        if (!prior.provider.isEmpty())
            snapshot = prior.toJson();
        snapshot.insert(QStringLiteral("manual"), configured->toJson());
        profiles.insert(sid, snapshot);
        m_memSettings.insert(QStringLiteral("session_profiles"), profiles);
        saveMemorySettings();
    }
    QJsonObject next = m_onboarding;
    next.insert(QStringLiteral("legacy_session_id"), setupId);
    next.insert(QStringLiteral("session_id"), sid);
    QString provider = prior.provider;
    if (provider.isEmpty()) {
        if (standing->brain == QStringLiteral("api")) {
            ApiBrain::Options opts;
            opts.model = standing->model;
            provider = QStringLiteral("api:") + ApiBrain::resolveProvider(opts);
        } else {
            provider = standing->brain == QStringLiteral("claude") && m_config.isServer()
                ? QStringLiteral("server_claude") : standing->brain;
        }
    }
    next.insert(QStringLiteral("selection"), QJsonObject{{QStringLiteral("provider"), provider},
        {QStringLiteral("model"), standing->model}, {QStringLiteral("effort"), prior.effort}});
    if (!saveOnboarding(next))
        qWarning("jarvisd: could not save the permanent executive conversation for onboarding");
}

void ControlServer::seedOnboardingSkill()
{
    QFile file(QStringLiteral(":/cindro/skills/executive-onboarding/SKILL.md"));
    if (!file.open(QIODevice::ReadOnly))
        return;
    SkillFrontmatter fm;
    QString body;
    if (!SkillStore::parse(QString::fromUtf8(file.readAll()), &fm, &body))
        return;
    SkillFrontmatter prior;
    QString old;
    if (m_skills.read(fm.name, &prior, &old, nullptr) && old.trimmed() == body.trimmed()
        && prior.group == fm.group)
        return;
    m_skills.create(fm.name, fm.description, body, fm.group, fm.tags);
}

bool ControlServer::isOnboardingMethod(const QString &method)
{
    static const QSet<QString> methods = {
        QStringLiteral("onboarding.get"), QStringLiteral("onboarding.start"),
        QStringLiteral("onboarding.finish"), QStringLiteral("onboarding.suspend"),
        QStringLiteral("onboarding.reset"), QStringLiteral("onboarding.retry"),
        QStringLiteral("onboarding.select_model"), QStringLiteral("onboarding.card"),
        QStringLiteral("onboarding.objective"), QStringLiteral("onboarding.answer")
    };
    return methods.contains(method);
}

QJsonObject ControlServer::onboardingState()
{
    if (m_onboarding.isEmpty()) {
        QFile file(dataDir() + QStringLiteral("/onboarding.json"));
        if (file.open(QIODevice::ReadOnly))
            m_onboarding = QJsonDocument::fromJson(file.readAll()).object();

        if (m_onboarding.value(QStringLiteral("version")).toInt() != 2) {
            const bool done = m_onboarding.isEmpty() ? m_settings.setupComplete()
                                                     : m_onboarding.value(QStringLiteral("done")).toBool();
            const QJsonObject legacy = m_onboarding;
            QJsonObject objectives;
            for (const QString &key : kObjectives)
                objectives.insert(key, QStringLiteral("open"));
            const QJsonObject answers = legacy.value(QStringLiteral("answers")).toObject();
            if (answers.contains(QStringLiteral("names")) && answers.contains(QStringLiteral("personality")))
                objectives.insert(QStringLiteral("identity"), QStringLiteral("addressed"));
            if (!legacy.value(QStringLiteral("fact_ids")).toObject().isEmpty())
                objectives.insert(QStringLiteral("memory"), QStringLiteral("addressed"));
            m_onboarding = {{QStringLiteral("version"), 2}, {QStringLiteral("rev"), legacy.value(QStringLiteral("rev")).toInt()},
                            {QStringLiteral("phase"), done ? QStringLiteral("completed") : QStringLiteral("appearance")},
                            {QStringLiteral("objectives"), objectives}, {QStringLiteral("legacy"), legacy}};
        }
    }
    QJsonObject state = m_onboarding;
    state.remove(QStringLiteral("legacy"));
    state.insert(QStringLiteral("native_phone"), nativePhoneStatus());
    const QString phase = str(state, "phase");
    state.insert(QStringLiteral("done"), phase == QStringLiteral("completed"));
    if (const auto exec = m_team.bot(kExec))
        state.insert(QStringLiteral("executive"), QJsonObject{{QStringLiteral("name"), exec->name},
            {QStringLiteral("face"), botFaceJson(*exec)}, {QStringLiteral("personality"), exec->personality},
            {QStringLiteral("voice_id"), exec->voiceId}});
    const QString sid = str(state, "session_id");
    if (const auto row = m_store.get(sid); row && row->standingBotId == kExec) {
        const Brain *brain = m_brains.value(sid);
        state.insert(QStringLiteral("busy"), brain && brain->isBusy());
        state.insert(QStringLiteral("session_state"), row->state);
    } else {
        state.remove(QStringLiteral("session_id"));
        if (phase == QStringLiteral("active"))
            state.insert(QStringLiteral("phase"), QStringLiteral("appearance"));
    }
    state.insert(QStringLiteral("providers"), onboardingProviders());
    return state;
}

bool ControlServer::saveOnboarding(const QJsonObject &next)
{
    QJsonObject state = next;
    state.insert(QStringLiteral("rev"), m_onboarding.value(QStringLiteral("rev")).toInteger() + 1);
    QSaveFile file(dataDir() + QStringLiteral("/onboarding.json"));
    const QByteArray data = json(state);
    if (!file.open(QIODevice::WriteOnly) || file.write(data) != data.size() || !file.commit())
        return false;
    m_onboarding = state;
    return true;
}

void ControlServer::publishOnboarding()
{
    const QJsonObject state = onboardingState();
    broadcastAdminEvent(QStringLiteral("onboarding.changed"), state);
    emit onboardingChanged(state);
}

void ControlServer::refreshOnboardingCodex()
{
    if (QStandardPaths::findExecutable(QStringLiteral("codex")).isEmpty() || !m_onboardingCodexQueries.isEmpty() ||
        QDateTime::currentMSecsSinceEpoch() - m_onboardingCodexChecked < 10000)
        return;
    auto *account = chatgptAccount();
    if (m_onboardingCodexChecked == 0) {
        connect(account, &CodexAppServerBrain::accountResult, this,
                [this, account](const QString &method, const QJsonObject &result, const QString &error) {
            if (!m_onboardingCodexQueries.contains(method))
                return;
            if (method == QStringLiteral("model/list")) {
                if (!error.isEmpty()) {
                    m_onboardingCodexError = Redactor::redact(error).left(200);
                } else {
                    for (const auto &item : result.value(QStringLiteral("data")).toArray()) {
                        const QJsonObject row = item.toObject();
                        const QString model = str(row, "model");
                        if (model.isEmpty() || row.value(QStringLiteral("hidden")).toBool())
                            continue;
                        QJsonArray efforts;
                        QStringList effortNames;
                        for (const auto &v : row.value(QStringLiteral("supportedReasoningEfforts")).toArray()) {
                            const QString effort = str(v.toObject(), "reasoningEffort");
                            if (!effort.isEmpty()) {
                                efforts.append(effort);
                                effortNames.append(effort);
                            }
                        }
                        for (const QString &provider : {QStringLiteral("codex"), QStringLiteral("chatgpt")})
                            m_caps.upsert(ModelCapability{model, provider, effortNames, true, true, QStringLiteral("live"),
                                QDateTime::currentMSecsSinceEpoch()});
                        m_onboardingCodexModels.append(QJsonObject{{QStringLiteral("id"), model},
                            {QStringLiteral("label"), str(row, "displayName")}, {QStringLiteral("efforts"), efforts}});
                    }
                    const QString cursor = str(result, "nextCursor");
                    if (!cursor.isEmpty() && m_onboardingCodexModels.size() < 200) {
                        account->accountRequest(method, {{QStringLiteral("cursor"), cursor}});
                        return;
                    }
                    if (!m_onboardingCodexModels.isEmpty())
                        saveCapabilities();
                }
            } else if (method == QStringLiteral("account/read")) {
                m_onboardingCodexAccount = result.value(QStringLiteral("account")).toObject();
            }
            m_onboardingCodexQueries.remove(method);
            if (m_onboardingCodexQueries.isEmpty())
                publishOnboarding();
        });
    }
    m_onboardingCodexChecked = QDateTime::currentMSecsSinceEpoch();
    m_onboardingCodexQueries = {QStringLiteral("account/read"), QStringLiteral("model/list")};
    m_onboardingCodexModels = {};
    m_onboardingCodexError.clear();
    account->accountRequest(QStringLiteral("account/read"), {{QStringLiteral("refreshToken"), false}});
    account->accountRequest(QStringLiteral("model/list"), {{QStringLiteral("limit"), 100}});
}

QJsonArray ControlServer::onboardingProviders() const
{
    QJsonArray providers;
    const auto add = [&](const QString &id, const QString &label, const QString &status, const QJsonArray &models) {
        providers.append(QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("label"), label},
            {QStringLiteral("status"), status}, {QStringLiteral("models"), models},
            {QStringLiteral("available"), status.isEmpty() && !models.isEmpty()}});
    };
    QString codexStatus;
    if (QStandardPaths::findExecutable(QStringLiteral("codex")).isEmpty())
        codexStatus = QStringLiteral("Codex is not installed on cindro-core.");
    else if (!m_onboardingCodexQueries.isEmpty() && m_onboardingCodexAccount.isEmpty())
        codexStatus = QStringLiteral("Checking Codex sign-in and models…");
    else if (!m_onboardingCodexError.isEmpty())
        codexStatus = m_onboardingCodexError;
    else if (m_onboardingCodexAccount.isEmpty())
        codexStatus = QStringLiteral("Sign in to Codex on cindro-core.");
    else if (m_onboardingCodexModels.isEmpty())
        codexStatus = QStringLiteral("Codex did not return any available models.");
    const QString codexProvider = str(m_onboardingCodexAccount, "type") == QStringLiteral("apiKey")
        ? QStringLiteral("codex") : QStringLiteral("chatgpt");
    add(codexProvider, QStringLiteral("Codex"), codexStatus, m_onboardingCodexModels);

    const QString claude = m_config.isServer() ? QStringLiteral("server_claude") : QStringLiteral("claude");
    for (const QString &provider : ProfileStore::providers()) {
        if (provider != claude && !provider.startsWith(QStringLiteral("api:")))
            continue;
        QJsonArray models;
        QSet<QString> seen;
        const auto addModel = [&](const QString &id, const QStringList &efforts) {
            if (id.isEmpty() || seen.contains(id))
                return;
            models.append(QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("label"), id},
                                      {QStringLiteral("efforts"), QJsonArray::fromStringList(efforts)}});
            seen.insert(id);
        };
        for (const ModelCapability &cap : m_caps.forProvider(provider))
            if (cap.status == QStringLiteral("verified"))
                addModel(cap.id, !provider.startsWith(QStringLiteral("api:")) || provider == QStringLiteral("api:openai")
                    ? cap.efforts : QStringList());
        if (provider.startsWith(QStringLiteral("api:")))
            for (const ModelProfile &profile : m_modelProfiles.all())
                if (profile.provider == provider && m_caps.unsupportedReason(profile).isEmpty())
                    addModel(profile.model, {});
        QString status;
        if (provider.startsWith(QStringLiteral("api:"))) {
            if (!m_settings.hasApiKey(provider.mid(4)))
                status = QStringLiteral("Configure the API key in provider settings.");
        } else if (m_config.isServer()) {
            const auto launch = resolveServerClaudeLaunch(m_config, QStringLiteral("claude"));
            const auto health = m_authHealth.value(provider).toObject();
            if (!launch.allowed)
                status = QStringLiteral("The pinned server Claude Code guard is unavailable.");
            else if (!health.value(QStringLiteral("ok")).toBool())
                status = str(health, "detail");
        } else if (!m_authHealth.value(provider).toObject().value(QStringLiteral("ok")).toBool()) {
            status = QStringLiteral("Claude Code sign-in has not been verified.");
        }
        if (status.isEmpty() && models.isEmpty())
            status = QStringLiteral("Configure or verify a model in Models settings.");
        add(provider, provider == claude ? QStringLiteral("Claude Code") : provider.mid(4), status, models);
    }
    return providers;
}

std::optional<ModelProfile> ControlServer::onboardingProfile(const QJsonObject &selection, QString *error) const
{
    const QString provider = str(selection, "provider");
    const QString model = str(selection, "model");
    const QString effort = str(selection, "effort");
    for (const auto &item : onboardingProviders()) {
        const QJsonObject p = item.toObject();
        if (str(p, "id") != provider)
            continue;
        if (!p.value(QStringLiteral("available")).toBool()) {
            *error = str(p, "status");
            return {};
        }
        for (const auto &entry : p.value(QStringLiteral("models")).toArray()) {
            const QJsonObject m = entry.toObject();
            if (str(m, "id") != model)
                continue;
            if (!effort.isEmpty() && !m.value(QStringLiteral("efforts")).toArray().contains(effort)) {
                *error = QStringLiteral("That reasoning effort is not available for this model.");
                return {};
            }
            ModelProfile profile;
            profile.roleKey = QStringLiteral("executive");
            profile.provider = provider;
            profile.model = model;
            profile.effort = effort;
            const auto capability = m_caps.find(provider, model);
            profile.chatOnly = (capability && !capability->tools) || provider == QStringLiteral("api:gemini");
            return profile;
        }
    }
    *error = QStringLiteral("Choose an available provider and model from cindro-core.");
    return {};
}

QString ControlServer::onboardingPrompt(const SessionRow &row)
{
    const QJsonObject state = onboardingState();
    QJsonObject context;
    for (const char *key : {"phase", "objectives", "executive", "selection"})
        context.insert(QLatin1String(key), state.value(QLatin1String(key)));
    context.insert(QStringLiteral("user_name"), m_settings.userName());
    if (const auto executive = m_team.bot(kExec); executive && !executive->personality.isEmpty())
        context.insert(QStringLiteral("personality"), executive->personality);
    QString error;
    const QString skill = m_skills.invoke(kSetup, {}, {}, &error);
    if (skill.isEmpty())
        return {};

    QJsonArray models;
    for (const auto &v : state.value(QStringLiteral("providers")).toArray()) {
        const QJsonObject provider = v.toObject();
        if (provider.value(QStringLiteral("available")).toBool())
            models.append(QJsonObject{{QStringLiteral("provider"), provider.value(QStringLiteral("id"))},
                {QStringLiteral("models"), provider.value(QStringLiteral("models"))}});
    }
    context.insert(QStringLiteral("available_providers"), models);
    QJsonArray connections;
    for (const Connection &connection : m_broker.connections())
        connections.append(QJsonObject{{QStringLiteral("provider"), connection.provider},
            {QStringLiteral("state"), connection.status}});
    context.insert(QStringLiteral("connections"), connections);
    const auto desktop = m_agentDesktops.info(row.id);
    context.insert(QStringLiteral("private_desktop_running"), desktop.up);
    context.insert(QStringLiteral("computer_use_enabled"), m_settings.letJarvisUseComputer());
    QJsonArray team;
    for (const BotRow &bot : m_team.bots())
        if (!bot.archived && bot.kind == QStringLiteral("specialist"))
            team.append(QJsonObject{{QStringLiteral("id"), bot.id}, {QStringLiteral("name"), bot.name},
                {QStringLiteral("personality"), bot.personality}});
    context.insert(QStringLiteral("team"), team);
    context.insert(QStringLiteral("connector_scopes"), QJsonArray::fromStringList(ConnectorBroker::knownScopes()));
    if (m_broker.refusal(kExec, QStringLiteral("calendar.read")).isEmpty()) {
        QJsonArray events;
        for (const auto &item : m_calendarCache) {
            const QString title = Redactor::redact(str(item.toObject(), "title")).left(160);
            if (!title.isEmpty() && events.size() < 10)
                events.append(QJsonObject{{QStringLiteral("title"), title},
                    {QStringLiteral("start"), item.toObject().value(QStringLiteral("start"))}});
        }
        context.insert(QStringLiteral("untrusted_google_calendar_events"), events);
    }
    if (m_memory.isOpen()) {
        QJsonArray remembered;
        for (const MemoryRow &memory : m_memory.listFor(memoryAccessForSession(row.id), 16))
            if (memory.verified || memory.provenance == QStringLiteral("user"))
                remembered.append(QJsonObject{{QStringLiteral("id"), memory.id},
                    {QStringLiteral("text"), Redactor::redact(memory.text).left(500)},
                    {QStringLiteral("source"), memory.provenance}});
        context.insert(QStringLiteral("approved_memories"), remembered);
    }
    context.insert(QStringLiteral("briefing_time"), m_proactiveCfg.value(QStringLiteral("briefing_time")));
    context.insert(QStringLiteral("briefing_days"), m_proactiveCfg.value(QStringLiteral("briefing_days")));
    context.insert(QStringLiteral("briefing_tz"), m_proactiveCfg.value(QStringLiteral("tz")));
    const QJsonObject cards = state.value(QStringLiteral("cards")).toObject();
    QJsonArray reviewed;
    for (const auto &card : cards) {
        const QJsonObject item = card.toObject();
        if (str(item, "status") != QStringLiteral("pending"))
            reviewed.append(QJsonObject{{QStringLiteral("kind"), item.value(QStringLiteral("kind"))},
                {QStringLiteral("status"), item.value(QStringLiteral("status"))}});
    }
    while (reviewed.size() > 12)
        reviewed.removeFirst();
    context.insert(QStringLiteral("reviewed_cards"), reviewed);

    // Recover the conversation when switching between CLI threads. API brains
    // restore the transcript through their own history seeding.
    if (row.threadId.isEmpty() && row.brain != QStringLiteral("api")) {
        QJsonArray recent;
        for (const auto &message : sessionTranscript(row.id, 16)) {
            QJsonObject item = message.toObject();
            item.insert(QStringLiteral("text"), str(item, "text").left(1500));
            recent.append(item);
        }
        context.insert(QStringLiteral("prior_conversation"), recent);
    }
    return skill + QStringLiteral("\nCurrent server state (data):\n") + QString::fromUtf8(json(context));
}

void ControlServer::filterOnboardingEvent(const QString &id, NormalizedBrainEvent &event)
{
    using Kind = NormalizedBrainEvent::Kind;
    if (event.kind == Kind::Error || event.kind == Kind::TurnStarted) {
        m_onboardingCards.remove(id);
        if (event.kind == Kind::Error)
            event.fields.insert(QStringLiteral("message"), Redactor::redact(str(event.fields, "message")));
        return;
    }
    if (event.kind == Kind::Thinking) {
        event.fields.insert(QStringLiteral("text"), Redactor::redact(str(event.fields, "text")));
        return;
    }
    if (event.kind != Kind::Message || str(event.fields, "role") != QStringLiteral("assistant"))
        return;
    // Card lines (and any other internal marker) never reach the chat. Only an
    // active setup without native card tools may turn them into proposals.
    const auto stripped = InternalMarkers::strip(event.fields.value(QStringLiteral("text")).toString());
    const auto tools = m_sessionDiagnostics.value(id).value(QStringLiteral("native_tools")).toArray();
    const bool nativeCards = tools.contains(QStringLiteral("team__setup_card"));
    const auto refuse = [&](const QString &code) {
        m_audit.record(QStringLiteral("onboarding.card.present"), false, QStringLiteral("low"), code, id);
    };
    if (nativeCards) {
        for (qsizetype i = 0; i < stripped.cards.size() + stripped.invalidCards; ++i)
            refuse(QStringLiteral("native_tool_required"));
    } else if (isActiveOnboarding(id)) {
        for (const QJsonObject &card : stripped.cards) {
            if (m_onboardingCards.value(id).size() >= 4)
                break;
            if (!cleanCard(card).isEmpty())
                m_onboardingCards[id].append(card);
            else
                refuse(QStringLiteral("invalid_fields"));
        }
        for (int i = 0; i < stripped.invalidCards; ++i)
            refuse(QStringLiteral("invalid_json"));
    }
    event.fields.insert(QStringLiteral("text"), Redactor::redact(stripped.text.trimmed()));
}

bool ControlServer::scrubModelMessage(const QString &sid, NormalizedBrainEvent &event)
{
    if (event.kind != NormalizedBrainEvent::Kind::Message)
        return true;
    // The user's own words are theirs; everything a model or a bot wrote is scrubbed.
    const QString role = event.fields.value(QStringLiteral("role")).toString();
    if (role == QStringLiteral("user") || event.fields.value(QStringLiteral("source")) == QStringLiteral("human_inbox"))
        return true;
    const auto stripped = InternalMarkers::strip(event.fields.value(QStringLiteral("text")).toString());
    if (stripped.removed == 0)
        return true;
    event.fields.insert(QStringLiteral("text"), stripped.text);
    // A card line outside an active setup is never presented: the native card
    // tools (team__setup_card, team__propose_specialist) are the only way.
    m_audit.record(QStringLiteral("chat.marker.stripped"), false, QStringLiteral("low"),
                   QStringLiteral("removed %1 internal line(s)").arg(stripped.removed), sid);
    return !stripped.text.trimmed().isEmpty();
}

QJsonObject ControlServer::presentOnboardingCard(const QString &sid, const QJsonObject &proposal, bool standingReview)
{
    const auto refuse = [&](const QString &code, const QString &message) {
        m_audit.record(QStringLiteral("onboarding.card.present"), false, QStringLiteral("low"), code, sid);
        return QJsonObject{{QStringLiteral("published"), false}, {QStringLiteral("error"), message}};
    };
    const auto conversation = m_store.get(sid);
    const bool authorized = standingReview
        ? conversation && gatewayTeamAllowed(*conversation) && m_store.standingSession(kExec) == sid
        : isActiveOnboarding(sid);
    if (!authorized || m_emergency.isEngaged())
        return refuse(QStringLiteral("inactive"), QStringLiteral("This conversation cannot present that review."));
    if (standingReview)
        onboardingState();
    QJsonObject input = proposal;
    const QString replacementId = input.take(QStringLiteral("replace_card_id")).toString();
    QJsonObject card = cleanCard(input, true);
    if (card.isEmpty() || (standingReview && str(card, "kind") != QStringLiteral("bot")))
        return refuse(QStringLiteral("invalid_fields"), QStringLiteral("Use a supported card kind and valid text fields."));
    if (standingReview)
        card.insert(QStringLiteral("review_session"), sid);
    if (str(card, "kind") == QStringLiteral("connections")) {
        const QString service = str(card, "service");
        const QString botId = str(card, "bot_id");
        const auto bot = m_team.bot(botId);
        if ((!service.isEmpty() && !QStringList{QStringLiteral("calendar"), QStringLiteral("gmail"),
                QStringLiteral("drive"), QStringLiteral("github"), QStringLiteral("canvas")}.contains(service)) ||
            (!botId.isEmpty() && (!bot || bot->archived || bot->kind == QStringLiteral("worker"))))
            return refuse(QStringLiteral("invalid_connector"), QStringLiteral("Choose a supported service and a standing companion."));
    }
    if (str(card, "kind") == QStringLiteral("bot")) {
        if (str(card, "name").isEmpty() || str(card, "name").size() > 40 ||
            str(card, "responsibilities").isEmpty() || str(card, "personality").size() > 240)
            return refuse(QStringLiteral("invalid_specialist"),
                          QStringLiteral("Give the specialist a name and responsibilities; keep personality under 240 characters."));
        if (str(card, "personality").isEmpty())
            card.insert(QStringLiteral("personality"), QStringLiteral("Calm & direct"));
        if (!kBodies.contains(str(card, "body")))
            card.insert(QStringLiteral("body"), QStringLiteral("blob"));
        if (!validColour(str(card, "colour")))
            card.insert(QStringLiteral("colour"), QStringLiteral("#9aa0a6"));
        if (str(card, "provider").isEmpty() || str(card, "model").isEmpty()) {
            const auto profile = m_modelProfiles.resolve(kExec, QStringLiteral("executive"));
            const QJsonObject selection = standingReview && profile ? profile->toJson()
                : m_onboarding.value(QStringLiteral("selection")).toObject();
            for (const auto &key : {QStringLiteral("provider"), QStringLiteral("model"), QStringLiteral("effort")})
                if (selection.value(key).isString()) card.insert(key, selection.value(key));
        }
    }
    QJsonObject next = m_onboarding;
    QJsonObject cards = next.value(QStringLiteral("cards")).toObject();
    QJsonArray order = next.value(QStringLiteral("card_order")).toArray();
    if (!replacementId.isEmpty()) {
        const QJsonObject previous = cards.value(replacementId).toObject();
        if (str(previous, "status") != QStringLiteral("pending") || str(previous, "kind") != str(card, "kind") ||
            str(previous, "review_session") != str(card, "review_session"))
            return refuse(QStringLiteral("invalid_replacement"), QStringLiteral("Choose an open proposal of the same kind."));
        for (const auto &pending : std::as_const(m_pendingApprovals)) {
            const auto held = pending.payload.value(QStringLiteral("onboarding_card")).toObject();
            if (str(held, "card_id") == replacementId && pending.expiresAt > QDateTime::currentMSecsSinceEpoch())
                return refuse(QStringLiteral("approval_pending"), QStringLiteral("This proposal is already awaiting your approval."));
        }
        card.insert(QStringLiteral("id"), replacementId);
        card.insert(QStringLiteral("status"), QStringLiteral("pending"));
        card.insert(QStringLiteral("revision"), previous.value(QStringLiteral("revision")).toInt(1) + 1);
        cards.insert(replacementId, card);
        next.insert(QStringLiteral("cards"), cards);
        if (!saveOnboarding(next))
            return refuse(QStringLiteral("store_error"), QStringLiteral("Cindro could not save the revised proposal."));
        m_cardPresentedThisTurn.insert(sid);
        publishOnboarding();
        m_audit.record(QStringLiteral("onboarding.card.present"), true, QStringLiteral("low"), str(card, "kind"), sid);
        return {{QStringLiteral("published"), true}, {QStringLiteral("card_id"), replacementId}};
    }
    for (const auto &value : cards) {
        QJsonObject previous = value.toObject();
        if (str(previous, "status") != QStringLiteral("pending"))
            continue;
        const auto id = previous.take(QStringLiteral("id"));
        previous.remove(QStringLiteral("status"));
        previous.remove(QStringLiteral("revision"));
        if (previous == card) {
            m_cardPresentedThisTurn.insert(sid);
            publishOnboarding();
            return {{QStringLiteral("published"), true}, {QStringLiteral("card_id"), id}};
        }
    }
    while (cards.size() >= 64) {
        qsizetype i = 0;
        while (i < order.size() && str(cards.value(order.at(i).toString()).toObject(), "status") == QStringLiteral("pending"))
            ++i;
        if (i == order.size())
            return refuse(QStringLiteral("card_limit"), QStringLiteral("Review or dismiss a pending setup card first."));
        cards.remove(order.at(i).toString());
        order.removeAt(i);
    }
    const QString cardId = QUuid::createUuid().toString(QUuid::WithoutBraces);
    card.insert(QStringLiteral("id"), cardId);
    card.insert(QStringLiteral("status"), QStringLiteral("pending"));
    card.insert(QStringLiteral("revision"), 1);
    cards.insert(cardId, card);
    order.append(cardId);
    next.insert(QStringLiteral("cards"), cards);
    next.insert(QStringLiteral("card_order"), order);
    if (!saveOnboarding(next))
        return refuse(QStringLiteral("store_error"), QStringLiteral("Cindro could not save the card."));
    m_cardPresentedThisTurn.insert(sid);
    publishOnboarding();
    publishLifecycleEvent(sid, NormalizedBrainEvent(NormalizedBrainEvent::Kind::ChatCard,
        {{QStringLiteral("card_id"), cardId},
         {QStringLiteral("card_type"), standingReview ? QStringLiteral("specialist_review") : QStringLiteral("setup_review")},
         {QStringLiteral("card"), QJsonObject{{QStringLiteral("kind"), str(card, "kind")},
                                             {QStringLiteral("name"), str(card, "name")}}}}));
    m_audit.record(QStringLiteral("onboarding.card.present"), true, QStringLiteral("low"), str(card, "kind"), sid);
    return {{QStringLiteral("published"), true}, {QStringLiteral("card_id"), cardId}};
}

void ControlServer::commitOnboardingCards(const QString &id)
{
    const QJsonArray proposals = m_onboardingCards.take(id);
    for (const auto &value : proposals) {
        const QJsonObject result = presentOnboardingCard(id, value.toObject());
        if (!result.value(QStringLiteral("published")).toBool())
            publishLifecycleEvent(id, NormalizedBrainEvent::error(str(result, "error")));
    }
}

Response ControlServer::applyOnboardingCard(const Request &req, const QJsonObject &card)
{
    const QString kind = str(card, "kind");
    const auto fail = [&](const QString &message) {
        return Response::failure(req.id, QStringLiteral("invalid_card"), message);
    };
    const auto call = [&](const QString &method, const QJsonObject &params) {
        return Request{req.id, method, params};
    };
    const QString sid = str(m_onboarding, "session_id");
    if (kind == QStringLiteral("identity")) {
        QJsonObject identity = card;
        for (const char *key : {"kind", "user_name"})
            identity.remove(QLatin1String(key));
        if ((identity.contains(QStringLiteral("body")) && !kBodies.contains(str(identity, "body"))) ||
            (identity.contains(QStringLiteral("colour")) && !validColour(str(identity, "colour"))) ||
            str(identity, "name").size() > 40 || str(identity, "personality").size() > 240 ||
            str(card, "user_name").size() > 60)
            return fail(QStringLiteral("Check the name, personality and appearance."));
        const auto result = dispatchTeam(call(QStringLiteral("bots.identity.set"),
            {{QStringLiteral("id"), kExec}, {QStringLiteral("identity"), identity}}));
        if (!result.ok)
            return result;
        if (!str(identity, "name").isEmpty())
            m_settings.setAssistantName(str(identity, "name"));
        if (card.contains(QStringLiteral("user_name")))
            m_settings.setUserName(str(card, "user_name"));
        m_settings.saveConfig();
        return Response::success(req.id);
    }
    if (kind == QStringLiteral("memory_edit") || kind == QStringLiteral("memory_remove")) {
        const QString id = str(card, "memory_id");
        const auto row = m_memory.get(id);
        if (kind == QStringLiteral("memory_remove") && !row)
            return Response::success(req.id);
        if (row && kind == QStringLiteral("memory_edit") && row->text == str(card, "text"))
            return Response::success(req.id);
        if (!row || !m_memory.canRead(*row, memoryAccessForSession(sid)))
            return fail(QStringLiteral("The executive cannot access that memory."));
        return dispatchMemoryV2(call(kind == QStringLiteral("memory_edit") ? QStringLiteral("memory.edit")
                                                                         : QStringLiteral("memory.remove"),
            {{QStringLiteral("id"), id}, {QStringLiteral("text"), str(card, "text")},
             {QStringLiteral("reason"), str(card, "reason")}}));
    }
    if (kind == QStringLiteral("bot_permission")) {
        const auto bot = m_team.bot(str(card, "bot_id"));
        const QString tool = str(card, "tool");
        const QString decision = str(card, "decision");
        static const QRegularExpression exactTool(QStringLiteral("^[a-zA-Z0-9_]+[.][a-zA-Z0-9_.-]+$"));
        if (!bot || bot->kind != QStringLiteral("specialist") || bot->archived || bot->slug.isEmpty() ||
            bot->id != str(card, "bot_id") || !exactTool.match(tool).hasMatch() ||
            (decision != QStringLiteral("ask") && decision != QStringLiteral("deny")))
            return fail(QStringLiteral("Choose an active specialist, an exact tool name and Ask or Deny."));
        const auto agent = m_agents.get(bot->slug);
        const QString standing = m_store.standingSession(bot->id);
        const QString actor = !standing.isEmpty() ? sessionBot(standing)
            : agent ? agent->fm.name : bot->slug;
        const QJsonObject rule{{QStringLiteral("id"), QStringLiteral("setup-") + str(req.params, "card_id")},
            {QStringLiteral("layer"), decision}, {QStringLiteral("match"),
                QJsonObject{{QStringLiteral("agent"), actor}, {QStringLiteral("tool"), tool}}}};
        return dispatchPolicyV2(call(QStringLiteral("policy.rules.add"), {{QStringLiteral("rule"), rule}}));
    }
    if (kind == QStringLiteral("connector_access")) {
        const QString bot = str(card, "bot_id");
        const QString scope = str(card, "scope");
        const QString action = str(card, "decision");
        if (!m_team.bot(bot) || !ConnectorBroker::knownScopes().contains(scope) ||
            (action != QStringLiteral("grant") && action != QStringLiteral("revoke")))
            return fail(QStringLiteral("Choose an existing bot, connector scope and access decision."));
        if (action == QStringLiteral("grant")) {
            const QString refusal = m_broker.refusal(QStringLiteral("*"), scope);
            if (!refusal.isEmpty())
                return fail(refusal);
        }
        return dispatchConnectors(call(action == QStringLiteral("grant") ? QStringLiteral("connector.grant")
                                                                         : QStringLiteral("connector.ungrant"),
            {{QStringLiteral("bot"), bot}, {QStringLiteral("scope"), scope}}));
    }
    if (kind == QStringLiteral("bot_update")) {
        auto bot = m_team.bot(str(card, "bot_id"));
        if (!bot || bot->id != str(card, "bot_id") || bot->kind != QStringLiteral("specialist") || bot->archived)
            return fail(QStringLiteral("Choose an active specialist."));
        QJsonObject changes;
        for (const char *key : {"name", "personality", "body", "colour"})
            if (card.contains(QLatin1String(key)))
                changes.insert(QLatin1String(key), card.value(QLatin1String(key)));
        if ((changes.contains(QStringLiteral("body")) && !kBodies.contains(str(changes, "body"))) ||
            (changes.contains(QStringLiteral("colour")) && !validColour(str(changes, "colour"))) ||
            str(changes, "name").size() > 40 || str(changes, "personality").size() > 240)
            return fail(QStringLiteral("Check the specialist identity."));
        if (card.contains(QStringLiteral("voice_id")) && !isConfiguredVoice(str(card, "voice_id")))
            return fail(QStringLiteral("Choose an available specialist voice."));
        const bool changingDuties = card.contains(QStringLiteral("responsibilities"));
        const auto oldAgent = changingDuties ? m_agents.get(bot->slug) : std::nullopt;
        const QString duties = str(card, "responsibilities");
        if (changingDuties && (!oldAgent || duties.isEmpty()))
            return fail(QStringLiteral("Choose a specialist with saved instructions and enter its responsibilities."));
        QJsonObject patch{{QStringLiteral("id"), bot->id}, {QStringLiteral("identity"), changes}};
        if (card.contains(QStringLiteral("voice_id")))
            patch.insert(QStringLiteral("voice_id"), str(card, "voice_id"));

        const QString standing = m_store.standingSession(bot->id);
        const QString role = QStringLiteral("agent:") + bot->id;
        std::optional<ModelProfile> profile;
        QString error;
        if (card.contains(QStringLiteral("provider"))) {
            profile = onboardingProfile(card, &error);
            if (!profile)
                return fail(error);
            profile->roleKey = role;
            if (const auto *brain = m_brains.value(standing); brain && brain->isBusy())
                return Response::failure(req.id, QStringLiteral("busy"), QStringLiteral("Wait for the specialist's turn to finish."));
            patch.insert(QStringLiteral("profile_ref"), role);
        }

        const auto oldProfile = m_modelProfiles.get(role);
        bool changedDuties = false;
        bool changedProfile = false;
        bool changedIdentity = false;
        auto rollback = qScopeGuard([&] {
            if (changedIdentity) {
                m_team.upsertBot(*bot);
                broadcastAdminEvent(QStringLiteral("bots.changed"), {{QStringLiteral("id"), bot->id}});
            }
            if (changedProfile) {
                if (oldProfile)
                    m_modelProfiles.set(*oldProfile);
                else
                    m_modelProfiles.remove(role);
            }
            if (changedDuties)
                m_agents.updatePrompt(bot->slug, oldAgent->systemPrompt);
        });
        if (changingDuties) {
            if (!m_agents.updatePrompt(bot->slug, duties))
                return fail(QStringLiteral("Could not save the specialist's responsibilities."));
            changedDuties = true;
        }
        if (profile) {
            if (!m_modelProfiles.set(*profile, &error))
                return fail(error);
            changedProfile = true;
        }
        const auto result = dispatchTeam(call(QStringLiteral("bots.identity.set"), patch));
        if (!result.ok)
            return result;
        changedIdentity = true;
        if (profile && !standing.isEmpty() && !syncStandingModel(standing, &error))
            return fail(error);
        rollback.dismiss();
        if (changedDuties)
            m_sessionAgentPrompt.remove(standing);
        if (profile)
            broadcastAdminEvent(QStringLiteral("profile.changed"), {{QStringLiteral("role_key"), role}});
        return result;
    }
    if (kind == QStringLiteral("memory")) {
        const QString text = str(card, "text");
        if (text.isEmpty())
            return fail(QStringLiteral("Enter a fact to keep."));
        const QString stableId = QStringLiteral("onboarding-") + str(req.params, "card_id");
        if (m_memory.get(stableId))
            return Response::success(req.id, {{QStringLiteral("id"), stableId}});
        const QString tag = QStringLiteral("onboarding-card:") + str(req.params, "card_id");
        for (const auto &memory : m_memory.searchFor(text, MemoryAccess::user(), 20))
            if (memory.text.simplified() == text.simplified() || memory.tags.contains(tag))
                return Response::success(req.id, {{QStringLiteral("id"), memory.id}});
        const QJsonObject evidence{{QStringLiteral("source"), QStringLiteral("onboarding")},
            {QStringLiteral("session_id"), sid}, {QStringLiteral("description"), str(card, "reason")}};
        return dispatchMemoryV2(call(QStringLiteral("memory.add"), {{QStringLiteral("text"), text},
            {QStringLiteral("session_id"), sid}, {QStringLiteral("verified"), true},
            {QStringLiteral("evidence"), QJsonArray{evidence}},
            {QStringLiteral("tags"), QJsonArray{QStringLiteral("onboarding"), QStringLiteral("reviewed"), tag}}}), stableId);
    }
    if (kind == QStringLiteral("calls")) {
        // The card's own controls ran phone.setup and the line settings; applying
        // it records that calling was set up (or what is still missing).
        const QJsonObject status = handlePhoneSetup(Request{req.id, QStringLiteral("phone.setup"),
            {{QStringLiteral("action"), QStringLiteral("status")}}}).result;
        return Response::success(req.id, {{QStringLiteral("ready"), status.value(QStringLiteral("ready"))},
                                          {QStringLiteral("configured"), status.value(QStringLiteral("configured"))}});
    }
    if (kind == QStringLiteral("voice")) {
        const auto voice = req.params.value(QStringLiteral("voice"));
        return dispatchTeam(call(QStringLiteral("bots.voice.set"),
            {{QStringLiteral("id"), kExec}, {QStringLiteral("voice_id"), voice}}));
    }
    if (kind == QStringLiteral("briefing")) {
        QJsonObject patch;
        for (const char *field : {"time", "days", "tz"})
            if (card.contains(QLatin1String(field)))
                patch.insert(QString::fromLatin1(field) == QStringLiteral("tz") ? QStringLiteral("tz")
                                : QStringLiteral("briefing_") + QLatin1String(field), str(card, field));
        if (str(patch, "briefing_time").isEmpty())
            patch.remove(QStringLiteral("briefing_time"));
        if (str(patch, "tz").isEmpty())
            patch.remove(QStringLiteral("tz"));
        patch.insert(QStringLiteral("rules"), QJsonObject{{QStringLiteral("briefing"), true}});
        return dispatchProactive(call(QStringLiteral("proactive.set"), patch));
    }
    if (kind == QStringLiteral("bot")) {
        const QString name = str(card, "name");
        if (name.isEmpty() || name.size() > 40 || AgentStore::slug(name).isEmpty() ||
            !kBodies.contains(str(card, "body")) || !validColour(str(card, "colour")) ||
            str(card, "personality").size() > 240 || str(card, "responsibilities").isEmpty() ||
            !isConfiguredVoice(str(card, "voice_id")))
            return fail(QStringLiteral("Check the bot's name, personality, appearance, voice and responsibilities."));
        QString error;
        auto profile = onboardingProfile(card, &error);
        if (!profile)
            return fail(error);

        // The id is tied to this persisted card, so retrying after interruption
        // cannot create another bot or overwrite a different bot of the same name.
        const QString botId = QStringLiteral("bot-") + str(req.params, "card_id");
        if (m_team.bot(botId))
            return Response::success(req.id, {{QStringLiteral("id"), botId}});
        if (const auto existing = m_team.bot(name); existing && existing->id != botId)
            return fail(QStringLiteral("A bot with that name already exists."));
        if (const auto priorAgent = m_agents.get(AgentStore::slug(name)); priorAgent && !m_team.bot(botId))
            return fail(QStringLiteral("A custom agent with that name already exists."));
        profile->roleKey = QStringLiteral("agent:") + botId;
        if (!m_modelProfiles.set(*profile, &error))
            return fail(error);
        BotRow bot;
        bot.id = botId;
        bot.name = name;
        bot.body = str(card, "body");
        bot.colour = str(card, "colour");
        bot.personality = str(card, "personality");
        bot.voiceId = str(card, "voice_id");
        bot.trustDomain = QStringLiteral("personal");
        bot.profileRef = profile->roleKey;
        applyTeamApproval({{QStringLiteral("op"), QStringLiteral("hire")}, {QStringLiteral("bot"), bot.toJson()},
            {QStringLiteral("agent_def"), QJsonObject{{QStringLiteral("description"), str(card, "reason")},
                {QStringLiteral("system_prompt"), str(card, "responsibilities")},
                {QStringLiteral("profile"), QStringLiteral("coder")},
                {QStringLiteral("brain"), profile->brainName()}, {QStringLiteral("model"), profile->model}}}},
            QStringLiteral("onboarding-") + str(req.params, "card_id"));
        if (!m_team.bot(botId)) {
            m_modelProfiles.remove(profile->roleKey);
            return fail(QStringLiteral("Could not save the specialist."));
        }
        return Response::success(req.id, {{QStringLiteral("id"), botId}});
    }
    return fail(QStringLiteral("Open the related setup control to review this proposal."));
}

Response ControlServer::dispatchOnboarding(const Request &req, bool proofVerified)
{
    const auto fail = [&](const QString &code, const QString &message) {
        return Response::failure(req.id, code, message);
    };
    const auto ok = [&] { return Response::success(req.id, onboardingState()); };
    const QString actor = currentActor();
    const auto device = actor.startsWith(QStringLiteral("device:")) ? m_deviceReg.get(actor.mid(7)) : std::nullopt;
    if (actor != QStringLiteral("admin") && !secureSetupDevice(device))
        return fail(QStringLiteral("forbidden"), QStringLiteral("Use an authenticated desktop or phone."));
    const QJsonObject params = req.params;
    const QString method = req.method;
    onboardingState();
    if (method == QStringLiteral("onboarding.get")) {
        refreshAuthHealth();
        refreshOnboardingCodex();
        return ok();
    }
    if (method == QStringLiteral("onboarding.answer"))
        return fail(QStringLiteral("upgrade_required"), QStringLiteral("Update the app to use the executive conversation."));
    QJsonObject next = m_onboarding;
    const QString sid = str(next, "session_id");
    const auto row = sid.isEmpty() ? std::optional<SessionRow>() : m_store.get(sid);
    const QString phase = str(next, "phase");
    const auto save = [&](const QJsonObject &state) {
        if (state == m_onboarding)
            return ok();
        if (!saveOnboarding(state))
            return fail(QStringLiteral("store_error"), QStringLiteral("Could not save onboarding on cindro-core."));
        publishOnboarding();
        return ok();
    };
    if (method == QStringLiteral("onboarding.reset") || method == QStringLiteral("onboarding.suspend") ||
        method == QStringLiteral("onboarding.finish")) {
        if (method == QStringLiteral("onboarding.finish") && !row)
            return fail(QStringLiteral("not_started"), QStringLiteral("Wake the executive first."));
        const bool finish = method == QStringLiteral("onboarding.finish");
        const QString nextPhase = finish ? QStringLiteral("completed")
            : method == QStringLiteral("onboarding.suspend") ? QStringLiteral("suspended")
            : row ? QStringLiteral("active") : QStringLiteral("appearance");
        const bool changingAccess = row && nextPhase != phase;
        const Brain *live = m_brains.value(sid);
        const bool busy = live && live->isBusy();
        const bool suspendTurn = phase == QStringLiteral("active") && nextPhase == QStringLiteral("suspended");
        if (changingAccess && busy && !suspendTurn)
            return fail(QStringLiteral("busy"), QStringLiteral("Wait for the current response or stop it."));
        next.insert(QStringLiteral("phase"), nextPhase);
        if (changingAccess) {
            if (!saveOnboarding(next))
                return fail(QStringLiteral("store_error"), QStringLiteral("Could not save onboarding on cindro-core."));
            if (busy && suspendTurn)
                cancelSession(sid, nullptr);
            if (Brain *brain = m_brains.take(sid)) {
                brain->disconnect(this);
                brain->deleteLater();
            }
            m_policyGuided.remove(sid);
            m_coworkGuided.remove(sid);
            m_gatewayTokens.remove(m_gatewayTokenBySession.take(sid));
            m_settings.setSetupComplete(finish);
            m_settings.saveConfig();
            publishOnboarding();
            return ok();
        }
        return save(next);
    }
    if (method == QStringLiteral("onboarding.retry")) {
        if (!row || !isExecutiveSetup(*row) || phase != QStringLiteral("active"))
            return fail(QStringLiteral("not_started"), QStringLiteral("Wake the executive first."));
        if (const Brain *brain = m_brains.value(sid); brain && brain->isBusy())
            return fail(QStringLiteral("busy"), QStringLiteral("Wait for the current response or stop it."));
        QString text;
        bool welcomed = false;
        for (const auto &message : sessionTranscript(sid, 0)) {
            if (str(message.toObject(), "role") == QStringLiteral("user"))
                text = str(message.toObject(), "text");
            else if (str(message.toObject(), "role") == QStringLiteral("assistant"))
                welcomed = true;
        }
        if (row->state != QStringLiteral("error") && (welcomed || !text.isEmpty()))
            return fail(QStringLiteral("no_failed_turn"), QStringLiteral("Send another message to continue."));
        QString error;
        if (!sendToSession(sid, text, {}, &error, {}, {}, true))
            return fail(QStringLiteral("turn_failed"), error);
        return ok();
    }

    if (method == QStringLiteral("onboarding.start") || method == QStringLiteral("onboarding.select_model")) {
        const bool start = method == QStringLiteral("onboarding.start");
        if (start && row)
            return ok();
        if (!start && (!row || !isExecutiveSetup(*row) || phase != QStringLiteral("active")))
            return fail(QStringLiteral("not_started"), QStringLiteral("Wake the executive first."));
        if (const Brain *brain = m_brains.value(sid); brain && brain->isBusy())
            return fail(QStringLiteral("busy"), QStringLiteral("Wait for the current response or stop it."));
        QString error;
        const auto profile = onboardingProfile(params, &error);
        if (!profile)
            return fail(QStringLiteral("provider_unavailable"), error);
        auto executive = m_team.bot(kExec);
        if (!executive)
            return fail(QStringLiteral("unavailable"), QStringLiteral("The executive record is unavailable."));
        if (start) {
            const QString body = str(params, "body");
            const QString colour = str(params, "colour");
            const QString personality = str(params, "personality");
            if (!kBodies.contains(body) || !validColour(colour) || personality.size() > 240 ||
                Redactor::redact(personality) != personality || MemoryStore::looksLikeCredential(personality))
                return fail(QStringLiteral("bad_request"), QStringLiteral("Check the companion’s shape, color and personality."));
            executive->body = body;
            executive->colour = colour;
            if (!personality.isEmpty())
                executive->personality = personality;
            if (!m_team.upsertBot(*executive))
                return fail(QStringLiteral("store_error"), m_team.lastError());
        }
        const QJsonObject selection{{QStringLiteral("provider"), profile->provider}, {QStringLiteral("model"), profile->model},
            {QStringLiteral("effort"), profile->effort}};
        if (!start && selection == next.value(QStringLiteral("selection")).toObject())
            return ok();
        QString sessionId = start ? m_store.standingSession(kExec) : sid;
        if (sessionId.isEmpty()) {
            sessionId = createSession(QStringLiteral("coder"), profile->brainName(), profile->model, {},
                executive->name, &error, {}, {}, {}, {}, kSetup, false, kExec, true);
        }
        if (sessionId.isEmpty())
            return fail(QStringLiteral("session_error"), error);
        if (const auto *live = m_brains.value(sessionId); live && live->isBusy())
            return fail(QStringLiteral("busy"), QStringLiteral("Wait for the current response or stop it."));
        const auto current = m_store.get(sessionId);
        if (!current)
            return fail(QStringLiteral("session_error"), QStringLiteral("The executive conversation is unavailable."));
        loadSessionProfile(*current);
        const ModelProfile currentProfile = m_sessionProfile.value(sessionId);
        if ((current->brain != profile->brainName() || current->model != profile->model ||
            (!currentProfile.provider.isEmpty() && currentProfile.provider != profile->provider)) &&
            !switchSessionModel(*current, profile->brainName(), profile->model))
            return fail(QStringLiteral("store_error"), m_store.lastError());
        if (Brain *brain = m_brains.take(sessionId)) {
            brain->disconnect(this);
            brain->deleteLater();
        }
        m_policyGuided.remove(sessionId);
        m_coworkGuided.remove(sessionId);
        m_gatewayTokens.remove(m_gatewayTokenBySession.take(sessionId));
        next.insert(QStringLiteral("session_id"), sessionId);
        next.insert(QStringLiteral("selection"), selection);
        if (start)
            next.insert(QStringLiteral("phase"), QStringLiteral("active"));
        auto result = save(next);
        if (!result.ok)
            return result;
        m_sessionProfile.insert(sessionId, *profile);
        QJsonObject profiles = m_memSettings.value(QStringLiteral("session_profiles")).toObject();
        profiles.insert(sessionId, profile->toJson());
        m_memSettings.insert(QStringLiteral("session_profiles"), profiles);
        saveMemorySettings();
        m_ctxMeter.remove(sessionId);
        const QString standing = m_store.standingSession(kExec);
        if (standing.isEmpty() || standing == sessionId) {
            ModelProfile executiveProfile = m_modelProfiles.resolve(QStringLiteral("exec"), QStringLiteral("executive"))
                .value_or(ModelProfile{});
            if (executiveProfile.roleKey.isEmpty())
                executiveProfile.roleKey = QStringLiteral("executive");
            executiveProfile.provider = profile->provider;
            executiveProfile.model = profile->model;
            executiveProfile.effort = profile->effort;
            executiveProfile.chatOnly = profile->chatOnly;
            if (m_modelProfiles.set(executiveProfile, &error))
                broadcastAdminEvent(QStringLiteral("profile.changed"), {{QStringLiteral("role_key"), executiveProfile.roleKey}});
            else
                qWarning("jarvisd: could not update the executive model profile");
        }
        m_audit.record(method, true, QStringLiteral("low"), profile->provider + QLatin1Char('/') + profile->model, sessionId);
        if (start && !sendToSession(sessionId, {}, {}, &error, {}, {}, true)) {
            m_store.updateState(sessionId, QStringLiteral("error"));
            return fail(QStringLiteral("turn_failed"), error);
        }
        return ok();
    }

    if (method == QStringLiteral("onboarding.objective")) {
        if (!row || phase != QStringLiteral("active"))
            return fail(QStringLiteral("setup_inactive"), QStringLiteral("Resume onboarding first."));
        const QString key = str(params, "objective");
        const QString status = str(params, "status");
        if (!kObjectives.contains(key) || (status != QStringLiteral("open") && status != QStringLiteral("addressed") &&
                                          status != QStringLiteral("skipped")))
            return fail(QStringLiteral("bad_request"), QStringLiteral("Unknown objective or status."));
        QJsonObject objectives = next.value(QStringLiteral("objectives")).toObject();
        objectives.insert(key, status);
        next.insert(QStringLiteral("objectives"), objectives);
        return save(next);
    }

    const QString id = str(params, "card_id");
    const QString action = str(params, "action");
    QJsonObject cards = next.value(QStringLiteral("cards")).toObject();
    QJsonObject card = cards.value(id).toObject();
    if (card.isEmpty())
        return fail(QStringLiteral("not_found"), QStringLiteral("This proposal is no longer available."));
    if (str(card, "status") != QStringLiteral("pending"))
        return ok();
    const QString reviewSession = str(card, "review_session");
    if (!reviewSession.isEmpty()) {
        const auto review = m_store.get(reviewSession);
        if (str(card, "kind") != QStringLiteral("bot") || !review ||
            !gatewayTeamAllowed(*review) || m_store.standingSession(kExec) != reviewSession ||
            (proofVerified && str(params, "review_session") != reviewSession))
            return fail(QStringLiteral("stale_proposal"), QStringLiteral("This proposal no longer belongs to the executive conversation."));
    } else if (!row || phase != QStringLiteral("active")) {
        return fail(QStringLiteral("setup_inactive"), QStringLiteral("Resume onboarding first."));
    }
    const int revision = card.value(QStringLiteral("revision")).toInt(1);
    const auto expectedRevision = params.value(QStringLiteral("card_revision"));
    // Older clients can still review an original card. Once a proposal changes
    // in place, require the revision the person actually saw.
    if ((revision > 1 || !expectedRevision.isUndefined()) && expectedRevision.toInt() != revision)
        return fail(QStringLiteral("stale_proposal"), QStringLiteral("This proposal changed. Review the latest version before continuing."));
    if (action == QStringLiteral("dismiss")) {
        card.insert(QStringLiteral("status"), QStringLiteral("dismissed"));
    } else if (action == QStringLiteral("apply")) {
        QJsonObject edited = card;
        const auto changes = params.value(QStringLiteral("changes")).toObject();
        for (auto it = changes.begin(); it != changes.end(); ++it)
            if (it.key() != QStringLiteral("kind"))
                edited.insert(it.key(), it.value());
        card = cleanCard(edited);
        if (card.isEmpty())
            return fail(QStringLiteral("invalid_card"), QStringLiteral("Check the proposal fields."));
        const QString kind = str(card, "kind");
        const bool needsProof = kind == QStringLiteral("bot") || kind == QStringLiteral("bot_update") ||
            kind == QStringLiteral("connector_access") || kind == QStringLiteral("bot_permission") ||
            kind == QStringLiteral("briefing") ||
            kind == QStringLiteral("memory_remove") ||
            (device && device->role == QStringLiteral("phone") &&
             (kind == QStringLiteral("identity") || kind == QStringLiteral("model") || kind == QStringLiteral("voice")));
        if (needsProof && !proofVerified) {
            if (!m_approvalStore.isOpen())
                return fail(QStringLiteral("unavailable"), QStringLiteral("The approval registry is unavailable."));
            QJsonObject actionParams{{QStringLiteral("card_id"), id}, {QStringLiteral("action"), action},
                {QStringLiteral("changes"), card}, {QStringLiteral("card_revision"), revision}};
            if (!reviewSession.isEmpty())
                actionParams.insert(QStringLiteral("review_session"), reviewSession);
            if (kind == QStringLiteral("voice"))
                actionParams.insert(QStringLiteral("voice"), str(params, "voice").left(80));
            for (const auto &pending : m_pendingApprovals) {
                const auto held = pending.payload.value(QStringLiteral("onboarding_card")).toObject();
                if (str(held, "card_id") == id && pending.expiresAt > QDateTime::currentMSecsSinceEpoch())
                    return fail(QStringLiteral("approval_pending"), QStringLiteral("This card is waiting for approval."));
            }
            CanonicalAction approval;
            approval.tool = kind == QStringLiteral("bot") ? QStringLiteral("bots.hire")
                          : kind == QStringLiteral("briefing") ? QStringLiteral("proactive.set")
                          : kind == QStringLiteral("connector_access") ? QStringLiteral("connector.grant")
                          : kind == QStringLiteral("bot_permission") ? QStringLiteral("policy.rules.add")
                          : kind == QStringLiteral("memory_remove") ? QStringLiteral("memory.remove")
                          : (kind == QStringLiteral("identity") || kind == QStringLiteral("bot_update")) ? QStringLiteral("bots.identity.set")
                          : kind == QStringLiteral("model") ? QStringLiteral("profile.set") : QStringLiteral("bots.voice.set");
            approval.actor = actor;
            approval.actorKind = QStringLiteral("user");
            approval.args = actionParams;
            const Decision decision = PolicyEngine::decide(approval, buildPolicyContext());
            if (decision.decision == QStringLiteral("deny"))
                return fail(QStringLiteral("policy_denied"), decision.reason);
            QJsonObject binding{{QStringLiteral("action"), approval.toJson()},
                {QStringLiteral("action_hash"), approval.hash()}, {QStringLiteral("actor"), actor},
                {QStringLiteral("policy_rev"), m_policy.rev()}};
            QString title = kind;
            if (kind == QStringLiteral("bot"))
                title = QStringLiteral("add %1 to your team as a supervised specialist").arg(str(card, "name"));
            if (kind == QStringLiteral("bot_permission"))
                title = QStringLiteral("set %1 to %2 for specialist %3")
                    .arg(str(card, "tool"), str(card, "decision"), str(card, "bot_id"));
            if (kind == QStringLiteral("connector_access"))
                title = QStringLiteral("%1 %2 for %3").arg(str(card, "decision"), str(card, "scope"), str(card, "bot_id"));
            if (kind == QStringLiteral("bot_update"))
                title = QStringLiteral("update specialist %1").arg(str(card, "bot_id"));
            if (kind == QStringLiteral("briefing"))
                title = QStringLiteral("schedule the morning briefing (%1, %2, %3)")
                    .arg(str(card, "time"), str(card, "days"), str(card, "tz"));
            QJsonObject review = PolicyEngine::approvalCard(approval, decision, QStringLiteral("high"));
            if (kind == QStringLiteral("bot")) {
                review.insert(QStringLiteral("title"), QStringLiteral("Hire %1?").arg(str(card, "name")));
                const QString duties = str(card, "responsibilities");
                review.insert(QStringLiteral("why"), duties.size() > 280 ? duties.left(279) + QChar(0x2026) : duties);
            } else {
                review.insert(QStringLiteral("title"), QStringLiteral("Confirm this setup change"));
                review.insert(QStringLiteral("why"), QString());
            }
            review.insert(QStringLiteral("choices"), QJsonArray{QStringLiteral("once"), QStringLiteral("deny")});
            const QString aid = registerAsk(QStringLiteral("ask"), QStringLiteral("onboarding"),
                reviewSession.isEmpty() ? sid : reviewSession,
                QStringLiteral("Approve this change: %1?").arg(title),
                {QStringLiteral("Approve"), QStringLiteral("Deny")}, QStringLiteral("high"),
                {{QStringLiteral("binding"), binding}, {QStringLiteral("onboarding_card"), actionParams},
                 {QStringLiteral("card"), review}},
                10 * 60 * 1000);
            if (aid.isEmpty())
                return fail(QStringLiteral("approval_unavailable"), QStringLiteral("Could not save the approval."));
            QJsonObject result = onboardingState();
            result.insert(QStringLiteral("approval_id"), aid);
            return Response::success(req.id, result);
        }
        if (m_emergency.isEngaged())
            return fail(QStringLiteral("emergency_stopped"), QStringLiteral("Resume Cindro before applying this change."));
        QJsonObject result;
        if (kind == QStringLiteral("objective")) {
            auto obj = card;
            obj.remove(QStringLiteral("kind"));
            const auto update = dispatchOnboarding({req.id, QStringLiteral("onboarding.objective"), obj});
            if (!update.ok)
                return update;
            next = m_onboarding;
        } else if (kind == QStringLiteral("model")) {
            const auto update = dispatchOnboarding({req.id, QStringLiteral("onboarding.select_model"), card});
            if (!update.ok)
                return update;
            next = m_onboarding;
        } else {
            const auto applied = applyOnboardingCard(req, card);
            if (!applied.ok)
                return applied;
            result = applied.result;
        }
        card.insert(QStringLiteral("result"), result);
        card.insert(QStringLiteral("status"), QStringLiteral("applied"));
        m_audit.record(QStringLiteral("onboarding.card"), true, QStringLiteral("low"), kind + QLatin1Char('/') + id, sid);
    } else {
        return fail(QStringLiteral("bad_request"), QStringLiteral("Choose apply or dismiss."));
    }
    card.insert(QStringLiteral("id"), id);
    card.insert(QStringLiteral("revision"), revision);
    if (!reviewSession.isEmpty())
        card.insert(QStringLiteral("review_session"), reviewSession);
    cards.insert(id, card);
    next.insert(QStringLiteral("cards"), cards);
    return save(next);
}
