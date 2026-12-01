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
}

AgentDesktop::~AgentDesktop()
{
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
    if (p->state() != QProcess::NotRunning) {
        // Frozen engine launchers can exit before the child that owns the
        // listening socket. These processes are started in private Unix
        // sessions. Signal that group as well as waiting on the QProcess.
        const pid_t pid = pid_t(p->processId());
        const bool privateGroup = pid > 1 && ::getpgid(pid) == pid;
        if (privateGroup)
            ::kill(-pid, SIGTERM);
        else
            p->terminate();
        const bool stopped = p->waitForFinished(graceMs);
        if (privateGroup)
            ::kill(-pid, SIGKILL);
        else if (!stopped)
            p->kill();
        if (!stopped)
            p->waitForFinished(graceMs);
    }
    p->deleteLater();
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
    const QString lock = profileDir + QStringLiteral("/SingletonLock");
    if (!profileDir.isEmpty() && QFileInfo(lock).isSymLink() && process &&
        process->state() == QProcess::Running && !swaysock.isEmpty()) {
        // Give applications on this desktop a normal close before disconnecting
        // the display. Chromium flushes the profile and releases its lock.
        QProcess close;
        close.start(QStringLiteral("swaymsg"), {QStringLiteral("-s"), swaysock, QStringLiteral("[all] kill")});
        if (close.waitForFinished(750) && close.exitCode() == 0) {
            QElapsedTimer wait;
            wait.start();
            while (wait.elapsed() < 1500 && QFileInfo(lock).isSymLink())
                QThread::msleep(25);
        }
    }
    killProc(process);
    if (!runtimeDir.isEmpty())
        QDir(runtimeDir).removeRecursively();
    if (!confPath.isEmpty())
        QFile::remove(confPath);
}

bool AgentDesktop::discoverSockets(Compositor &c, int timeoutMs)
{
    // The nested sway, launched with its OWN isolated XDG_RUNTIME_DIR
    // (c.runtimeDir), creates wayland-N + wayland-N.lock and
    // sway-ipc.<uid>.<pid>.sock. The private runtime directory belongs to a
    // single compositor, even when several session engines use it.
    QElapsedTimer clock;
    clock.start();
    while (clock.elapsed() < timeoutMs) {
        if (c.process && c.process->state() == QProcess::NotRunning)
            return false; // sway died during startup
        QDir rd(c.runtimeDir);
        const QStringList ipc = rd.entryList({QStringLiteral("sway-ipc.*.sock")},
                                             QDir::System | QDir::Files);
        if (!ipc.isEmpty()) {
            c.swaysock = rd.absoluteFilePath(ipc.first());
            const QRegularExpression re(QStringLiteral("sway-ipc\\.\\d+\\.(\\d+)\\.sock"));
            const auto m = re.match(ipc.first());
            if (m.hasMatch())
                c.pid = m.captured(1).toLongLong();
        }
        // The wayland display socket is wayland-N (skip the .lock companion).
        const QStringList wl = rd.entryList({QStringLiteral("wayland-*")},
                                            QDir::System | QDir::Files);
        for (const QString &name : wl) {
            if (name.endsWith(QStringLiteral(".lock")))
                continue;
            c.waylandDisplay = name;
        }
        if (!c.swaysock.isEmpty() && !c.waylandDisplay.isEmpty())
            return true;

        QEventLoop loop;
        QTimer::singleShot(150, &loop, &QEventLoop::quit);
        loop.exec();
    }
    return false;
}

bool AgentDesktop::waitForHeadlessOutput(const Compositor &c, int timeoutMs)
{
    QElapsedTimer clock;
    clock.start();
    while (clock.elapsed() < timeoutMs) {
        QProcess sm;
        sm.setProgram(QStringLiteral("swaymsg"));
        sm.setArguments({QStringLiteral("-s"), c.swaysock,
                         QStringLiteral("-t"), QStringLiteral("get_outputs")});
        sm.start();
        if (sm.waitForFinished(3000) && sm.exitCode() == 0) {
            const QByteArray out = sm.readAllStandardOutput();
            const QJsonDocument doc = QJsonDocument::fromJson(out);
            for (const QJsonValue &v : doc.array()) {
                if (v.toObject().value(QStringLiteral("name")).toString()
                        .compare(QStringLiteral("HEADLESS-1"), Qt::CaseInsensitive) == 0)
                    return true;
            }
        }
        QEventLoop loop;
        QTimer::singleShot(200, &loop, &QEventLoop::quit);
        loop.exec();
    }
    return false;
}

bool AgentDesktop::waitForEngineHealth(const Desk &d, int timeoutMs)
{
    QNetworkAccessManager nam;
    // Build the URL from the desk's own port — the desk is NOT yet registered in
    // m_desks during ensure(), so engineBase()/info() would return empty here.
    const QString url =
        QStringLiteral("http://127.0.0.1:%1/health").arg(d.info.port);
    QElapsedTimer clock;
    clock.start();
    while (clock.elapsed() < timeoutMs) {
        if (d.engine && d.engine->state() == QProcess::NotRunning)
            return false; // engine exited early
        QNetworkRequest rq{QUrl(url)};
        rq.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
        QNetworkReply *reply = nam.get(rq);
        QEventLoop loop;
        QTimer t;
        t.setSingleShot(true);
        QObject::connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
        QObject::connect(&t, &QTimer::timeout, &loop, [&]() {
            reply->abort();
            loop.quit();
        });
        t.start(1000);
        loop.exec();
        const bool ok = reply->isFinished() &&
                        reply->error() == QNetworkReply::NoError &&
                        reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt() == 200;
        reply->deleteLater();
        if (ok)
            return true;
        QEventLoop wait;
        QTimer::singleShot(300, &wait, &QEventLoop::quit);
        wait.exec();
    }
    return false;
}

bool AgentDesktop::waitForEngineReady(const Desk &d, int timeoutMs)
{
    QNetworkAccessManager nam;
    const QString url =
        QStringLiteral("http://127.0.0.1:%1/ready").arg(d.info.port);
    QElapsedTimer clock;
    clock.start();
    while (clock.elapsed() < timeoutMs) {
        if (d.engine && d.engine->state() == QProcess::NotRunning)
            return false; // engine exited early
        QNetworkRequest rq{QUrl(url)};
        rq.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
        if (!d.info.bearer.isEmpty())
            rq.setRawHeader("Authorization", QByteArray("Bearer ") + d.info.bearer.toUtf8());
        QNetworkReply *reply = nam.get(rq);
        QEventLoop loop;
        QTimer t;
        t.setSingleShot(true);
        QObject::connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
        QObject::connect(&t, &QTimer::timeout, &loop, [&]() {
            reply->abort();
            loop.quit();
        });
        // The /ready grab can take a moment on a cold compositor; allow it.
        t.start(5000);
        loop.exec();
        const bool ok = reply->isFinished() &&
                        reply->error() == QNetworkReply::NoError &&
                        reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt() == 200;
        const QJsonObject result = QJsonDocument::fromJson(reply->readAll()).object();
        reply->deleteLater();
        if (ok && result.value(QStringLiteral("ready")).toBool() &&
            result.value(QStringLiteral("session_id")).toString() == d.info.sessionId)
            return true;
        QEventLoop wait;
        QTimer::singleShot(350, &wait, &QEventLoop::quit);
        wait.exec();
    }
    return false;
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
    m_lastError.clear();
    if (err)
        err->clear();
    auto fail = [&](const QString &message) -> AgentDesktopInfo {
        m_lastError = message;
        if (err)
            *err = message;
        return {};
    };
    if (!safeSegment(sessionId))
        return fail(QStringLiteral("invalid desktop session id"));
    if (!QDir().mkpath(dataDir()) || !privateChild(dataDir(), QStringLiteral("agent")))
        return fail(QStringLiteral("cannot create private desktop runtime configuration"));

    const bool persistent = !botId.isEmpty();
    const QString ownerKey = persistent ? botId + QLatin1Char(':') + trustDomain : sessionId;
    const AgentDesktopInfo existing = info(sessionId);
    if (existing.up && existing.ownerKey == ownerKey) {
        m_pool.touch(ownerKey);
        return existing;
    }
    if (m_startingSessions.contains(sessionId) || m_startingOwners.contains(ownerKey))
        return fail(QStringLiteral("desktop_busy: desktop already provisioning"));
    if (existing.suspended && existing.ownerKey == ownerKey) {
        if (!reserveActiveSlot(ownerKey))
            return fail(QStringLiteral("desktop_busy: all desktops are busy or being viewed"));
        if (!m_desks.at(sessionId)->compositor->freeze(false)) {
            m_pool.suspended(ownerKey);
            return fail(QStringLiteral("desktop_busy: could not resume the bot desktop"));
        }
        return info(sessionId);
    }
    if (m_desks.contains(sessionId))
        teardown(sessionId);
    if (!reserveActiveSlot(ownerKey))
        return fail(QStringLiteral("desktop_busy: all desktops are busy or being viewed"));
    m_startingOwners.insert(ownerKey);
    m_startingSessions.insert(sessionId);
    const auto startGuard = qScopeGuard([&] {
        m_startingOwners.remove(ownerKey);
        m_startingSessions.remove(sessionId);
        m_cancelledStarts.remove(sessionId);
        const auto it = m_compositors.find(ownerKey);
        if (it == m_compositors.end() || it->second.expired()) {
            m_pool.remove(ownerKey);
            if (it != m_compositors.end())
                m_compositors.erase(it);
        }
    });

    QString profileDir;
    QString downloadsDir;
    QString scratchDir;
    QString stateDir;
    if (persistent) {
        const QString root = dataDir() + QStringLiteral("/desktops");
        if (!privateChild(dataDir(), QStringLiteral("desktops")) || !privateChild(root, botId))
            return fail(QStringLiteral("cannot create the bot desktop directory"));
        const QString botDir = root + QLatin1Char('/') + botId;
        for (const QString &name : {QStringLiteral("profile"), QStringLiteral("downloads"),
                                    QStringLiteral("scratch"), QStringLiteral("state")}) {
            if (!privateChild(botDir, name) || !privateChild(botDir + QLatin1Char('/') + name, trustDomain))
                return fail(QStringLiteral("cannot create bot desktop storage: ") + name);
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
    const QString browserToken = persistent ? genBearer() : QString();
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
            return fail(QStringLiteral("no free loopback port for the desktop engine"));
        d.info.bearer = genBearer();
        m_reserved.emplace(sessionId, std::make_pair(d.info.port, d.info.bearer));
    }
    d.info.mcpUrl = QStringLiteral("http://127.0.0.1:%1/mcp").arg(d.info.port);

    // Many session engines can share one bot's display. Each still carries a
    // distinct session ID for policy, tool events and the approval registry.
    d.compositor = m_compositors[ownerKey].lock();
    if (d.compositor && !d.compositor->freeze(false)) {
        m_pool.suspended(ownerKey);
        return fail(QStringLiteral("desktop_busy: could not resume the bot desktop"));
    }
    if (!d.compositor || d.compositor->process->state() == QProcess::NotRunning) {
        d.compositor = std::make_shared<Compositor>();
        Compositor &c = *d.compositor;
        c.profileDir = profileDir;
        const QByteArray digest = QCryptographicHash::hash(ownerKey.toUtf8(), QCryptographicHash::Sha256);
        QTemporaryDir runtime(runtimeRoot() + QStringLiteral("/jarvis-agent-desk-") +
                              QString::fromLatin1(digest.toHex().left(16)) + QStringLiteral("-XXXXXX"));
        if (!runtime.isValid())
            return fail(QStringLiteral("cannot create a private desktop runtime directory"));
        runtime.setAutoRemove(false);
        c.runtimeDir = runtime.path();
        c.scope = c.runtimeDir.toUtf8();
        const QString runtimeId = QFileInfo(c.runtimeDir).fileName().mid(QStringLiteral("jarvis-agent-").size());
        c.confPath = writeSwayConf(runtimeId, d.info.width, d.info.height);
        if (c.confPath.isEmpty())
            return fail(QStringLiteral("cannot write nested sway configuration"));
        c.process = new QProcess(this);
        c.process->setUnixProcessParameters(QProcess::UnixProcessFlag::CreateNewSession);
        QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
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
        if (persistent) {
            QSaveFile userDirs(stateDir + QStringLiteral("/user-dirs.dirs"));
            QString escaped = downloadsDir;
            for (const QChar special : {QLatin1Char('\\'), QLatin1Char('"'), QLatin1Char('$'), QLatin1Char('`')})
                escaped.replace(special, QString(QLatin1Char('\\')) + special);
            const QByteArray contents = QStringLiteral("XDG_DOWNLOAD_DIR=\"%1\"\n").arg(escaped).toUtf8();
            if (!userDirs.open(QIODevice::WriteOnly) || userDirs.write(contents) != contents.size() ||
                !userDirs.commit())
                return fail(QStringLiteral("cannot configure the bot downloads directory"));
            env.insert(QStringLiteral("XDG_CONFIG_HOME"), stateDir);
            env.insert(QStringLiteral("JARVIS_DESKTOP_SCRATCH_DIR"), scratchDir);
            c.process->setWorkingDirectory(scratchDir);
        }
        c.process->setProcessEnvironment(env);
        c.process->setProgram(m_opts.swayProgram);
        c.process->setArguments({QStringLiteral("-c"), c.confPath});
        c.process->setStandardInputFile(QProcess::nullDevice());
        if (m_requireResources) {
            QString error;
            if (!c.resources.create(QStringLiteral("desktop-") + runtimeId, m_budget, &error) ||
                !c.resources.attach(*c.process, &error))
                return fail(error);
        }
        c.process->start();
        if (!c.process->waitForStarted(5000))
            return fail(QStringLiteral("nested sway failed to start: ") + c.process->errorString());
        m_compositors[ownerKey] = d.compositor;
        if (!discoverSockets(c, qMin(m_opts.startupTimeoutMs, 10000)))
            return fail(QStringLiteral("nested sway: could not discover wayland/ipc sockets"));
        if (!waitForHeadlessOutput(c, qMin(m_opts.startupTimeoutMs, 8000)))
            return fail(QStringLiteral("nested sway: HEADLESS-1 output never appeared"));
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
        return fail(QStringLiteral("cannot create a private engine configuration directory"));
    }
    d.engine = new QProcess(this);
    d.engine->setUnixProcessParameters(QProcess::UnixProcessFlag::CreateNewSession);
    {
        QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
        ControlTokens::scrubChildEnvironment(env); // E44.01: engine gets the ENGINE token only
        env.remove(QStringLiteral("PYTHONPATH")); // host 3.14 PYTHONPATH breaks the venv
        if (m_opts.daemonControlPort > 0) {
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
        env.insert(QStringLiteral("CU_CONFIG_DIR"), d.configDir);
        env.insert(QStringLiteral("COMPUTER_USE_PORT"), QString::number(d.info.port));
        env.insert(QStringLiteral("COMPUTER_USE_BEARER"), d.info.bearer);
        env.remove(QStringLiteral("JARVIS_DESKTOP_PROFILE_DIR"));
        env.remove(QStringLiteral("JARVIS_AGENT_BROWSER_TOKEN"));
        if (persistent) {
            env.insert(QStringLiteral("JARVIS_AGENT_BROWSER_TOKEN"), browserToken);
            env.insert(QStringLiteral("JARVIS_DESKTOP_PROFILE_DIR"), profileDir);
            env.insert(QStringLiteral("JARVIS_DESKTOP_DOWNLOADS_DIR"), downloadsDir);
            env.insert(QStringLiteral("JARVIS_DESKTOP_SCRATCH_DIR"), scratchDir);
            env.insert(QStringLiteral("JARVIS_DESKTOP_STATE_DIR"), stateDir);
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
    d.engine->setStandardInputFile(QProcess::nullDevice());
    d.engine->setProcessChannelMode(QProcess::SeparateChannels);
    // Forward the engine's stderr to the daemon log (prefixed) so launch
    // failures (venv sync errors, bind clashes) are diagnosable.
    {
        QProcess *eng = d.engine;
        const QString sid = sessionId;
        QObject::connect(eng, &QProcess::readyReadStandardError, eng, [eng, sid]() {
            const QByteArray chunk = eng->readAllStandardError();
            for (const QByteArray &line : chunk.split('\n')) {
                if (!line.trimmed().isEmpty())
                    qWarning("jarvisd[agent %s engine] %s",
                             qPrintable(sid), line.constData());
            }
        });
    }
    if (d.compositor->resources.active()) {
        QString error;
        if (!d.compositor->resources.attach(*d.engine, &error))
            return fail(error);
    }
    d.engine->start();
    if (!d.engine->waitForStarted(5000))
        return fail(QStringLiteral("agent engine failed to start: ") + d.engine->errorString());
    d.info.enginePid = qint64(d.engine->processId());
    if (!waitForEngineHealth(d, m_opts.startupTimeoutMs))
        return fail(QStringLiteral("agent engine /health never became ready on port %1").arg(d.info.port));
    // /ready must perform a live screenshot before the engine can offer tools.
    if (!waitForEngineReady(d, m_opts.startupTimeoutMs))
        return fail(QStringLiteral("agent engine /ready never succeeded on port %1").arg(d.info.port));
    if (m_cancelledStarts.contains(sessionId))
        return fail(QStringLiteral("agent desktop start cancelled"));

    if (persistent) {
        d.compositor->browserPairings.insert(d.info.port, browserToken);
        if (!d.compositor->writeBrowserPairings()) {
            d.compositor->browserPairings.remove(d.info.port);
            return fail(QStringLiteral("cannot create private browser bridge pairing"));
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
    AgentDesktopInfo result = d.info;
    cleanup.dismiss();
    m_desks.emplace(sessionId, std::move(desk));
    return result;
}

AgentDesktopInfo AgentDesktop::info(const QString &sessionId) const
{
    if (auto it = m_desks.find(sessionId); it != m_desks.end()) {
        const Desk &d = *it->second;
        if (d.compositor->process->state() == QProcess::Running && d.engine->state() == QProcess::Running) {
            AgentDesktopInfo active = d.info;
            active.suspended = d.compositor->suspended;
            active.up = !active.suspended;
            return active;
        }
    }
    return {};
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

void AgentDesktop::teardown(const QString &sessionId)
{
    if (m_startingSessions.contains(sessionId))
        m_cancelledStarts.insert(sessionId);
    auto it = m_desks.find(sessionId);
    if (it == m_desks.end())
        return;
    const QString ownerKey = it->second->info.ownerKey;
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
    desk.reset();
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
        const bool isAgentSway =
            cmd.contains(QStringLiteral("sway")) && cmd.contains(swayConfMarker);
        const bool isAgentEngine =
            cmd.contains(engineMarker) || cmd.contains(agentRuntimeMarker);
        const bool isAgentSwaybg =
            cmd.contains(QStringLiteral("swaybg")) && cmd.contains(agentRuntimeMarker);
        if (isAgentSway || isAgentEngine || isAgentSwaybg) {
            toKill << pid;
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
        if (QFileInfo::exists(QStringLiteral("/proc/%1").arg(pid)))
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
    return reaped;
}

} // namespace jarvis
