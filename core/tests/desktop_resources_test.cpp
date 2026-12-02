#include "jarvis/DesktopResources.h"

#include <QCoreApplication>
#include <QFile>
#include <QFileInfo>
#include <QJsonObject>
#include <QProcess>
#include <QStandardPaths>
#include <cstdio>

using namespace jarvis;

namespace {
bool verifyNamespaceQuotaBoundary(DesktopResources &resources, QString *error)
{
    // This test never writes a wider quota. Only this disposable test leaf is
    // joined, and a successful remount must expose the expected leaf limits
    // before attempting same-value writes. Existing host quotas remain intact
    // even if the protection under test is unexpectedly absent.
    const QString inner = QStringLiteral(R"PY(
import ctypes, errno, os, pathlib
root = pathlib.Path('/tmp/cgroup-probe')
root.mkdir(exist_ok=True)
libc = ctypes.CDLL(None, use_errno=True)
if libc.mount(b'none', bytes(root), b'cgroup2', 0, None) != 0:
    code = ctypes.get_errno()
    assert code in (errno.EPERM, errno.EACCES), f'unexpected cgroup mount failure: {code}'
    print('Nested cgroup2 remount denied')
else:
    expected = {'cpu.max': '25000 100000', 'memory.max': str(64 << 20)}
    assert pathlib.Path('/proc/self/cgroup').read_text().strip() == '0::/', 'not at the private namespace root'
    # No writes until every exposed control is verified as this test leaf.
    values = {}
    for name, value in expected.items():
        path = root / name
        if path.exists():
            values[name] = path.read_bytes()
            assert values[name].decode().strip() == value, f'wrong cgroup root for {name}'
    writable = []
    for name, value in values.items():
        fd = None
        try:
            fd = os.open(root / name, os.O_WRONLY | os.O_CLOEXEC)
            os.write(fd, value)
        except OSError as failure:
            assert failure.errno in (errno.EPERM, errno.EACCES, errno.EROFS), str(failure)
        else:
            writable.append(name)
        finally:
            if fd is not None:
                os.close(fd)
        assert (root / name).read_bytes() == value, 'probe changed a quota'
    assert not writable, f'namespace-root quotas can be rewritten: {writable}'
    print('Remounted namespace-root CPU/memory controllers protected')
)PY");
    QProcess probe;
    const QString unshare = QStandardPaths::findExecutable(QStringLiteral("unshare"));
    const QString bwrap = QStandardPaths::findExecutable(QStringLiteral("bwrap"));
    if (unshare.isEmpty() || bwrap.isEmpty()) {
        *error = QStringLiteral("The delegated quota-escape test needs bubblewrap and util-linux unshare");
        return false;
    }
    QStringList args{QStringLiteral("--unshare-all"), QStringLiteral("--cap-drop"), QStringLiteral("ALL"),
                     QStringLiteral("--die-with-parent"), QStringLiteral("--proc"), QStringLiteral("/proc"),
                     QStringLiteral("--dev"), QStringLiteral("/dev"), QStringLiteral("--tmpfs"), QStringLiteral("/tmp")};
    for (const QString &path : {QStringLiteral("/usr"), QStringLiteral("/bin"), QStringLiteral("/lib"), QStringLiteral("/lib64")})
        if (QFileInfo(path).exists())
            args << QStringLiteral("--ro-bind") << QFileInfo(path).canonicalFilePath() << path;
    args << QStringLiteral("--") << unshare << QStringLiteral("--user") << QStringLiteral("--map-root-user")
         << QStringLiteral("--cgroup") << QStringLiteral("--mount") << QStringLiteral("/usr/bin/python3")
         << QStringLiteral("-c") << inner;
    probe.setProgram(bwrap);
    probe.setArguments(args);
    if (!resources.attachIsolated(probe, error))
        return false;
    probe.start();
    if (!probe.waitForFinished(10000) || probe.exitStatus() != QProcess::NormalExit || probe.exitCode() != 0) {
        *error = QString::fromUtf8(probe.readAllStandardError());
        return false;
    }
    std::fprintf(stderr, "%s", probe.readAllStandardOutput().constData());
    return true;
}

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
        "assert (root / 'cpu.weight').read_text().strip() == '50'\n"
        "assert (root / 'pids.max').read_text().strip() == '512'\n"
        "assert (root / 'memory.max').read_text().strip() == str(64 << 20)\n"
        "assert (root / 'memory.high').read_text().strip() == str(56 << 20)\n"
        "assert (root / 'memory.oom.group').read_text().strip() == '1'\n"
        "assert (root / 'memory.swap.max').read_text().strip() == '0'\n"
        "assert not os.access(root / 'cgroup.procs', os.W_OK)\n"
        "try:\n"
        "    (root / 'memory.max').write_bytes((root / 'memory.max').read_bytes())\n"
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
    if (!verifyNamespaceQuotaBoundary(resources, &error)) {
        std::fprintf(stderr, "Nested namespace quota protection failed: %s\n", qPrintable(error));
        return 1;
    }
    const QString scope = QString::fromUtf8(observer.readAllStandardOutput()).trimmed();
    const auto memoryEvent = [&](const QByteArray &event) {
        QFile events(scope + QStringLiteral("/memory.events"));
        if (events.open(QIODevice::ReadOnly)) {
            for (const auto &line : events.readAll().split('\n')) {
                if (line.startsWith(event + ' '))
                    return line.mid(event.size() + 1).toLongLong();
            }
        }
        return qint64(-1);
    };
    const qint64 before = memoryEvent("oom_kill");
    const qint64 groupsBefore = memoryEvent("oom_group_kill");
    if (before < 0 || groupsBefore < 0)
        return 1;
    QProcess sleeper;
    sleeper.setProgram(QStringLiteral("/usr/bin/python3"));
    sleeper.setArguments({QStringLiteral("-c"), QStringLiteral("import time; time.sleep(30)")});
    if (!resources.attach(sleeper, &error))
        return 1;
    sleeper.start();
    if (!sleeper.waitForStarted(5000) || !resources.freeze(true) || resources.frozen() != true ||
        !resources.freeze(false) || resources.frozen() != false)
        return 1;
    sleeper.terminate();
    if (!sleeper.waitForFinished(5000))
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
    if (!allocation.waitForFinished(10000) || memoryEvent("oom_kill") <= before ||
        memoryEvent("oom_group_kill") <= groupsBefore)
        return 1;
    std::fprintf(stderr, "Verified kernel CPU/memory/process limits, quota protection, confirmed freeze/thaw and group OOM.\n");
    return 0;
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    if (app.arguments().contains(QStringLiteral("--delegated")))
        return realControllerTest();
    const QByteArray mount = "36 27 0:28 / /sys/fs/cgroup rw,nosuid,nodev,noexec,relatime - cgroup2 cgroup rw,nsdelegate\n";
    if (!DesktopResources::namespaceDelegationEnabled(mount))
        return 1;
    for (const QByteArray &invalid : {
            QByteArray(),
            QByteArray("36 27 0:28 / /sys/fs/cgroup rw - cgroup2 cgroup rw\n"),
            QByteArray("36 27 0:28 / /sys/fs/cgroup-other rw - cgroup2 cgroup rw,nsdelegate\n"),
            QByteArray("36 27 0:28 / /sys/fs/cgroup rw - cgroup cgroup rw,nsdelegate\n"),
            QByteArray("36 27 0:28 / /sys/fs/cgroup nsdelegate - cgroup2 cgroup rw\n"),
            QByteArray("36 27 0:28 / /sys/fs/cgroup rw - cgroup2 cgroup rw,no-nsdelegate\n")})
        if (DesktopResources::namespaceDelegationEnabled(invalid))
            return 1;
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
