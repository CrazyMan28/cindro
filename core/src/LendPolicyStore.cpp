#include "jarvis/LendPolicyStore.h"
#include "jarvis/Config.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QSaveFile>

namespace jarvis {

QJsonObject DeviceLend::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("files"), files);
    o.insert(QStringLiteral("desktop"), desktop);
    o.insert(QStringLiteral("provider_computer"), providerComputer);
    o.insert(QStringLiteral("claude"), claude);
    o.insert(QStringLiteral("exec"), exec);
    o.insert(QStringLiteral("real"), real);
    o.insert(QStringLiteral("paused"), paused);
    o.insert(QStringLiteral("revision"), revision);
    o.insert(QStringLiteral("apps"), QJsonArray::fromStringList(apps));
    o.insert(QStringLiteral("approved_dirs"), QJsonArray::fromStringList(approvedDirs));
    o.insert(QStringLiteral("phone"), phone);
    o.insert(QStringLiteral("provider_environments"), providerEnvironments);
    return o;
}

static QStringList strList(const QJsonValue &v)
{
    QStringList out;
    for (const QJsonValue &x : v.toArray())
        if (x.isString() && !x.toString().isEmpty())
            out << x.toString();
    return out;
}

DeviceLend DeviceLend::fromJson(const QJsonObject &o)
{
    DeviceLend d;
    d.files = o.value(QStringLiteral("files")).toBool(false);
    d.desktop = o.value(QStringLiteral("desktop")).toBool(false);
    d.providerComputer = o.value(QStringLiteral("provider_computer")).toBool(false);
    d.claude = o.value(QStringLiteral("claude")).toBool(false);
    d.exec = o.value(QStringLiteral("exec")).toBool(false);
    d.real = o.value(QStringLiteral("real")).toString() == QStringLiteral("ask")
                 ? QStringLiteral("ask")
                 : QStringLiteral("never");
    d.paused = o.value(QStringLiteral("paused")).toBool(false);
    d.revision = o.value(QStringLiteral("revision")).toInteger();
    d.apps = strList(o.value(QStringLiteral("apps")));
    d.approvedDirs = strList(o.value(QStringLiteral("approved_dirs")));
    d.phone = o.value(QStringLiteral("phone")).toObject();
    d.providerEnvironments = o.value(QStringLiteral("provider_environments")).toObject();
    return d;
}

LendSettings DeviceLend::toRouter() const
{
    LendSettings l;
    l.files = files && !paused;
    l.desktop = desktop && !paused;
    l.claude = claude && !paused;
    l.real = paused ? QStringLiteral("never") : real;
    l.exec = exec && !paused;
    return l;
}

LendPolicyStore::LendPolicyStore(QString path)
    : m_path(path.isEmpty() ? Config::configDir() + QStringLiteral("/lend_policy.json") : std::move(path))
{
}

bool LendPolicyStore::load()
{
    QFile f(m_path);
    if (!f.exists())
        return true;
    if (!f.open(QIODevice::ReadOnly)) {
        m_lastError = f.errorString();
        return false;
    }
    const QJsonObject root = QJsonDocument::fromJson(f.readAll()).object();
    m_devices = root.value(QStringLiteral("devices")).toObject();
    return true;
}

bool LendPolicyStore::save() const
{
    QDir().mkpath(QFileInfo(m_path).absolutePath());
    QJsonObject root;
    root.insert(QStringLiteral("version"), 1);
    root.insert(QStringLiteral("devices"), m_devices);
    QSaveFile f(m_path);
    if (!f.open(QIODevice::WriteOnly)) {
        m_lastError = f.errorString();
        return false;
    }
    f.write(QJsonDocument(root).toJson(QJsonDocument::Indented));
    if (!f.commit()) {
        m_lastError = f.errorString();
        return false;
    }
    QFile::setPermissions(m_path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    return true;
}

DeviceLend LendPolicyStore::get(const QString &deviceId) const
{
    return DeviceLend::fromJson(m_devices.value(deviceId).toObject());
}

bool LendPolicyStore::set(const QString &deviceId, const QJsonObject &patch, QString *err)
{
    static const QStringList kBools = {QStringLiteral("files"), QStringLiteral("desktop"),
                                       QStringLiteral("claude"), QStringLiteral("exec"),
                                       QStringLiteral("paused"), QStringLiteral("provider_computer")};
    static const QStringList kLists = {QStringLiteral("apps"), QStringLiteral("approved_dirs")};
    if (deviceId.isEmpty()) {
        if (err)
            *err = QStringLiteral("device_id is required");
        return false;
    }
    QJsonObject cur = get(deviceId).toJson();
    for (auto it = patch.constBegin(); it != patch.constEnd(); ++it) {
        const QString &k = it.key();
        if (kBools.contains(k)) {
            if (!it.value().isBool()) {
                if (err)
                    *err = k + QStringLiteral(" must be true or false");
                return false;
            }
            cur.insert(k, it.value());
        } else if (kLists.contains(k)) {
            cur.insert(k, QJsonArray::fromStringList(strList(it.value())));
        } else if (k == QStringLiteral("real")) {
            const QString v = it.value().toString();
            if (v != QStringLiteral("ask") && v != QStringLiteral("never")) {
                if (err)
                    *err = QStringLiteral("real must be ask or never");
                return false;
            }
            cur.insert(k, v);
        } else if (k == QStringLiteral("phone") || k == QStringLiteral("provider_environments")) {
            if (!it.value().isObject() || it.value().toObject().size() > 48) {
                if (err)
                    *err = k + QStringLiteral(" must be an object with at most 48 categories");
                return false;
            }
            QJsonObject ph;
            const QJsonObject in = it.value().toObject();
            for (auto p = in.constBegin(); p != in.constEnd(); ++p) {
                const QString v = p.value().toString();
                if (v != QStringLiteral("off") && v != QStringLiteral("ask") && v != QStringLiteral("on")) {
                    if (err)
                        *err = k + QStringLiteral(" categories take off, ask or on");
                    return false;
                }
                ph.insert(p.key(), v);
            }
            cur.insert(k, ph);
        } else {
            if (err)
                *err = QStringLiteral("unknown lend setting: ") + k;
            return false;
        }
    }
    const auto previous = m_devices.value(deviceId);
    if (cur == get(deviceId).toJson())
        return true;
    cur.insert(QStringLiteral("revision"), get(deviceId).revision + 1);
    m_devices.insert(deviceId, DeviceLend::fromJson(cur).toJson());
    if (save())
        return true;
    if (previous.isUndefined())
        m_devices.remove(deviceId);
    else
        m_devices.insert(deviceId, previous);
    return false;
}

void LendPolicyStore::remove(const QString &deviceId)
{
    m_devices.remove(deviceId);
    save();
}

QJsonObject LendPolicyStore::toJson() const { return m_devices; }

} // namespace jarvis
