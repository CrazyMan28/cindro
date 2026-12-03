#pragma once

#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QString>

namespace jarvis {

struct FleetRoute {
    QString capability;
    QString requiredMachine;
    QString affinity;
    QString group;
    QHash<QString, QString> grants;
    qint64 nowMs = 0;
    double minimumHeadroom = 0;
};

bool isFleetGroup(const QString &group);
QString fleetMachineGrant(const QJsonObject &machine, const FleetRoute &route);
QJsonObject selectFleetMachine(const QJsonArray &machines, const FleetRoute &route);

} // namespace jarvis
