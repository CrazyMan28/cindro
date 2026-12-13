#include "ControlServer.h"

#include <QScopedValueRollback>
#include "DesktopToolCatalog.h"
#include "jarvis/ActionCanon.h"
#include "jarvis/Config.h"
#include "jarvis/DeviceProvider.h"
#include "jarvis/InjectionGuard.h"
#include "jarvis/Redactor.h"
#include "jarvis/WidgetSpec.h"

#include <QCryptographicHash>
#include <QFile>
#include <QImage>
#include <QSaveFile>

#include <QJsonDocument>
#include <QRegularExpression>
#include <QUuid>
#include <algorithm>
#include <sodium.h>

namespace jarvis {
namespace {

const auto remotePrefix = QStringLiteral("remote__");
const auto operationName = QStringLiteral("device.execute");

QString pinKey(const QString &deviceId)
{
    return QStringLiteral("device:") + deviceId + QStringLiteral("/*");
}

QString deviceGroup(const QString &deviceId)
{
    return QStringLiteral("device.") + deviceId;
}

const QString personalCoreMarker = QStringLiteral("personal_core");

QJsonObject remoteTarget(const SessionRow &row)
{
    if (row.providerDeviceId.isEmpty() || row.providerEnvironment.isEmpty())
        return {};
    return {{QStringLiteral("device_id"), row.providerDeviceId}, {QStringLiteral("environment"), row.providerEnvironment}};
}

bool knownDesktopTool(const QString &name)
{
    static const QSet<QString> names = [] {
        QSet<QString> result;
        for (const auto &entry : QJsonDocument::fromJson(kDesktopToolCatalog).array())
            result.insert(entry.toObject().value(QStringLiteral("name")).toString());
        // windows_terminal: shell.list/status/logs classify as routine reads;
        // run/start/input/cancel stay terminal-group mutations (PolicyEngine).
        for (const auto *shell : {"shell_list", "shell_run", "shell_start", "shell_status", "shell_logs", "shell_input", "shell_cancel"})
            result.insert(QLatin1String(shell));
        // coding: CLI coding workers (docs/CODING_WORKERS.md); only Core calls them.
        for (const auto *coding : {"coding_agents", "coding_sessions", "coding_start", "coding_send", "coding_allow",
                                   "coding_deny", "coding_stop", "coding_install", "coding_login"})
            result.insert(QLatin1String(coding));
        return result;
    }();
    return names.contains(name);
}

// What a model and the user should call each execution environment. Keeps
// "where did this run" unambiguous in tool descriptions, inventory and the
// activity log (e.g. "Run shell run on PC-01 — PowerShell/CMD on your Windows PC").
QString environmentLabel(const QString &environmentId)
{
    if (environmentId == QStringLiteral("windows_real"))
        return QStringLiteral("your physical Windows PC desktop");
    if (environmentId == QStringLiteral("windows_chrome"))
        return QStringLiteral("your personal Chrome on your Windows PC");
    if (environmentId == QStringLiteral("windows_terminal"))
        return QStringLiteral("PowerShell/CMD on your Windows PC");
    if (environmentId == QStringLiteral("windows_workspace"))
        return QStringLiteral("shared folders on your Windows PC");
    if (environmentId == QStringLiteral("windows_inventory"))
        return QStringLiteral("app and Office inventory of your Windows PC");
    if (environmentId == QStringLiteral("coding"))
        return QStringLiteral("coding agents (Claude Code, Codex, Cursor) on your computer");
    return environmentId;
}

// A short, plain place on the device for approval cards ("PowerShell", "your
// Chrome"). The approval card says "<bot> wants to run this on <device>
// (<place>)", so this must read naturally inside parentheses. For the terminal
// it names the exact shell the command runs in.
QString environmentPlace(const QString &environmentId, const QJsonObject &arguments)
{
    if (environmentId == QStringLiteral("windows_terminal")) {
        const QString shell = arguments.value(QStringLiteral("shell")).toString();
        QString place = QStringLiteral("the terminal");
        if (shell == QStringLiteral("powershell"))
            place = QStringLiteral("PowerShell");
        else if (shell == QStringLiteral("pwsh"))
            place = QStringLiteral("PowerShell 7");
        else if (shell == QStringLiteral("cmd"))
            place = QStringLiteral("CMD");
        else if (shell == QStringLiteral("bash"))
            place = QStringLiteral("Git Bash");
        else if (shell == QStringLiteral("wsl"))
            place = QStringLiteral("WSL");
        // Running as administrator belongs in the title, not only in the arguments.
        if (arguments.value(QStringLiteral("elevated")).toBool())
            place += QStringLiteral(", as administrator");
        return place;
    }
    if (environmentId == QStringLiteral("windows_chrome"))
        return QStringLiteral("your Chrome");
    if (environmentId == QStringLiteral("windows_real"))
        return QStringLiteral("your desktop");
    if (environmentId == QStringLiteral("windows_workspace"))
        return QStringLiteral("shared folders");
    if (environmentId == QStringLiteral("windows_inventory"))
        return QStringLiteral("app list");
    if (environmentId == QStringLiteral("coding"))
        return QStringLiteral("coding agents");
    return {};
}

// The plain words every surface shows for a device call, so the desktop card,
// the phone, notifications and the history all say the same thing:
//   title  "Cindro wants to run this on PC-01 (PowerShell)"  (while it waits)
//   action "Run a command on PC-01 (PowerShell)"             (denied, expired, ...)
//   done   "Ran a command on PC-01 (PowerShell)"             (completed)
struct RemoteActionWords {
    QString title, action, done;
};

RemoteActionWords remoteActionWords(const QString &tool, const QString &botName, const QString &deviceName,
                                    const QString &place, const QString &jobCommand = {})
{
    // A running command is named by its first line when Core knows it.
    const QString running = jobCommand.isEmpty() ? QStringLiteral("the running command")
                                                 : QStringLiteral("“%1”").arg(jobCommand);
    QString want, action, done;
    if (tool == QStringLiteral("shell_run") || tool == QStringLiteral("shell_start")) {
        want = QStringLiteral("run this");
        action = QStringLiteral("Run a command");
        done = QStringLiteral("Ran a command");
    } else if (tool == QStringLiteral("shell_input")) {
        want = QStringLiteral("type into ") + running;
        action = QStringLiteral("Type into ") + running;
        done = QStringLiteral("Typed into ") + running;
    } else if (tool == QStringLiteral("shell_cancel")) {
        want = QStringLiteral("stop ") + running;
        action = QStringLiteral("Stop ") + running;
        done = QStringLiteral("Stopped ") + running;
    } else {
        const QString words = QString(tool).replace(QLatin1Char('_'), QLatin1Char(' '));
        want = QStringLiteral("use “%1”").arg(words);
        action = QStringLiteral("Use “%1”").arg(words);
        done = QStringLiteral("Used “%1”").arg(words);
    }
    const QString where = place.isEmpty() ? QStringLiteral(" on %1").arg(deviceName)
                                          : QStringLiteral(" on %1 (%2)").arg(deviceName, place);
    return {QStringLiteral("%1 wants to %2").arg(botName, want) + where, action + where, done + where};
}

// The argument holding the typed command, shown to the user in a code box.
QString remoteCommandArgument(const QString &tool)
{
    if (tool == QStringLiteral("shell_run") || tool == QStringLiteral("shell_start"))
        return QStringLiteral("command");
    if (tool == QStringLiteral("shell_input"))
        return QStringLiteral("text");
    return {};
}

bool isRemoteControlTool(const QString &name)
{
    return name == QStringLiteral("list_devices") || name == QStringLiteral("select_target") ||
        name == QStringLiteral("wait_for_device") || name == QStringLiteral("use_personal_core") ||
        name == QStringLiteral("list_tools") || name == QStringLiteral("execute_tool");
}

bool isRemoteLifecycleTool(const QString &name)
{
    return name == QStringLiteral("real_desktop_begin") || name == QStringLiteral("real_desktop_end") ||
        name == QStringLiteral("browser_lend_begin") || name == QStringLiteral("browser_lend_end");
}

QJsonObject field(const char *type)
{
    return {{QStringLiteral("type"), QLatin1String(type)}};
}

QJsonObject gatewaySchema(const QString &name, const QString &description, const QJsonObject &properties,
                          const QStringList &required = {})
{
    return {{QStringLiteral("name"), name}, {QStringLiteral("description"), description},
        {QStringLiteral("inputSchema"), QJsonObject{{QStringLiteral("type"), QStringLiteral("object")},
            {QStringLiteral("properties"), properties}, {QStringLiteral("required"), QJsonArray::fromStringList(required)},
            {QStringLiteral("additionalProperties"), false}}}};
}

Response remoteError(const char *code, const char *message)
{
    return Response::failure(0, QLatin1String(code), QLatin1String(message));
}

Response uncertain()
{
    return remoteError("uncertain", "The device could not confirm the outcome. Check the device before attempting this operation again.");
}

QJsonObject untrustedPayload(const QJsonObject &object, const QByteArray &encoded)
{
    if (InjectionGuard::shouldGate(InjectionGuard::scanText(QString::fromUtf8(encoded))))
        return {{QStringLiteral("content_withheld"), true}};
    return object;
}

bool lendAllows(const DeviceLend &lend, const QJsonObject &environment, bool computerAllowed)
{
    const auto type = environment.value(QStringLiteral("type")).toString();
    const auto mode = lend.providerEnvironments.value(environment.value(QStringLiteral("id")).toString()).toString();
    return !lend.paused && ((type == QStringLiteral("isolated") && lend.desktop && computerAllowed &&
                            (mode == QStringLiteral("on") || mode == QStringLiteral("ask"))) ||
        (type == QStringLiteral("real") && lend.real == QStringLiteral("ask") && mode == QStringLiteral("ask") &&
         (computerAllowed || lend.providerComputer)) ||
        (type == QStringLiteral("native") && (mode == QStringLiteral("on") || mode == QStringLiteral("ask"))));
}

bool needsWorkspaceFiles(const QJsonObject &tool)
{
    return tool.value(QStringLiteral("permissions")).toArray().contains(QStringLiteral("workspace.files"));
}

bool lendsToolResources(const DeviceLend &lend, const QJsonObject &tool)
{
    return !needsWorkspaceFiles(tool) || (lend.files && !lend.approvedDirs.isEmpty());
}

QJsonValue modelSchema(const QJsonValue &value, const QString &refBase = QStringLiteral("#/properties/arguments/"))
{
    if (value.isArray()) {
        QJsonArray array;
        for (const auto &item : value.toArray())
            array.append(modelSchema(item, refBase));
        return array;
    }
    if (!value.isObject())
        return value;
    const auto object = value.toObject();
    QJsonObject result;
    static const QSet<QString> annotations{QStringLiteral("title"), QStringLiteral("description"), QStringLiteral("default"),
        QStringLiteral("examples"), QStringLiteral("$comment"), QStringLiteral("$id"), QStringLiteral("$schema")};
    for (auto it = object.constBegin(); it != object.constEnd(); ++it) {
        if (annotations.contains(it.key()))
            continue;
        if (it.key() == QStringLiteral("properties") || it.key() == QStringLiteral("$defs") ||
            it.key() == QStringLiteral("patternProperties") || it.key() == QStringLiteral("definitions")) {
            QJsonObject fields;
            const auto propertyMap = it.value().toObject();
            for (auto field = propertyMap.constBegin(); field != propertyMap.constEnd(); ++field)
                fields.insert(field.key(), modelSchema(field.value(), refBase));
            result.insert(it.key(), fields);
        } else if (it.key() == QStringLiteral("$ref")) {
            result.insert(it.key(), refBase + it.value().toString().mid(2));
        } else {
            result.insert(it.key(), modelSchema(it.value(), refBase));
        }
    }
    return result;
}

QJsonObject findTool(const QJsonObject &environment, const QString &name)
{
    for (const auto &entry : environment.value(QStringLiteral("tools")).toArray())
        if (entry.toObject().value(QStringLiteral("name")) == name)
            return entry.toObject();
    return {};
}

} // namespace

bool ControlServer::providerOwnerAvailable(const QString &deviceId) const
{
    const auto owner = m_toolPins.value(pinKey(deviceId)).toObject().value(QStringLiteral("owner_client")).toString();
    if (owner.isEmpty()) return true; // legacy administrator-enrolled provider
    if (localProviderHost() && owner == localProviderOwnerId())
        return true; // standalone: this computer's own desktop app owns its provider
    const auto row = m_deviceReg.get(owner);
    return row && row->role == QStringLiteral("client") && allowsLauncherPreview(owner);
}

bool ControlServer::consumeProviderPairCode(const QString &code)
{
    if (!hostsDeviceProviders() || m_emergency.isEngaged() ||
        !m_pairing.consume(code, providerPairCode(code) && !m_pairing.context(code).contains(QStringLiteral("device_id"))))
        return false;
    m_pairCodeRole.remove(code);
    return true;
}

bool ControlServer::rotateDeviceProvider(const QString &id, const QString &code, const QByteArray &key)
{
    const auto scope = m_pairing.context(code);
    if (m_shuttingDown || !hostsDeviceProviders() ||
        !m_pairing.consume(code, scope.value(QStringLiteral("role")) == QStringLiteral("provider") &&
                                scope.value(QStringLiteral("device_id")) == id))
        return false;
    m_pairCodeRole.remove(code);
    if (!m_deviceReg.rotateProviderKey(id, scope.value(QStringLiteral("credential_revision")).toInteger(-1), key))
        return false;
    const auto old = m_deviceProviders.value(id);
    disconnectDeviceProvider(id, old.generation);
    if (old.close)
        old.close();
    m_audit.record(QStringLiteral("devices.rotate_provider"), true, QStringLiteral("high"), id, {}, true);
    return true;
}

QString ControlServer::connectDeviceProvider(const QString &deviceId, std::function<bool(const QJsonObject &)> send,
                                             std::function<void()> close)
{
    const auto device = m_deviceReg.get(deviceId);
    if (!hostsDeviceProviders() || m_emergency.isEngaged() || m_shuttingDown ||
        !device || device->role != QStringLiteral("provider") || !providerOwnerAvailable(deviceId) || !allowsLauncherPreview(deviceId))
        return {};
    const QString generation = QUuid::createUuid().toString(QUuid::Id128);
    if (const auto previous = m_deviceProviders.value(deviceId); previous.close) {
        disconnectDeviceProvider(deviceId, previous.generation);
        previous.close();
    }
    if (!device->machineId.isEmpty()) {
        for (const auto &other : m_deviceReg.list()) {
            if (other.id == deviceId || other.role != QStringLiteral("provider") || other.machineId != device->machineId)
                continue;
            const auto sibling = m_deviceProviders.value(other.id);
            if (sibling.close) {
                disconnectDeviceProvider(other.id, sibling.generation);
                sibling.close();
            }
        }
    }
    m_deviceProviders.insert(deviceId, {generation, {}, QDateTime::currentMSecsSinceEpoch(), std::move(send), std::move(close)});
    remoteDeviceChanged(deviceId);
    return generation;
}

void ControlServer::disconnectDeviceProvider(const QString &deviceId, const QString &generation)
{
    const auto provider = m_deviceProviders.constFind(deviceId);
    if (provider == m_deviceProviders.cend() || generation != provider->generation)
        return;
    revokeRemoteLeases(deviceId);
    revokeRemoteCalls(deviceId);
    m_deviceProviders.remove(deviceId);
    codingDeviceOffline(deviceId);
    remoteDeviceChanged(deviceId);
}

void ControlServer::remoteDeviceChanged(const QString &deviceId)
{
    const auto provider = m_deviceProviders.constFind(deviceId);
    announceDevicesChanged(deviceId, provider == m_deviceProviders.cend() ? QStringLiteral("offline") :
                           provider->report.isEmpty() ? QStringLiteral("connecting") : QStringLiteral("online"));
    notifyGatewayToolsChanged();
    scheduleActionPump();
}

bool ControlServer::deviceProviderFrame(const QString &deviceId, const QString &generation, const QJsonObject &frame)
{
    auto provider = m_deviceProviders.find(deviceId);
    if (provider == m_deviceProviders.end() || provider->generation != generation || !providerOwnerAvailable(deviceId) || !allowsLauncherPreview(deviceId) ||
        m_shuttingDown || m_emergency.isEngaged() || !m_deviceReg.get(deviceId))
        return false;
    const QString type = frame.value(QStringLiteral("type")).toString();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    provider->lastSeen = now;
    if (type == QStringLiteral("report")) {
        if (now - provider->lastReport < 200)
            return false;
        provider->lastReport = now;
        const auto report = deviceProviderReport(frame.value(QStringLiteral("report")).toObject());
        if (!report || !m_deviceReg.setProviderReport(deviceId, *report, now))
            return false;
        if (*report != provider->report) {
            provider->report = *report;
            // Availability can change during an authorized lifecycle operation.
            // Invalidate only Actions whose own schema or authority changed.
            for (const auto &id : m_remoteCalls.keys()) {
                const auto pending = m_remoteCalls.value(id);
                if (pending.deviceId != deviceId)
                    continue;
                const auto action = m_actions.get(id);
                if (!action || !remoteDeviceResultAllowed(*action)) {
                    sendRemoteCancel(id);
                    m_remoteCalls.remove(id);
                    pending.complete(uncertain());
                }
            }
            remoteDeviceChanged(deviceId);
        }
        return true;
    }
    if (type == QStringLiteral("heartbeat")) {
        if (provider->report.isEmpty())
            return false;
        return m_deviceReg.setProviderReport(deviceId, provider->report, now) &&
            provider->send({{QStringLiteral("type"), QStringLiteral("heartbeat")}});
    }
    if (type == QStringLiteral("receipts")) {
        const auto receipts = frame.value(QStringLiteral("receipts")).toArray();
        if (provider->report.isEmpty() || provider->receiptsReceived || receipts.size() > 64)
            return false;
        provider->receiptsReceived = true;
        for (const auto &value : receipts) {
            const auto receipt = value.toObject();
            const auto action = m_actions.get(receipt.value(QStringLiteral("operation_id")).toString());
            if (!action || action->status != QStringLiteral("uncertain") || !remoteDeviceResultAllowed(*action))
                continue;
            const auto dispatched = action->details.value(QStringLiteral("remote_dispatch")).toObject();
            const auto status = receipt.value(QStringLiteral("status")).toString();
            if (dispatched.value(QStringLiteral("device_id")) != deviceId ||
                dispatched.value(QStringLiteral("digest")) != receipt.value(QStringLiteral("digest")) ||
                dispatched.value(QStringLiteral("generation")) != receipt.value(QStringLiteral("generation")) ||
                (status != QStringLiteral("completed") && status != QStringLiteral("failed") && status != QStringLiteral("canceled")))
                continue;
            const QJsonObject result{{QStringLiteral("receipt_confirmed"), true}, {QStringLiteral("result_available"), false}};
            if (m_actions.finish(*action, status, result, {}, now))
                if (const auto updated = m_actions.get(action->id))
                    publishAction(*updated);
        }
        scheduleActionPump();
        return true;
    }
    if (type == QStringLiteral("event")) // protocol 1.1 (DeviceServer advertises features:["events"])
        return codingEventFrame(deviceId, frame.value(QStringLiteral("event")).toObject());
    if (type != QStringLiteral("result") && type != QStringLiteral("progress"))
        return false;
    const QString id = frame.value(QStringLiteral("operation_id")).toString();
    const auto pending = m_remoteCalls.value(id);
    if (!pending.complete || pending.deviceId != deviceId || pending.generation != generation ||
        pending.digest != frame.value(QStringLiteral("digest")).toString())
        return true; // late, duplicate or mismatched receipt
    const auto action = m_actions.get(id);
    if (!action || !remoteDeviceResultAllowed(*action)) {
        m_remoteCalls.remove(id);
        pending.complete(uncertain());
        return true;
    }
    if (type == QStringLiteral("progress")) {
        const auto progress = frame.value(QStringLiteral("progress")).toObject();
        const auto encoded = QJsonDocument(progress).toJson(QJsonDocument::Compact);
        if (now - pending.lastProgress >= 250 && !progress.isEmpty() && encoded.size() <= 4096) {
            m_remoteCalls[id].lastProgress = now;
            m_actions.recordProgress(id, {{QStringLiteral("provenance"), QStringLiteral("untrusted_device_result")},
                {QStringLiteral("progress"), redactNativeToolResult(untrustedPayload(progress, encoded))}}, now);
        }
        return true;
    }
    m_remoteCalls.remove(id);
    const auto status = frame.value(QStringLiteral("status")).toString();
    const auto result = frame.value(QStringLiteral("result"));
    auto data = result.toObject();
    const auto image = data.take(QStringLiteral("mcp_image"));
    const auto encoded = QJsonDocument(data).toJson(QJsonDocument::Compact);
    if (status == QStringLiteral("completed") && result.isObject() && encoded.size() <= 180000) {
        const auto payload = untrustedPayload(data, encoded);
        QJsonObject outcome{{QStringLiteral("provenance"), QStringLiteral("untrusted_device_result")},
            {QStringLiteral("device_id"), deviceId}, {QStringLiteral("data"), payload}};
        if (!image.isUndefined()) {
            const auto item = image.toObject();
            const auto blob = item.value(QStringLiteral("data")).toString();
            if (item.size() != 2 || item.value(QStringLiteral("mimeType")) != QStringLiteral("image/png") ||
                blob.size() > 1360000 || m_remoteActionImages.size() >= 16) {
                pending.complete(uncertain());
                return true;
            }
            const auto png = QByteArray::fromBase64Encoding(blob.toLatin1(), QByteArray::AbortOnBase64DecodingErrors);
            if (!png || !WidgetSpec::isBoundedPng(png.decoded, 4096, 4 * 1024 * 1024) ||
                QImage::fromData(png.decoded, "PNG").isNull()) {
                pending.complete(uncertain());
                return true;
            }
            m_remoteActionImages.insert(id, png.decoded);
            QTimer::singleShot(300000, this, [this, id] { m_remoteActionImages.remove(id); });
            outcome.insert(QStringLiteral("image_captured"), true);
        }
        pending.complete(Response::success(0, outcome));
    } else if (status == QStringLiteral("failed")) {
        // A provider result is untrusted. Select fixed copy by a small refusal
        // code allowlist; never expose arbitrary backend exception/credential text.
        const QString refusal = data.value(QStringLiteral("error")).toObject().value(QStringLiteral("code")).toString();
        if (refusal == QStringLiteral("local_consent_denied"))
            pending.complete(remoteError("local_consent_denied", "Local desktop or browser consent was not approved on the Windows computer. Signed Core approval does not approve that local dialog. Start a new operation to request local consent again."));
        else if (refusal == QStringLiteral("local_consent_expired"))
            pending.complete(remoteError("local_consent_expired", "The signed request expired before Windows could request local consent. Start a new operation to request consent again."));
        else if (refusal == QStringLiteral("local_desktop_unavailable"))
            pending.complete(remoteError("local_desktop_unavailable", "Windows desktop lending is unavailable or its interactive desktop is locked. Unlock the computer and check This computer sharing before retrying."));
        else if (refusal == QStringLiteral("local_control_unavailable"))
            pending.complete(remoteError("local_control_unavailable", "This task has no active local desktop or browser control lease. Call the begin tool again: if the person already approved this bot, Windows does not ask again."));
        else if (refusal == QStringLiteral("local_user_active"))
            pending.complete(remoteError("local_user_active", "The person is using the Windows computer right now, so Cindro did not take control. Their earlier approval still stands: wait a little, then call the begin tool again."));
        else
            pending.complete(remoteError("device_failure", "The device reported that the operation failed. Check for partial effects before retrying."));
    } else if (status == QStringLiteral("canceled")) {
        pending.complete(remoteError("remote_canceled", "The provider confirmed cancellation."));
    } else {
        pending.complete(uncertain());
    }
    return true;
}

bool ControlServer::sendRemoteCancel(const QString &actionId)
{
    const auto pending = m_remoteCalls.value(actionId);
    const auto provider = m_deviceProviders.value(pending.deviceId);
    return pending.complete && provider.send && provider.generation == pending.generation &&
        provider.send({{QStringLiteral("type"), QStringLiteral("cancel")}, {QStringLiteral("operation_id"), actionId},
                       {QStringLiteral("digest"), pending.digest}});
}

QByteArray ControlServer::takeRemoteActionImage(const QString &sessionId, const QString &actionId)
{
    if (!m_remoteActionImages.contains(actionId))
        return {};
    const auto action = m_actions.get(actionId);
    if (!action || action->sessionId != sessionId || action->status != QStringLiteral("completed") ||
        !remoteDeviceResultAllowed(*action))
        return {};
    return m_remoteActionImages.take(actionId);
}

void ControlServer::revokeRemoteLeases(const QString &deviceId, const QString &sessionId)
{
    for (auto it = m_deviceProviders.begin(); it != m_deviceProviders.end(); ++it)
        if (deviceId.isEmpty() || it.key() == deviceId)
            it->send({{QStringLiteral("type"), QStringLiteral("revoke")}, {QStringLiteral("session_id"), sessionId}});
}

void ControlServer::revokeRemoteCalls(const QString &deviceId, const QString &sessionId)
{
    for (const auto &id : m_remoteActionImages.keys()) {
        const auto action = m_actions.get(id);
        const auto binding = action ? action->details.value(QStringLiteral("remote_dispatch")).toObject() : QJsonObject();
        if (!action || ((deviceId.isEmpty() || binding.value(QStringLiteral("device_id")) == deviceId) &&
                        (sessionId.isEmpty() || action->sessionId == sessionId)))
            m_remoteActionImages.remove(id);
    }
    for (const auto &id : m_remoteCalls.keys()) {
        const auto call = m_remoteCalls.value(id);
        if (!deviceId.isEmpty() && call.deviceId != deviceId)
            continue;
        if (!sessionId.isEmpty()) {
            const auto action = m_actions.get(id);
            if (!action || action->sessionId != sessionId)
                continue;
        }
        sendRemoteCancel(id);
        m_remoteCalls.remove(id);
        call.complete(uncertain());
    }
}

QString ControlServer::remoteDeviceGrant(const SessionRow &row, const QString &deviceId)
{
    const auto bot = deviceBotFor(row);
    if (!bot || !hostsDeviceProviders() || m_policy.corrupt() || m_emergency.isEngaged() || m_shuttingDown ||
        m_userStopped.contains(row.id) || !providerOwnerAvailable(deviceId) || !allowsLauncherPreview(deviceId) || !m_deviceReg.get(deviceId) ||
        m_sessionProfile.value(row.id).chatOnly)
        return {};
    const auto group = deviceGroup(deviceId);
    if (m_policy.revoked().contains(bot->id + QLatin1Char(':') + group) ||
        m_policy.revoked().contains(bot->id + QStringLiteral(":*")))
        return {};
    const auto allowed = m_policy.grants().value(bot->id).value(group);
    if (allowed != QStringLiteral("y") && allowed != QStringLiteral("a"))
        return {};
    auto access = nativeToolAction(row, QStringLiteral("device.status.read"), {});
    access.target = QStringLiteral("device:") + deviceId;
    return decideAction(access, row.id, true).decision == QStringLiteral("deny") ? QString() : allowed;
}

void ControlServer::releaseRemoteTarget(const SessionRow &row)
{
    revokeRemoteLeases({}, row.id);
    revokeRemoteCalls({}, row.id);
    // Include old awaiting approvals, not only the most recent history page.
    // Switching back must never revive authority from a previous selection.
    for (const auto &action : m_actions.activeForSession(row.id))
        if (action.tool.startsWith(remotePrefix))
            dispatchActions({0, QStringLiteral("action.cancel"), {{QStringLiteral("action_id"), action.id}}}, row.id);
}

QJsonObject ControlServer::remoteDeviceEnvironment(const QJsonObject &report, const QString &environment) const
{
    for (const auto &entry : report.value(QStringLiteral("environments")).toArray())
        if (entry.toObject().value(QStringLiteral("id")) == environment)
            return entry.toObject();
    return {};
}

Decision ControlServer::decideRemoteDeviceOperation(const CanonicalAction &transport, const QString &sessionId,
                                                     bool dryRun, bool *judgePending)
{
    const auto transportDecision = decideAction(transport, sessionId, true);
    if (transportDecision.decision == QStringLiteral("deny") ||
        (transportDecision.decision == QStringLiteral("ask") &&
         transportDecision.layer != QStringLiteral("classifier") &&
         transportDecision.layer != QStringLiteral("fail_closed")))
        return transportDecision; // explicit transport rules/consent cannot be discarded

    auto operation = transport;
    operation.tool = desktopPolicyName(transport.args.value(QStringLiteral("tool")).toString());
    operation.opaqueOperation = !knownDesktopTool(transport.args.value(QStringLiteral("tool")).toString());
    operation.args = transport.args.value(QStringLiteral("arguments")).toObject();
    // Bind semantic review to the exact enrolled identity, schema, permissions,
    // task and requested bytes. A lease/catalog change invalidates the cache.
    operation.args.insert(QStringLiteral("device_authorization_binding"), transport.hash());
    // Use the same operation identity as local desktop tools for policy cuts.
    // The separate device grant and signed transport approval still apply.
    const auto decision = decideAction(operation, sessionId, dryRun);
    if (judgePending)
        *judgePending = m_judgeProfile && !m_policy.judgeShadow() &&
            m_judgeInflight.contains(judgeKey(operation.hash(), decision.policyRev, sessionId));
    return decision;
}

QJsonArray ControlServer::remoteDeviceInventory(const SessionRow *row)
{
    QJsonArray inventory;
    for (const auto &device : m_deviceReg.list()) {
        const auto id = device.id;
        const bool providerDevice = device.role == QStringLiteral("provider");
        const auto live = m_deviceProviders.value(id);
        const auto report = live.report.isEmpty() ? device.providerReport : live.report;
        const auto hash = report.isEmpty() ? QString() : deviceProviderManifestHash(report);
        const auto pin = m_toolPins.value(pinKey(id)).toObject();
        const bool pinned = !hash.isEmpty() && pin.value(QStringLiteral("schema_hash")) == hash;
        const auto grant = row ? remoteDeviceGrant(*row, id) : QString();
        if (row && grant.isEmpty())
            continue;
        const auto lend = m_lend.get(id);
        const bool connected = !live.generation.isEmpty();
        const bool healthy = providerDevice ? connected : m_deviceLive.value(id).online;
        QJsonArray environments;
        int readyTools = 0;
        for (const auto &entry : report.value(QStringLiteral("environments")).toArray()) {
            auto environment = entry.toObject();
            const auto environmentId = environment.value(QStringLiteral("id")).toString();
            const auto target = QStringLiteral("device:") + id + QLatin1Char('/') + environmentId;
            if (row && environmentId == QLatin1String(kCodingEnvironment))
                continue; // only Core drives coding agents (start_job with agent)
            if (row) {
                auto access = nativeToolAction(*row, QStringLiteral("device.status.read"), {});
                access.target = target;
                if (decideAction(access, row->id, true).decision == QStringLiteral("deny"))
                    continue;
            }
            const bool lent = lendAllows(lend, environment, m_settings.letJarvisUseComputer());
            QJsonArray tools;
            int environmentReady = 0;
            for (const auto &item : environment.value(QStringLiteral("tools")).toArray()) {
                auto tool = item.toObject();
                const auto name = tool.value(QStringLiteral("name")).toString();
                if (row && isRemoteControlTool(name))
                    continue;
                bool authorized = lent && lendsToolResources(lend, tool) && !m_emergency.isEngaged() && allowsLauncherPreview(id);
                if (row && authorized) {
                    auto preview = nativeToolAction(*row, operationName, {{QStringLiteral("tool"), name}});
                    preview.target = target;
                    authorized = decideRemoteDeviceOperation(preview, row->id, true).decision != QStringLiteral("deny");
                }
                const bool ready = connected && !live.report.isEmpty() && pinned && authorized &&
                    !isRemoteControlTool(name) && tool.value(QStringLiteral("available")).toBool();
                environmentReady += ready;
                tool.insert(QStringLiteral("schema_hash"), deviceProviderToolHash(tool));
                tool.insert(QStringLiteral("state"), !authorized ? QStringLiteral("denied") : !healthy ? QStringLiteral("offline") :
                    live.report.isEmpty() ? QStringLiteral("connecting") : !pinned ? QStringLiteral("quarantined") :
                    ready ? QStringLiteral("ready") : QStringLiteral("unavailable"));
                if (ready)
                    tool.insert(QStringLiteral("approval"), QStringLiteral("signed_action_required"));
                if (row) {
                    tool.remove(QStringLiteral("description"));
                    tool.remove(QStringLiteral("inputSchema"));
                    tool.remove(QStringLiteral("outputSchema"));
                    tool.remove(QStringLiteral("dependencies"));
                    tool.remove(QStringLiteral("permissions"));
                    tool.remove(QStringLiteral("constraints"));
                }
                tools.append(tool);
            }
            environment.insert(QStringLiteral("tools"), tools);
            const bool realEnvironment = environment.value(QStringLiteral("type")) == QStringLiteral("real");
            environment.insert(QStringLiteral("local_consent_required"), realEnvironment);
            if (realEnvironment) environment.insert(QStringLiteral("consent_scope"), QStringLiteral("task_lease"));
            if (report.value(QStringLiteral("provider")) == QStringLiteral("windows") && realEnvironment) {
                if (environmentId == QStringLiteral("windows_real"))
                    environment.insert(QStringLiteral("consent_tool"), remotePrefix + QStringLiteral("real_desktop_begin"));
                else if (environmentId == QStringLiteral("windows_chrome"))
                    environment.insert(QStringLiteral("consent_tool"), remotePrefix + QStringLiteral("browser_lend_begin"));
            }
            if (report.value(QStringLiteral("provider")) == QStringLiteral("windows") &&
                environmentId == QStringLiteral("windows_terminal"))
                environment.insert(QStringLiteral("description"), QStringLiteral(
                    "PowerShell/CMD/Git Bash/WSL on the user's physical Windows PC (shell_run, shell_start, shell_logs). "
                    "Commands run with the user's rights; administrator elevation needs the user's local opt-in and a UAC approval."));
            environment.insert(QStringLiteral("ready_tools"), environmentReady);
            environment.insert(QStringLiteral("label"), environmentLabel(environmentId));
            readyTools += environmentReady;
            environments.append(environment);
        }
        QJsonObject info{{QStringLiteral("device_id"), id}, {QStringLiteral("name"), Redactor::redact(device.name)},
            {QStringLiteral("platform"), device.platform}, {QStringLiteral("kind"), device.kind},
            {QStringLiteral("physical_id"), device.machineId}, {QStringLiteral("provider"), report.value(QStringLiteral("provider"))},
            {QStringLiteral("provider_version"), report.value(QStringLiteral("version"))}, {QStringLiteral("protocol_version"), providerDevice ? 1 : 0},
            {QStringLiteral("online"), healthy}, {QStringLiteral("state"), healthy ?
                (providerDevice && live.report.isEmpty() ? QStringLiteral("connecting") : QStringLiteral("online")) : QStringLiteral("offline")},
            {QStringLiteral("last_seen"), qMax(qMax(live.lastSeen, device.providerSeen), device.lastSeen)},
            {QStringLiteral("ready_tools"), readyTools}, {QStringLiteral("environments"), environments}};
        if (row) {
            for (const auto &key : {QStringLiteral("name"), QStringLiteral("platform"), QStringLiteral("kind"),
                                    QStringLiteral("provider"), QStringLiteral("provider_version")}) {
                const auto value = info.value(key).toString().left(120);
                info.insert(key, InjectionGuard::shouldGate(InjectionGuard::scanText(value))
                    ? QStringLiteral("[withheld]") : Redactor::redact(value));
            }
        }
        if (!row && providerDevice) {
            info.insert(QStringLiteral("manifest_hash"), hash);
            info.insert(QStringLiteral("pinned"), pinned);
            info.insert(QStringLiteral("stopped"), m_kills.isKilled(QStringLiteral("device"), id));
            info.insert(QStringLiteral("grant_group"), deviceGroup(id));
            info.insert(QStringLiteral("lend"), lend.toJson());
            QJsonArray running;
            for (auto it = m_remoteCalls.cbegin(); it != m_remoteCalls.cend(); ++it)
                if (it->deviceId == id)
                    running.append(it.key());
            info.insert(QStringLiteral("running_operations"), running);
            QJsonObject grants, grantOrigins;
            const auto all = m_policy.grants();
            for (auto it = all.cbegin(); it != all.cend(); ++it)
                if (it.value().contains(deviceGroup(id))) {
                    grants.insert(it.key(), it.value().value(deviceGroup(id)));
                    grantOrigins.insert(it.key(), m_policy.agentGrantOrigin(it.key(), deviceGroup(id)));
                }
            info.insert(QStringLiteral("grants"), grants);
            info.insert(QStringLiteral("grant_origins"), grantOrigins);
        }
        inventory.append(info);
    }
    return inventory;
}

// This endpoint grants authority only over a provider whose private key is
// present on the authenticated client. It never promotes the client to admin.
Response ControlServer::configureOwnDeviceProvider(const Request &req)
{
    const auto actor = currentActor();
    // Standalone Windows: the local desktop app (the administrator on this
    // computer's own control socket) owns the provider this daemon hosts over
    // loopback. On Core the owner is the authenticated paired Windows app.
    const bool localOwner = localProviderHost() && actor == QStringLiteral("admin");
    const auto clientId = localOwner ? localProviderOwnerId()
                                     : actor.startsWith(QStringLiteral("device:")) ? actor.mid(7) : QString();
    const auto client = m_deviceReg.get(clientId);
    const QString ownerName = localOwner ? QStringLiteral("This computer") : client ? client->name : QString();
    const auto fail = [&req](const char *code, const char *message) {
        return Response::failure(req.id, QLatin1String(code), QLatin1String(message));
    };
    if (!localOwner && (!m_config.isServer() || !client || client->role != QStringLiteral("client") || client->platform != QStringLiteral("windows")))
        return fail("forbidden", "Configure this computer from its paired Windows app.");
    QJsonArray bots;
    for (const auto &bot : m_team.bots(false, false))
        if (bot.kind != QStringLiteral("worker"))
            bots.append(QJsonObject{{QStringLiteral("id"), bot.id}, {QStringLiteral("name"), bot.name}});
    const auto status = [&]() {
        QJsonArray devices;
        for (const auto &entry : remoteDeviceInventory()) {
            const auto id = entry.toObject().value(QStringLiteral("device_id")).toString();
            const auto pin = m_toolPins.value(pinKey(id)).toObject();
            if (pin.value(QStringLiteral("owner_client")) == clientId) {
                auto device = entry.toObject();
                device.insert(QStringLiteral("setup_revision"), pin.value(QStringLiteral("setup_revision")));
                devices.append(device);
            }
        }
        return Response::success(req.id, {{QStringLiteral("devices"), devices}, {QStringLiteral("bots"), bots}});
    };
    if (req.method == QStringLiteral("mcp.provider.self.status"))
        return status();
    const auto p = req.params;
    if (req.method == QStringLiteral("mcp.provider.self.configure") &&
        (m_shuttingDown || !allowsLauncherPreview(clientId)))
        return fail("stopped", "This paired app is stopped by Core security controls.");
    if (req.method == QStringLiteral("mcp.provider.self.reset")) {
        // Withdrawal needs the authenticated owner app, even when its local
        // provider credential is damaged. It can never grant or affect a peer.
        const auto requested = p.value(QStringLiteral("device_id")).toString();
        const auto owner = m_toolPins.value(pinKey(requested)).toObject().value(QStringLiteral("owner_client")).toString();
        const auto legacy = m_deviceReg.get(requested);
        const auto key = QByteArray::fromBase64(p.value(QStringLiteral("public_key")).toString().toLatin1());
        const auto proof = QByteArray::fromBase64(p.value(QStringLiteral("proof")).toString().toLatin1());
        const bool legacyOwned = owner.isEmpty() && legacy && legacy->role == QStringLiteral("provider") && legacy->pubkey == key &&
            m_deviceReg.verify(requested, QByteArrayLiteral("cindro-provider-owner-v1\0") + clientId.toUtf8() + '\0' + requested.toUtf8(), proof);
        if (!requested.isEmpty() && owner != clientId && !legacyOwned)
            return fail("forbidden", "Only this computer's owner can reset its sharing.");
        const auto devices = remoteDeviceInventory();
        for (const auto &entry : devices) {
            const auto id = entry.toObject().value(QStringLiteral("device_id")).toString();
            if ((!requested.isEmpty() && id != requested) ||
                (m_toolPins.value(pinKey(id)).toObject().value(QStringLiteral("owner_client")) != clientId &&
                 !(legacyOwned && id == requested))) continue;
            const auto revoked = handleDevicesRevoke({req.id, QStringLiteral("devices.revoke"), {{QStringLiteral("id"), id}}});
            if (!revoked.ok) return revoked;
        }
        return status();
    }
    static const QSet<QString> fields{QStringLiteral("device_id"), QStringLiteral("public_key"), QStringLiteral("proof"),
        QStringLiteral("report"), QStringLiteral("sync_only"), QStringLiteral("enabled"), QStringLiteral("environments"),
        QStringLiteral("bots"), QStringLiteral("directories"), QStringLiteral("rotation"), QStringLiteral("setup_revision")};
    for (auto it = p.constBegin(); it != p.constEnd(); ++it)
        if (!fields.contains(it.key())) return fail("bad_request", "Unknown sharing setting.");
    static const QRegularExpression deviceIdPattern(QStringLiteral("\\A[0-9a-f]{16}\\z"));
    if (!deviceIdPattern.match(p.value(QStringLiteral("device_id")).toString()).hasMatch() ||
        !p.value(QStringLiteral("sync_only")).isBool() || p.value(QStringLiteral("bots")).toArray().size() > 32)
        return fail("bad_request", "Invalid computer identity or bot selection.");
    const auto id = p.value(QStringLiteral("device_id")).toString();
    const auto key = QByteArray::fromBase64(p.value(QStringLiteral("public_key")).toString().toLatin1(), QByteArray::AbortOnBase64DecodingErrors);
    const auto proof = QByteArray::fromBase64(p.value(QStringLiteral("proof")).toString().toLatin1(), QByteArray::AbortOnBase64DecodingErrors);
    const auto message = QByteArrayLiteral("cindro-provider-owner-v1\0") + clientId.toUtf8() + '\0' + id.toUtf8();
    if (key.size() != crypto_sign_PUBLICKEYBYTES || proof.size() != crypto_sign_BYTES ||
        crypto_sign_verify_detached(reinterpret_cast<const unsigned char *>(proof.constData()),
            reinterpret_cast<const unsigned char *>(message.constData()), static_cast<unsigned long long>(message.size()),
            reinterpret_cast<const unsigned char *>(key.constData())) != 0)
        return fail("forbidden", "This computer could not prove ownership of its lending identity.");
    const auto device = m_deviceReg.get(id);
    auto pin = m_toolPins.value(pinKey(id)).toObject();
    const bool syncOnly = p.value(QStringLiteral("sync_only")).toBool();
    const auto setupRevision = p.value(QStringLiteral("setup_revision")).toInteger(-1);
    const bool missingOwnedRow = !device && pin.value(QStringLiteral("owner_client")) == clientId &&
        !pin.value(QStringLiteral("setup_incomplete")).toBool();
    if (setupRevision < 0 || ((pin.value(QStringLiteral("revoked")).toBool() || missingOwnedRow) &&
        (syncOnly || setupRevision <= pin.value(QStringLiteral("setup_revision")).toInteger())))
        return fail("enrollment_revoked", "Sharing was revoked. Review your choices and save to authorize it again.");
    const bool rotating = device && device->pubkey != key;
    const auto rotation = QByteArray::fromBase64(p.value(QStringLiteral("rotation")).toString().toLatin1(), QByteArray::AbortOnBase64DecodingErrors);
    const bool rotationAllowed = rotating && pin.value(QStringLiteral("owner_client")) == clientId &&
        m_deviceReg.verify(id, message + key, rotation);
    if ((!device && id != DeviceRegistry::fingerprintFor(key)) ||
        (device && (device->role != QStringLiteral("provider") || (device->pubkey != key && !rotationAllowed))) ||
        (!pin.value(QStringLiteral("owner_client")).toString().isEmpty() && pin.value(QStringLiteral("owner_client")) != clientId) ||
        (syncOnly && (!device || pin.value(QStringLiteral("owner_client")) != clientId || pin.value(QStringLiteral("setup_incomplete")).toBool())))
        return fail("enrollment_required", "Access was revoked or belongs to another paired app. Review sharing in This computer.");
    const auto report = deviceProviderReport(p.value(QStringLiteral("report")).toObject());
    if (!report || report->value(QStringLiteral("provider")) != QStringLiteral("windows"))
        return fail("bad_catalog", "The installed Windows engine returned an invalid capability catalog.");
    static const QSet<QString> required{QStringLiteral("windows_inventory"), QStringLiteral("windows_real"),
        QStringLiteral("windows_chrome"), QStringLiteral("windows_workspace")};
    // Optional native environments: older Windows apps omit them, newer ones add them.
    static const QSet<QString> known = required + QSet<QString>{QStringLiteral("windows_terminal"),
        QString::fromLatin1(kCodingEnvironment)}; // CLI coding workers (docs/CODING_WORKERS.md)
    QSet<QString> reported;
    for (const auto &value : report->value(QStringLiteral("environments")).toArray()) {
        const auto environment = value.toObject();
        const auto id = environment.value(QStringLiteral("id")).toString();
        const auto expected = id == QStringLiteral("windows_real") || id == QStringLiteral("windows_chrome")
            ? QStringLiteral("real") : QStringLiteral("native");
        if (environment.value(QStringLiteral("type")) != expected)
            return fail("bad_catalog", "Windows desktop and Chrome environments must preserve their local consent boundary.");
        reported.insert(id);
    }
    if (!reported.contains(required) || !known.contains(reported))
        return fail("bad_catalog", "Update the Windows app to provide its complete supported capability catalog.");
    const auto hash = deviceProviderManifestHash(*report);
    const auto choiceHash = ActionCanon::hash(QJsonObject{{QStringLiteral("enabled"), p.value(QStringLiteral("enabled"))},
        {QStringLiteral("bots"), p.value(QStringLiteral("bots"))}, {QStringLiteral("environments"), p.value(QStringLiteral("environments"))},
        {QStringLiteral("directories"), p.value(QStringLiteral("directories"))}});
    if (!syncOnly && device && pin.value(QStringLiteral("owner_client")) == clientId &&
        !pin.value(QStringLiteral("setup_incomplete")).toBool() &&
        setupRevision <= pin.value(QStringLiteral("setup_revision")).toInteger(-1)) {
        if (setupRevision == pin.value(QStringLiteral("setup_revision")).toInteger(-1) &&
            pin.value(QStringLiteral("choice_hash")) == choiceHash)
            return status(); // lost acknowledgment: never undo a later administrator revocation
        return fail("stale_setup", "Sharing choices changed. Refresh This computer before saving again.");
    }
    if (rotating) {
        if (!m_deviceReg.rotateProviderKey(id, device->credentialRevision, key))
            return fail("store_error", "Core could not rotate this computer's credential. Retry from This computer.");
        const auto live = m_deviceProviders.value(id);
        disconnectDeviceProvider(id, live.generation);
        if (live.close) live.close();
    }
    if (!syncOnly) {
        if (!p.value(QStringLiteral("enabled")).isBool() || !p.value(QStringLiteral("environments")).isObject() ||
            !p.value(QStringLiteral("bots")).isArray() || !p.value(QStringLiteral("directories")).isArray())
            return fail("bad_request", "Choose capabilities and bots before saving sharing.");
        const bool enabled = p.value(QStringLiteral("enabled")).toBool();
        if (enabled && m_emergency.isEngaged())
            return fail("stopped", "Resume Cindro from its security controls before enabling sharing.");
        const auto environments = p.value(QStringLiteral("environments")).toObject();
        for (auto it = environments.constBegin(); it != environments.constEnd(); ++it)
            if (!known.contains(it.key()) || (it.value() != QStringLiteral("off") && it.value() != QStringLiteral("ask")))
                return fail("bad_request", "Unsupported computer capability selection.");
        QSet<QString> selected;
        for (const auto &value : p.value(QStringLiteral("bots")).toArray()) {
            const auto bot = m_team.bot(value.toString());
            if (!value.isString() || !bot || bot->archived || bot->kind == QStringLiteral("worker"))
                return fail("bad_request", "Choose an existing active bot.");
            selected.insert(bot->id);
        }
        const auto directories = p.value(QStringLiteral("directories")).toArray();
        if (directories.size() > 32)
            return fail("bad_request", "Choose at most 32 folders.");
        static const QRegularExpression absolute(QStringLiteral("\\A[A-Za-z]:[/\\\\]"));
        for (const auto &value : directories)
            if (!value.isString() || value.toString().size() > 1024 || !absolute.match(value.toString()).hasMatch())
                return fail("bad_request", "Use absolute local Windows folders.");
        // Quarantine before changing multiple durable stores. Interrupted setup
        // stays closed and can be replayed with the same staged identity.
        pin.insert(QStringLiteral("owner_client"), clientId);
        pin.insert(QStringLiteral("setup_revision"), setupRevision);
        pin.insert(QStringLiteral("choice_hash"), choiceHash);
        pin.remove(QStringLiteral("revoked"));
        pin.remove(QStringLiteral("schema_hash"));
        pin.insert(QStringLiteral("setup_incomplete"), true);
        m_toolPins.insert(pinKey(id), pin);
        revokeRemoteCalls(id);
        revokeRemoteLeases(id);
        remoteDeviceChanged(id);
        if (!saveToolPins())
            return fail("store_error", "Core could not save sharing. Access is withheld; retry in This computer.");
        if (!device && !m_deviceReg.pairProvider(key, ownerName, QStringLiteral("laptop"), QStringLiteral("windows")))
            return fail("store_error", "Core could not register this computer. Retry sharing with the same identity.");
        // Keep the owner's validated installed catalog visible if first startup
        // is interrupted. Execution still requires a live provider-signed report.
        if ((!device || device->providerReport.isEmpty()) && !m_deviceReg.setProviderReport(id, *report, 0))
            return fail("store_error", "Core could not save this computer's capabilities. Retry sharing with the same identity.");
        const auto group = deviceGroup(id);
        const auto grants = m_policy.grants();
        bool saved = true;
        // Withdraw first, including grants for bots that have since been archived.
        for (auto it = grants.constBegin(); it != grants.constEnd(); ++it)
            if (it.value().contains(group) && (!enabled || !selected.contains(it.key())) && it.value().value(group) != QStringLiteral("n"))
                saved = m_policy.setAgentGrant(it.key(), group, QStringLiteral("n")) && saved;
        QString error;
        saved = m_lend.set(id, {{QStringLiteral("paused"), !enabled}, {QStringLiteral("provider_environments"), environments},
            {QStringLiteral("provider_computer"), enabled}, {QStringLiteral("real"), QStringLiteral("ask")},
            {QStringLiteral("files"), enabled && !directories.isEmpty()}, {QStringLiteral("approved_dirs"), directories}}, &error) && saved;
        if (saved && enabled)
            for (const auto &bot : selected)
                if (m_policy.grants().value(bot).value(group) == QStringLiteral("n") || !m_policy.grants().value(bot).contains(group))
                    saved = m_policy.setAgentGrant(bot, group, QStringLiteral("y"), QStringLiteral("sharing_default")) && saved;
        onPolicyChanged(QStringLiteral("mcp.provider.self.configure"));
        if (!saved)
            return fail("store_error", "Core could not save all permissions. Access is withheld; retry in This computer.");
    }
    // Only the paired owner app may approve its locally installed engine's
    // exact catalog. Provider reports alone can never approve or widen access.
    const auto previous = m_toolPins.value(pinKey(id));
    pin = previous.toObject();
    if (pin.value(QStringLiteral("schema_hash")) != hash) {
        pin.insert(QStringLiteral("schema_hash"), hash);
        pin.remove(QStringLiteral("setup_incomplete"));
        pin.insert(QStringLiteral("state"), QStringLiteral("approved"));
        pin.insert(QStringLiteral("approved_at"), QDateTime::currentMSecsSinceEpoch());
        m_toolPins.insert(pinKey(id), pin);
        if (!saveToolPins()) {
            m_toolPins.insert(pinKey(id), previous);
            return fail("store_error", "Core could not save the installed tool catalog. Retry from This computer.");
        }
    }
    m_audit.record(req.method, true, QStringLiteral("high"), id + QLatin1Char(' ') + hash + QLatin1Char(' ') + actor, {}, true);
    remoteDeviceChanged(id);
    return status();
}

Response ControlServer::approveDeviceProvider(const Request &req)
{
    const auto fail = [&req](const char *code, const char *message) {
        return Response::failure(req.id, QLatin1String(code), QLatin1String(message));
    };
    if (currentActor() != QStringLiteral("admin"))
        return fail("forbidden", "Use the Core administrator to approve a device catalog.");
    const auto id = req.params.value(QStringLiteral("device_id")).toString();
    const auto report = m_deviceProviders.value(id).report;
    const auto hash = req.params.value(QStringLiteral("manifest_hash")).toString();
    if (report.isEmpty() || hash != deviceProviderManifestHash(report) || !allowsLauncherPreview(id))
        return fail("catalog_changed", "Review the current online device catalog before approving.");
    const auto key = pinKey(id);
    const auto previous = m_toolPins.value(key);
    if (previous.toObject().value(QStringLiteral("schema_hash")) == hash)
        return Response::success(req.id);
    m_toolPins.insert(key, QJsonObject{{QStringLiteral("schema_hash"), hash}, {QStringLiteral("state"), QStringLiteral("approved")},
        {QStringLiteral("approved_at"), QDateTime::currentMSecsSinceEpoch()}});
    if (!saveToolPins()) {
        if (previous.isUndefined())
            m_toolPins.remove(key);
        else
            m_toolPins.insert(key, previous);
        return fail("store_error", "Core could not save the device tool pin.");
    }
    m_audit.record(QStringLiteral("mcp.provider.approve"), true, QStringLiteral("high"), id + QLatin1Char(' ') + hash);
    remoteDeviceChanged(id);
    return Response::success(req.id);
}

QJsonArray ControlServer::remoteDeviceTools(const SessionRow &row)
{
    if (row.standingBotId.isEmpty())
        return {}; // job workers get per-device tools instead (flatDeviceTools)
    const auto bot = m_team.bot(row.standingBotId);
    if (!hostsDeviceProviders() || !bot || bot->archived || bot->kind == QStringLiteral("worker") ||
        isManagedNativeWorker(row) || m_sessionProfile.value(row.id).chatOnly || m_emergency.isEngaged() || m_userStopped.contains(row.id))
        return {};
    QJsonArray tools{
        gatewaySchema(remotePrefix + QStringLiteral("list_devices"),
            QStringLiteral("List your authorized devices and available remote tools, including known offline devices. Your personal Core computer uses computer_use tools."), {}),
        gatewaySchema(remotePrefix + QStringLiteral("wait_for_device"),
            QStringLiteral("Wait for an enrolled device environment without using model inference. Core resumes this task when it is ready or the wait expires."),
            {{QStringLiteral("device_id"), field("string")}, {QStringLiteral("environment"), field("string")}},
            {QStringLiteral("device_id"), QStringLiteral("environment")}),
        gatewaySchema(remotePrefix + QStringLiteral("select_target"),
            QStringLiteral("Select the exact authorized device and environment for subsequent remote tools. Real desktop and Chrome require local consent for a task lease. Your personal Core computer remains available separately."),
            {{QStringLiteral("device_id"), field("string")}, {QStringLiteral("environment"), field("string")}},
            {QStringLiteral("device_id"), QStringLiteral("environment")}),
        gatewaySchema(remotePrefix + QStringLiteral("use_personal_core"),
            QStringLiteral("Clear the remote target and return to your personal Core computer."), {})};
    // CLI backends can retain their initial callable catalog for a whole turn
    // (or provider thread). Discovery and invocation must remain callable even
    // when tools/list_changed is delayed or unsupported. These entry points do
    // not grant authority: every invocation still enters callRemoteDevice's
    // exact target, schema pin, policy, signed Action and provider consent gates.
    tools.append(gatewaySchema(remotePrefix + QStringLiteral("list_tools"),
        QStringLiteral("Discover the current callable schemas on your selected remote environment. Select a device first. "
                       "Use remote__execute_tool with a returned tool name and its exact inputs, even if that tool is absent from your callable catalog. "
                       "For a real desktop or Chrome, call the returned consent tool to request local approval before operations; release control when finished."), {}));
    QJsonObject invocation{{QStringLiteral("device_id"), field("string")}, {QStringLiteral("environment"), field("string")},
        {QStringLiteral("schema_hash"), field("string")}, {QStringLiteral("operation_key"), field("string")},
        {QStringLiteral("arguments"), QJsonObject{{QStringLiteral("type"), QStringLiteral("object")}}},
        {QStringLiteral("continuation"), QJsonObject{{QStringLiteral("type"), QStringLiteral("string")},
            {QStringLiteral("enum"), QJsonArray{QStringLiteral("wait"), QStringLiteral("notify"), QStringLiteral("silent")}}}}};
    // Cindro owns the call plumbing: device/environment default to the selected
    // target, schema_hash to the current approved catalog and operation_key to a
    // fresh one. A model only has to supply the tool's own arguments.
    const QStringList required{QStringLiteral("arguments")};
    for (const auto &name : {QStringLiteral("real_desktop_begin"), QStringLiteral("real_desktop_end"),
                            QStringLiteral("browser_lend_begin"), QStringLiteral("browser_lend_end")}) {
        auto lifecycle = invocation;
        lifecycle.insert(QStringLiteral("arguments"), QJsonObject{{QStringLiteral("type"), QStringLiteral("object")},
            {QStringLiteral("properties"), QJsonObject{}}, {QStringLiteral("additionalProperties"), false}});
        tools.append(gatewaySchema(remotePrefix + name,
            name.endsWith(QStringLiteral("begin"))
                ? QStringLiteral("Request legitimate local consent for the selected remote task. "
                                 "Selection or verbal consent does not start a lease. Wait for this Action's completed result before controlling the device.")
                : QStringLiteral("Release the selected remote task's local control lease."),
            lifecycle, required));
    }
    invocation.insert(QStringLiteral("tool"), field("string"));
    auto executeRequired = required;
    executeRequired.append(QStringLiteral("tool"));
    tools.append(gatewaySchema(remotePrefix + QStringLiteral("execute_tool"),
        QStringLiteral("Execute any tool discovered by remote__list_tools on the exact selected environment. "
                       "Set tool to its returned name without remote__ and put its inputs in arguments. device_id, environment, "
                       "schema_hash and operation_key are optional: Cindro fills them in. Reuse an operation_key only to retry the same call. "
                       "Keep the Action ID and wait for completion. "
                       "Desktop and Chrome require the local consent begin tool first and the end tool when finished."), invocation, executeRequired));
    for (const auto &entry : selectedRemoteDeviceTools(row)) {
        const auto tool = entry.toObject();
        if (!isRemoteLifecycleTool(tool.value(QStringLiteral("name")).toString().mid(remotePrefix.size())))
            tools.append(tool);
    }
    return tools;
}

QJsonArray ControlServer::selectedRemoteDeviceTools(const SessionRow &row)
{
    QJsonArray tools;
    const auto &id = row.providerDeviceId;
    const auto &environmentId = row.providerEnvironment;
    const auto report = m_deviceProviders.value(id).report;
    const auto environment = remoteDeviceEnvironment(report, environmentId);
    const auto lend = m_lend.get(id);
    const auto hash = report.isEmpty() ? QString() : deviceProviderManifestHash(report);
    if (environment.isEmpty() || remoteDeviceGrant(row, id).isEmpty() || !lendAllows(lend, environment, m_settings.letJarvisUseComputer()) ||
        m_toolPins.value(pinKey(id)).toObject().value(QStringLiteral("schema_hash")) != hash)
        return tools;
    for (const auto &entry : environment.value(QStringLiteral("tools")).toArray()) {
        const auto tool = entry.toObject();
        const auto name = tool.value(QStringLiteral("name")).toString();
        if (!tool.value(QStringLiteral("available")).toBool() || !lendsToolResources(lend, tool) || isRemoteControlTool(name))
            continue;
        auto preview = nativeToolAction(row, operationName, {{QStringLiteral("tool"), name}});
        preview.target = QStringLiteral("device:") + id + QLatin1Char('/') + environmentId;
        if (decideRemoteDeviceOperation(preview, row.id, true).decision == QStringLiteral("deny"))
            continue;
        // The provider validates the full schema locally. Model-facing schemas
        // omit descriptive metadata supplied by the device.
        const auto input = modelSchema(tool.value(QStringLiteral("inputSchema"))).toObject();
        const auto bind = [](const QString &value) {
            return QJsonObject{{QStringLiteral("type"), QStringLiteral("string")}, {QStringLiteral("enum"), QJsonArray{value}}};
        };
        tools.append(gatewaySchema(remotePrefix + name,
            QStringLiteral("Run %1 on %2 (device \"%3\"), NOT on Core or your own AI computer. Put the inputs in arguments; Cindro fills in the rest. Keep the returned Action ID.")
                .arg(QString(name).replace(QLatin1Char('_'), QLatin1Char(' ')), environmentLabel(environmentId),
                     Redactor::redact(m_deviceReg.get(id) ? m_deviceReg.get(id)->name : id)),
            {{QStringLiteral("device_id"), bind(id)}, {QStringLiteral("environment"), bind(environmentId)},
             {QStringLiteral("schema_hash"), bind(deviceProviderToolHash(tool))}, {QStringLiteral("arguments"), input},
             {QStringLiteral("operation_key"), field("string")}, {QStringLiteral("continuation"), QJsonObject{
                 {QStringLiteral("type"), QStringLiteral("string")}, {QStringLiteral("enum"), QJsonArray{QStringLiteral("wait"),
                     QStringLiteral("notify"), QStringLiteral("silent")}}}}},
            {QStringLiteral("arguments")}));
    }
    return tools;
}

Response ControlServer::callRemoteDevice(const SessionRow &row, const QString &tool, QJsonObject args,
    const ActionRow *execution, const std::function<void(const Response &)> &complete)
{
    QJsonObject originalArgs = args;
    // A per-device tool names its device and environment in every call, so it
    // needs no conversation-wide selected target. Approved Actions remember it.
    const bool flatAddressing = m_flatDeviceCall || (execution &&
        execution->details.value(QStringLiteral("changes")).toObject().value(QStringLiteral("addressing")) ==
            QStringLiteral("device_name"));
    const auto bot = deviceBotFor(row);
    // Stopping a laptop coding session is always allowed, even after the user
    // pressed Stop in the chat (that Stop is what asks for it).
    const bool codingStop = tool == QStringLiteral("coding_stop") &&
        args.value(QStringLiteral("environment")).toString() == QLatin1String(kCodingEnvironment);
    if (!hostsDeviceProviders() || !bot || (!flatAddressing && row.standingBotId.isEmpty()) ||
        m_sessionProfile.value(row.id).chatOnly || m_emergency.isEngaged() || m_shuttingDown ||
        (m_userStopped.contains(row.id) && !codingStop))
        return remoteError("forbidden", "Remote devices are unavailable for this conversation.");
    const auto desktop = m_agentDesktops.info(row.id);
    const QString personal = !m_settings.letJarvisUseComputer() ? QStringLiteral("denied") :
        desktop.up ? QStringLiteral("ready") : desktop.suspended ? QStringLiteral("sleeping") : desktop.state;
    if (tool == QStringLiteral("list_tools")) {
        if (!args.isEmpty())
            return remoteError("bad_arguments", "Listing selected tools takes no arguments.");
        return Response::success(0, {{QStringLiteral("selected"), remoteTarget(row)},
            {QStringLiteral("tools"), selectedRemoteDeviceTools(row)},
            {QStringLiteral("invocation_tool"), remotePrefix + QStringLiteral("execute_tool")},
            {QStringLiteral("guidance"), QStringLiteral("Select an authorized device environment, then use these exact schemas through remote__execute_tool. "
                "For windows_real request local consent with real_desktop_begin, then bind the foreground window before input and end with real_desktop_end. "
                "For windows_chrome use browser_lend_begin and browser_lend_end. "
                "windows_terminal is PowerShell/CMD/Git Bash/WSL on the user's physical Windows PC: use shell_list to see installed shells, "
                "shell_run for one command, or shell_start with shell_logs/shell_status/shell_input/shell_cancel for long or interactive jobs. "
                "Wait for completed Actions; never ask the user to approve a prompt you have not initiated.")}});
    }
    if (tool == QStringLiteral("execute_tool")) {
        const auto name = args.take(QStringLiteral("tool"));
        if (!name.isString() || name.toString().isEmpty() || isRemoteControlTool(name.toString()))
            return remoteError("bad_arguments", "Choose an operation returned by remote__list_tools.");
        return callRemoteDevice(row, name.toString(), args, execution, complete);
    }
    if (!isRemoteControlTool(tool) && !execution) {
        // Cindro owns the call plumbing for EVERY device tool (built-in, future or
        // custom): a model supplies only the tool's arguments. Missing target ->
        // this conversation's selected target; missing/odd operation_key -> a
        // valid one (deterministic when the model gave one, so its retries still
        // de-duplicate). schema_hash is bound to the current approved catalog
        // below. Authority is unchanged: the target, catalog pin, policy, signed
        // Action and device consent gates all still apply.
        const QJsonObject selected = remoteTarget(row);
        QJsonObject normalized;
        for (const auto *field : {"device_id", "environment"}) {
            const QString name = QLatin1String(field);
            const auto value = args.take(name);
            normalized.insert(name, value.isString() && !value.toString().isEmpty() ? value : selected.value(name));
        }
        if (normalized.value(QStringLiteral("device_id")).toString().isEmpty() ||
            normalized.value(QStringLiteral("environment")).toString().isEmpty())
            return remoteError("target_required", "No device is selected in this conversation. Call remote__list_devices, then "
                                                  "remote__select_target with the device and environment you mean.");
        const auto key = args.take(QStringLiteral("operation_key"));
        const auto hash = args.take(QStringLiteral("schema_hash"));
        const auto cont = args.take(QStringLiteral("continuation"));
        auto arguments = args.take(QStringLiteral("arguments"));
        if (arguments.isUndefined() || arguments.isNull())
            arguments = args;                 // inputs given at the top level
        else if (!args.isEmpty())
            return remoteError("bad_arguments", "Put the tool's own inputs inside arguments.");
        if (!arguments.isObject())
            return remoteError("bad_arguments", "arguments must be an object of the tool's inputs.");
        normalized.insert(QStringLiteral("arguments"), arguments);
        static const QRegularExpression validKey(QStringLiteral("\\A[A-Za-z0-9_-]{12,96}\\z"));
        const QString given = key.isString() ? key.toString() : key.isDouble() ? QString::number(key.toDouble(), 'g', 17) : QString();
        normalized.insert(QStringLiteral("operation_key"), validKey.match(given).hasMatch() ? given
            : !given.isEmpty() ? QStringLiteral("k_") + QString::fromLatin1(QCryptographicHash::hash(
                  (row.id + QLatin1Char('\n') + tool + QLatin1Char('\n') + given).toUtf8(), QCryptographicHash::Sha256).toHex().left(40))
            : QStringLiteral("auto_") + QUuid::createUuid().toString(QUuid::Id128));
        if (!hash.isUndefined())
            normalized.insert(QStringLiteral("schema_hash"), hash);
        if (!cont.isUndefined())
            normalized.insert(QStringLiteral("continuation"), cont);
        args = normalized;
        originalArgs = normalized;            // a deferred review re-enters with the same key
    }
    if (tool == QStringLiteral("list_devices")) {
        if (!args.isEmpty())
            return remoteError("bad_arguments", "Listing devices takes no arguments.");
        auto devices = remoteFleetInventory(row);
        const auto selected = remoteTarget(row);
        QJsonObject visibleSelection;
        for (const auto &item : remoteDeviceInventory(&row)) {
            devices.append(item);
            const auto device = item.toObject();
            const auto environment = remoteDeviceEnvironment(device, selected.value(QStringLiteral("environment")).toString());
            if (device.value(QStringLiteral("device_id")) == selected.value(QStringLiteral("device_id")) &&
                !environment.isEmpty() && lendAllows(m_lend.get(device.value(QStringLiteral("device_id")).toString()),
                    environment, m_settings.letJarvisUseComputer()))
                visibleSelection = selected;
        }
        QJsonObject result{{QStringLiteral("devices"), devices},
            {QStringLiteral("selected"), visibleSelection},
            {QStringLiteral("bot_default_target"), m_botTargets.value(row.standingBotId).toObject()},
            {QStringLiteral("personal_core"), QJsonObject{{QStringLiteral("tools"), QStringLiteral("computer_use")},
             {QStringLiteral("state"), personal}}}};
        if (devices.isEmpty())
            result.insert(QStringLiteral("guidance"), QStringLiteral("This conversation has no devices under its current grants. "
                "Check provider enrollment and this bot's grant in Core Tool Studio. An existing Windows chat pairing is separate from Windows tool enrollment."));
        return Response::success(0, result);
    }
    if (tool == QStringLiteral("use_personal_core")) {
        if (!args.isEmpty())
            return remoteError("bad_arguments", "Returning to the personal Core computer takes no arguments.");
        if (row.providerEnvironment != personalCoreMarker) {
            // Remember the explicit choice so a bot's default device target is
            // not re-applied behind the model's back in this conversation.
            if (!m_store.setRemoteTarget(row.id, {}, personalCoreMarker))
                return remoteError("store_error", "Core could not return this conversation to its personal computer.");
            releaseRemoteTarget(row);
            notifyGatewayToolsChanged(row.id);
        }
        return Response::success(0, {{QStringLiteral("environment"), QStringLiteral("personal_core")},
            {QStringLiteral("state"), personal}});
    }
    const auto id = args.value(QStringLiteral("device_id")).toString();
    const auto environmentId = args.value(QStringLiteral("environment")).toString();
    if (environmentId == QLatin1String(kCodingEnvironment) && !m_codingInternalCall && !execution)
        return remoteError("permission_denied", "Coding agents are started with start_job (agent), not device tools.");
    const auto grant = remoteDeviceGrant(row, id);
    const auto device = m_deviceReg.get(id);
    if (grant.isEmpty() || !device || device->role != QStringLiteral("provider"))
        return remoteError("permission_denied", "This device is outside this bot's grants.");
    const auto live = m_deviceProviders.value(id);
    const auto report = live.report.isEmpty() ? device->providerReport : live.report;
    const auto environment = remoteDeviceEnvironment(report, environmentId);
    const auto lend = m_lend.get(id);
    if (environment.isEmpty() || !lendAllows(lend, environment, m_settings.letJarvisUseComputer()))
        return remoteError("not_lent", "This device environment is unavailable under the lending settings.");
    const QJsonObject target{{QStringLiteral("device_id"), id}, {QStringLiteral("environment"), environmentId}};
    auto access = nativeToolAction(row, QStringLiteral("device.status.read"), {});
    access.target = QStringLiteral("device:") + id + QLatin1Char('/') + environmentId;
    if (decideAction(access, row.id, true).decision == QStringLiteral("deny"))
        return remoteError("permission_denied", "This environment is outside this bot's policy.");
    const auto tools = environment.value(QStringLiteral("tools")).toArray();
    const bool pinned = !report.isEmpty() && m_toolPins.value(pinKey(id)).toObject().value(QStringLiteral("schema_hash")) ==
        deviceProviderManifestHash(report);
    const bool ready = pinned && !live.report.isEmpty() && std::any_of(tools.begin(), tools.end(), [&](const auto &entry) {
        const auto descriptor = entry.toObject();
        const auto name = descriptor.value(QStringLiteral("name")).toString();
        if (isRemoteControlTool(name) || !descriptor.value(QStringLiteral("available")).toBool() || !lendsToolResources(lend, descriptor))
            return false;
        auto preview = nativeToolAction(row, operationName, {{QStringLiteral("tool"), name}});
        preview.target = access.target;
        return decideRemoteDeviceOperation(preview, row.id, true).decision != QStringLiteral("deny");
    });
    if (tool == QStringLiteral("select_target")) {
        if (args != target)
            return remoteError("bad_arguments", "Select a device ID and environment ID.");
        if (!m_store.setRemoteTarget(row.id, id, environmentId))
            return remoteError("store_error", "Core could not save this conversation's selected target.");
        if (remoteTarget(row) != target)
            releaseRemoteTarget(row);
        notifyGatewayToolsChanged(row.id);
        auto result = target;
        result.insert(QStringLiteral("state"), live.generation.isEmpty() ? QStringLiteral("offline") :
            live.report.isEmpty() ? QStringLiteral("connecting") : !pinned ? QStringLiteral("quarantined") :
            ready ? QStringLiteral("ready") : QStringLiteral("unavailable"));
        result.insert(QStringLiteral("next_step"), QStringLiteral("Call remote__list_tools to obtain this environment's current schemas. "
            "Use remote__execute_tool for every discovered operation even if it is absent from your callable catalog. "
            "Begin local consent before controlling a real desktop or Chrome, and release control when finished."));
        return Response::success(0, result);
    }
    if (tool == QStringLiteral("wait_for_device")) {
        if (args != target)
            return remoteError("bad_arguments", "Choose a device ID and environment ID.");
        const QString task = m_actionTasks.value(row.id, effectiveIntent(row.id).intentId);
        if ((!execution && task.isEmpty()) || (execution && !task.isEmpty() && execution->taskId != task))
            return remoteError("authorization_changed", "This wait requires the original task to remain active.");
        const auto pin = m_toolPins.value(pinKey(id)).toObject();
        if (pin.value(QStringLiteral("schema_hash")) != deviceProviderManifestHash(report))
            return remoteError("catalog_changed", "The device catalog is awaiting review.");
        auto action = nativeToolAction(row, QStringLiteral("device.status.read"), target);
        action.target = QStringLiteral("device:") + id + QLatin1Char('/') + environmentId;
        action.task = execution ? execution->taskId : task;
        action.args.insert(QStringLiteral("lending_revision"), lend.revision);
        action.args.insert(QStringLiteral("pin_revision"), pin.value(QStringLiteral("approved_at")));
        if (execution)
            action.source = execution->details.value(QStringLiteral("origin")).toString();
        const auto decision = decideAction(action, row.id, true);
        if (decision.decision != QStringLiteral("allow"))
            return remoteError("policy_denied", "The current policy does not allow waiting for this device.");
        if (!execution && ready)
            return Response::success(0, {{QStringLiteral("state"), QStringLiteral("ready")}});
        if (!execution)
            return requestNativeAction(row, remotePrefix + tool, QStringLiteral("Wait for %1").arg(Redactor::redact(device->name)),
                args, action, decision, QStringLiteral("wait"), false, {}, false, ActionCanon::hash(action.args));
        if (execution->hash != action.hash() || execution->policyRev != decision.policyRev)
            return remoteError("authorization_changed", "The device authorization changed during the wait.");
        if (!ready)
            return Response::deferredReply(0);
        if (!claimNativeAction(*execution))
            return remoteError("authorization_changed", "Core could not claim this wait action.");
        return Response::success(0, {{QStringLiteral("state"), QStringLiteral("ready")}, {QStringLiteral("target"), target}});
    }
    if (!execution) {
        // The approved catalog, not the model's cached copy, defines the schema:
        // a stale or missing schema_hash (e.g. Chrome access changed mid-chat)
        // binds to the current approved tool. Approval still binds the catalog pin,
        // so an action approved under an older catalog cannot execute under a newer one.
        const auto current = findTool(environment, tool);
        if (current.isEmpty())
            return remoteError("catalog_changed", "This device does not offer that tool now. Call remote__list_tools for its current tools.");
        args.insert(QStringLiteral("schema_hash"), deviceProviderToolHash(current));
    }
    const auto continuation = args.take(QStringLiteral("continuation"));
    const QString mode = continuation.toString(QStringLiteral("wait"));
    const auto key = args.value(QStringLiteral("operation_key")).toString();
    static const QRegularExpression keyPattern(QStringLiteral("\\A[A-Za-z0-9_-]{12,96}\\z"));
    if (args.size() != 5 || !args.value(QStringLiteral("arguments")).isObject() || !keyPattern.match(key).hasMatch() ||
        (!continuation.isUndefined() && !continuation.isString()) ||
        (mode != QStringLiteral("wait") && mode != QStringLiteral("notify") && mode != QStringLiteral("silent")) ||
        QJsonDocument(args).toJson(QJsonDocument::Compact).size() > 64 * 1024)
        return Response::failure(0, QStringLiteral("bad_arguments"),
            QStringLiteral("Put this tool's inputs in arguments (an object, at most 64 KB); continuation is wait, notify or silent. "
                           "Got fields: %1").arg(QStringList(args.keys()).join(QStringLiteral(", "))));
    if (!flatAddressing && remoteTarget(row) != target)
        return remoteError("target_changed", "Select this exact remote target before continuing.");
    const auto descriptor = findTool(environment, tool);
    const auto pin = m_toolPins.value(pinKey(id)).toObject();
    if (descriptor.isEmpty() || pin.value(QStringLiteral("schema_hash")) != deviceProviderManifestHash(report))
        return remoteError("catalog_changed", "The tool does not match the current approved device catalog.");
    if (args.value(QStringLiteral("schema_hash")) != deviceProviderToolHash(descriptor)) {
        // The approved catalog is current but the caller holds an older schema
        // for this tool, e.g. the user changed Chrome access mid-conversation and
        // the model's provider cached its tool list. Nothing runs on a stale
        // schema; say exactly how to retry instead of leaving the model to guess.
        notifyGatewayToolsChanged(row.id);
        return Response::failure(0, QStringLiteral("catalog_changed"),
            QStringLiteral("This tool's definition changed since your tool list was loaded (the user changed what this "
                "device shares). Nothing ran. Retry once with remote__execute_tool using tool \"%1\" and schema_hash "
                "\"%2\", after checking the arguments still fit this schema: %3")
                .arg(tool, deviceProviderToolHash(descriptor),
                     QString::fromUtf8(QJsonDocument(descriptor.value(QStringLiteral("inputSchema")).toObject())
                                           .toJson(QJsonDocument::Compact)).left(4000)));
    }
    if (!lendsToolResources(lend, descriptor))
        return remoteError("not_lent", "This tool requires approved device workspace directories.");
    if (!live.report.isEmpty() && !descriptor.value(QStringLiteral("available")).toBool())
        return remoteError("unavailable", "The device reports that this tool is unavailable.");

    const QString currentTask = m_actionTasks.value(row.id, effectiveIntent(row.id).intentId);
    if ((!execution && currentTask.isEmpty()) || (execution && !currentTask.isEmpty() && execution->taskId != currentTask))
        return remoteError("authorization_changed", "This device operation requires the original task to remain active.");
    const auto supplied = QString::fromUtf8(QJsonDocument(args.value(QStringLiteral("arguments")).toObject()).toJson(QJsonDocument::Compact));
    // The approval card shows the arguments as redacted for display; if that
    // would hide anything (a secret-looking value, or a secret-named key such as
    // env API_TOKEN), refuse instead, so Allow never binds text the user can't read.
    const QJsonObject suppliedArguments = args.value(QStringLiteral("arguments")).toObject();
    if (Redactor::redact(supplied) != supplied || MemoryStore::looksLikeCredential(supplied) ||
        redactNativeToolResult(suppliedArguments) != suppliedArguments)
        return remoteError("credential_refused", "Remote device arguments cannot contain credentials.");
    auto action = nativeToolAction(row, operationName, args);
    action.target = QStringLiteral("device:") + id + QLatin1Char('/') + environmentId;
    action.task = execution ? execution->taskId : currentTask;
    action.args.insert(QStringLiteral("tool"), tool);
    action.args.insert(QStringLiteral("provider"), report.value(QStringLiteral("provider")));
    action.args.insert(QStringLiteral("lending_revision"), lend.revision);
    action.args.insert(QStringLiteral("local_permission_revision"), environment.value(QStringLiteral("permission_revision")));
    action.args.insert(QStringLiteral("manifest_hash"), pin.value(QStringLiteral("schema_hash")));
    action.args.insert(QStringLiteral("pin_revision"), pin.value(QStringLiteral("approved_at")));
    if (device->credentialRevision != 0)
        action.args.insert(QStringLiteral("credential_revision"), device->credentialRevision);
    if (needsWorkspaceFiles(descriptor))
        action.args.insert(QStringLiteral("approved_directories"), QJsonArray::fromStringList(lend.approvedDirs));
    if (execution)
        action.source = execution->details.value(QStringLiteral("origin")).toString();
    action.classifierMayAllow = true; // enrolled identity + explicit bot grant + current lending + schema pin
    // Windows providers enforce task leases locally before desktop/Chrome tools
    // run. This attests that boundary exists, never that consent was granted.
    action.localConsentEnforced = (report.value(QStringLiteral("provider")) == QStringLiteral("windows") &&
        (environment.value(QStringLiteral("type")) != QStringLiteral("real") ||
         environmentId == QStringLiteral("windows_real") || environmentId == QStringLiteral("windows_chrome"))) ||
        // The coding provider enforces its own local boundary: the laptop's
        // sharing switch, folders confined to the shared roots, and the CLI's
        // permission prompts, which only the user's own answer allows.
        (environmentId == QLatin1String(kCodingEnvironment) &&
         environment.value(QStringLiteral("type")) == QStringLiteral("native"));
    bool reviewPending = false;
    const bool explicitDeviceAsk = grant == QStringLiteral("a");
    auto decision = decideRemoteDeviceOperation(action, row.id, explicitDeviceAsk, &reviewPending);
    if (explicitDeviceAsk && decision.decision != QStringLiteral("deny")) {
        decision.decision = QStringLiteral("ask");
        decision.layer = QStringLiteral("mandatory_ask");
        decision.ruleIds = {QStringLiteral("GRANT-ASK")};
        decision.reason = QStringLiteral("This bot is set to ask you before each use of this device.");
    }
    // Without a working safety check every device call asks. The card says so in
    // plain words; the technical cause (no judge set up, laptop offline, …)
    // stays on the Security page, where the user can fix it.
    else if (decision.decision == QStringLiteral("ask") && decision.layer == QStringLiteral("fail_closed"))
        decision.reason = QStringLiteral("Cindro’s safety check isn’t available right now, so it asks you first.");
    if (reviewPending && !execution) {
        auto operation = action;
        operation.tool = desktopPolicyName(tool);
        operation.args = action.args.value(QStringLiteral("arguments")).toObject();
        operation.args.insert(QStringLiteral("device_authorization_binding"), action.hash());
        const QString reviewKey = judgeKey(operation.hash(), decision.policyRev, row.id);
        return deferSecurityReview(reviewKey, row.id, complete, [this, row, tool, originalArgs, complete, flatAddressing,
                                                                 codingInternal = m_codingInternalCall] {
            QScopedValueRollback<bool> flat(m_flatDeviceCall, flatAddressing);
            QScopedValueRollback<bool> internal(m_codingInternalCall, codingInternal);
            return callRemoteDevice(row, tool, originalArgs, nullptr, complete);
        });
    }
    if (decision.decision == QStringLiteral("deny"))
        return Response::failure(0, QStringLiteral("policy_denied"), decision.reason);
    if (!execution) {
        // The device's name and a short place let every approval card say what
        // and where in plain words; the ids stay alongside for Details.
        // Names are stripped of hidden characters (older pairings and bot names
        // never were), and a device that shares its name with another paired
        // device gets a short id so the user knows which one is meant.
        // The comparison uses the names as shown, so two that look the same get told apart.
        const auto shownName = [](const QString &name) { return Redactor::redact(DeviceRegistry::plainName(name)).left(80); };
        QString deviceName = shownName(device->name);
        const auto devices = m_deviceReg.list();
        if (std::any_of(devices.cbegin(), devices.cend(), [&](const DeviceRow &other) {
                return other.id != id && other.role == QStringLiteral("provider") &&
                    shownName(other.name).compare(deviceName, Qt::CaseInsensitive) == 0;
            }))
            deviceName += QStringLiteral(" · ") + id.left(6);
        QString place = environmentPlace(environmentId, args.value(QStringLiteral("arguments")).toObject());
        // Typing into or stopping a running command: name that command (and its
        // shell) from the call that started it, never its job id.
        QString jobCommand;
        if (tool == QStringLiteral("shell_input") || tool == QStringLiteral("shell_cancel")) {
            const QString jobId = args.value(QStringLiteral("arguments")).toObject().value(QStringLiteral("job_id")).toString();
            for (const auto &started : m_actions.list(row.id, 100)) {
                // A device result arrives as {"data": <the tool's own result>}.
                if (jobId.isEmpty() || started.status != QStringLiteral("completed") ||
                    started.result.value(QStringLiteral("data")).toObject().value(QStringLiteral("job_id")).toString() != jobId)
                    continue;
                const QJsonObject startedChanges = started.details.value(QStringLiteral("changes")).toObject();
                if (startedChanges.value(QStringLiteral("device")).toString() != id)
                    continue;
                jobCommand = startedChanges.value(QStringLiteral("command")).toString().section(QLatin1Char('\n'), 0, 0).simplified();
                if (jobCommand.size() > 60)
                    jobCommand = jobCommand.left(59) + QStringLiteral("…");
                if (!startedChanges.value(QStringLiteral("place")).toString().isEmpty())
                    place = startedChanges.value(QStringLiteral("place")).toString();
                break;
            }
        }
        // The bot whose grants authorise this call (a job's worker acts for the
        // bot that started the job), named as the user knows it.
        const QString plainBot = bot ? DeviceRegistry::plainName(bot->name) : QString();
        const QString botName = plainBot.isEmpty() ? QStringLiteral("A bot") : Redactor::redact(plainBot).left(80);
        const auto words = remoteActionWords(tool, botName, deviceName, place, jobCommand);
        const QJsonObject shownArguments = redactNativeToolResult(args.value(QStringLiteral("arguments")).toObject());
        const QString commandKey = remoteCommandArgument(tool);
        return requestNativeAction(row, remotePrefix + tool, words.title,
            args, action, decision, mode, decision.decision == QStringLiteral("ask"),
            [&] {
                QJsonObject changes{{QStringLiteral("device"), id}, {QStringLiteral("environment"), environmentId},
                    {QStringLiteral("bot_name"), botName}, {QStringLiteral("device_name"), deviceName},
                    {QStringLiteral("place"), place}, {QStringLiteral("plain_title"), words.title},
                    {QStringLiteral("plain_action"), words.action}, {QStringLiteral("plain_done"), words.done},
                    {QStringLiteral("where"), environmentLabel(environmentId)},
                    {QStringLiteral("tool"), tool}, {QStringLiteral("arguments"), shownArguments}};
                if (!commandKey.isEmpty() && shownArguments.value(commandKey).isString())
                    changes.insert(QStringLiteral("command"), shownArguments.value(commandKey));
                if (flatAddressing)
                    changes.insert(QStringLiteral("addressing"), QStringLiteral("device_name"));
                return changes;
            }(),
            true, ActionCanon::hash(QJsonArray{remotePrefix + tool, id, environmentId, key}));
    }
    if (execution->hash != action.hash() || execution->policyRev != decision.policyRev ||
        (decision.decision == QStringLiteral("ask") && execution->approvalId.isEmpty() && !reviewPending))
        return remoteError("authorization_changed", "The device schema, permission or task changed before execution.");
    if (reviewPending || live.report.isEmpty() || std::any_of(m_remoteCalls.cbegin(), m_remoteCalls.cend(), [&id](const auto &call) {
            return call.deviceId == id;
        }))
        return Response::deferredReply(0); // neither offline nor busy work holds a runner slot
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QJsonObject invocation{{QStringLiteral("type"), QStringLiteral("invoke")},
        {QStringLiteral("operation_id"), execution->id}, {QStringLiteral("device_id"), id},
        {QStringLiteral("generation"), live.generation}, {QStringLiteral("authorization"), action.toJson()},
        {QStringLiteral("bot_id"), execution->botId}, {QStringLiteral("session_id"), execution->sessionId},
        {QStringLiteral("policy_revision"), decision.policyRev}, {QStringLiteral("issued"), now},
        {QStringLiteral("expires"), qMin(execution->expiresAt, now + 30000)}};
    const auto bytes = ActionCanon::canonicalize(invocation);
    const auto signature = m_deviceReg.signWithIdentity(QByteArrayLiteral("cindro-provider-invoke-v1") + bytes);
    const auto digest = ActionCanon::hash(invocation);
    const QJsonObject dispatchBinding{{QStringLiteral("device_id"), id}, {QStringLiteral("generation"), live.generation},
                                     {QStringLiteral("digest"), digest}};
    if (signature.isEmpty() || !claimNativeAction(*execution, dispatchBinding))
        return remoteError("authorization_changed", "Core could not claim this exact authorization.");
    const auto actionId = execution->id;
    m_remoteCalls.insert(actionId, {id, live.generation, digest,
        [this, actionId](const Response &result) { finishAction(actionId, result); }});
    if (!live.send({{QStringLiteral("type"), QStringLiteral("invoke")},
            {QStringLiteral("payload"), QString::fromLatin1(bytes.toBase64())},
            {QStringLiteral("signature"), QString::fromLatin1(signature.toBase64())}})) {
        m_remoteCalls.remove(actionId);
        return uncertain();
    }
    // Every call times out: 120 s unless the tool declares timeout_s (5 s to 10 min).
    const int timeoutS = descriptor.contains(QStringLiteral("timeout_s"))
        ? qBound(5, descriptor.value(QStringLiteral("timeout_s")).toInt(120), 600) : 120;
    QTimer::singleShot(timeoutS * 1000, this, [this, actionId] {
        if (const auto timedOut = m_remoteCalls.value(actionId); timedOut.complete) {
            sendRemoteCancel(actionId);
            m_remoteCalls.remove(actionId);
            timedOut.complete(uncertain());
        }
    });
    return Response::deferredReply(0);
}

bool ControlServer::remoteDeviceResultAllowed(const ActionRow &action)
{
    const auto row = m_store.get(action.sessionId);
    const auto saved = action.details.value(QStringLiteral("private_policy_action")).toObject();
    const auto args = saved.value(QStringLiteral("args")).toObject();
    const auto id = args.value(QStringLiteral("device_id")).toString();
    const auto activeIdentity = m_deviceReg.get(id);
    if (!activeIdentity || activeIdentity->credentialRevision != args.value(QStringLiteral("credential_revision")).toInteger())
        return false;
    const auto environmentId = args.value(QStringLiteral("environment")).toString();
    const auto report = m_deviceProviders.value(id).report;
    const auto environment = remoteDeviceEnvironment(report, environmentId);
    const auto lend = m_lend.get(id);
    const auto pin = m_toolPins.value(pinKey(id)).toObject();
    const auto tool = findTool(environment, args.value(QStringLiteral("tool")).toString());
    auto canonical = CanonicalAction::fromJson(saved);
    canonical.verifiedBotId = action.botId;
    canonical.source = action.details.value(QStringLiteral("origin")).toString();
    canonical.classifierMayAllow = true;
    canonical.localConsentEnforced = report.value(QStringLiteral("provider")) == QStringLiteral("windows") &&
        (environment.value(QStringLiteral("type")) != QStringLiteral("real") ||
         environmentId == QStringLiteral("windows_real") || environmentId == QStringLiteral("windows_chrome"));
    return row && nativeCompanionId(*row) == action.botId && !remoteDeviceGrant(*row, id).isEmpty() &&
        tool.value(QStringLiteral("available")).toBool() && lendsToolResources(lend, tool) &&
        lendAllows(lend, environment, m_settings.letJarvisUseComputer()) &&
        args.value(QStringLiteral("lending_revision")).toInteger() == lend.revision &&
        args.value(QStringLiteral("local_permission_revision")) == environment.value(QStringLiteral("permission_revision")) &&
        pin.value(QStringLiteral("schema_hash")) == deviceProviderManifestHash(report) && args.value(QStringLiteral("manifest_hash")) == pin.value(QStringLiteral("schema_hash")) &&
        args.value(QStringLiteral("pin_revision")) == pin.value(QStringLiteral("approved_at")) && action.policyRev == m_policy.rev() &&
        decideRemoteDeviceOperation(canonical, row->id, true).decision != QStringLiteral("deny");
}


// ---- Per-bot default execution target -------------------------------------------------
// A bot can be assigned to a device environment (e.g. the user's Windows PC
// terminal) so ordinary tasks need no discovery calls. The default only
// pre-selects the target; every invocation still goes through the grant,
// lending, schema pin, policy, signed Action and local consent gates. It is
// never applied after the conversation explicitly chose its personal Core
// computer, and it never falls back to another computer.
void ControlServer::loadBotTargets()
{
    QFile f(Config::configDir() + QStringLiteral("/bot_default_targets.json"));
    if (f.open(QIODevice::ReadOnly))
        m_botTargets = QJsonDocument::fromJson(f.readAll()).object();
}

bool ControlServer::saveBotTargets()
{
    QSaveFile f(Config::configDir() + QStringLiteral("/bot_default_targets.json"));
    if (!f.open(QIODevice::WriteOnly))
        return false;
    f.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    const auto data = QJsonDocument(m_botTargets).toJson(QJsonDocument::Indented);
    return f.write(data) == data.size() && f.commit();
}

void ControlServer::applyDefaultRemoteTarget(const SessionRow &row)
{
    if (!hostsDeviceProviders() || !row.providerDeviceId.isEmpty() || row.providerEnvironment == personalCoreMarker)
        return;
    const auto target = m_botTargets.value(row.standingBotId).toObject();
    const auto id = target.value(QStringLiteral("device_id")).toString();
    const auto environment = target.value(QStringLiteral("environment")).toString();
    if (id.isEmpty() || environment.isEmpty() || remoteDeviceGrant(row, id).isEmpty())
        return;
    if (m_store.setRemoteTarget(row.id, id, environment))
        m_audit.record(QStringLiteral("device.target.default"), true, QStringLiteral("low"),
                       row.id + QLatin1Char(' ') + id + QLatin1Char('/') + environment);
}

Response ControlServer::handleBotDefaultTarget(const Request &req)
{
    const auto p = req.params;
    if (req.method == QStringLiteral("mcp.provider.default_targets"))
        return Response::success(req.id, {{QStringLiteral("targets"), m_botTargets}});
    if (!(currentActor() == QStringLiteral("admin") || currentActor().startsWith(QStringLiteral("device:"))))
        return Response::failure(req.id, QStringLiteral("forbidden"), QStringLiteral("Only the user assigns a bot's default computer."));
    const auto bot = m_team.bot(p.value(QStringLiteral("bot_id")).toString());
    if (!bot || bot->archived || bot->kind == QStringLiteral("worker"))
        return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("Choose an existing active bot."));
    const auto id = p.value(QStringLiteral("device_id")).toString();
    const auto environment = p.value(QStringLiteral("environment")).toString();
    const auto previous = m_botTargets.value(bot->id);
    if (id.isEmpty()) {
        m_botTargets.remove(bot->id);
    } else {
        const auto device = m_deviceReg.get(id);
        static const QRegularExpression environmentId(QStringLiteral("\\A[a-z][a-z0-9_]{1,63}\\z"));
        if (!device || device->role != QStringLiteral("provider") || !environmentId.match(environment).hasMatch())
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("Choose an enrolled device environment."));
        m_botTargets.insert(bot->id, QJsonObject{{QStringLiteral("device_id"), id}, {QStringLiteral("environment"), environment},
                                                 {QStringLiteral("label"), environmentLabel(environment)}});
    }
    if (!saveBotTargets()) {
        if (previous.isUndefined()) m_botTargets.remove(bot->id); else m_botTargets.insert(bot->id, previous);
        return Response::failure(req.id, QStringLiteral("store_error"), QStringLiteral("Core could not save the default computer."));
    }
    m_audit.record(QStringLiteral("device.target.default.set"), true, QStringLiteral("medium"),
                   bot->id + QLatin1Char(' ') + (id.isEmpty() ? QStringLiteral("personal_core") : id + QLatin1Char('/') + environment));
    notifyGatewayToolsChanged();
    return Response::success(req.id, {{QStringLiteral("targets"), m_botTargets}});
}


// ---- Standalone: this daemon hosts its own Windows provider --------------------------
// A Windows install without a remote Core runs jarvisd locally (role client).
// Rather than a second tool path, the same signed device-provider protocol,
// consent leases, schema pins, lending and policy apply: the local provider
// enrolls to this daemon's DeviceServer over loopback and the desktop app on
// this computer is its owner. CINDRO_LOCAL_PROVIDER_HOST=1 enables the same on
// other platforms for tests.
bool ControlServer::localProviderHost() const
{
    if (m_config.isServer())
        return false;
#ifdef Q_OS_WIN
    return qEnvironmentVariable("CINDRO_LOCAL_PROVIDER_HOST") != QStringLiteral("0");
#else
    return qEnvironmentVariable("CINDRO_LOCAL_PROVIDER_HOST") == QStringLiteral("1");
#endif
}

bool ControlServer::hostsDeviceProviders() const
{
    return m_config.isServer() || localProviderHost();
}

QString ControlServer::localProviderOwnerId() const
{
    if (!m_localProviderOwner.isEmpty())
        return m_localProviderOwner;
    const QString path = Config::configDir() + QStringLiteral("/local_provider_owner");
    QFile f(path);
    static const QRegularExpression pattern(QStringLiteral("\\A[0-9a-f]{16}\\z"));
    if (f.open(QIODevice::ReadOnly)) {
        const auto value = QString::fromLatin1(f.readAll()).trimmed();
        if (pattern.match(value).hasMatch())
            return m_localProviderOwner = value;
    }
    const auto value = QString::fromLatin1(QUuid::createUuid().toRfc4122().toHex()).left(16);
    QSaveFile out(path);
    if (out.open(QIODevice::WriteOnly)) {
        out.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
        out.write(value.toLatin1());
        if (out.commit())
            m_localProviderOwner = value;
    }
    return m_localProviderOwner;
}

Response ControlServer::localProviderOwner(const Request &req)
{
    if (!localProviderHost() || currentActor() != QStringLiteral("admin"))
        return Response::failure(req.id, QStringLiteral("forbidden"), QStringLiteral("This computer is connected to a Cindro Core."));
    const auto owner = localProviderOwnerId();
    if (owner.isEmpty())
        return Response::failure(req.id, QStringLiteral("store_error"), QStringLiteral("Cindro could not save this computer's sharing owner."));
    const auto key = m_deviceReg.identityPublicKey();
    return Response::success(req.id, {{QStringLiteral("core_url"), QStringLiteral("ws://127.0.0.1:%1").arg(m_config.devicePort)},
        {QStringLiteral("fingerprint"), QString::fromLatin1(QCryptographicHash::hash(key, QCryptographicHash::Sha256).toHex())},
        {QStringLiteral("client_id"), owner}});
}

std::optional<BotRow> ControlServer::deviceBotFor(const SessionRow &row)
{
    if (!row.standingBotId.isEmpty()) {
        const auto bot = m_team.bot(row.standingBotId);
        if (bot && !bot->archived && bot->kind != QStringLiteral("worker"))
            return bot;
        return std::nullopt;
    }
    // A talker's job worker acts for its parent bot, under that bot's grants.
    if (!m_jobs.isOpen())
        return std::nullopt;
    const auto job = m_jobs.jobForWorker(row.id);
    if (!job || !job->active() || job->chatSessionId != row.parentSessionId || !isTalkerSession(job->chatSessionId))
        return std::nullopt;
    if (const auto parent = nativeWorkerParent(row))
        return parent; // a managed worker on a Linux server Core
    // Every other Core that hosts device providers (the Windows edition, a
    // client Core with CINDRO_LOCAL_PROVIDER_HOST=1) and every other worker
    // brain also acts for the chat's bot. Without this a job there saw no
    // device tools at all, e.g. not the PowerShell the user shared.
    if (!hostsDeviceProviders())
        return std::nullopt;
    return workerParentBot(row, job->chatSessionId);
}

// A device's name is chosen by whoever paired it: data, not instructions. It
// goes into the talker's system text and the worker's tool list as a plain
// label: no control, format or bidi characters, no quotes, one short line.
static QString promptSafeName(const QString &name)
{
    QString out;
    for (const QChar c : Redactor::redact(name)) {
        const auto category = c.category();
        if (category == QChar::Other_Control || category == QChar::Other_Format ||
            category == QChar::Other_NotAssigned || category == QChar::Separator_Line ||
            category == QChar::Separator_Paragraph)
            out += QLatin1Char(' ');
        else if (c == QLatin1Char('"') || c == QLatin1Char('`') || c == QChar(0x201C) || c == QChar(0x201D))
            out += QLatin1Char('\'');
        else
            out += c;
    }
    out = out.simplified().left(60);
    return out.isEmpty() ? QStringLiteral("device") : out;
}

bool ControlServer::deviceToolOffered(const SessionRow &row, const QString &deviceId, const QString &environmentId,
                                      const QJsonObject &tool, const DeviceLend &lend)
{
    const QString name = tool.value(QStringLiteral("name")).toString();
    if (!tool.value(QStringLiteral("available")).toBool() || !lendsToolResources(lend, tool) || isRemoteControlTool(name))
        return false;
    auto preview = nativeToolAction(row, operationName, {{QStringLiteral("tool"), name}});
    preview.target = QStringLiteral("device:") + deviceId + QLatin1Char('/') + environmentId;
    return decideRemoteDeviceOperation(preview, row.id, true).decision != QStringLiteral("deny");
}

bool ControlServer::isGatewayGroupPrefix(const QString &prefix)
{
    static const QStringList reserved{QStringLiteral("native"), QStringLiteral("team"), QStringLiteral("computer_use"),
        QStringLiteral("real_screen"), QStringLiteral("remote"), QStringLiteral("setup"), QStringLiteral("render_widget"),
        QStringLiteral("fleet"), QStringLiteral("notes"), QStringLiteral("ask_user")};
    return reserved.contains(prefix);
}

QJsonArray ControlServer::flatDeviceTools(const SessionRow &row)
{
    QJsonArray tools;
    QHash<QString, FlatDeviceRoute> routes;
    const auto bot = deviceBotFor(row);
    if (!bot || !hostsDeviceProviders() || m_emergency.isEngaged() || m_userStopped.contains(row.id) ||
        m_sessionProfile.value(row.id).chatOnly) {
        m_flatDeviceRoutes.remove(row.id);
        return tools;
    }
    // Names already handed out in this session stay with their device, online
    // or not; a new device never takes one (docs/TALKER_WORKER.md).
    auto &bound = m_flatDevicePrefixes[row.id];
    QSet<QString> prefixes;
    for (auto it = bound.constBegin(); it != bound.constEnd(); ++it)
        prefixes.insert(it.value());
    QStringList ids = m_deviceProviders.keys();
    std::sort(ids.begin(), ids.end()); // stable names across turns
    for (const QString &id : ids) {
        const auto live = m_deviceProviders.value(id);
        const auto device = m_deviceReg.get(id);
        if (live.report.isEmpty() || !device || device->role != QStringLiteral("provider") ||
            remoteDeviceGrant(row, id).isEmpty() ||
            m_toolPins.value(pinKey(id)).toObject().value(QStringLiteral("schema_hash")) != deviceProviderManifestHash(live.report))
            continue;
        QString prefix = bound.value(id);
        if (prefix.isEmpty()) {
            // laptop, windows_pc, phone ... : lower-case, no "__", never a gateway group.
            prefix = device->name.toLower();
            prefix.replace(QRegularExpression(QStringLiteral("[^a-z0-9]+")), QStringLiteral("_"));
            prefix = prefix.left(24);
            while (prefix.startsWith(QLatin1Char('_'))) prefix.remove(0, 1);
            while (prefix.endsWith(QLatin1Char('_'))) prefix.chop(1);
            if (prefix.isEmpty())
                prefix = QStringLiteral("device");
            if (isGatewayGroupPrefix(prefix))
                prefix += QStringLiteral("_device");
            const QString base = prefix;
            for (int n = 2; prefixes.contains(prefix); ++n)
                prefix = base + QLatin1Char('_') + QString::number(n);
            prefixes.insert(prefix);
            bound.insert(id, prefix);
        }
        const auto lend = m_lend.get(id);
        for (const auto &envEntry : live.report.value(QStringLiteral("environments")).toArray()) {
            const auto environment = envEntry.toObject();
            const QString environmentId = environment.value(QStringLiteral("id")).toString();
            if (environmentId == QLatin1String(kCodingEnvironment) ||
                !lendAllows(lend, environment, m_settings.letJarvisUseComputer()))
                continue;
            for (const auto &entry : environment.value(QStringLiteral("tools")).toArray()) {
                const auto tool = entry.toObject();
                const QString name = tool.value(QStringLiteral("name")).toString();
                if (!deviceToolOffered(row, id, environmentId, tool, lend))
                    continue;
                QString flat = prefix + QStringLiteral("__") + name;
                if (routes.contains(flat))
                    flat = prefix + QStringLiteral("__") + environmentId + QLatin1Char('_') + name;
                if (flat.size() > 64 || routes.contains(flat))
                    continue;
                auto schema = modelSchema(tool.value(QStringLiteral("inputSchema")), QStringLiteral("#/")).toObject();
                schema.insert(QStringLiteral("type"), QStringLiteral("object"));
                if (!schema.contains(QStringLiteral("properties")))
                    schema.insert(QStringLiteral("properties"), QJsonObject());
                const QString about = Redactor::redact(tool.value(QStringLiteral("description")).toString().simplified()).left(400);
                tools.append(QJsonObject{{QStringLiteral("name"), flat},
                    {QStringLiteral("description"), QStringLiteral("[%1] %2 Runs on the device \"%3\" (%4), not on Core. "
                        "The result arrives as a Core Action; keep its ID.")
                        .arg(prefix, about.isEmpty() ? QString(name).replace(QLatin1Char('_'), QLatin1Char(' ')) + QLatin1Char('.') : about,
                             promptSafeName(device->name), environmentLabel(environmentId))},
                    {QStringLiteral("inputSchema"), schema}});
                routes.insert(flat, {id, environmentId, name});
            }
        }
    }
    m_flatDeviceRoutes.insert(row.id, routes);
    return tools;
}

// What a job of this talker can use, by the same checks as the job's own tool
// list (remoteDeviceGrant for the chat's bot, deviceToolOffered per tool), so
// the talker never announces a device or tool the job will not see.
QJsonArray ControlServer::sharedDevicesFor(const SessionRow &talker)
{
    QJsonArray out;
    if (!hostsDeviceProviders())
        return out;
    QStringList ids = m_deviceProviders.keys();
    std::sort(ids.begin(), ids.end());
    for (const QString &id : std::as_const(ids)) {
        const auto live = m_deviceProviders.value(id);
        const auto device = m_deviceReg.get(id);
        if (live.report.isEmpty() || !device || device->role != QStringLiteral("provider") ||
            remoteDeviceGrant(talker, id).isEmpty() ||
            m_toolPins.value(pinKey(id)).toObject().value(QStringLiteral("schema_hash")) != deviceProviderManifestHash(live.report))
            continue;
        const auto lend = m_lend.get(id);
        QJsonArray environments;
        for (const auto &envEntry : live.report.value(QStringLiteral("environments")).toArray()) {
            const auto environment = envEntry.toObject();
            const QString environmentId = environment.value(QStringLiteral("id")).toString();
            if (environmentId == QLatin1String(kCodingEnvironment) ||
                !lendAllows(lend, environment, m_settings.letJarvisUseComputer()))
                continue;
            bool usable = false;
            for (const auto &entry : environment.value(QStringLiteral("tools")).toArray())
                if (deviceToolOffered(talker, id, environmentId, entry.toObject(), lend)) {
                    usable = true;
                    break;
                }
            if (usable)
                environments.append(QJsonObject{{QStringLiteral("id"), environmentId},
                                                {QStringLiteral("label"), environmentLabel(environmentId)}});
        }
        if (!environments.isEmpty())
            out.append(QJsonObject{{QStringLiteral("name"), promptSafeName(device->name)},
                                   {QStringLiteral("environments"), environments}});
    }
    return out;
}

// One line for [TALKER MODE], rebuilt every turn from the live inventory, so
// the talker never tells the user that nothing is shared when something is.
QString ControlServer::sharedDevicesLine(const SessionRow &talker)
{
    QStringList parts;
    for (const auto &entry : sharedDevicesFor(talker)) {
        const auto device = entry.toObject();
        QStringList labels;
        for (const auto &environment : device.value(QStringLiteral("environments")).toArray())
            labels << environment.toObject().value(QStringLiteral("label")).toString();
        parts << QStringLiteral("\"%1\" (%2)").arg(device.value(QStringLiteral("name")).toString(),
                                                    labels.join(QStringLiteral("; ")));
    }
    if (parts.isEmpty())
        return QStringLiteral("- Shared devices: none right now, so a job cannot use the user's computers. If the user "
                              "wants one used, tell them plainly they can share it from the Cindro app on that computer "
                              "(This computer, then choose what to share), and you can start the job once it shows here. "
                              "Leave start_job's device_hint out.\n");
    return QStringLiteral("- Shared devices (a job can use these; give the name as start_job's device_hint): ") +
        parts.join(QStringLiteral(", ")) + QStringLiteral(".\n");
}

Response ControlServer::callFlatDeviceTool(const SessionRow &row, const QString &name, const QJsonObject &args,
                                           const std::function<void(const Response &)> &complete)
{
    auto route = m_flatDeviceRoutes.value(row.id).value(name);
    if (route.deviceId.isEmpty()) {
        flatDeviceTools(row); // the catalog may have changed since the brain listed it
        route = m_flatDeviceRoutes.value(row.id).value(name);
    }
    if (route.deviceId.isEmpty()) {
        const QString prefix = name.section(QStringLiteral("__"), 0, 0);
        const auto bound = m_flatDevicePrefixes.value(row.id);
        const auto routes = m_flatDeviceRoutes.value(row.id);
        for (auto it = bound.constBegin(); it != bound.constEnd(); ++it) {
            if (it.value() != prefix)
                continue;
            for (auto r = routes.constBegin(); r != routes.constEnd(); ++r)
                if (r.value().deviceId == it.key())
                    return remoteError("unavailable", "That device has no such tool available now.");
            return remoteError("device_offline", "That device went offline or is no longer shared, so its tools "
                               "are unavailable now. Its name is not given to another device.");
        }
        return remoteError("unavailable", "That device tool is not available now. The device may be offline or no longer shared.");
    }
    QScopedValueRollback<bool> flat(m_flatDeviceCall, true);
    return callRemoteDevice(row, route.tool, {{QStringLiteral("device_id"), route.deviceId},
        {QStringLiteral("environment"), route.environment}, {QStringLiteral("arguments"), args},
        {QStringLiteral("continuation"), QStringLiteral("wait")}}, nullptr, complete);
}

} // namespace jarvis
