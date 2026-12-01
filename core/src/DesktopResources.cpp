#include "jarvis/DesktopResources.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QRegularExpression>
#include <QCoreApplication>
#include <QStandardPaths>
#include <QTimer>
#include <chrono>
#include <fcntl.h>
#include <memory>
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
    // O_NONBLOCK on memory.max leaves reclaim to the affected cgroup. The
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

bool DesktopResources::supported()
{
    const QString root = delegatedRoot();
    if (root.isEmpty())
        return false;
    const auto available = readControl(root + QStringLiteral("/cgroup.controllers")).simplified().split(' ');
    return available.contains("cpu") && available.contains("memory") &&
           QFileInfo(root + QStringLiteral("/cgroup.subtree_control")).isWritable();
}

bool DesktopResources::create(const QString &name, const DesktopBudget &budget, QString *error)
{
    static const QRegularExpression slug(QStringLiteral("\\A[A-Za-z0-9-]{1,80}\\z"));
    const QString root = delegatedRoot();
    if (active() || root.isEmpty() || !slug.match(name).hasMatch() ||
        !writeControl(root + QStringLiteral("/cgroup.subtree_control"), "+cpu +memory"))
        return fail(error, QStringLiteral("Cindro Core needs a delegated cgroup v2 CPU and memory subtree"));
    const QString path = root + QLatin1Char('/') + name;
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
    if (!active() || !writeControl(m_path + QStringLiteral("/cpu.max"), budget.cpuMaxValue()) ||
        !writeControl(m_path + QStringLiteral("/memory.max"), budget.memoryMaxValue()) ||
        !writeControl(m_path + QStringLiteral("/memory.swap.max"), "0"))
        return fail(error, QStringLiteral("could not enforce desktop CPU and memory limits"));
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

bool DesktopResources::freeze(bool frozen) const
{
    return active() && writeControl(m_path + QStringLiteral("/cgroup.freeze"), frozen ? "1" : "0");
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
    const auto stats = readControl(m_path + QStringLiteral("/cpu.stat")).split('\n');
    for (const auto &line : stats) {
        if (!line.startsWith("usage_usec "))
            continue;
        bool valid = false;
        const qint64 usage = line.mid(11).toLongLong(&valid);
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
