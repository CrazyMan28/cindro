#include "jarvis/AgentDesktop.h"
#include "jarvis/DataPaths.h"
#include "jarvis/ControlTokens.h"

#include <cerrno>
#include <signal.h> // kill, SIGTERM, SIGKILL
#include <sys/types.h>
#include <unistd.h> // getuid

#include <QSet>

#include <QCoreApplication>
#include <QCryptographicHash>
#include <QDateTime>
#include <QDir>
#include <QElapsedTimer>
#include <QEventLoop>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QProcessEnvironment>
#include <QRandomGenerator>
#include <QRegularExpression>
#include <QSaveFile>
#include <QScopeGuard>
#include <QStringList>
#include <QTcpServer>
#include <QTimer>
#include <QThread>
#include <QTemporaryDir>
#include <QUrl>
#include <QPointer>
#include <QStandardPaths>
#include <sodium.h>

namespace jarvis {

QJsonObject AgentDesktopInfo::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("session_id"), sessionId);
    o.insert(QStringLiteral("desk_id"), ownerKey);
    o.insert(QStringLiteral("port"), port);
    o.insert(QStringLiteral("mcp_url"), mcpUrl);
    o.insert(QStringLiteral("wayland_display"), waylandDisplay);
    o.insert(QStringLiteral("swaysock"), swaysock);
    o.insert(QStringLiteral("sway_pid"), double(swayPid));
    o.insert(QStringLiteral("engine_pid"), double(enginePid));
    o.insert(QStringLiteral("width"), width);
    o.insert(QStringLiteral("height"), height);
    o.insert(QStringLiteral("up"), up);
    o.insert(QStringLiteral("suspended"), suspended);
    o.insert(QStringLiteral("isolated"), isolated);
    o.insert(QStringLiteral("state"), state);
    if (!diagnostic.isEmpty()) o.insert(QStringLiteral("diagnostic"), diagnostic);
    // NB: bearer is intentionally omitted (never echoed to clients).
    return o;
}

namespace {

QString runtimeRoot()
{
    const QByteArray xdg = qgetenv("XDG_RUNTIME_DIR");
    if (!xdg.isEmpty())
        return QString::fromLocal8Bit(xdg);
    return QStringLiteral("/run/user/") + QString::number(getuid());
}

bool safeSegment(const QString &id)
{
    static const QRegularExpression allowed(QStringLiteral("\\A[A-Za-z0-9_-]{1,80}\\z"));
    return allowed.match(id).hasMatch();
}

bool privateChild(const QString &parent, const QString &name)
{
    const QDir dir(parent);
    const QFileInfo child(dir.filePath(name));
    if (child.isSymLink() || (!child.isDir() && !dir.mkdir(name)))
        return false;
    return QFile::setPermissions(child.filePath(), QFileDevice::ReadOwner | QFileDevice::WriteOwner |
                                                QFileDevice::ExeOwner);
}

QString desktopSessionBus(const QString &runtime)
{
    return QStringLiteral("unix:path=%1").arg(QString::fromLatin1(
        QUrl::toPercentEncoding(runtime + QStringLiteral("/.dbus"), "/")));
}

bool writeDesktopSessionBusConfig(const QString &path, const QString &address)
{
    // The compositor and its session engines live in separate namespaces.
    // Use a filesystem socket reachable through just their shared runtime.
    QSaveFile file(path);
    const QByteArray bytes = QStringLiteral(
        "<busconfig><type>session</type><listen>%1</listen>"
        "<auth>EXTERNAL</auth><standard_session_servicedirs/>"
        "<policy context=\"default\"><allow send_destination=\"*\"/>"
        "<allow receive_sender=\"*\"/><allow own=\"*\"/></policy>"
        "</busconfig>").arg(address).toUtf8();
    return file.open(QIODevice::WriteOnly) && file.write(bytes) == bytes.size() && file.commit();
}

void boundedDiagnostics(QProcess *process)
{
    // Descendant application output must never become an unbounded buffer in
    // Core outside the desktop cgroup, or put manual authentication into logs.
    process->setStandardOutputFile(QProcess::nullDevice());
    QObject::connect(process, &QProcess::readyReadStandardError, process, [process] {
        const QByteArray chunk = process->readAllStandardError();
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        if (now - process->property("stderr_window_at").toLongLong() >= 1000) {
            process->setProperty("stderr_window_at", now);
            process->setProperty("stderr_window_bytes", 0);
        }
        const qint64 bytes = process->property("stderr_window_bytes").toLongLong() + chunk.size();
        process->setProperty("stderr_window_bytes", bytes);
        if (bytes > 1024 * 1024) {
            process->closeReadChannel(QProcess::StandardError);
            process->setProperty("desktop_stderr", QByteArray("Desktop diagnostic output exceeded its rate limit"));
            return;
        }
        const QByteArray tail = process->property("desktop_stderr").toByteArray() + chunk;
        process->setProperty("desktop_stderr", tail.right(3000));
    });
}


QSet<pid_t> processTargets(const QByteArray &scope)
{
    QSet<pid_t> targets;
    const auto entries = QDir(QStringLiteral("/proc")).entryList(QDir::Dirs | QDir::NoDotAndDotDot);
    const QByteArray marker = "CINDRO_DESKTOP_SCOPE=" + scope;
    for (const QString &entry : entries) {
        bool ok = false;
        const pid_t pid = entry.toInt(&ok);
        if (!ok || pid <= 1 || pid == getpid())
            continue;
        QFile environment(QStringLiteral("/proc/") + entry + QStringLiteral("/environ"));
        if (!environment.open(QIODevice::ReadOnly) || !environment.readAll().split('\0').contains(marker))
            continue;
        const pid_t group = getpgid(pid);
        if (group > 1)
            targets.insert(group == getpgrp() ? pid : -group);
    }
    return targets;
}


} // namespace

AgentDesktop::AgentDesktop(Options opts, QObject *parent)
    : QObject(parent), m_opts(std::move(opts))
{
    if (m_opts.engineBinary.isEmpty() && m_opts.engineDir.isEmpty() &&
        !qEnvironmentVariableIsSet("JARVIS_ENGINE_DIR")) {
        const QDir executables(QCoreApplication::applicationDirPath());
        const QString packaged = executables.filePath(QStringLiteral("engine/jarvis-engine/jarvis-engine"));
        if (QFileInfo(packaged).isExecutable())
            m_opts.engineBinary = packaged;
    }
    if (m_opts.engineBinary.isEmpty() && m_opts.engineDir.isEmpty())
        m_opts.engineDir = defaultEngineDir();
    if (m_opts.basePort <= 0)
        m_opts.basePort = 8810;
    if (m_opts.runtimeAssets.isEmpty())
        for (const QString &path : qEnvironmentVariable("CINDRO_DESKTOP_RUNTIME_ASSETS").split(QLatin1Char(':'), Qt::SkipEmptyParts))
            m_opts.runtimeAssets.append(QFileInfo(path).canonicalFilePath());
    if (m_opts.sandboxRunner.isEmpty()) {
        const QStringList candidates{
            QDir(QCoreApplication::applicationDirPath()).filePath(QStringLiteral("cindro-desktop-sandbox")),
            QStringLiteral("/opt/cindro/bin/cindro-desktop-sandbox"),
            QDir(m_opts.engineDir).filePath(QStringLiteral("../packaging/cindro-core/desktop-sandbox.py"))};
        for (const QString &path : candidates)
            if (QFileInfo(path).isFile()) { m_opts.sandboxRunner = QFileInfo(path).canonicalFilePath(); break; }
    }
}

AgentDesktop::~AgentDesktop()
{
    m_destroying = true;
    while (!m_operations.isEmpty()) m_operations.first().destroy();
    teardownAll();
}

QString AgentDesktop::defaultEngineDir()
{
    // Find the computer-use engine (must contain pyproject.toml). The daemon may
    // run from the DEV build (<root>/build/daemon) OR the INSTALLED path
    // (~/.local/bin) — the installed case is why an exe-relative-only guess broke:
    // ~/.local/bin/../../computer-use = ~/computer-use, which doesn't exist, so the
    // engine failed to start ("chdir: No such file or directory") and took down
    // ALL computer-use (agent desktop, browser tools). Probe, in order:
    //   1. $JARVIS_ENGINE_DIR (explicit override — set by the systemd unit)
    //   2. exe-relative dev-build + installed layouts
    //   3. the known monorepo checkout
    // Return the first that actually holds the engine; else the dev-build guess.
    auto hasEngine = [](const QString &dir) {
        return !dir.isEmpty()
            && QFileInfo::exists(QDir(dir).absoluteFilePath(QStringLiteral("pyproject.toml")))
            && QFileInfo::exists(QDir(dir).absoluteFilePath(QStringLiteral("computer_use_mcp")));
    };
    const QString exeDir = QCoreApplication::applicationDirPath();
    const QString home = QDir::homePath();
    QStringList candidates;
    const QString fromEnv = qEnvironmentVariable("JARVIS_ENGINE_DIR");
    if (!fromEnv.isEmpty())
        candidates << fromEnv;
    candidates
        << QDir(exeDir).absoluteFilePath(QStringLiteral("../../computer-use"))  // dev: build/daemon
        << QDir(exeDir).absoluteFilePath(QStringLiteral("../computer-use"))      // alt layout
        << QDir(exeDir).absoluteFilePath(QStringLiteral("../share/jarvis/computer-use")) // installed share
        << home + QStringLiteral("/projects/computer_use/computer-use")          // known checkout
        << home + QStringLiteral("/.local/share/jarvis/computer-use");            // installed data
    for (const QString &c : std::as_const(candidates)) {
        const QString abs = QDir(c).absolutePath();
        if (hasEngine(abs))
            return abs;
    }
    // Nothing found — return the dev-build guess (the caller logs the failure).
    return QDir(exeDir).absoluteFilePath(QStringLiteral("../../computer-use"));
}

bool AgentDesktop::nestedDesktopSupported()
{
    // Linux always can: a nested headless sway needs no privilege or opt-in.
    return true;
}

QString AgentDesktop::genBearer()
{
    auto *rng = QRandomGenerator::system();
    QByteArray bytes(24, Qt::Uninitialized);
    for (int i = 0; i < bytes.size(); ++i)
        bytes[i] = char(rng->bounded(256));
    return QString::fromLatin1(bytes.toHex());
}

bool AgentDesktop::wrapSandbox(QProcess &process, const Compositor &compositor,
                               const QString &configPath, int port,
                               const QString &engineSocket, QString *error)
{
    auto fail = [&](const QString &message) { if (error) *error = message; return false; };
    if (m_opts.sandboxRunner.isEmpty() || QStandardPaths::findExecutable(QStringLiteral("bwrap")).isEmpty())
        return fail(QStringLiteral("Install bubblewrap and cindro-desktop-sandbox to start personal computers"));
    QJsonObject environment;
    for (const QString &key : process.processEnvironment().keys())
        environment.insert(key, process.processEnvironment().value(key));
    QStringList executionPath;
    QStringList libraries;
    for (const QString &asset : m_opts.runtimeAssets) {
        executionPath << asset + QStringLiteral("/bin");
        libraries << asset + QStringLiteral("/lib") << asset + QStringLiteral("/lib/x86_64-linux-gnu");
    }
    executionPath << QStringLiteral("/usr/bin") << QStringLiteral("/bin");
    environment.insert(QStringLiteral("PATH"), executionPath.join(QLatin1Char(':')));
    if (!libraries.isEmpty()) environment.insert(QStringLiteral("LD_LIBRARY_PATH"), libraries.join(QLatin1Char(':')));
    QJsonArray command{process.program()};
    for (const QString &argument : process.arguments()) command.append(argument);
    QJsonArray assets;
    for (const QString &asset : m_opts.runtimeAssets) assets.append(asset);
    if (!m_opts.engineBinary.isEmpty()) assets.append(QFileInfo(m_opts.engineBinary).absolutePath());
    else {
        const QDir source(m_opts.engineDir);
        for (const QString &part : {QStringLiteral("computer_use_mcp"), QStringLiteral("extension"), QStringLiteral(".venv")})
            assets.append(QFileInfo(source.filePath(part)).canonicalFilePath());
        const QFileInfo python(QDir(m_opts.engineDir).filePath(QStringLiteral(".venv/bin/python")));
        const QString base = QFileInfo(python.canonicalFilePath()).absoluteDir().absoluteFilePath(QStringLiteral(".."));
        if (!base.isEmpty() && !base.startsWith(QStringLiteral("/usr/"))) assets.append(QDir(base).canonicalPath());
    }
    assets.append(compositor.confPath);
    if (!compositor.sessionBusConfig.isEmpty()) assets.append(compositor.sessionBusConfig);
    QJsonArray mounts;
    for (const QString &path : compositor.storageMounts)
        mounts.append(QJsonObject{{QStringLiteral("source"), path}, {QStringLiteral("target"), path}});
    for (auto it = compositor.workspaceMounts.cbegin(); it != compositor.workspaceMounts.cend(); ++it) {
        const QString source = compositor.workspaceSources.value(it.key());
        if (source.isEmpty())
            return fail(QStringLiteral("An authorized private workspace view is missing."));
        mounts.append(QJsonObject{{QStringLiteral("source"), source}, {QStringLiteral("target"), it.key()},
                                  {QStringLiteral("readonly"), !it.value()}});
    }
    const QString engineConfig = process.processEnvironment().value(QStringLiteral("CU_CONFIG_DIR"));
    if (!engineConfig.isEmpty()) mounts.append(QJsonObject{{QStringLiteral("source"), engineConfig}});
    QJsonObject config{{QStringLiteral("runtime_dir"), compositor.runtimeDir},
                       {QStringLiteral("home_dir"), compositor.homeDir},
                       {QStringLiteral("command"), command},
                       {QStringLiteral("environment"), environment},
                       {QStringLiteral("read_only_paths"), assets},
                       {QStringLiteral("mounts"), mounts},
                       {QStringLiteral("policy_file"), compositor.policyFile},
                       {QStringLiteral("working_directory"), compositor.homeDir}};
    config.insert(QStringLiteral("diagnostic_file"), compositor.policyFile +
        (port ? QStringLiteral(".engine%1.blocked.json").arg(port) : QStringLiteral(".sway.blocked.json")));
    if (port) {
        config.insert(QStringLiteral("relay_port"), port);
        config.insert(QStringLiteral("engine_socket"), engineSocket);
    }
    QSaveFile file(configPath);
    const QByteArray bytes = QJsonDocument(config).toJson(QJsonDocument::Compact);
    if (!file.open(QIODevice::WriteOnly) || !file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner) ||
        file.write(bytes) != bytes.size() || !file.commit())
        return fail(QStringLiteral("cannot write private desktop launch configuration"));
    process.setProgram(QStringLiteral("/usr/bin/python3"));
    process.setArguments({m_opts.sandboxRunner, QStringLiteral("--config"), configPath});
    // The host supervisor needs only system runtime assets, never daemon or provider environment.
    QProcessEnvironment supervisor;
    supervisor.insert(QStringLiteral("PATH"), QStringLiteral("/usr/bin:/bin"));
    supervisor.insert(QStringLiteral("CINDRO_DESKTOP_SCOPE"), QString::fromUtf8(compositor.scope));
    const QString hostProxy = qEnvironmentVariable("CINDRO_DESKTOP_HOST_PROXY");
    if (!hostProxy.isEmpty()) supervisor.insert(QStringLiteral("CINDRO_DESKTOP_HOST_PROXY"), hostProxy);
    process.setProcessEnvironment(supervisor);
    return true;
}

bool AgentDesktop::authorizeNetwork(const QString &sessionId, const QUrl &url)
{
    const auto desk = m_desks.find(sessionId);
    if (desk == m_desks.end() || !desk->second->info.isolated ||
        (url.scheme() != QStringLiteral("http") && url.scheme() != QStringLiteral("https")) ||
        !url.userInfo().isEmpty() || url.host().isEmpty()) return false;
    const int port = url.port(url.scheme() == QStringLiteral("https") ? 443 : 80);
    if (port != 80 && port != 443) return false;
    const QString path = desk->second->compositor->policyFile;
    QFile previous(path);
    QJsonArray destinations;
    if (previous.open(QIODevice::ReadOnly)) {
        const auto policy = QJsonDocument::fromJson(previous.readAll()).object();
        if (policy.value(QStringLiteral("expires_at")).toInteger() > QDateTime::currentMSecsSinceEpoch())
            destinations = policy.value(QStringLiteral("destinations")).toArray();
    }
    const QString host = QString::fromLatin1(QUrl::toAce(url.host())).toLower();
    const QJsonObject destination{{QStringLiteral("host"), host}, {QStringLiteral("port"), port}};
    if (!destinations.contains(destination)) {
        if (destinations.size() >= 64) return false;
        destinations.append(destination);
    }
    QSaveFile file(path);
    const QByteArray bytes = QJsonDocument(QJsonObject{{QStringLiteral("destinations"), destinations},
        {QStringLiteral("expires_at"), QDateTime::currentMSecsSinceEpoch() + 15 * 60 * 1000}}).toJson(QJsonDocument::Compact);
    return file.open(QIODevice::WriteOnly) && file.write(bytes) == bytes.size() && file.commit();
}

void AgentDesktop::revokeNetwork(const QString &sessionId)
{
    const auto desk = m_desks.find(sessionId);
    if (desk == m_desks.end()) return;
    QSaveFile file(desk->second->compositor->policyFile);
    if (file.open(QIODevice::WriteOnly) && file.write("{\"destinations\":[]}") > 0) file.commit();
}

QJsonObject AgentDesktop::networkDiagnostics(const QString &sessionId) const
{
    const auto desk = m_desks.find(sessionId);
    if (desk == m_desks.end()) return {};
    const QFileInfo policy(desk->second->compositor->policyFile);
    QJsonArray blocked;
    static const QRegularExpression host(QStringLiteral("\\A[A-Za-z0-9._:-]{1,253}\\z"));
    for (const QString &name : policy.dir().entryList({policy.fileName() + QStringLiteral(".*.blocked.json")}, QDir::Files | QDir::NoSymLinks)) {
        QFile file(policy.dir().filePath(name));
        if (!file.open(QIODevice::ReadOnly) || file.size() > 65536) continue;
        const auto document = QJsonDocument::fromJson(file.readAll());
        const auto records = document.isArray() ? document.array() : document.object().value(QStringLiteral("blocked")).toArray();
        for (const auto &entry : records) {
            const auto record = entry.toObject();
            if (!host.match(record.value(QStringLiteral("host")).toString()).hasMatch() ||
                QDateTime::currentMSecsSinceEpoch() - record.value(QStringLiteral("at")).toInteger() > 3600000) continue;
            blocked.append(QJsonObject{{QStringLiteral("host"), record.value(QStringLiteral("host"))},
                {QStringLiteral("port"), record.value(QStringLiteral("port"))},
                {QStringLiteral("reason"), record.value(QStringLiteral("reason"))},
                {QStringLiteral("at"), record.value(QStringLiteral("at"))}});
            if (blocked.size() == 64) return {{QStringLiteral("blocked_domains"), blocked}};
        }
    }
    return {{QStringLiteral("blocked_domains"), blocked}};
}

void AgentDesktop::setWorkspaceMounts(const QString &sessionId, const QMap<QString, bool> &mounts,
                                     const QMap<QString, QString> &sources)
{
    if (m_workspaceMounts.value(sessionId) == mounts && m_workspaceSources.value(sessionId) == sources) return;
    m_workspaceMounts.insert(sessionId, mounts);
    m_workspaceSources.insert(sessionId, sources);
    if (m_startingSessions.contains(sessionId)) m_cancelledStarts.insert(sessionId);
    const auto current = m_desks.find(sessionId);
    if (current == m_desks.end() || (current->second->compositor->workspaceMounts == mounts &&
                                   current->second->compositor->workspaceSources == sources)) return;
    stopOwner(sessionId);
}

int AgentDesktop::nextPort() const
{
    int p = m_opts.basePort;
    auto used = [&](int port) {
        for (const auto &[id, desk] : m_desks)
            if (desk->info.port == port)
                return true;
        for (const auto &[id, res] : m_reserved)   // don't collide with a reservation
            if (res.first == port)
                return true;
        return false;
    };
    QTcpServer probe;
    for (; p <= 65535; ++p)
        if (!used(p) && probe.listen(QHostAddress::LocalHost, quint16(p)))
            return p;
    return 0;
}

QString AgentDesktop::writeSwayConf(const QString &sessionId, int width, int height) const
{
    // A minimal nested-sway config: a single HEADLESS-1 output at the requested
    // size, no idle/lock, no bars. The loud cursor theme makes the agent
    // pointer visually distinct from the user's.
    const QString dir = dataDir() + QStringLiteral("/agent");
    const QString path = QStringLiteral("%1/sway-%2.conf").arg(dir, sessionId);

    QString conf;
    conf += QStringLiteral("# Auto-generated nested agent-desktop sway config (jarvis AgentDesktop)\n");
    conf += QStringLiteral("output HEADLESS-1 resolution %1x%2 position 0 0\n")
                .arg(width).arg(height);
    conf += QStringLiteral("output HEADLESS-1 background #101820 solid_color\n");
    // No screen blanking / locking in the headless desktop. (Do NOT add
    // `hide_cursor` here: sway's grammar is `hide_cursor <timeout-ms>|when-typing`
    // — a bare keyword is a config error. The cursor is shown by default, which
    // is what we want so the loud agent pointer is always visible.)
    conf += QStringLiteral("default_border none\n");
    conf += QStringLiteral("focus_follows_mouse yes\n");
    // Loud cursor theme via seat (sway honors xcursor_theme on seat).
    conf += QStringLiteral("seat * xcursor_theme %1 %2\n")
                .arg(m_opts.cursorTheme).arg(m_opts.cursorSize);

    const QByteArray bytes = conf.toUtf8();
    QSaveFile file(path);
    if (!file.open(QIODevice::WriteOnly) || file.write(bytes) != bytes.size() || !file.commit())
        return {};
    return path;
}

void AgentDesktop::killProc(QProcess *p, int graceMs)
{
    if (!p)
        return;
    p->disconnect();
    if (p->state() == QProcess::NotRunning) {
        p->deleteLater();
        return;
    }
    const pid_t pid = pid_t(p->processId());
    const bool privateGroup = pid > 1 && ::getpgid(pid) == pid;
    if (privateGroup) ::kill(-pid, SIGTERM);
    else p->terminate();
    // Keep shutdown off the daemon thread. The cgroup destructor also kills
    // hostile/detached descendants; this timer owns only the exact launcher.
    p->setParent(QCoreApplication::instance());
    QObject::connect(p, &QProcess::finished, p, &QObject::deleteLater);
    QTimer::singleShot(qMax(1, graceMs), p, [p, pid, privateGroup] {
        if (p->state() == QProcess::NotRunning) return;
        if (privateGroup && pid > 1) ::kill(-pid, SIGKILL);
        p->kill();
    });
}

bool AgentDesktop::Compositor::freeze(bool on)
{
    if (on == suspended)
        return true;
    if (resources.active()) {
        if (!resources.freeze(on))
            return false;
        suspended = on;
        return true;
    }
    QSet<pid_t> changed;
    // Stop descendants that entered a separate process group while the first
    // scan was running. This is a best-effort fallback until cgroup freezing.
    const int passes = on ? 2 : 1;
    for (int pass = 0; pass < passes; ++pass) {
        const auto targets = processTargets(scope);
        for (pid_t target : targets - changed) {
            if (::kill(target, on ? SIGSTOP : SIGCONT) == 0) {
                changed.insert(target);
            } else if (errno != ESRCH) {
                for (pid_t done : std::as_const(changed))
                    ::kill(done, on ? SIGCONT : SIGSTOP);
                return false;
            }
        }
    }
    if (on && changed.isEmpty())
        return false;
    suspended = on;
    return true;
}

bool AgentDesktop::Compositor::writeBrowserPairings() const
{
    const QString extensionName = QStringLiteral("desktop-browser");
    if (!privateChild(runtimeDir, extensionName))
        return false;
    QJsonArray pairings;
    for (auto it = browserPairings.cbegin(); it != browserPairings.cend(); ++it)
        pairings.append(QJsonObject{{QStringLiteral("port"), it.key()}, {QStringLiteral("token"), it.value()}});
    QSaveFile file(QDir(runtimeDir).filePath(extensionName + QStringLiteral("/sessions.json")));
    const QByteArray json = QJsonDocument(pairings).toJson(QJsonDocument::Compact);
    return file.open(QIODevice::WriteOnly) &&
           file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner) &&
           file.write(json) == json.size() && file.commit();
}

AgentDesktop::Compositor::~Compositor()
{
    freeze(false);
    killProc(process);
    if (!runtimeDir.isEmpty())
        QDir(runtimeDir).removeRecursively();
    if (!confPath.isEmpty())
        QFile::remove(confPath);
    if (!sessionBusConfig.isEmpty()) QFile::remove(sessionBusConfig);
    if (!sandboxConfig.isEmpty()) QFile::remove(sandboxConfig);
    if (!policyFile.isEmpty()) QFile::remove(policyFile);
}

bool AgentDesktop::changeResourceBudget(const DesktopBudget &budget, QString *error)
{
    for (const auto &[key, owner] : m_compositors) {
        if (const auto compositor = owner.lock(); compositor && compositor->resources.active() &&
            !compositor->resources.canApply(budget, error))
            return false;
    }
    QList<std::shared_ptr<Compositor>> changed;
    for (const auto &[key, owner] : m_compositors) {
        const auto compositor = owner.lock();
        if (!compositor || !compositor->resources.active())
            continue;
        changed.append(compositor);
        if (!compositor->resources.setBudget(budget, error)) {
            for (const auto &applied : changed)
                applied->resources.setBudget(m_budget, nullptr);
            return false;
        }
    }
    m_budget = budget;
    return true;
}

QJsonArray AgentDesktop::resourceUsage() const
{
    QJsonArray desks;
    for (const auto &[key, owner] : m_compositors) {
        const auto compositor = owner.lock();
        if (!compositor || !compositor->process || compositor->process->state() == QProcess::NotRunning)
            continue;
        QJsonObject entry = compositor->resources.usage();
        entry.insert(QStringLiteral("bot_id"), key.contains(QLatin1Char(':')) ? key.section(QLatin1Char(':'), 0, 0) : QString());
        entry.insert(QStringLiteral("desk_id"), key);
        entry.insert(QStringLiteral("state"), compositor->suspended ? QStringLiteral("asleep") : QStringLiteral("awake"));
        entry.insert(QStringLiteral("budget_enforced"), compositor->resources.active());
        desks.append(entry);
    }
    return desks;
}

void AgentDesktop::setProtectedSessions(const QStringList &sessions, bool protectAll)
{
    m_protectedOwners.clear();
    for (const auto &[sid, desk] : m_desks) {
        if (protectAll || sessions.contains(sid))
            m_protectedOwners.insert(desk->info.ownerKey);
    }
}

void AgentDesktop::touchSession(const QString &sessionId)
{
    const auto desk = m_desks.find(sessionId);
    if (desk != m_desks.end())
        m_pool.touch(desk->second->info.ownerKey);
}

bool AgentDesktop::suspendSession(const QString &sessionId)
{
    const auto desk = m_desks.find(sessionId);
    if (desk == m_desks.end())
        return false;
    const QString owner = desk->second->info.ownerKey;
    if (m_protectedOwners.contains(owner) || m_startingOwners.contains(owner) ||
        !desk->second->compositor->freeze(true))
        return false;
    m_pool.suspended(owner);
    for (const auto &[sid, entry] : m_desks)
        if (entry->info.ownerKey == owner) emit desktopChanged(sid);
    return true;
}

bool AgentDesktop::reserveActiveSlot(const QString &ownerKey)
{
    for (const auto &[key, weak] : m_compositors) {
        const auto compositor = weak.lock();
        if (!compositor || compositor->process->state() == QProcess::NotRunning)
            m_pool.remove(key);
    }
    QSet<QString> protectedOwners = m_protectedOwners | m_startingOwners;
    while (const auto eviction = m_pool.evictionFor(ownerKey, protectedOwners)) {
        if (eviction->isEmpty()) {
            m_pool.awake(ownerKey);
            return true;
        }
        const auto it = m_compositors.find(*eviction);
        const auto compositor = it == m_compositors.end() ? nullptr : it->second.lock();
        if (compositor && !compositor->freeze(true)) {
            protectedOwners.insert(*eviction);
            continue;
        }
        m_pool.suspended(*eviction);
    }
    return false;
}

AgentDesktopInfo AgentDesktop::ensure(const QString &sessionId, QString *err)
{
    return ensureDesktop(sessionId, {}, {}, err);
}

AgentDesktopInfo AgentDesktop::ensureForBot(const QString &sessionId, const QString &botId,
                                           const QString &trustDomain, QString *err)
{
    if (!safeSegment(botId) || !safeSegment(trustDomain)) {
        m_lastError = QStringLiteral("invalid bot desktop owner or trust domain");
        if (err)
            *err = m_lastError;
        return {};
    }
    return ensureDesktop(sessionId, botId, trustDomain, err);
}

AgentDesktopInfo AgentDesktop::ensureDesktop(const QString &sessionId, const QString &botId,
                                            const QString &trustDomain, QString *err)
{
    AgentDesktopInfo result;
    QEventLoop wait;
    bool complete = false;
    ensureForBotAsync(sessionId, botId, trustDomain, [&](AgentDesktopInfo info, QString error) {
        result = info;
        if (err) *err = error;
        complete = true;
        wait.quit();
    });
    if (!complete) wait.exec();
    return result;
}

void AgentDesktop::ensureForBotAsync(const QString &sessionId, const QString &botId,
                                     const QString &trustDomain, Completion done)
{
    if (m_destroying) return;
    if (!safeSegment(sessionId) || (!botId.isEmpty() && (!safeSegment(botId) || !safeSegment(trustDomain)))) {
        done({}, QStringLiteral("invalid desktop identity")); return;
    }
    if (m_startWaiters.contains(sessionId)) {
        m_startWaiters[sessionId].append(std::move(done));
        return;
    }
    const QString owner = botId.isEmpty() ? sessionId : botId + QLatin1Char(':') + trustDomain;
    if (m_startingOwners.contains(owner)) {
        AgentDesktopInfo waiting = info(sessionId);
        waiting.sessionId = sessionId;
        waiting.ownerKey = owner;
        waiting.state = QStringLiteral("starting");
        m_status.insert(sessionId, waiting);
        m_startWaiters[sessionId].append(std::move(done));
        auto connection = std::make_shared<QMetaObject::Connection>();
        *connection = connect(this, &AgentDesktop::provisioned, this,
            [this, connection, owner, sessionId, botId, trustDomain](const QString &key) mutable {
                if (key != owner) return;
                disconnect(*connection);
                const auto callbacks = m_startWaiters.take(sessionId);
                if (m_cancelledStarts.remove(sessionId)) {
                    m_status.remove(sessionId);
                    emit desktopChanged(sessionId);
                    for (const auto &callback : callbacks) callback({}, QStringLiteral("desktop startup canceled"));
                    return;
                }
                ensureForBotAsync(sessionId, botId, trustDomain,
                    [callbacks](AgentDesktopInfo info, QString error) {
                        for (const auto &callback : callbacks) callback(info, error);
                    });
            });
        return;
    }
    m_cancelledStarts.remove(sessionId);
    m_startWaiters[sessionId].append(std::move(done));
    AgentDesktopInfo starting = info(sessionId);
    starting.sessionId = sessionId;
    starting.ownerKey = owner;
    starting.state = QStringLiteral("starting");
    m_status.insert(sessionId, starting);
    emit desktopChanged(sessionId);
    auto task = provisionDesktop(sessionId, botId, trustDomain,
        [this, sessionId, owner](AgentDesktopInfo info, QString error) {
            QTimer::singleShot(0, this, [this, sessionId, owner, info, error] {
                const auto callbacks = m_startWaiters.take(sessionId);
                emit desktopChanged(sessionId);
                emit provisioned(owner);
                for (const auto &callback : callbacks) callback(info, error);
            });
        });
    m_operations.insert(sessionId, task.handle);
    task.handle.promise().finished = [this, sessionId] { m_operations.remove(sessionId); };
    task.handle.promise().failed = [this, sessionId] {
        m_lastError = QStringLiteral("unexpected desktop provisioning failure");
        const auto callbacks = m_startWaiters.take(sessionId);
        for (const auto &callback : callbacks) callback({}, m_lastError);
    };
    task.handle.resume();
}

DesktopTask AgentDesktop::provisionDesktop(QString sessionId, QString botId,
                                            QString trustDomain, Completion done)
{

    m_lastError.clear();
    auto fail = [&](const QString &message) -> AgentDesktopInfo {
        m_lastError = message;
        AgentDesktopInfo failed;
        failed.sessionId = sessionId;
        failed.state = QStringLiteral("failed");
        failed.diagnostic = message;
        m_status.insert(sessionId, failed);
        done({}, message);
        return {};
    };
    if (!safeSegment(sessionId))
        { fail(QStringLiteral("invalid desktop session id")); co_return; }
    if (!QDir().mkpath(dataDir()) || !privateChild(dataDir(), QStringLiteral("agent")))
        { fail(QStringLiteral("cannot create private desktop runtime configuration")); co_return; }

    const bool persistent = !botId.isEmpty();
    const QString ownerKey = persistent ? botId + QLatin1Char(':') + trustDomain : sessionId;
    const AgentDesktopInfo existing = info(sessionId);
    if (existing.up && existing.ownerKey == ownerKey) {
        m_pool.touch(ownerKey);
        m_status.remove(sessionId);
        done(existing, {});
        co_return;
    }
    if (m_startingSessions.contains(sessionId) || m_startingOwners.contains(ownerKey))
        { fail(QStringLiteral("desktop_busy: desktop already provisioning")); co_return; }
    const bool resume = existing.suspended && existing.ownerKey == ownerKey &&
        m_desks.contains(sessionId) && !m_desks.at(sessionId)->compositor->retired &&
        m_desks.at(sessionId)->compositor->workspaceMounts == m_workspaceMounts.value(sessionId) &&
        m_desks.at(sessionId)->compositor->workspaceSources == m_workspaceSources.value(sessionId);
    if (m_desks.contains(sessionId) && !resume) teardown(sessionId);
    m_cancelledStarts.remove(sessionId);
    QElapsedTimer startup;
    startup.start();
    auto aborted = [&] { return m_cancelledStarts.contains(sessionId) || startup.elapsed() >= m_opts.startupTimeoutMs; };
    m_startingOwners.insert(ownerKey);
    m_startingSessions.insert(sessionId);
    const auto startGuard = qScopeGuard([&] {
        m_startingOwners.remove(ownerKey);
        m_startingSessions.remove(sessionId);
        m_cancelledStarts.remove(sessionId);
        const auto it = m_compositors.find(ownerKey);
        if (it == m_compositors.end() || it->second.expired()) {
            m_pool.remove(ownerKey);
            if (it != m_compositors.end()) m_compositors.erase(it);
        }
    });
    // Waiting for an occupied pool is timer-driven; other bots and RPCs continue.
    while (!reserveActiveSlot(ownerKey)) {
        if (aborted()) { fail(QStringLiteral("desktop_busy: active computers remain protected; startup wait timed out or was canceled")); co_return; }
        co_await DesktopDelay{this, 100};
    }
    if (aborted()) { fail(QStringLiteral("desktop startup canceled or timed out")); co_return; }
    if (resume) {
        if (!m_desks.contains(sessionId) || !m_desks.at(sessionId)->compositor->freeze(false)) {
            m_pool.suspended(ownerKey);
            fail(QStringLiteral("desktop_busy: could not resume the bot desktop")); co_return;
        }
        m_status.remove(sessionId);
        done(info(sessionId), {});
        co_return;
    }

    QString profileDir;
    QString downloadsDir;
    QString scratchDir;
    QString stateDir;
    if (persistent) {
        const QString root = dataDir() + QStringLiteral("/desktops");
        if (!privateChild(dataDir(), QStringLiteral("desktops")) || !privateChild(root, botId))
            { fail(QStringLiteral("cannot create the bot desktop directory")); co_return; }
        const QString botDir = root + QLatin1Char('/') + botId;
        for (const QString &name : {QStringLiteral("profile"), QStringLiteral("downloads"),
                                    QStringLiteral("scratch"), QStringLiteral("state")}) {
            if (!privateChild(botDir, name) || !privateChild(botDir + QLatin1Char('/') + name, trustDomain))
                { fail(QStringLiteral("cannot create bot desktop storage: ") + name); co_return; }
        }
        profileDir = botDir + QStringLiteral("/profile/") + trustDomain;
        downloadsDir = botDir + QStringLiteral("/downloads/") + trustDomain;
        scratchDir = botDir + QStringLiteral("/scratch/") + trustDomain;
        stateDir = botDir + QStringLiteral("/state/") + trustDomain;
    }

    auto desk = std::make_unique<Desk>();
    Desk &d = *desk;
    d.info.sessionId = sessionId;
    d.info.ownerKey = ownerKey;
    d.info.width = m_opts.width;
    d.info.height = m_opts.height;
    const QString browserToken = genBearer();
    auto cleanup = qScopeGuard([&] {
        killProc(d.engine);
        if (!d.configDir.isEmpty())
            QDir(d.configDir).removeRecursively();
    });
    // Reuse an engine endpoint only for the same authenticated session.
    if (auto r = m_reserved.find(sessionId); r != m_reserved.end()) {
        QTcpServer probe;
        if (probe.listen(QHostAddress::LocalHost, quint16(r->second.first))) {
            d.info.port = r->second.first;
            d.info.bearer = r->second.second;
        } else {
            // A stale listener must not keep all retries tied to an unusable
            // endpoint. The gateway resolves the current route and credential.
            m_reserved.erase(r);
        }
    }
    if (d.info.port == 0) {
        d.info.port = nextPort();
        if (d.info.port == 0)
            { fail(QStringLiteral("no free loopback port for the desktop engine")); co_return; }
        d.info.bearer = genBearer();
        m_reserved.emplace(sessionId, std::make_pair(d.info.port, d.info.bearer));
    }
    d.info.mcpUrl = QStringLiteral("http://127.0.0.1:%1/mcp").arg(d.info.port);

    // Many session engines can share one bot's display. Each still carries a
    // distinct session ID for policy, tool events and the approval registry.
    d.compositor = m_compositors[ownerKey].lock();
    if (d.compositor && (d.compositor->retired || d.compositor->workspaceMounts != m_workspaceMounts.value(sessionId) ||
                         d.compositor->workspaceSources != m_workspaceSources.value(sessionId))) {
        if (d.compositor->process->state() != QProcess::NotRunning ||
            (d.compositor->resources.active() && !d.compositor->resources.empty())) {
            fail(QStringLiteral("desktop_busy: the prior desktop is stopping; retry after it has closed")); co_return;
        }
        d.compositor.reset();
    }
    if (d.compositor && !d.compositor->freeze(false)) {
        m_pool.suspended(ownerKey);
        { fail(QStringLiteral("desktop_busy: could not resume the bot desktop")); co_return; }
    }
    if (!d.compositor || d.compositor->process->state() == QProcess::NotRunning) {
        d.compositor = std::make_shared<Compositor>();
        Compositor &c = *d.compositor;
        c.profileDir = profileDir;
        c.workspaceMounts = m_workspaceMounts.value(sessionId);
        c.workspaceSources = m_workspaceSources.value(sessionId);
        if (persistent) c.storageMounts = {profileDir, downloadsDir, scratchDir, stateDir};
        const QByteArray digest = QCryptographicHash::hash(ownerKey.toUtf8(), QCryptographicHash::Sha256);
        QTemporaryDir runtime(runtimeRoot() + QStringLiteral("/jarvis-agent-desk-") +
                              QString::fromLatin1(digest.toHex().left(16)) + QStringLiteral("-XXXXXX"));
        if (!runtime.isValid())
            { fail(QStringLiteral("cannot create a private desktop runtime directory")); co_return; }
        runtime.setAutoRemove(false);
        c.runtimeDir = runtime.path();
        if (m_requireIsolation && !privateChild(c.runtimeDir, QStringLiteral(".e"))) {
            fail(QStringLiteral("cannot create protected engine endpoint directory")); co_return;
        }
        c.scope = c.runtimeDir.toUtf8();
        const QString homeParent = persistent ? stateDir : c.runtimeDir;
        if (!privateChild(homeParent, QStringLiteral("home"))) {
            fail(QStringLiteral("cannot create private desktop home")); co_return;
        }
        c.homeDir = homeParent + QStringLiteral("/home");
        if (!persistent) {
            for (const QString &name : {QStringLiteral("profile"), QStringLiteral("downloads"), QStringLiteral("scratch"), QStringLiteral("state")})
                if (!privateChild(c.runtimeDir, name)) { fail(QStringLiteral("cannot create temporary desktop storage")); co_return; }
            profileDir = c.runtimeDir + QStringLiteral("/profile");
            downloadsDir = c.runtimeDir + QStringLiteral("/downloads");
            scratchDir = c.runtimeDir + QStringLiteral("/scratch");
            stateDir = c.runtimeDir + QStringLiteral("/state");
            c.profileDir = profileDir;
        }
        const QString runtimeId = QFileInfo(c.runtimeDir).fileName().mid(QStringLiteral("jarvis-agent-").size());
        const QString authority = dataDir() + QStringLiteral("/agent/network-") + runtimeId;
        c.policyFile = authority + QStringLiteral(".json");
        QSaveFile policy(c.policyFile);
        if (!policy.open(QIODevice::WriteOnly) || policy.write("{\"destinations\":[]}") < 0 || !policy.commit()) {
            fail(QStringLiteral("cannot initialize desktop network policy")); co_return;
        }
        c.confPath = writeSwayConf(runtimeId, d.info.width, d.info.height);
        if (c.confPath.isEmpty())
            { fail(QStringLiteral("cannot write nested sway configuration")); co_return; }
        c.process = new QProcess(this);
        boundedDiagnostics(c.process);
        connect(c.process, &QProcess::finished, this, [this, ownerKey, launcher = c.process] {
            QStringList affected;
            QString diagnostic = QStringLiteral("The desktop stopped unexpectedly. Reopen it to recover its saved profile and files.");
            for (const auto &[sid, entry] : m_desks) {
                if (entry->info.ownerKey != ownerKey || entry->compositor->process != launcher) continue;
                affected << sid;
                const auto events = entry->compositor->resources.usage().value(QStringLiteral("memory_events")).toObject();
                if (events.value(QStringLiteral("oom_kill")).toInteger() > 0)
                    diagnostic = QStringLiteral("The desktop exceeded its memory budget. Close applications or increase its budget, then reopen it.");
            }
            for (const QString &sid : affected) {
                revokeNetwork(sid);
                teardown(sid);
                AgentDesktopInfo failed;
                failed.sessionId = sid;
                failed.ownerKey = ownerKey;
                failed.state = QStringLiteral("failed");
                failed.diagnostic = diagnostic;
                m_status.insert(sid, failed);
                emit desktopChanged(sid);
            }
        });
        c.process->setUnixProcessParameters(QProcess::UnixProcessFlag::CreateNewSession);
        QProcessEnvironment env = m_requireIsolation ? QProcessEnvironment{} : QProcessEnvironment::systemEnvironment();
        env.insert(QStringLiteral("PATH"), QStringLiteral("/usr/bin:/bin"));
        ControlTokens::scrubChildEnvironment(env);
        env.remove(QStringLiteral("PYTHONPATH"));
        env.remove(QStringLiteral("DISPLAY"));
        env.remove(QStringLiteral("WAYLAND_DISPLAY"));
        env.remove(QStringLiteral("SWAYSOCK"));
        env.insert(QStringLiteral("WLR_BACKENDS"), QStringLiteral("headless"));
        env.insert(QStringLiteral("WLR_LIBINPUT_NO_DEVICES"), QStringLiteral("1"));
        env.insert(QStringLiteral("WLR_RENDERER"), QStringLiteral("pixman"));
        env.insert(QStringLiteral("XDG_RUNTIME_DIR"), c.runtimeDir);
        env.insert(QStringLiteral("CINDRO_DESKTOP_SCOPE"), QString::fromUtf8(c.scope));
        env.insert(QStringLiteral("XCURSOR_THEME"), m_opts.cursorTheme);
        env.insert(QStringLiteral("XCURSOR_SIZE"), QString::number(m_opts.cursorSize));
        // This is only a compositor-discovery marker. Policy attribution comes
        // from the engine environment and always uses the actual session ID.
        env.insert(QStringLiteral("JARVIS_AGENT_SESSION"), sessionId);
        if (m_requireIsolation) env.insert(QStringLiteral("CINDRO_DESKTOP_RELAY_WATCH"), QStringLiteral("1"));
        if (persistent) {
            QSaveFile userDirs(stateDir + QStringLiteral("/user-dirs.dirs"));
            QString escaped = downloadsDir;
            for (const QChar special : {QLatin1Char('\\'), QLatin1Char('"'), QLatin1Char('$'), QLatin1Char('`')})
                escaped.replace(special, QString(QLatin1Char('\\')) + special);
            const QByteArray contents = QStringLiteral("XDG_DOWNLOAD_DIR=\"%1\"\n").arg(escaped).toUtf8();
            if (!userDirs.open(QIODevice::WriteOnly) || userDirs.write(contents) != contents.size() ||
                !userDirs.commit())
                { fail(QStringLiteral("cannot configure the bot downloads directory")); co_return; }
            env.insert(QStringLiteral("XDG_CONFIG_HOME"), stateDir);
            env.insert(QStringLiteral("JARVIS_DESKTOP_SCRATCH_DIR"), scratchDir);
            c.process->setWorkingDirectory(scratchDir);
        }
        if (m_requireIsolation) {
            env.insert(QStringLiteral("HOME"), c.homeDir);
            env.insert(QStringLiteral("XDG_DATA_HOME"), c.homeDir + QStringLiteral("/.local/share"));
            env.insert(QStringLiteral("XDG_CACHE_HOME"), c.homeDir + QStringLiteral("/.cache"));
            env.insert(QStringLiteral("SHELL"), QStringLiteral("/bin/bash"));
            env.insert(QStringLiteral("QT_LINUX_ACCESSIBILITY_ALWAYS_ON"), QStringLiteral("1"));
        }
        c.process->setProcessEnvironment(env);
        if (m_requireIsolation) {
            c.sessionBusConfig = dataDir() + QStringLiteral("/agent/session-bus-") + runtimeId + QStringLiteral(".conf");
            if (!writeDesktopSessionBusConfig(c.sessionBusConfig, desktopSessionBus(c.runtimeDir))) {
                fail(QStringLiteral("cannot initialize the private desktop session bus")); co_return;
            }
            c.process->setProgram(QStringLiteral("/usr/bin/dbus-run-session"));
            const QString sway = QFileInfo(m_opts.swayProgram).isAbsolute() ? m_opts.swayProgram : QStandardPaths::findExecutable(m_opts.swayProgram);
            c.process->setArguments({QStringLiteral("--config-file=") + c.sessionBusConfig,
                QStringLiteral("--"), sway, QStringLiteral("-c"), c.confPath});
        } else {
            c.process->setProgram(m_opts.swayProgram);
            c.process->setArguments({QStringLiteral("-c"), c.confPath});
        }
        c.process->setStandardInputFile(QProcess::nullDevice());
        if (m_requireIsolation) {
            c.sandboxConfig = dataDir() + QStringLiteral("/agent/sandbox-") + runtimeId + QStringLiteral(".json");
            QString error;
            if (!wrapSandbox(*c.process, c, c.sandboxConfig, 0, {}, &error)) { fail(error); co_return; }
        }
        if (m_requireResources) {
            QString error;
            if (!c.resources.create(QStringLiteral("desktop-") + runtimeId, m_budget, &error) ||
                !(m_requireIsolation ? c.resources.attachIsolated(*c.process, &error) : c.resources.attach(*c.process, &error)))
                { fail(error); co_return; }
        }
        c.process->start();
        while (c.process->state() == QProcess::Starting && !aborted())
            co_await DesktopDelay{this, 25};
        if (c.process->state() != QProcess::Running || aborted()) {
            if (aborted()) { fail(QStringLiteral("desktop startup canceled or timed out")); co_return; }
            fail(QStringLiteral("nested sway failed to start: ") + c.process->errorString() +
                 QStringLiteral(": ") + QString::fromUtf8(c.process->property("desktop_stderr").toByteArray())); co_return;
        }
        m_compositors[ownerKey] = d.compositor;
        while (!aborted() && c.process->state() == QProcess::Running) {
            const QDir runtime(c.runtimeDir);
            const auto ipc = runtime.entryList({QStringLiteral("sway-ipc.*.sock")}, QDir::System | QDir::Files);
            const auto wayland = runtime.entryList({QStringLiteral("wayland-*")}, QDir::System | QDir::Files);
            if (!ipc.isEmpty()) c.swaysock = runtime.absoluteFilePath(ipc.first());
            for (const QString &name : wayland)
                if (!name.endsWith(QStringLiteral(".lock"))) c.waylandDisplay = name;
            if (!c.swaysock.isEmpty() && !c.waylandDisplay.isEmpty()) break;
            co_await DesktopDelay{this, 75};
        }
        if (aborted() || c.swaysock.isEmpty() || c.waylandDisplay.isEmpty()) {
            fail(QStringLiteral("nested sway: socket startup timed out or canceled: ") +
                 QString::fromUtf8(c.process->property("desktop_stderr").toByteArray())); co_return;
        }
        c.pid = c.process->processId();
        // Socket discovery is followed by authenticated /ready's real screenshot.
        // It proves the output is usable without running blocking swaymsg probes.

    }
    if (!persistent) {
        profileDir = d.compositor->runtimeDir + QStringLiteral("/profile");
        downloadsDir = d.compositor->runtimeDir + QStringLiteral("/downloads");
        scratchDir = d.compositor->runtimeDir + QStringLiteral("/scratch");
        stateDir = d.compositor->runtimeDir + QStringLiteral("/state");
    }
    d.info.waylandDisplay = d.compositor->waylandDisplay;
    d.info.swaysock = d.compositor->swaysock;
    d.info.swayPid = d.compositor->pid;

    // --- 2) launch the per-session computer-use engine --------------------
    // Its own config dir (so it gets its own bearer + port, NOT the global
    // ~/.computer-use), bound to the nested compositor via the JARVIS_AGENT_*
    // env the engine's session.py detects.
    d.configDir = dataDir() + QStringLiteral("/agent/cu-") + sessionId;
    if (!privateChild(dataDir() + QStringLiteral("/agent"), QStringLiteral("cu-") + sessionId)) {
        d.configDir.clear();
        { fail(QStringLiteral("cannot create a private engine configuration directory")); co_return; }
    }
    d.engine = new QProcess(this);
    boundedDiagnostics(d.engine);
    d.engine->setUnixProcessParameters(QProcess::UnixProcessFlag::CreateNewSession);
    {
        QProcessEnvironment env = m_requireIsolation ? QProcessEnvironment{} : QProcessEnvironment::systemEnvironment();
        env.insert(QStringLiteral("PATH"), QStringLiteral("/usr/bin:/bin"));
        ControlTokens::scrubChildEnvironment(env); // no Core credential enters an isolated desktop
        env.remove(QStringLiteral("PYTHONPATH")); // host 3.14 PYTHONPATH breaks the venv
        if (!m_requireIsolation && m_opts.daemonControlPort > 0) {
            env.insert(QStringLiteral("JARVIS_CONTROL_HOST"), QStringLiteral("127.0.0.1"));
            env.insert(QStringLiteral("JARVIS_CONTROL_PORT"), QString::number(m_opts.daemonControlPort));
        }
        // Bind the engine at the nested compositor (engine session.py reads
        // these to target the agent desktop instead of the host seat).
        env.insert(QStringLiteral("JARVIS_AGENT_WAYLAND_DISPLAY"), d.info.waylandDisplay);
        env.insert(QStringLiteral("JARVIS_AGENT_SWAYSOCK"), d.info.swaysock);
        env.insert(QStringLiteral("JARVIS_AGENT_SESSION"), sessionId);
        // The nested wayland-N socket lives in the per-session runtime dir, not
        // the host /run/user/<uid>. Tell the engine's session.py where to look
        // (UPGRADES.md JARVIS_AGENT_RUNTIME_DIR) so grim/input target the nested
        // socket and don't fall back to the host (KDE/spectacle) path.
        env.insert(QStringLiteral("JARVIS_AGENT_RUNTIME_DIR"), d.compositor->runtimeDir);
        // The engine itself talks to the nested compositor for grim/input.
        env.insert(QStringLiteral("XDG_RUNTIME_DIR"), d.compositor->runtimeDir);
        env.insert(QStringLiteral("CINDRO_DESKTOP_SCOPE"), QString::fromUtf8(d.compositor->scope));
        env.insert(QStringLiteral("WAYLAND_DISPLAY"), d.info.waylandDisplay);
        env.insert(QStringLiteral("SWAYSOCK"), d.info.swaysock);
        // An isolated engine consumes its own credentials and binds loopback.
        if (m_requireIsolation && !privateChild(d.configDir, QStringLiteral("engine"))) {
            fail(QStringLiteral("cannot create private engine state")); co_return;
        }
        env.insert(QStringLiteral("CU_CONFIG_DIR"), m_requireIsolation ? d.configDir + QStringLiteral("/engine") : d.configDir);
        env.insert(QStringLiteral("COMPUTER_USE_PORT"), QString::number(d.info.port));
        env.insert(QStringLiteral("COMPUTER_USE_BEARER"), d.info.bearer);
        if (m_requireIsolation) {
            const QString endpoints = d.compositor->runtimeDir + QStringLiteral("/.e");
            if (!privateChild(endpoints, QString::number(d.info.port))) {
                fail(QStringLiteral("cannot create private engine endpoint directory")); co_return;
            }
            const QString jobs = QStringLiteral("bg-") + QString::number(d.info.port);
            if (!privateChild(d.compositor->runtimeDir, jobs)) { fail(QStringLiteral("cannot create private background-job state")); co_return; }
            env.insert(QStringLiteral("JARVIS_BG_DIR"), d.compositor->runtimeDir + QLatin1Char('/') + jobs);
        }
        env.remove(QStringLiteral("JARVIS_DESKTOP_PROFILE_DIR"));
        env.remove(QStringLiteral("JARVIS_AGENT_BROWSER_TOKEN"));
        if (persistent || m_requireIsolation) {
            env.insert(QStringLiteral("JARVIS_AGENT_BROWSER_TOKEN"), browserToken);
            env.insert(QStringLiteral("JARVIS_DESKTOP_PROFILE_DIR"), profileDir);
            env.insert(QStringLiteral("JARVIS_DESKTOP_DOWNLOADS_DIR"), downloadsDir);
            env.insert(QStringLiteral("JARVIS_DESKTOP_SCRATCH_DIR"), scratchDir);
            env.insert(QStringLiteral("JARVIS_DESKTOP_STATE_DIR"), stateDir);
            QJsonArray workspaceRoots;
            for (auto it = d.compositor->workspaceMounts.cbegin(); it != d.compositor->workspaceMounts.cend(); ++it)
                workspaceRoots.append(it.key());
            env.insert(QStringLiteral("JARVIS_DESKTOP_WORKSPACE_ROOTS"),
                QString::fromUtf8(QJsonDocument(workspaceRoots).toJson(QJsonDocument::Compact)));
        }
        if (m_requireIsolation) {
            QByteArray publicKey(crypto_sign_PUBLICKEYBYTES, Qt::Uninitialized);
            d.info.gatewaySigningKey.resize(crypto_sign_SECRETKEYBYTES);
            if (sodium_init() < 0 || crypto_sign_keypair(reinterpret_cast<unsigned char *>(publicKey.data()),
                    reinterpret_cast<unsigned char *>(d.info.gatewaySigningKey.data())) != 0) {
                fail(QStringLiteral("cannot create desktop execution authority")); co_return;
            }
            env.insert(QStringLiteral("CINDRO_DESKTOP_VERIFY_KEY"), QString::fromLatin1(publicKey.toBase64()));
            env.insert(QStringLiteral("CINDRO_ISOLATED_DESKTOP"), QStringLiteral("1"));
            env.insert(QStringLiteral("DBUS_SESSION_BUS_ADDRESS"), desktopSessionBus(d.compositor->runtimeDir));
            env.insert(QStringLiteral("COMPUTER_USE_UDS"), d.compositor->runtimeDir + QStringLiteral("/.e/") + QString::number(d.info.port) + QStringLiteral("/s"));
            env.insert(QStringLiteral("HOME"), d.compositor->homeDir);
            env.insert(QStringLiteral("XDG_CONFIG_HOME"), stateDir.isEmpty() ? d.compositor->homeDir + QStringLiteral("/.config") : stateDir);
            env.insert(QStringLiteral("XDG_DATA_HOME"), d.compositor->homeDir + QStringLiteral("/.local/share"));
            env.insert(QStringLiteral("XDG_CACHE_HOME"), d.compositor->homeDir + QStringLiteral("/.cache"));
        }
        d.engine->setProcessEnvironment(env);
    }
    if (!m_opts.engineBinary.isEmpty()) {
        d.engine->setWorkingDirectory(d.configDir);
        d.engine->setProgram(m_opts.engineBinary);
    } else {
        d.engine->setWorkingDirectory(m_opts.engineDir);
        d.engine->setProgram(m_opts.uvProgram);
        d.engine->setArguments({QStringLiteral("run"), QStringLiteral("python"),
                                QStringLiteral("-m"), QStringLiteral("computer_use_mcp.server")});
    }
    if (m_requireIsolation) {
        if (m_opts.engineBinary.isEmpty()) {
            const QString interpreter = QDir(m_opts.engineDir).filePath(QStringLiteral(".venv/bin/python"));
            if (!QFileInfo(interpreter).isExecutable()) {
                fail(QStringLiteral("prepare the computer-use virtual environment before starting isolated desktops")); co_return;
            }
            d.engine->setProgram(interpreter);
            d.engine->setArguments({QStringLiteral("-m"), QStringLiteral("computer_use_mcp.server")});
        }
        QString error;
        const QString socket = d.engine->processEnvironment().value(QStringLiteral("COMPUTER_USE_UDS"));
        if (!wrapSandbox(*d.engine, *d.compositor, d.configDir + QStringLiteral("/sandbox.json"), d.info.port, socket, &error)) {
            fail(error); co_return;
        }
    }
    d.engine->setStandardInputFile(QProcess::nullDevice());
    d.engine->setProcessChannelMode(QProcess::SeparateChannels);
    if (d.compositor->resources.active()) {
        QString error;
        if (!(m_requireIsolation ? d.compositor->resources.attachIsolated(*d.engine, &error) : d.compositor->resources.attach(*d.engine, &error)))
            { fail(error); co_return; }
    }
    d.engine->start();
    while (d.engine->state() == QProcess::Starting && !aborted())
        co_await DesktopDelay{this, 25};
    if (d.engine->state() != QProcess::Running || aborted()) {
        if (aborted()) { fail(QStringLiteral("desktop startup canceled or timed out")); co_return; }
        fail(QStringLiteral("agent engine failed to start: ") + d.engine->errorString()); co_return;
    }
    d.info.enginePid = d.engine->processId();
    QNetworkAccessManager network;
    bool ready = false;
    while (!aborted() && d.engine->state() == QProcess::Running) {
        QNetworkRequest request{QUrl(QStringLiteral("http://127.0.0.1:%1/ready").arg(d.info.port))};
        request.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
        request.setRawHeader("Authorization", QByteArray("Bearer ") + d.info.bearer.toUtf8());
        request.setTransferTimeout(4000);
        QNetworkReply *reply = network.get(request);
        while (!reply->isFinished() && !aborted())
            co_await DesktopDelay{this, 25};
        if (!reply->isFinished()) reply->abort();
        const auto response = QJsonDocument::fromJson(reply->readAll()).object();
        ready = reply->error() == QNetworkReply::NoError && response.value(QStringLiteral("ready")).toBool()
            && response.value(QStringLiteral("session_id")).toString() == sessionId;
        reply->deleteLater();
        if (ready) break;
        co_await DesktopDelay{this, 150};
    }
    if (!ready || aborted()) {
        fail(QStringLiteral("agent desktop /ready failed, timed out or was canceled")); co_return;
    }

    if (persistent || m_requireIsolation) {
        d.compositor->browserPairings.insert(d.info.port, browserToken);
        if (!d.compositor->writeBrowserPairings()) {
            d.compositor->browserPairings.remove(d.info.port);
            { fail(QStringLiteral("cannot create private browser bridge pairing")); co_return; }
        }
        const std::weak_ptr<Compositor> owner = d.compositor;
        const int port = d.info.port;
        connect(d.engine, &QProcess::finished, this, [owner, port, browserToken] {
            if (const auto compositor = owner.lock(); compositor &&
                compositor->browserPairings.value(port) == browserToken) {
                compositor->browserPairings.remove(port);
                compositor->writeBrowserPairings();
            }
        });
    }

    d.info.up = true;
    d.info.isolated = m_requireIsolation;
    d.info.state = QStringLiteral("ready");
    m_status.remove(sessionId);
    AgentDesktopInfo result = d.info;
    cleanup.dismiss();
    m_desks.emplace(sessionId, std::move(desk));
    done(result, {});
    co_return;
}

AgentDesktopInfo AgentDesktop::info(const QString &sessionId) const
{
    if (auto it = m_desks.find(sessionId); it != m_desks.end()) {
        const Desk &d = *it->second;
        if (d.compositor->process->state() == QProcess::Running && d.engine->state() == QProcess::Running) {
            AgentDesktopInfo active = d.info;
            active.suspended = d.compositor->suspended;
            active.up = !active.suspended && !d.compositor->retired;
            if (d.compositor->retired) { active.state = QStringLiteral("unavailable"); active.diagnostic = QStringLiteral("The previous computer generation is stopping"); return active; }
            active.state = active.suspended ? QStringLiteral("suspended") : QStringLiteral("ready");
            return active;
        }
        AgentDesktopInfo failed = d.info;
        failed.up = false;
        failed.state = QStringLiteral("failed");
        failed.diagnostic = QStringLiteral("The desktop engine is unavailable. Reopen the computer to recover it.");
        return failed;
    }
    return m_status.value(sessionId);
}

QString AgentDesktop::engineBase(const QString &sessionId) const
{
    if (auto it = m_desks.find(sessionId); it != m_desks.end())
        return QStringLiteral("http://127.0.0.1:%1").arg(it->second->info.port);
    return {};
}

QString AgentDesktop::bearer(const QString &sessionId) const
{
    if (auto it = m_desks.find(sessionId); it != m_desks.end())
        return it->second->info.bearer;
    return {};
}

QStringList AgentDesktop::ownerSessions(const QString &sessionId) const
{
    const QString owner = info(sessionId).ownerKey;
    QStringList sessions;
    for (const auto &[sid, desk] : m_desks)
        if (!owner.isEmpty() && desk->info.ownerKey == owner) sessions << sid;
    return sessions;
}

bool AgentDesktop::stopOwner(const QString &sessionId)
{
    auto entry = m_desks.find(sessionId);
    const QString owner = info(sessionId).ownerKey;
    // Waking is cancellable before either namespace or cgroup exists. Include
    // followers, which may otherwise start after the leader emits readiness.
    if (m_startingSessions.contains(sessionId) || m_startWaiters.contains(sessionId))
        m_cancelledStarts.insert(sessionId);
    for (const QString &pending : m_startWaiters.keys())
        if (!owner.isEmpty() && info(pending).ownerKey == owner)
            m_cancelledStarts.insert(pending);
    auto compositor = entry != m_desks.end() ? entry->second->compositor
        : m_compositors.contains(owner) ? m_compositors.at(owner).lock() : nullptr;
    if (!compositor) return true;
    compositor->retired = true;
    QSaveFile policy(compositor->policyFile);
    if (policy.open(QIODevice::WriteOnly) && policy.write("{\"destinations\":[]}") > 0) policy.commit();
    QStringList sessions = ownerSessions(sessionId);
    QList<pid_t> launchers;
    if (compositor->process && compositor->process->processId() > 1) launchers << pid_t(compositor->process->processId());
    for (const QString &sid : sessions) {
        const auto &desk = m_desks.at(sid);
        if (desk->engine && desk->engine->processId() > 1) launchers << pid_t(desk->engine->processId());
    }
    const bool controlled = compositor->resources.active();
    bool stopped = controlled && compositor->resources.terminate();
    for (pid_t pid : launchers) {
        if (::getpgid(pid) == pid) ::kill(-pid, SIGKILL);
        ::kill(pid, SIGKILL);
    }
    if (!controlled) {
        // Lab-only supervisors own PID namespaces. SIGKILL cannot leave their
        // descendants executing after the namespace init has died.
        QElapsedTimer deadline; deadline.start();
        do {
            stopped = true;
            for (pid_t pid : launchers) {
                QFile file(QStringLiteral("/proc/%1/stat").arg(pid));
                if (file.open(QIODevice::ReadOnly)) {
                    const QByteArray stat = file.readAll();
                    const QByteArray status = stat.mid(stat.lastIndexOf(')') + 2, 1);
                    if (!status.isEmpty() && status.front() != 'Z' && status.front() != 'X') stopped = false;
                }
            }
            if (!stopped) ::usleep(1000);
        } while (!stopped && deadline.elapsed() < 100);
    }
    if (!stopped) return false;
    m_compositors.erase(owner);
    for (const QString &sid : sessions) teardown(sid);
    m_pool.remove(owner);
    return true;
}

bool AgentDesktop::stopAll()
{
    m_cancelledStarts.unite(m_startingSessions);
    QStringList sessions;
    for (const auto &[sid, desk] : m_desks) sessions << sid;
    bool stopped = m_operations.isEmpty();
    for (const QString &sid : sessions) stopped = stopOwner(sid) && stopped;
    return stopped;
}

void AgentDesktop::teardown(const QString &sessionId)
{
    if (m_startingSessions.contains(sessionId) || m_startWaiters.contains(sessionId))
        m_cancelledStarts.insert(sessionId);
    auto it = m_desks.find(sessionId);
    if (it == m_desks.end())
        return;
    const QString ownerKey = it->second->info.ownerKey;
    m_status.remove(sessionId);
    auto desk = std::move(it->second);
    m_desks.erase(it);
    const bool scopeSuspended = desk->compositor->suspended && desk->compositor->resources.active();
    if (scopeSuspended)
        desk->compositor->freeze(false);
    else if (desk->compositor->suspended && desk->engine->processId() > 1)
        ::kill(-pid_t(desk->engine->processId()), SIGCONT); // terminate just this private engine group
    killProc(desk->engine);
    if (scopeSuspended && desk->compositor.use_count() > 1)
        desk->compositor->freeze(true);
    if (desk->compositor->browserPairings.remove(desk->info.port))
        desk->compositor->writeBrowserPairings();
    if (!desk->configDir.isEmpty())
        QDir(desk->configDir).removeRecursively();
    const auto compositor = desk->compositor;
    const QString lock = compositor->profileDir + QStringLiteral("/SingletonLock");
    const bool lastEngine = compositor.use_count() == 2;
    const bool wasRetired = compositor->retired;
    if (lastEngine) compositor->retired = true;
    if (lastEngine && QFileInfo(lock).isSymLink() && !m_destroying && !wasRetired) {
        auto *close = new QProcess(this);
        close->start(QStringLiteral("swaymsg"), {QStringLiteral("-s"), compositor->swaysock, QStringLiteral("[all] kill")});
        connect(close, &QProcess::finished, close, &QObject::deleteLater);
        QTimer::singleShot(750, this, [compositor, close = QPointer<QProcess>(close)] {
            if (close && close->state() != QProcess::NotRunning) close->kill();
            if (compositor->process && compositor->process->processId() > 1)
                ::kill(pid_t(compositor->process->processId()), SIGKILL);
        });
    }
    desk.reset();
    emit desktopChanged(sessionId);
    if (const auto owner = m_compositors.find(ownerKey);
        owner != m_compositors.end() && owner->second.expired()) {
        m_compositors.erase(owner);
        m_pool.remove(ownerKey);
    }
}

void AgentDesktop::releaseSession(const QString &sessionId)
{
    teardown(sessionId);
    m_reserved.erase(sessionId);
    m_status.remove(sessionId);
    m_workspaceMounts.remove(sessionId);
    m_workspaceSources.remove(sessionId);
}

void AgentDesktop::teardownAll()
{
    m_cancelledStarts.unite(m_startingSessions);
    QStringList ids;
    for (const auto &[id, desk] : m_desks)
        ids << id;
    for (const QString &id : ids)
        teardown(id);
}

void AgentDesktop::shutdownAsync(std::function<void()> done)
{
    m_cancelledStarts.unite(m_startingSessions);
    QStringList locks;
    for (const auto &[key, weak] : m_compositors) {
        const auto compositor = weak.lock();
        if (!compositor) continue;
        compositor->freeze(false);
        locks << compositor->profileDir + QStringLiteral("/SingletonLock");
        auto *close = new QProcess(this);
        close->start(QStringLiteral("swaymsg"), {QStringLiteral("-s"), compositor->swaysock, QStringLiteral("[all] kill")});
        connect(close, &QProcess::finished, close, &QObject::deleteLater);
        QTimer::singleShot(500, close, [close] { if (close->state() != QProcess::NotRunning) close->kill(); });
    }
    auto elapsed = std::make_shared<QElapsedTimer>();
    elapsed->start();
    auto *timer = new QTimer(this);
    timer->setInterval(50);
    connect(timer, &QTimer::timeout, this, [this, locks, elapsed, timer, done = std::move(done)] {
        bool flushing = false;
        for (const QString &lock : locks) flushing |= QFileInfo(lock).isSymLink();
        if ((flushing || !m_operations.isEmpty()) && elapsed->elapsed() < 2000) return;
        timer->stop();
        timer->deleteLater();
        teardownAll();
        QTimer::singleShot(200, this, done);
    });
    timer->start();
}

namespace {

// Read /proc/<pid>/cmdline as a single space-joined string ('\0'-separated on
// disk). Empty on any error (pid gone, unreadable).
QString procCmdline(qint64 pid)
{
    QFile f(QStringLiteral("/proc/%1/cmdline").arg(pid));
    if (!f.open(QIODevice::ReadOnly))
        return {};
    QByteArray raw = f.readAll();
    f.close();
    raw.replace('\0', ' ');
    return QString::fromLocal8Bit(raw).trimmed();
}

// All numeric pids currently under /proc.
QList<qint64> allPids()
{
    QList<qint64> out;
    const QDir proc(QStringLiteral("/proc"));
    const auto entries = proc.entryList(QDir::Dirs | QDir::NoDotAndDotDot);
    for (const QString &e : entries) {
        bool ok = false;
        const qint64 pid = e.toLongLong(&ok);
        if (ok)
            out << pid;
    }
    return out;
}

} // namespace

int AgentDesktop::sweepOrphans()
{
    // The marker every nested agent compositor carries on its command line.
    // Matching this directory fragment means we ONLY ever reap a sway we spawned
    // (its config lives under ~/.local/share/jarvis/agent/) — never the user's
    // real `sway -c ~/.config/sway/config`.
    const QString swayConfMarker =
        dataDir() + QStringLiteral("/agent/sway-");
    // Per-session engines + swaybg are bound to a per-session runtime dir under
    // the real runtime root: <runtimeRoot>/jarvis-agent-<sessionId>.
    const QString agentRuntimeMarker =
        runtimeRoot() + QStringLiteral("/jarvis-agent-");
    // Per-session engine bootstrap lives under the agent config dir.
    const QString engineMarker =
        dataDir() + QStringLiteral("/agent/cu-");

    // Don't touch anything we currently track.
    QSet<qint64> tracked;
    for (const auto &[id, desk] : m_desks) {
        if (desk->info.swayPid > 0)
            tracked.insert(desk->info.swayPid);
        if (desk->info.enginePid > 0)
            tracked.insert(desk->info.enginePid);
        if (desk->compositor->process->processId() > 0)
            tracked.insert(desk->compositor->process->processId());
        if (desk->engine && desk->engine->processId() > 0)
            tracked.insert(desk->engine->processId());
    }

    QStringList activePaths;
    for (const auto &[sid, desk] : m_desks)
        activePaths << desk->compositor->runtimeDir << desk->configDir;
    auto startTicks = [](qint64 pid) {
        QFile stat(QStringLiteral("/proc/%1/stat").arg(pid));
        if (!stat.open(QIODevice::ReadOnly)) return QByteArray{};
        const QByteArray raw = stat.readAll();
        const auto fields = raw.mid(raw.lastIndexOf(')') + 2).split(' ');
        return fields.size() > 19 ? fields.at(19) : QByteArray{};
    };
    QMap<qint64, QByteArray> identities;
    const QList<qint64> pids = allPids();

    auto signalPid = [](qint64 pid, int sig) {
        if (pid > 1)
            ::kill(pid_t(pid), sig);
    };

    int reaped = 0;
    // 1) Reap orphaned nested compositors (the headline leak) + their swaybg +
    //    engines by matching our own markers in /proc/<pid>/cmdline.
    QList<qint64> toKill;
    for (qint64 pid : pids) {
        if (tracked.contains(pid))
            continue;
        const QString cmd = procCmdline(pid);
        if (cmd.isEmpty())
            continue;
        bool active = false;
        for (const QString &path : activePaths)
            if (!path.isEmpty() && cmd.contains(path)) { active = true; break; }
        if (active) continue;
        const bool isAgentSway =
            cmd.contains(QStringLiteral("sway")) && cmd.contains(swayConfMarker);
        const bool isAgentEngine =
            cmd.contains(engineMarker) || cmd.contains(agentRuntimeMarker);
        const bool isAgentSwaybg =
            cmd.contains(QStringLiteral("swaybg")) && cmd.contains(agentRuntimeMarker);
        if (isAgentSway || isAgentEngine || isAgentSwaybg) {
            toKill << pid;
            identities.insert(pid, startTicks(pid));
            if (isAgentSway)
                ++reaped;
        }
    }
    // Graceful first, then hard. swaybg/engines die with their compositor's
    // wayland socket, but we kill them explicitly to be sure.
    for (qint64 pid : std::as_const(toKill))
        signalPid(pid, SIGTERM);
    if (!toKill.isEmpty()) {
        QEventLoop loop;
        QTimer::singleShot(800, &loop, &QEventLoop::quit);
        loop.exec();
    }
    for (qint64 pid : std::as_const(toKill)) {
        // /proc/<pid> still present => didn't exit on TERM; SIGKILL it.
        if (!identities.value(pid).isEmpty() && startTicks(pid) == identities.value(pid))
            signalPid(pid, SIGKILL);
    }

    // 2) Tidy stale on-disk artifacts of dead sessions: the generated
    //    sway-*.conf, the per-session config dir, and the per-session runtime
    //    dir. We only remove ones with NO live process left (so we never yank a
    //    socket out from under a desk we still track).
    auto isOrphanDir = [&](const QString &needle) {
        for (qint64 pid : pids) {
            if (procCmdline(pid).contains(needle))
                return false;
        }
        return true;
    };
    const QString agentDir =
        dataDir() + QStringLiteral("/agent");
    QDir ad(agentDir);
    for (const QString &conf : ad.entryList({QStringLiteral("sway-sess_*.conf")},
                                            QDir::Files)) {
        const QString sid = conf.mid(5, conf.size() - 5 - 5); // strip "sway-" + ".conf"
        if (m_desks.count(sid))
            continue;
        const QString rt = runtimeRoot() + QStringLiteral("/jarvis-agent-") + sid;
        const QString cu = agentDir + QStringLiteral("/cu-") + sid;
        if (isOrphanDir(QStringLiteral("jarvis-agent-") + sid) &&
            isOrphanDir(QStringLiteral("/cu-") + sid)) {
            QFile::remove(ad.absoluteFilePath(conf));
            QDir(rt).removeRecursively();
            QDir(cu).removeRecursively();
        }
    }
    const auto engineDirs = ad.entryInfoList({QStringLiteral("cu-sess_*")}, QDir::Dirs | QDir::NoSymLinks);
    for (const QFileInfo &dir : engineDirs) {
        const QString sessionId = dir.fileName().mid(3);
        if (!m_desks.contains(sessionId) && !m_startingSessions.contains(sessionId) &&
            isOrphanDir(dir.absoluteFilePath()))
            QDir(dir.absoluteFilePath()).removeRecursively();
    }
    for (const QString &conf : ad.entryList({QStringLiteral("sway-desk-*.conf")}, QDir::Files)) {
        const QString runtimeId = conf.mid(5, conf.size() - 10);
        const QString runtimeDir = runtimeRoot() + QStringLiteral("/jarvis-agent-") + runtimeId;
        if (isOrphanDir(ad.absoluteFilePath(conf)) && isOrphanDir(runtimeDir)) {
            QFile::remove(ad.absoluteFilePath(conf));
            QDir(runtimeDir).removeRecursively();
        }
    }
    QDir runtime(runtimeRoot());
    for (const QFileInfo &broker : runtime.entryInfoList({QStringLiteral("cindro-egress-*")}, QDir::Dirs | QDir::NoSymLinks)) {
        QFile marker(broker.absoluteFilePath() + QStringLiteral("/owner.json"));
        if (!marker.open(QIODevice::ReadOnly)) continue;
        const auto owner = QJsonDocument::fromJson(marker.read(4096)).object();
        const auto pid = owner.value(QStringLiteral("pid")).toInteger();
        const QString path = owner.value(QStringLiteral("runtime_dir")).toString();
        if (pid <= 1 || !path.startsWith(runtimeRoot() + QStringLiteral("/jarvis-agent-")) ||
            QFileInfo(path).isSymLink() || owner.value(QStringLiteral("start_ticks")).toString().isEmpty()) continue;
        if (startTicks(pid) != owner.value(QStringLiteral("start_ticks")).toString().toLatin1())
            QDir(broker.absoluteFilePath()).removeRecursively();
    }
    return reaped;
}

} // namespace jarvis
