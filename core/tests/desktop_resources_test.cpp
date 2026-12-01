#include "jarvis/DesktopResources.h"

#include <QCoreApplication>
#include <QFile>
#include <QJsonObject>
#include <QProcess>
#include <cstdio>

using namespace jarvis;

namespace {
int realControllerTest()
{
    QString error;
    DesktopResources resources;
    const DesktopBudget probe{25, 64};
    if (!resources.create(QStringLiteral("desktop-controller-test"), probe, &error)) {
        std::fprintf(stderr, "%s\n", qPrintable(error));
        return 1;
    }
    QProcess observer;
    observer.setProgram(QStringLiteral("/usr/bin/python3"));
    observer.setArguments({QStringLiteral("-c"), QStringLiteral(
        "import os, pathlib\n"
        "relative = pathlib.Path('/proc/self/cgroup').read_text().split('::', 1)[1].strip()\n"
        "root = pathlib.Path('/sys/fs/cgroup' + relative)\n"
        "assert root.name == 'desktop-controller-test'\n"
        "assert (root / 'cpu.max').read_text().strip() == '25000 100000'\n"
        "assert (root / 'memory.max').read_text().strip() == str(64 << 20)\n"
        "assert not os.access(root / 'cgroup.procs', os.W_OK)\n"
        "try:\n"
        "    (root / 'memory.max').write_text('max')\n"
        "except OSError:\n"
        "    pass\n"
        "else:\n"
        "    raise AssertionError('scope is writable')\n"
        "print(root)\n")});
    if (!resources.attach(observer, &error))
        return 1;
    observer.start();
    if (!observer.waitForFinished(10000) || observer.exitCode() != 0) {
        std::fprintf(stderr, "%s\n", observer.readAllStandardError().constData());
        return 1;
    }
    if (!resources.usage().contains(QStringLiteral("memory_bytes")))
        return 1;
    const QString scope = QString::fromUtf8(observer.readAllStandardOutput()).trimmed();
    const auto kills = [&] {
        QFile events(scope + QStringLiteral("/memory.events"));
        if (events.open(QIODevice::ReadOnly)) {
            for (const auto &line : events.readAll().split('\n')) {
                if (line.startsWith("oom_kill "))
                    return line.mid(9).toLongLong();
            }
        }
        return qint64(-1);
    };
    const qint64 before = kills();
    if (before < 0)
        return 1;
    QProcess allocation;
    allocation.setProgram(QStringLiteral("/usr/bin/python3"));
    allocation.setArguments({QStringLiteral("-c"), QStringLiteral(
        "import time\n"
        "data = bytearray(96 << 20)\n"
        "for pos in range(0, len(data), 4096): data[pos] = 1\n"
        "time.sleep(1)\n")});
    if (!resources.attach(allocation, &error))
        return 1;
    allocation.start();
    if (!allocation.waitForFinished(10000) || kills() <= before)
        return 1;
    std::fprintf(stderr, "Verified kernel CPU and memory limits, quota protection and an over-limit allocation.\n");
    return 0;
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    if (app.arguments().contains(QStringLiteral("--delegated")))
        return realControllerTest();
    const DesktopBudget defaults;
    const auto valid = DesktopBudget::fromJson({{"cpu_percent", 75}, {"memory_mib", 2048}});
    if (defaults.cpuPercent != 100 || defaults.memoryMiB != 2048 || !valid ||
        valid->cpuMaxValue() != "75000 100000" || valid->memoryMaxValue() != "2147483648")
        return 1;
    for (const auto &invalid : {QJsonObject{{"cpu_percent", 0}, {"memory_mib", 2048}},
                                QJsonObject{{"cpu_percent", 150}, {"memory_mib", 2048}},
                                QJsonObject{{"cpu_percent", 50}, {"memory_mib", -1}},
                                QJsonObject{{"cpu_percent", 50}, {"memory_mib", 2048.1}},
                                QJsonObject{{"cpu_percent", 50}}}) {
        if (DesktopBudget::fromJson(invalid))
            return 1;
    }
    return 0;
}
