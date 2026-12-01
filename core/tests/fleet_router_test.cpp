#include "jarvis/FleetRouter.h"

#include <cstdio>

using namespace jarvis;

int main()
{
    const qint64 now = 120000;
    const auto machine = [now](QString id, QString domain, QJsonArray groups, double headroom,
                               QString workload = QStringLiteral("ready")) {
        return QJsonObject{{"id", id}, {"name", id}, {"domain", domain}, {"groups", groups},
                           {"enrolled", true}, {"caps", QJsonArray{"build"}}, {"status", "online"},
                           {"last_seen", now - 5000}, {"headroom", headroom}, {"workload_state", workload}};
    };
    const auto dev = machine("dev-1", "personal", {"dev"}, 0.4);
    const auto fast = machine("dev-2", "personal", {"dev"}, 0.8);
    const auto prod = machine("production-1", "production", {"dev", "production"}, 0.9);
    const auto draining = machine("draining", "personal", {"dev"}, 0.95, "draining");
    auto stale = machine("stale", "personal", {"dev"}, 0.99);
    stale.insert("last_seen", now - 61000);
    const QJsonArray machines{dev, fast, prod, draining, stale};
    const auto check = [](bool ok, const char *description) {
        if (!ok)
            std::fprintf(stderr, "FAIL %s\n", description);
        return ok;
    };
    FleetRoute request;
    request.capability = "build";
    request.nowMs = now;
    request.grants = {{"dev", "y"}};
    bool ok = true;
    ok &= check(selectFleetMachine(machines, request).value("id") == QStringLiteral("dev-2"),
                "headroom wins among healthy authorized machines");
    request.affinity = "dev-1";
    ok &= check(selectFleetMachine(machines, request).value("id") == QStringLiteral("dev-1"),
                "authorized healthy affinity wins");
    request.requiredMachine = "production-1";
    ok &= check(selectFleetMachine(machines, request).isEmpty(), "development never implies production");
    request.grants.insert("production", "a");
    auto result = selectFleetMachine(machines, request);
    ok &= check(result.value("id") == QStringLiteral("production-1") && result.value("requires_approval").toBool(),
                "production needs its exact grant and retains the requirement for approval");
    request.requiredMachine = "draining";
    ok &= check(selectFleetMachine(machines, request).isEmpty(), "required draining machine never falls back");
    request.requiredMachine.clear();
    request.capability = "deploy";
    ok &= check(selectFleetMachine(machines, request).isEmpty(), "required capability is enforced");
    return ok ? 0 : 1;
}
