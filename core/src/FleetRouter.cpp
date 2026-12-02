#include "jarvis/FleetRouter.h"

#include <QSet>

#include <tuple>

namespace jarvis {

QString fleetMachineGrant(const QJsonObject &machine, const FleetRoute &request)
{
    const auto groups = machine.value("groups").toArray();
    const QString production = QStringLiteral("production");
    if (machine.value("domain") == production || groups.contains(production)) {
        if (!request.group.isEmpty() && request.group != production)
            return {};
        const auto access = request.grants.value(production);
        return access == QStringLiteral("y") || access == QStringLiteral("a") ? access : QString();
    }
    QString mode;
    for (const auto &group : groups) {
        if (!request.group.isEmpty() && group.toString() != request.group)
            continue;
        if (!isFleetGroup(group.toString()))
            continue;
        const QString candidate = request.grants.value(group.toString());
        if (candidate == QStringLiteral("y"))
            return candidate;
        if (candidate == QStringLiteral("a"))
            mode = candidate;
    }
    return mode;
}

bool isFleetGroup(const QString &group)
{
    static const QSet<QString> groups{"ci", "dev", "school", "business", "lab", "production"};
    return groups.contains(group);
}

QJsonObject selectFleetMachine(const QJsonArray &machines, const FleetRoute &route)
{
    QJsonObject chosen;
    std::tuple<bool, double, QString> best;
    for (const auto &item : machines) {
        QJsonObject machine = item.toObject();
        const QString id = machine.value("id").toString();
        const qint64 lastSeen = machine.value("last_seen").toInteger();
        const QString workload = machine.value("workload_state").toString();
        const double headroom = machine.value("headroom").toDouble(-1);
        if (id.isEmpty() || (!route.requiredMachine.isEmpty() && id != route.requiredMachine) ||
            !machine.value("enrolled").toBool() || machine.value("status") != QStringLiteral("online") ||
            lastSeen <= 0 || lastSeen > route.nowMs || route.nowMs - lastSeen > 60000 ||
            (!workload.isEmpty() && workload != QStringLiteral("ready")) ||
            (!route.capability.isEmpty() && !machine.value("caps").toArray().contains(route.capability)) ||
            (route.minimumHeadroom > 0 && headroom < route.minimumHeadroom))
            continue;
        const QString access = fleetMachineGrant(machine, route);
        if (access.isEmpty())
            continue;
        const auto rank = std::make_tuple(id == route.affinity, headroom, id);
        if (chosen.isEmpty() || rank > best) {
            best = rank;
            machine.insert("requires_approval", access == QStringLiteral("a"));
            chosen = machine;
        }
    }
    return chosen;
}

} // namespace jarvis
