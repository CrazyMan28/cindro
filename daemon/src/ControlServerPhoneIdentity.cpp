#include "ControlServer.h"

#include <QScopeGuard>
#include <QTimer>
#include <utility>

namespace jarvis {

QJsonObject ControlServer::nativePhoneStatus()
{
    QJsonObject bots;
    if (m_phoneAuthenticated) {
        for (const BotRow &bot : m_team.bots(false, false)) {
            const QString extension = m_phoneBotExtensions.value(bot.id);
            if (!extension.isEmpty())
                bots.insert(bot.id, extension);
        }
    }
    return {{QStringLiteral("reachable"), m_phoneAuthenticated},
            {QStringLiteral("user_extension"), m_phoneAuthenticated ? m_phoneUserExtension : QString()},
            {QStringLiteral("bot_extensions"), bots}};
}

void ControlServer::schedulePhoneIdentitySync(int delayMs)
{
    if (!m_phoneAuthenticated || m_phoneIdentitySyncPending)
        return;
    if (m_phoneIdentitySyncRunning && delayMs == 0) {
        m_phoneIdentitySyncAgain = true;
        return;
    }
    m_phoneIdentitySyncPending = true;
    QTimer::singleShot(delayMs, this, [this] {
        m_phoneIdentitySyncPending = false;
        syncPhoneIdentities();
    });
}

void ControlServer::syncPhoneIdentities()
{
    if (!m_phoneAuthenticated || !m_team.isOpen())
        return;
    if (m_phoneIdentitySyncRunning) {
        m_phoneIdentitySyncAgain = true;
        return;
    }
    m_phoneIdentitySyncRunning = true;
    const auto done = qScopeGuard([this] {
        m_phoneIdentitySyncRunning = false;
        if (std::exchange(m_phoneIdentitySyncAgain, false))
            schedulePhoneIdentitySync();
    });
    const quint64 generation = m_phoneConnectionGeneration;
    const auto sameConnection = [this, generation] {
        return m_phoneAuthenticated && generation == m_phoneConnectionGeneration;
    };
    const auto http = [this](const QString &method, const QString &path, const QJsonObject &body = {}) {
        const Response response = handlePhoneHttp(Request{0, QStringLiteral("phone.http"),
            {{QStringLiteral("method"), method}, {QStringLiteral("path"), path},
             {QStringLiteral("body"), body}}}, 2500);
        const int status = response.result.value(QStringLiteral("status")).toInt();
        return response.ok && status >= 200 && status < 300 ? response.result.value(QStringLiteral("data"))
                                                            : QJsonValue();
    };

    const QJsonValue registered = http(QStringLiteral("GET"), QStringLiteral("/api/extensions"));
    if (!sameConnection())
        return;
    if (!registered.isArray()) {
        schedulePhoneIdentitySync(30000);
        return;
    }

    QString userExtension;
    QHash<QString, QString> botExtensions;
    QSet<QString> usedExtensions;
    constexpr auto ownerPrefix = "cindro-bot:";
    for (const QJsonValue &entry : registered.toArray()) {
        const QJsonObject row = entry.toObject();
        const QString extension = row.value(QStringLiteral("extension")).toString();
        usedExtensions.insert(extension);
        const QString type = row.value(QStringLiteral("owner_type")).toString();
        const QString owner = row.value(QStringLiteral("owner_id")).toString();
        if (extension == QStringLiteral("100") && (type == QStringLiteral("user") || type == QStringLiteral("device")))
            userExtension = extension;
        if (type != QStringLiteral("agent"))
            continue;
        if (extension == QStringLiteral("101"))
            botExtensions.insert(QStringLiteral("exec"), extension);
        else if (owner.startsWith(QLatin1String(ownerPrefix)))
            botExtensions.insert(owner.mid(qstrlen(ownerPrefix)), extension);
    }

    // Keep Cindro specialists outside the phone server's 105–899 allocation
    // pool and the reserved legacy extensions, even on a new phone database.
    int nextExtension = 2000;
    for (const BotRow &bot : m_team.bots(false, false)) {
        if (bot.kind != QStringLiteral("specialist") || botExtensions.contains(bot.id))
            continue;
        while (nextExtension <= 9999 && usedExtensions.contains(QString::number(nextExtension)))
            ++nextExtension;
        if (nextExtension > 9999)
            break;
        const QString requested = QString::number(nextExtension++);
        // The existing phone registry checks uniqueness and persists the
        // association. The daemon's stable bot ID survives renames.
        const QString owner = QLatin1String(ownerPrefix) + bot.id;
        const QJsonObject agent = http(QStringLiteral("POST"), QStringLiteral("/api/agents/onboard"),
            {{QStringLiteral("agent_id"), owner}, {QStringLiteral("name"), bot.name},
             {QStringLiteral("requested_extension"), requested},
             {QStringLiteral("adapter_type"), QStringLiteral("cindro")}}).toObject();
        if (!sameConnection())
            return;
        const QString extension = agent.value(QStringLiteral("extension")).toString();
        if (extension != requested || agent.value(QStringLiteral("id")).toString() != owner) {
            // Stop this batch on a transport error or full registry. A later
            // pass re-reads the registry before retrying any missing identity.
            schedulePhoneIdentitySync(30000);
            break;
        }
        botExtensions.insert(bot.id, extension);
    }

    m_phoneUserExtension = userExtension;
    m_phoneBotExtensions = std::move(botExtensions);
    // Answer every bot's extension (docs/PHONE_CALLS_PLAN.md).
    connectPhoneCallAgents();
    const QJsonObject state = onboardingState();
    broadcastAdminEvent(QStringLiteral("onboarding.changed"), state);
    emit onboardingChanged(state);
}

} // namespace jarvis
