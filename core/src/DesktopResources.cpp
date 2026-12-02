#include "jarvis/DesktopResources.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QRegularExpression>
#include <QCoreApplication>
#include <QStandardPaths>
#include <QTimer>
#include <chrono>
#include <cerrno>
#include <fcntl.h>
#include <memory>
#include <poll.h>
#include <utility>
#include <unistd.h>

namespace jarvis {
namespace {
bool fail(QString *error, const QString &message)
{
    if (error)
        *error = message;
    return false;
}

QByteArray readControl(const QString &path)
{
    QFile file(path);
    return file.open(QIODevice::ReadOnly) ? file.read(8192) : QByteArray{};
}

bool writeControl(const QString &path, const QByteArray &value)
{
    // O_NONBLOCK on memory.max/high leaves reclaim to the affected cgroup. The
    // daemon must not be stalled by reclaiming a desktop's memory.
    const int fd = ::open(QFile::encodeName(path).constData(), O_WRONLY | O_CLOEXEC | O_NONBLOCK);
    if (fd < 0)
        return false;
    const auto count = ::write(fd, value.constData(), size_t(value.size()));
    ::close(fd);
    return count == value.size();
}

void removeScope(const QString &path, int remaining = 12)
{
    if (!QFileInfo::exists(path) || QDir().rmdir(path))
        return;
    if (remaining > 0)
        if (auto *app = QCoreApplication::instance())
            QTimer::singleShot(250, app, [path, remaining] { removeScope(path, remaining - 1); });
}

QString delegatedRoot()
{
    // The systemd service starts the daemon in DelegateSubgroup=daemon. The
    // unit parent is delegated to cindro and contains no processes of its own.
    const QByteArray groups = readControl(QStringLiteral("/proc/self/cgroup"));
    for (const auto &line : groups.split('\n')) {
        if (!line.startsWith("0::/") || !line.endsWith("/cindro-jarvisd.service/daemon"))
            continue;
        return QStringLiteral("/sys/fs/cgroup") + QString::fromUtf8(line.mid(3).chopped(7));
    }
    return {};
}

qint64 effectiveMemory(const QString &unitRoot)
{
    qint64 available = 0;
    for (const auto &line : readControl(QStringLiteral("/proc/meminfo")).split('\n')) {
        if (line.startsWith("MemTotal:")) {
            bool valid = false;
            const auto kib = line.mid(9).simplified().split(' ').first().toLongLong(&valid);
            if (valid && kib > 0)
                available = kib * 1024;
        }
    }
    // /proc/meminfo may describe the host rather than this VM/container's
    // effective allowance. Honor every finite ancestor memory.max as well.
    QString ancestor = unitRoot;
    while (ancestor.startsWith(QStringLiteral("/sys/fs/cgroup"))) {
        bool valid = false;
        const auto maximum = readControl(ancestor + QStringLiteral("/memory.max")).trimmed().toLongLong(&valid);
        if (valid && maximum > 0)
            available = available > 0 ? qMin(available, maximum) : maximum;
        if (ancestor == QStringLiteral("/sys/fs/cgroup"))
            break;
        ancestor = QFileInfo(ancestor).absolutePath();
    }
    return available;
}

QString prepareAggregate(const QString &unitRoot)
{
    const qint64 memory = effectiveMemory(unitRoot);
    if (memory <= 0)
        return {};
    constexpr qint64 gib = qint64(1024) * 1024 * 1024;
    // Retained, frozen desktops still consume RAM. Bound their combined tree
    // independently of the awake cap, leaving headroom for Core and models.
    const qint64 limit = qMin(6 * gib, memory * (memory < 8 * gib ? 5 : 6) / 10);
    const QString desktops = unitRoot + QStringLiteral("/desktops");
    if (!QFileInfo(desktops).isDir() && !QDir().mkdir(desktops))
        return {};
    bool validCpu = false;
    const int configuredCpu = qEnvironmentVariableIntValue("CINDRO_DESKTOP_TOTAL_CPU_PERCENT", &validCpu);
    const int cpu = validCpu && configuredCpu >= 100 && configuredCpu <= 300 ? configuredCpu : 200;
    const auto cpuMax = QByteArray::number(cpu * 1000) + " 100000";
    if (!writeControl(desktops + QStringLiteral("/cpu.max"), cpuMax) ||
        !writeControl(desktops + QStringLiteral("/cpu.weight"), "50") ||
        !writeControl(desktops + QStringLiteral("/pids.max"), "1024") ||
        !writeControl(desktops + QStringLiteral("/memory.max"), QByteArray::number(limit)) ||
        !writeControl(desktops + QStringLiteral("/memory.high"), QByteArray::number(limit * 5 / 6)) ||
        !writeControl(desktops + QStringLiteral("/memory.swap.max"), "0") ||
        !writeControl(desktops + QStringLiteral("/memory.oom.group"), "0") ||
        !writeControl(desktops + QStringLiteral("/cgroup.subtree_control"), "+cpu +memory +pids") ||
        !writeControl(unitRoot + QStringLiteral("/daemon/memory.low"),
                      QByteArray::number(qMin(gib / 2, memory / 8))))
        return {};
    return desktops;
}

QJsonObject memoryEvents(const QString &path)
{
    QJsonObject result;
    for (const auto &line : readControl(path + QStringLiteral("/memory.events")).split('\n')) {
        const auto fields = line.simplified().split(' ');
        if (fields.size() != 2)
            continue;
        bool valid = false;
        const auto value = fields[1].toLongLong(&valid);
        if (valid)
            result.insert(QString::fromLatin1(fields[0]), value);
    }
    return result;
}
} // namespace

QJsonObject DesktopBudget::toJson() const
{
    return {{QStringLiteral("cpu_percent"), cpuPercent}, {QStringLiteral("memory_mib"), memoryMiB}};
}

std::optional<DesktopBudget> DesktopBudget::fromJson(const QJsonObject &config)
{
    const int cpu = config.value(QStringLiteral("cpu_percent")).toInt(-1);
    const int ram = config.value(QStringLiteral("memory_mib")).toInt(-1);
    if (cpu < 25 || cpu > 100 || ram < 512 || ram > 4096)
        return std::nullopt;
    return DesktopBudget{cpu, ram};
}

QByteArray DesktopBudget::cpuMaxValue() const
{
    return QByteArray::number(cpuPercent * 1000) + " 100000";
}

QByteArray DesktopBudget::memoryMaxValue() const
{
    return QByteArray::number(qint64(memoryMiB) * 1024 * 1024);
}

DesktopResources::~DesktopResources()
{
    if (active()) {
        writeControl(m_path + QStringLiteral("/cgroup.kill"), "1");
        removeScope(m_path);
    }
}

bool DesktopResources::namespaceDelegationEnabled(const QByteArray &mountInfo)
{
    for (const QByteArray &line : mountInfo.split('\n')) {
        const qsizetype separator = line.indexOf(" - ");
        if (separator < 0)
            continue;
        const auto mount = line.first(separator).split(' ');
        const auto filesystem = line.mid(separator + 3).split(' ');
        if (mount.size() >= 6 && filesystem.size() >= 3 &&
            mount[4] == "/sys/fs/cgroup" && filesystem[0] == "cgroup2")
            return filesystem[2].split(',').contains("nsdelegate");
    }
    return false;
}

static bool controllerNamespaceDelegationEnabled()
{
    QFile mountInfo(QStringLiteral("/proc/self/mountinfo"));
    return mountInfo.open(QIODevice::ReadOnly) &&
        DesktopResources::namespaceDelegationEnabled(mountInfo.readAll());
}

bool DesktopResources::supported()
{
    const QString root = delegatedRoot();
    if (root.isEmpty() || !controllerNamespaceDelegationEnabled())
        return false;
    const auto available = readControl(root + QStringLiteral("/cgroup.controllers")).simplified().split(' ');
    return available.contains("cpu") && available.contains("memory") && available.contains("pids") &&
           QFileInfo(root + QStringLiteral("/cgroup.subtree_control")).isWritable();
}

bool DesktopResources::create(const QString &name, const DesktopBudget &budget, QString *error)
{
    static const QRegularExpression slug(QStringLiteral("\\A[A-Za-z0-9-]{1,80}\\z"));
    // Chromium needs nested user namespaces. nsdelegate makes the leaf's
    // controller files a protected namespace-root boundary even if an app
    // creates another user/cgroup namespace and remounts cgroup2 itself.
    // Check before touching subtree controls or creating any resource group.
    if (!controllerNamespaceDelegationEnabled())
        return fail(error, QStringLiteral("Cindro Core requires cgroup v2 mounted at /sys/fs/cgroup with nsdelegate to protect desktop quotas. Enable namespace delegation in the host cgroup mount configuration and restart Core."));
    const QString root = delegatedRoot();
    if (active() || root.isEmpty() || !slug.match(name).hasMatch() ||
        !writeControl(root + QStringLiteral("/cgroup.subtree_control"), "+cpu +memory +pids"))
        return fail(error, QStringLiteral("Cindro Core needs a delegated cgroup v2 CPU, memory and process subtree"));
    const QString aggregate = prepareAggregate(root);
    if (aggregate.isEmpty())
        return fail(error, QStringLiteral("could not reserve Core memory and enforce the aggregate desktop CPU, memory and process budget"));
    const QString path = aggregate + QLatin1Char('/') + name;
    if (!QDir().mkdir(path))
        return fail(error, QStringLiteral("could not create the desktop resource scope"));
    m_path = path;
    return setBudget(budget, error);
}

bool DesktopResources::canApply(const DesktopBudget &budget, QString *error) const
{
    bool validLimit = false;
    const qint64 requested = budget.memoryMaxValue().toLongLong();
    const qint64 currentLimit = readControl(m_path + QStringLiteral("/memory.max")).trimmed().toLongLong(&validLimit);
    if (!validLimit || requested >= currentLimit)
        return true;
    bool validUsage = false;
    const qint64 occupied = readControl(m_path + QStringLiteral("/memory.current")).trimmed().toLongLong(&validUsage);
    if (!validUsage || occupied >= requested)
        return fail(error, QStringLiteral("A desktop uses more memory than the requested limit. Close its apps and try again."));
    return true;
}

bool DesktopResources::setBudget(const DesktopBudget &budget, QString *error)
{
    // These scopes are created directly by Core, rather than by the desktop
    // template unit. Apply its lower scheduling weight here as well. pids.max
    // counts threads too: leave Chromium headroom without permitting fork bombs
    // to consume the daemon's process allowance. OOM kills the entire workload
    // so a half-dead browser/engine is recovered as one failed desktop.
    if (!active() || budget.cpuPercent <= 0 || budget.memoryMiB <= 0 ||
        !writeControl(m_path + QStringLiteral("/cpu.max"), budget.cpuMaxValue()) ||
        !writeControl(m_path + QStringLiteral("/cpu.weight"), "50") ||
        !writeControl(m_path + QStringLiteral("/pids.max"), "512") ||
        !writeControl(m_path + QStringLiteral("/memory.max"), budget.memoryMaxValue()) ||
        !writeControl(m_path + QStringLiteral("/memory.high"),
                      QByteArray::number(qint64(budget.memoryMiB) * 1024 * 1024 * 7 / 8)) ||
        !writeControl(m_path + QStringLiteral("/memory.oom.group"), "1") ||
        !writeControl(m_path + QStringLiteral("/memory.swap.max"), "0"))
        return fail(error, QStringLiteral("could not enforce desktop CPU, memory and process limits"));
    return true;
}

bool DesktopResources::attach(QProcess &process, QString *error) const
{
    const QString sandbox = QStandardPaths::findExecutable(QStringLiteral("bwrap"));
    if (sandbox.isEmpty())
        return fail(error, QStringLiteral("bubblewrap is required to protect the desktop resource scope"));
    if (!attachIsolated(process, error))
        return false;
    // The desktop receives a readonly cgroup mount in a new user namespace,
    // so children cannot alter the quotas or escape through another proc-root.
    QStringList args{QStringLiteral("--unshare-user"), QStringLiteral("--die-with-parent"),
                     QStringLiteral("--cap-drop"), QStringLiteral("ALL"), QStringLiteral("--bind"),
                     QStringLiteral("/"), QStringLiteral("/"), QStringLiteral("--ro-bind"),
                     QStringLiteral("/sys/fs/cgroup"), QStringLiteral("/sys/fs/cgroup"),
                     QStringLiteral("--"), process.program()};
    args += process.arguments();
    process.setArguments(args);
    process.setProgram(sandbox);
    return true;
}

bool DesktopResources::attachIsolated(QProcess &process, QString *error) const
{
    if (!active())
        return fail(error, QStringLiteral("the resource scope is unavailable"));
    const int fd = ::open(QFile::encodeName(m_path + QStringLiteral("/cgroup.procs")).constData(),
                          O_WRONLY | O_CLOEXEC);
    if (fd < 0)
        return fail(error, QStringLiteral("could not open the desktop resource scope"));
    const auto control = std::shared_ptr<int>(new int(fd), [](int *file) {
        ::close(*file);
        delete file;
    });
    process.setChildProcessModifier([control, previous = process.childProcessModifier(), &process] {
        if (::write(*control, "0", 1) != 1)
            process.failChildProcessModifier("join resource scope", errno);
        if (previous)
            previous();
    });
    return true;
}

std::optional<bool> DesktopResources::frozen() const
{
    if (!active())
        return std::nullopt;
    for (const auto &line : readControl(m_path + QStringLiteral("/cgroup.events")).split('\n')) {
        if (line == "frozen 1")
            return true;
        if (line == "frozen 0")
            return false;
    }
    return std::nullopt;
}

bool DesktopResources::empty() const
{
    return active() && (!QFileInfo::exists(m_path) ||
        readControl(m_path + QStringLiteral("/cgroup.events")).split('\n').contains("populated 0"));
}

bool DesktopResources::terminate(int timeoutMs) const
{
    if (empty()) return true;
    if (!active() || !writeControl(m_path + QStringLiteral("/cgroup.kill"), "1")) return false;
    using namespace std::chrono;
    const auto deadline = steady_clock::now() + milliseconds(qBound(0, timeoutMs, 1000));
    while (!empty() && steady_clock::now() < deadline) ::usleep(1000);
    return empty();
}

bool DesktopResources::freeze(bool requested, int timeoutMs) const
{
    const auto previous = frozen();
    if (previous && *previous == requested)
        return true;
    if (!active() || !writeControl(m_path + QStringLiteral("/cgroup.freeze"), requested ? "1" : "0"))
        return false;
    // cgroup.freeze is a request, not a completion notification. poll(2) waits
    // for cgroup.events changes without reentering daemon RPC handlers. Keep a
    // hard deadline even when a task is stuck in uninterruptible kernel work.
    const int fd = ::open(QFile::encodeName(m_path + QStringLiteral("/cgroup.events")).constData(),
                          O_RDONLY | O_CLOEXEC | O_NONBLOCK);
    using namespace std::chrono;
    const auto deadline = steady_clock::now() + milliseconds(qBound(0, timeoutMs, 1000));
    bool confirmed = false;
    while (fd >= 0) {
        char contents[256];
        if (::pread(fd, contents, sizeof(contents), 0) <= 0)
            break;
        const auto state = frozen();
        if (state && *state == requested) {
            confirmed = true;
            break;
        }
        const auto remaining = duration_cast<milliseconds>(deadline - steady_clock::now()).count();
        if (remaining <= 0)
            break;
        pollfd event{fd, POLLPRI | POLLERR, 0};
        if (::poll(&event, 1, int(remaining)) < 0 && errno != EINTR)
            break;
    }
    if (fd >= 0)
        ::close(fd);
    if (!confirmed)
        writeControl(m_path + QStringLiteral("/cgroup.freeze"), previous.value_or(false) ? "1" : "0");
    return confirmed;
}

QJsonObject DesktopResources::usage() const
{
    if (!active())
        return {};
    bool memoryOk = false;
    const auto memory = readControl(m_path + QStringLiteral("/memory.current")).trimmed().toLongLong(&memoryOk);
    QJsonObject result;
    if (memoryOk)
        result.insert(QStringLiteral("memory_bytes"), memory);
    result.insert(QStringLiteral("memory_events"), memoryEvents(m_path));
    const QString aggregate = QFileInfo(m_path).absolutePath();
    QJsonObject total;
    for (const auto &[file, key] : {
             std::pair{"memory.current", "memory_bytes"},
             std::pair{"memory.peak", "memory_peak_bytes"},
             std::pair{"memory.max", "memory_limit_bytes"},
             std::pair{"memory.high", "memory_high_bytes"},
             std::pair{"pids.current", "processes_and_threads"},
             std::pair{"pids.max", "process_limit"}}) {
        bool ok = false;
        const auto value = readControl(aggregate + QLatin1Char('/') + QLatin1String(file)).trimmed().toLongLong(&ok);
        if (ok)
            total.insert(QLatin1String(key), value);
    }
    const auto cpuLimit = readControl(aggregate + QStringLiteral("/cpu.max")).simplified().split(' ');
    if (cpuLimit.size() == 2) {
        bool quotaOk = false, periodOk = false;
        const auto quota = cpuLimit[0].toLongLong(&quotaOk), period = cpuLimit[1].toLongLong(&periodOk);
        if (quotaOk && periodOk && period > 0)
            total.insert(QStringLiteral("cpu_limit_percent"), 100.0 * double(quota) / double(period));
    }
    if (total.contains(QStringLiteral("memory_bytes")) && total.contains(QStringLiteral("memory_high_bytes")))
        total.insert(QStringLiteral("under_memory_pressure"),
                     total.value(QStringLiteral("memory_bytes")).toDouble() >= total.value(QStringLiteral("memory_high_bytes")).toDouble());
    total.insert(QStringLiteral("memory_events"), memoryEvents(aggregate));
    result.insert(QStringLiteral("aggregate"), total);
    for (const auto &[file, key] : {
             std::pair{"memory.peak", "memory_peak_bytes"},
             std::pair{"pids.current", "processes_and_threads"}}) {
        bool ok = false;
        const auto value = readControl(m_path + QLatin1Char('/') + QLatin1String(file)).trimmed().toLongLong(&ok);
        if (ok)
            result.insert(QLatin1String(key), value);
    }
    if (const auto state = frozen())
        result.insert(QStringLiteral("frozen"), *state);
    const auto stats = readControl(m_path + QStringLiteral("/cpu.stat")).split('\n');
    for (const auto &line : stats) {
        if (!line.startsWith("usage_usec "))
            continue;
        bool valid = false;
        const qint64 usage = line.mid(11).toLongLong(&valid);
        if (valid)
            result.insert(QStringLiteral("cpu_usage_usec"), usage);
        using namespace std::chrono;
        const qint64 now = duration_cast<microseconds>(steady_clock::now().time_since_epoch()).count();
        if (valid && m_lastUsage >= 0 && now - m_lastSample >= 100000 && usage >= m_lastUsage)
            m_cpuPercent = 100.0 * double(usage - m_lastUsage) / double(now - m_lastSample);
        if (valid && (m_lastSample < 0 || now - m_lastSample >= 100000)) {
            m_lastUsage = usage;
            m_lastSample = now;
        }
        break;
    }
    if (m_cpuPercent)
        result.insert(QStringLiteral("cpu_percent"), *m_cpuPercent);
    return result;
}

} // namespace jarvis
