#include "ControlServer.h"
#include "jarvis/DataPaths.h"

#include <QFile>
#include <QDateTime>
#include <QStorageInfo>
#include <QTimer>
#include <algorithm>
#include <utility>

#ifdef Q_OS_WIN
#include <windows.h>
#endif

using namespace jarvis;
using namespace Qt::StringLiterals;

namespace {
constexpr int kLiveWidgetIntervalMs = 5000;

QJsonValue percentage(double used, double total)
{
    if (total <= 0 || used < 0 || used > total)
        return QJsonValue::Null;
    return qRound(1000.0 * used / total) / 10.0;
}

#ifdef Q_OS_LINUX
QByteArray procLine(const QString &path)
{
    QFile file(path);
    return file.open(QIODevice::ReadOnly) ? file.readLine(1024).simplified() : QByteArray();
}
#endif

QPair<quint64, quint64> cpuTimes()
{
#ifdef Q_OS_LINUX
    const auto fields = procLine(u"/proc/stat"_s).split(' ');
    if (fields.size() < 5 || fields.first() != "cpu")
        return {};
    quint64 total = 0;
    quint64 idle = 0;
    // user, nice, system, idle, iowait, irq, softirq, steal. Guest time
    // already counts toward user/nice, so do not add those final fields.
    for (qsizetype i = 1; i < qMin(qsizetype(9), fields.size()); ++i) {
        bool ok = false;
        const quint64 ticks = fields.at(i).toULongLong(&ok);
        if (!ok)
            return {};
        total += ticks;
        if (i == 4 || i == 5)
            idle += ticks;
    }
    return {total, idle};
#elif defined(Q_OS_WIN)
    FILETIME idle{}, kernel{}, user{};
    if (GetSystemTimes(&idle, &kernel, &user)) {
        const auto ticks = [](FILETIME t) { return quint64(t.dwHighDateTime) << 32 | t.dwLowDateTime; };
        return {ticks(kernel) + ticks(user), ticks(idle)};
    }
    return {};
#else
    return {};
#endif
}

QJsonValue memoryUse()
{
#ifdef Q_OS_LINUX
    QFile file(u"/proc/meminfo"_s);
    if (!file.open(QIODevice::ReadOnly))
        return QJsonValue::Null;
    const QByteArray data = file.read(8192);
    quint64 total = 0;
    std::optional<quint64> available;
    for (const QByteArray &line : data.split('\n')) {
        if (!line.startsWith("MemTotal:") && !line.startsWith("MemAvailable:"))
            continue;
        bool ok = false;
        const quint64 value = line.simplified().split(' ').value(1).toULongLong(&ok);
        if (!ok)
            continue;
        if (line.startsWith("MemTotal:"))
            total = value;
        else
            available = value;
    }
    if (available && *available <= total)
        return percentage(double(total - *available), double(total));
#elif defined(Q_OS_WIN)
    MEMORYSTATUSEX stat{};
    stat.dwLength = sizeof(stat);
    if (GlobalMemoryStatusEx(&stat))
        return percentage(double(stat.ullTotalPhys - stat.ullAvailPhys), double(stat.ullTotalPhys));
#endif
    return QJsonValue::Null;
}

QJsonValue uptime()
{
#ifdef Q_OS_LINUX
    bool ok = false;
    const double seconds = procLine(u"/proc/uptime"_s).split(' ').first().toDouble(&ok);
    return ok && seconds >= 0 ? QJsonValue(qRound64(seconds / 36) / 100.0) : QJsonValue(QJsonValue::Null);
#elif defined(Q_OS_WIN)
    return qRound64(double(GetTickCount64()) / 36000.0) / 100.0;
#else
    return QJsonValue::Null;
#endif
}

QString statusLabel(const QString &state)
{
    static const QHash<QString, QString> labels{{u"idle"_s, u"Available"_s}, {u"working"_s, u"Working"_s},
        {u"thinking"_s, u"Thinking"_s}, {u"tool"_s, u"Using tools"_s}, {u"asking"_s, u"Waiting for input"_s},
        {u"blocked"_s, u"Blocked"_s}, {u"approval"_s, u"Waiting for approval"_s}, {u"done"_s, u"Completed"_s},
        {u"offline"_s, u"Offline"_s}, {u"paused"_s, u"Paused"_s}, {u"alert"_s, u"Needs attention"_s},
        {u"talking"_s, u"Speaking"_s}, {u"listening"_s, u"Listening"_s}, {u"happy"_s, u"Completed"_s},
        {u"sleeping"_s, u"Idle"_s}, {u"surprised"_s, u"Needs attention"_s}};
    return labels.value(state, u"Unavailable"_s);
}
} // namespace

void ControlServer::observeChatWidgets(const QString &sessionId, bool refreshedDefinition)
{
    if (refreshedDefinition || !m_chatWidgetViews.contains(sessionId)) {
        const auto bindings = m_store.liveWidgetBindings(sessionId);
        if (bindings.isEmpty()) {
            m_chatWidgetViews.remove(sessionId);
            return;
        }
        m_chatWidgetViews[sessionId].bindings = bindings;
    }
    // A viewer may have just joined. Send the current state on the next tick
    // even when a sample matches the one that existing viewers already have.
    m_chatWidgetViews[sessionId].refresh = true;
    if (!m_chatWidgetTimer) {
        m_chatWidgetTimer = new QTimer(this);
        m_chatWidgetTimer->setInterval(kLiveWidgetIntervalMs);
        connect(m_chatWidgetTimer, &QTimer::timeout, this, &ControlServer::updateChatWidgetViews);
    }
    if (!m_chatWidgetTimer->isActive())
        m_chatWidgetTimer->start();
}

QJsonValue ControlServer::coreWidgetMetric(const QString &metric)
{
    if (metric == u"cpu_percent"_s) {
        const auto [total, idle] = cpuTimes();
        const quint64 previousTotal = std::exchange(m_lastWidgetCpuTotal, total);
        const quint64 previousIdle = std::exchange(m_lastWidgetCpuIdle, idle);
        if (previousTotal && total > previousTotal && idle >= previousIdle) {
            const auto elapsed = total - previousTotal;
            const auto idleElapsed = idle - previousIdle;
            if (elapsed >= idleElapsed)
                return percentage(double(elapsed - idleElapsed), double(elapsed));
        }
    } else if (metric == u"memory_percent"_s) {
        return memoryUse();
    } else if (metric == u"storage_percent"_s) {
        const QStorageInfo storage(dataDir());
        if (storage.isValid() && storage.isReady() && storage.bytesAvailable() >= 0)
            return percentage(double(storage.bytesTotal() - storage.bytesAvailable()), double(storage.bytesTotal()));
    } else if (metric == u"uptime_hours"_s) {
        return uptime();
    }
    return QJsonValue::Null;
}

QJsonObject ControlServer::coreResourceSummary()
{
    QJsonObject result;
    for (const auto &key : {u"cpu_percent"_s, u"memory_percent"_s, u"storage_percent"_s, u"uptime_hours"_s})
        result.insert(key, coreWidgetMetric(key));
    return result;
}

void ControlServer::updateChatWidgetViews()
{
    const auto active = desktopViewerScopes();
    const auto hasPopout = [&active](const QString &widgetId) {
        return active.contains(u"widget:"_s + widgetId);
    };
    for (auto it = m_chatWidgetViews.begin(); it != m_chatWidgetViews.end();) {
        const auto ids = it->bindings.keys();
        if (!active.contains(it.key()) && std::none_of(ids.cbegin(), ids.cend(), hasPopout))
            it = m_chatWidgetViews.erase(it);
        else
            ++it;
    }
    if (m_chatWidgetViews.isEmpty()) {
        m_chatWidgetTimer->stop();
        m_lastWidgetCpuTotal = m_lastWidgetCpuIdle = 0;
        m_liveChartSamples.clear();
        return;
    }

    // Sample each fixed source at most once per tick across all viewers/widgets.
    QJsonObject samples;
    const auto read = [this, &samples](const QString &source, const QString &sessionId) -> QJsonValue {
        if (source == u"bot.status"_s)
            return statusLabel(faceStateFor(sessionId, QDateTime::currentMSecsSinceEpoch()));
        if (samples.contains(source))
            return samples.value(source);
        QJsonValue value = QJsonValue::Null;
        if (source == u"core.cpu_samples"_s || source == u"core.memory_samples"_s) {
            const QString metric = source == u"core.cpu_samples"_s ? u"core.cpu_percent"_s : u"core.memory_percent"_s;
            if (!samples.contains(metric))
                samples.insert(metric, coreWidgetMetric(metric.mid(5)));
            auto &history = m_liveChartSamples[source];
            const QJsonValue point = samples.value(metric);
            if (point.isDouble()) {
                if (history.size() == 60)
                    history.removeFirst();
                history.append(point);
            }
            value = history;
        } else if (source.startsWith(u"core."_s)) {
            value = coreWidgetMetric(source.mid(5));
        }
        samples.insert(source, value);
        return value;
    };

    for (auto view = m_chatWidgetViews.begin(); view != m_chatWidgetViews.end(); ++view) {
        for (auto widget = view->bindings.constBegin(); widget != view->bindings.constEnd(); ++widget) {
            if (!active.contains(view.key()) && !hasPopout(widget.key()))
                continue;
            QJsonObject values;
            for (auto binding = widget->constBegin(); binding != widget->constEnd(); ++binding)
                values.insert(binding.key(), read(binding.value().toString(), view.key()));
            if (!view->refresh && view->values.value(widget.key()) == values)
                continue;
            view->values.insert(widget.key(), values);
            const NormalizedBrainEvent ev(NormalizedBrainEvent::Kind::WidgetState,
                {{u"card_id"_s, widget.key()}, {u"values"_s, values}});
            broadcastSessionEvent(view.key(), ev);
            emit sessionEvent(view.key(), ev);
        }
        view->refresh = false;
    }
}
