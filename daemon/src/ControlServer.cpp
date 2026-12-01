#include "ControlServer.h"
#include "jarvis/WidgetSpec.h"
#include "jarvis/FleetRouter.h"

#include "jarvis/ActionCanon.h"
#include "jarvis/Redactor.h"
#include "jarvis/ApiBrain.h"
#include "jarvis/BotFaceState.h"
#include "jarvis/Brain.h"
#include "jarvis/DataPaths.h"
#include "jarvis/ClaudeBrain.h"
#include "jarvis/ServerClaudePolicy.h"
#include "jarvis/CliResolve.h"
#include "jarvis/CodexBrain.h"
#include "jarvis/CodexAppServerBrain.h"
#include "jarvis/Connectors.h"
#include "jarvis/ControlTokens.h"
#include "jarvis/GitOps.h"
#include "jarvis/InjectionGuard.h"
#include "jarvis/ModelCatalog.h"
#include "jarvis/UiManifest.h"
#include "jarvis/OsvAdvisory.h"
#include "jarvis/PluginSigner.h"
#include "jarvis/Updater.h"

#include <algorithm>

#include <QDateTime>
#include <QDebug>
#include <QDir>
#include <QEventLoop>
#include <QFile>
#include <QFileInfo>
#include <QStandardPaths>
#include <QHostAddress>
#include <QImage>
#include <QCryptographicHash>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QNetworkAccessManager>
#include <QNetworkInterface>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QPointer>
#include <QProcess>
#include <QRandomGenerator>
#include <QScopedValueRollback>
#include <QElapsedTimer>
#include <QCryptographicHash>

#include <sodium.h>
#ifndef Q_OS_WIN
#include <unistd.h> // getuid
#endif
#include <QRegularExpression>
#include <QSaveFile>
#include <QMessageAuthenticationCode>
#include <QSharedPointer>
#include <QSet>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTextStream>
#include <QTimer>
#include <QSysInfo>
#include <QUrl>
#include <QUrlQuery>
#include <QWebSocket>
#include <QWebSocketServer>

namespace jarvis {

namespace {

// Per-user suffix for the MCP stdio sandbox dir. getuid() is POSIX-only; on Windows
// (MSVC has no <unistd.h>) the per-user temp path is already user-scoped, so use 0.
inline qulonglong cindroSandboxUid()
{
#ifdef Q_OS_WIN
    return 0;
#else
    return static_cast<qulonglong>(getuid());
#endif
}

// A long-term memory is a concise FACT/preference, never a document. Writes above
// this many chars are rejected so a co-work session can't dump a webpage or chat
// transcript into memory (which would then be injected into every future session).
constexpr int kMaxMemoryChars = 2000;
// The auto-saved "remember that …" note is capped much tighter: it must read as a
// short, deliberate fact, not the tail of a long paste that happened to contain a cue.
constexpr int kMaxAutoMemoryChars = 280;
constexpr int kMaxAutoMemorySource = 600;   // skip auto-save for messages longer than this

bool isWorkspaceConflictPrompt(const QString &text)
{
    return text.startsWith(QStringLiteral("[INBOX · status from system · thread workspace-conflicts:")) &&
           text.contains(QStringLiteral("\nA file sync conflict in your workspace is ready for user review."));
}

bool isLegacyWorkspaceConflictPrompt(const NormalizedBrainEvent &event)
{
    return event.kind == NormalizedBrainEvent::Kind::Message &&
           event.fields.value(QStringLiteral("role")) == QStringLiteral("user") &&
           !event.fields.contains(QStringLiteral("message_id")) &&
           isWorkspaceConflictPrompt(event.fields.value(QStringLiteral("text")).toString());
}

// Preserve the sequence of older transcripts without replaying the model's
// workspace inbox instructions as a user message.
NormalizedBrainEvent transcriptEvent(NormalizedBrainEvent event)
{
    if (isLegacyWorkspaceConflictPrompt(event)) {
        event.kind = NormalizedBrainEvent::Kind::Unknown;
        event.fields = {};
    }
    return event;
}

// Read a flat `key: value` line out of a small YAML-ish config file (mirrors
// McpRegistry::computerUseBearer's approach for a DIFFERENT file/key —
// project-tracker's config.yaml rather than computer-use's — but anchors the
// match on "key:" rather than a bare startsWith(key), so a later key sharing
// the same prefix (e.g. "bearer_token_expiry") can't be misread as this one,
// and only strips a genuinely matched leading+trailing quote pair rather than
// every quote character anywhere in the value.
QString readYamlFlatKey(const QString &path, const QString &key)
{
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return QString();
    const QString text = QString::fromUtf8(f.readAll());
    f.close();
    const QString prefix = key + QLatin1Char(':');
    for (const QString &raw : text.split(QLatin1Char('\n'))) {
        const QString line = raw.trimmed();
        if (!line.startsWith(prefix))
            continue;
        QString v = line.mid(prefix.size()).trimmed();
        if (v.size() >= 2 &&
            ((v.front() == QLatin1Char('"') && v.back() == QLatin1Char('"')) ||
             (v.front() == QLatin1Char('\'') && v.back() == QLatin1Char('\''))))
            v = v.mid(1, v.size() - 2);
        return v;
    }
    return QString();
}

QString genSessionId()
{
    // 16 random bytes hex => collision-safe session id.
    auto *rng = QRandomGenerator::system();
    QByteArray bytes(16, Qt::Uninitialized);
    for (int i = 0; i < bytes.size(); ++i)
        bytes[i] = char(rng->bounded(256));
    return QStringLiteral("sess_") + QString::fromLatin1(bytes.toHex());
}

// The signature cloned voice. Selecting this slug makes voice.tts synth via a
// stored reference clip (Mistral ref_audio zero-shot cloning) instead of a named
// preset. It is also the product DEFAULT voice (used when no tts_voice is set).
const QString kCloneVoiceDefault = QStringLiteral("jarvice");

// Map a cloned-voice slug to a base64 reference clip for ref_audio TTS.
//   "jarvice"     -> ~/.config/jarvis/voices/jarvice_ref.{mp3,wav,opus,flac,ogg}
//   "clone:NAME"  -> ~/.config/jarvis/voices/NAME_ref.*
// Returns an empty string when the slug is not a clone OR no reference clip is on
// disk (the caller then falls back to a normal named voice, so TTS never breaks).
QString cloneRefAudioB64(const QString &voiceSlug)
{
    QString name;
    if (voiceSlug == kCloneVoiceDefault)
        name = kCloneVoiceDefault;
    else if (voiceSlug.startsWith(QStringLiteral("clone:")))
        name = voiceSlug.mid(6);
    if (name.isEmpty())
        return QString();
    const QString dir = Config::configDir() + QStringLiteral("/voices/");
    static const QStringList exts = { QStringLiteral("mp3"), QStringLiteral("wav"),
                                      QStringLiteral("opus"), QStringLiteral("flac"),
                                      QStringLiteral("ogg") };
    for (const QString &ext : exts) {
        QFile f(dir + name + QStringLiteral("_ref.") + ext);
        if (f.exists() && f.open(QIODevice::ReadOnly))
            return QString::fromLatin1(f.readAll().toBase64());
    }
    return QString();
}

} // namespace

ControlServer::ControlServer(Config config, QString controlToken, QObject *parent)
    : QObject(parent), m_config(std::move(config)), m_controlToken(std::move(controlToken)),
      m_workspaces(dataDir() + QStringLiteral("/workspace_registry.json"))
{
    // E44.02: every audit row is stamped with whoever is acting right now.
    m_audit.setActorProvider([this]() { return currentActor(); });
}

ControlServer::~ControlServer()
{
    if (m_wsServer)
        m_wsServer->close();
    qDeleteAll(m_brains);
    m_brains.clear();
    m_desktopRelay.clear();
    // Kill every nested agent desktop + its bound engine.
    m_agentDesktops.teardownAll();
}

bool ControlServer::start()
{
#ifdef Q_OS_LINUX
    if (m_config.isServer()) {
        m_agentDesktops.setActiveLimit(2); // E00.11: reserve CPU until the physical footprint is measured.
        if (qEnvironmentVariable("CINDRO_DESKTOP_BUDGETS") == QStringLiteral("delegated"))
            m_agentDesktops.requireResourceControl();
        QFile saved(dataDir() + QStringLiteral("/desktop_budget.json"));
        if (saved.open(QIODevice::ReadOnly)) {
            const auto budget = DesktopBudget::fromJson(QJsonDocument::fromJson(saved.read(4096)).object());
            if (budget)
                m_agentDesktops.changeResourceBudget(*budget);
            else
                qWarning("jarvisd: desktop budget could not be read; using the default limits");
        }
    }
#endif
    if (!m_store.open()) {
        m_lastError = QStringLiteral("failed to open session store: ") + m_store.lastError();
        return false;
    }

    // Live-widget viewer leases are EPHEMERAL — rebuilt from live connections +
    // ~15s heartbeats. Wipe any left by a previous (possibly crashed) run so a
    // stale "all" lease can't keep every live widget running with no one watching.
    m_widgetLeases.wipeAll();

    // Wave 5: Jarvis long-term memory (SQLite+FTS5, same jarvis.db, distinct
    // connection). Non-fatal if it fails (memory simply stays empty) — but log.
    if (!m_memory.open())
        qWarning("jarvisd: memory store unavailable: %s",
                 qPrintable(m_memory.lastError()));

    // Seed the built-in "internal_docs" skill (a capability/feature catalog the
    // model loads when asked what it can do). Idempotent — only writes if missing.
    seedInternalDocsSkill();
    seedPhoneSkill();
    seedPlanningSkill();
    seedOnboardingSkill();
    seedVideoSkill();
    // MIRROR HEAL: skills only mirror into ~/.claude/skills / ~/.codex/skills at
    // creation time, and the mirror silently skips a CLI that isn't installed
    // yet. Re-mirror everything each start so "installed claude/codex AFTER
    // Jarvis" machines pick up /internal_docs & co on the next daemon restart.
    if (const int healed = m_skills.syncMirrorsToCli(); healed > 0)
        qInfo("jarvisd: mirrored %d skill(s) into installed CLI skill dirs", healed);

    // Wave 8 co-worker ops backend. All share jarvis.db via distinct connection
    // names; each failure is non-fatal (that feature degrades, daemon survives).
    if (!m_audit.open())
        qWarning("jarvisd: audit log unavailable: %s", qPrintable(m_audit.lastError()));

    // E08: the v2 security policy (rules, grants, mode, revision).
    if (!m_policy.load())
        qWarning("jarvisd: policy_v2.json unreadable: %s", qPrintable(m_policy.lastError()));

    // E06.05: per-task git worktrees with locks.
    if (!m_worktrees.open())
        qWarning("jarvisd: worktree locks unavailable: %s", qPrintable(m_worktrees.lastError()));

    // E04.04: per-device lend settings (pairing alone grants nothing).
    if (!m_lend.load())
        qWarning("jarvisd: lend policy unreadable: %s", qPrintable(m_lend.lastError()));

    // E05.02/E05.03: global event log + idempotency, persisted approvals.
    if (!m_eventLog.open())
        qWarning("jarvisd: event log unavailable: %s", qPrintable(m_eventLog.lastError()));
    // Bound both tables on a 24/7 server: keep the newest 200k log rows and
    // idempotency answers for 7 days; again every hour.
    auto pruneLog = [this] {
        if (!m_eventLog.isOpen())
            return;
        m_eventLog.trim(200000);
        m_eventLog.pruneIdempotency(QDateTime::currentMSecsSinceEpoch() - 7LL * 24 * 3600 * 1000);
    };
    pruneLog();
    // E08.06: temporary grants / rules expire (the engine also checks expiry at
    // decide time); old hourly-limit buckets are dropped.
    auto *grantTimer = new QTimer(this);
    grantTimer->setInterval(60 * 1000);
    connect(grantTimer, &QTimer::timeout, this, [this] {
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        if (m_policy.pruneExpired(now) > 0)
            onPolicyChanged(QStringLiteral("grant expired"));
        const QString cur = QLatin1Char(':') + QString::number(now / (3600 * 1000));
        for (auto it = m_policyCumulative.begin(); it != m_policyCumulative.end();)
            it = it.key().endsWith(cur) ? std::next(it) : m_policyCumulative.erase(it);
    });
    grantTimer->start();
    if (m_config.isServer()) {
        auto *syncRetry = new QTimer(this);
        syncRetry->setInterval(15000);
        connect(syncRetry, &QTimer::timeout, this, &ControlServer::retryWorkspaceSyncPauses);
        connect(syncRetry, &QTimer::timeout, this, &ControlServer::retryWorkspaceConflictNotices);
        connect(syncRetry, &QTimer::timeout, this, &ControlServer::notifySyncthingConflicts);
        syncRetry->start();
    }
    auto *pruneTimer = new QTimer(this);
    pruneTimer->setInterval(3600 * 1000);
    connect(pruneTimer, &QTimer::timeout, this, pruneLog);
    pruneTimer->start();
    // E10: approval keys + recovery PIN live in the config dir (0600).
    m_approvalKeys.setPath(Config::configDir() + QStringLiteral("/approval_keys.json"));
    m_recoveryPin = std::make_unique<RecoveryPin>(Config::configDir() + QStringLiteral("/recovery_pin.json"));
    m_domains.setPath(Config::configDir() + QStringLiteral("/trust_domains.json"));
    m_kills.setPath(Config::configDir() + QStringLiteral("/kill_switches.json"));
    m_snapshots.setDir(dataDir() + QStringLiteral("/snapshots"));
    m_constitution.setPath(Config::configDir() + QStringLiteral("/constitution.json"));
    loadJudgeState();
    initTeam();
    initIntel();
    initConnectors();
    initModes();
    initProactive();
    initMemoryLayers();
    // E24: user MCP servers are reached ONLY through the per-session gateway.
    // Outside $HOME on purpose: the sandbox masks the whole home directory.
    McpRegistry::setStdioSandboxDir(QDir::tempPath() + QStringLiteral("/cindro-mcp-") + QString::number(cindroSandboxUid()));
    loadToolPins();
    startGateway();
    // E12: the vault (key via SecretCipher) and the browser profile store.
    m_vault.setDir(Config::configDir() + QStringLiteral("/vault"));
    {
        QString verr;
        if (!m_vault.open(&verr))
            qWarning("jarvisd: vault locked: %s", qPrintable(verr));
    }
    m_profiles.setDir(dataDir() + QStringLiteral("/browser-profiles"));
    // E12.05: migrate away from per-session Chrome profiles — sweep the ones whose
    // session no longer exists (they used to leak forever).
    const QStringList legacyRoots{dataDir(), dataHome() + QStringLiteral("/jarvis")};
    QSet<QString> visitedLegacyRoots;
    for (const QString &base : legacyRoots) {
        const QDir legacyDesktops(base + QStringLiteral("/agent"));
        const QString canonical = legacyDesktops.canonicalPath();
        if (canonical.isEmpty() || visitedLegacyRoots.contains(canonical) ||
            QFileInfo(legacyDesktops.path()).isSymLink())
            continue;
        visitedLegacyRoots.insert(canonical);
        const auto oldSessions = legacyDesktops.entryInfoList({QStringLiteral("sess_*")},
            QDir::Dirs | QDir::NoDotAndDotDot | QDir::NoSymLinks);
        for (const QFileInfo &dir : oldSessions) {
            const QString profile = dir.absoluteFilePath() + QStringLiteral("/chrome");
            if (!m_store.get(dir.fileName()) && !QFileInfo(profile).isSymLink())
                QDir(profile).removeRecursively();
        }
    }
    if (!m_approvalStore.open())
        qWarning("jarvisd: approval store unavailable: %s",
                 qPrintable(m_approvalStore.lastError()));
    else
        restorePersistedApprovals();

    // Durable kanban work queue (jarvis#76 item 7): reclaim any items whose
    // worker died with the previous daemon, then start the dispatcher loop.
    if (!m_kanban.open()) {
        qWarning("jarvisd: work queue unavailable: %s", qPrintable(m_kanban.lastError()));
    } else {
        // Brains never survive a restart: every 'running' row at boot is an
        // orphan by definition — reclaim NOW (staleMs=0), not after the tick
        // loop's 3-minute silence threshold.
        // E06.03: leased tasks keep their session/thread/checkpoint and resume
        // in the SAME session; only legacy (lease-less) rows start over.
        const QStringList resumable = m_kanban.reclaimExpiredLeases(
            QDateTime::currentMSecsSinceEpoch() + 365LL * 24 * 3600 * 1000);
        if (!resumable.isEmpty())
            qInfo("jarvisd: %lld task(s) will resume in their own session",
                  static_cast<long long>(resumable.size()));
        if (const int n = m_kanban.reclaimStale(0); n > 0)
            qInfo("jarvisd: reclaimed %d orphaned work item(s) back to pending", n);
        // E06.06: rows the phone queued into the old Contract C tasks table were
        // written but never executed. Move every still-queued one into the task
        // fabric once (the old row is marked migrated) so it runs exactly once.
        for (const TaskRow &t : m_store.listTasks()) {
            if (t.state != QStringLiteral("queued"))
                continue;
            TaskSpec ts;
            ts.title = t.text.left(60);
            ts.prompt = t.text;
            ts.type = QStringLiteral("user");
            ts.idempotencyKey = QStringLiteral("contract-c-task:") + t.id;
            if (t.whenAt > 0)
                ts.spec.insert(QStringLiteral("not_before"), double(t.whenAt));
            ts.spec.insert(QStringLiteral("origin"), QStringLiteral("device:") + t.deviceId);
            if (!m_kanban.create(ts).isEmpty())
                m_store.updateTaskState(t.id, QStringLiteral("migrated"));
        }
        m_queueTimer = new QTimer(this);
        m_queueTimer->setInterval(5000);
        connect(m_queueTimer, &QTimer::timeout, this, &ControlServer::tickWorkQueue);
        m_queueTimer->start();
    }
    // Proxmox agent -> user notifications (questions / fired pinged rules):
    // cheap no-op while proxmox_machines.json is empty.
    m_proxmoxMailboxTimer = new QTimer(this);
    m_proxmoxMailboxTimer->setInterval(5 * 60 * 1000);
    connect(m_proxmoxMailboxTimer, &QTimer::timeout,
            this, &ControlServer::pollProxmoxMailboxes);
    m_proxmoxMailboxTimer->start();
    if (!m_scheduler.open()) {
        qWarning("jarvisd: scheduler unavailable: %s", qPrintable(m_scheduler.lastError()));
    } else {
        // The scheduler fires due jobs by creating a session + sending the prompt.
        m_scheduler.setFireCallback(
            [this](const ScheduleRow &row) { return fireScheduledJob(row); });
        syncBriefingSchedules(); // E15: seed built-ins once the scheduler database is open.
        // On a fired job: desktop notify + audit (HERMES_FEATURES §5).
        connect(&m_scheduler, &Scheduler::jobFired, this,
                [this](const ScheduleRow &row, const QString &sessionId) {
                    if (row.kind != QStringLiteral("reminder"))
                        m_notify.scheduleDone(row.name);
                    m_audit.record(QStringLiteral("schedule.fire"), !sessionId.isEmpty(),
                                   QStringLiteral("low"),
                                   QStringLiteral("scheduled job '%1' -> %2")
                                       .arg(row.name, sessionId),
                                   sessionId);
                });
        m_scheduler.start(); // ~15s tick
    }
    // E07.05: an emergency stop survives restarts (watchdog, crash, reboot) --
    // come back up still stopped until someone calls emergency.resume.
    if (m_emergency.load().engaged) {
        m_scheduler.setPaused(true);
        qWarning("jarvisd: EMERGENCY STOP is engaged (since %lld, by %s): turns, the work "
                 "queue and schedules stay paused until emergency.resume",
                 static_cast<long long>(m_emergency.state().since),
                 qPrintable(m_emergency.state().origin));
    }

    // Contract A v2 stores/registries. SettingsStore loads config.toml prefs +
    // secrets.json; the registries wrap the (now-open) SessionStore tables.
    m_settings.load();
    refreshExecutiveConversation();
    // Named cloned-voice library (~/.config/jarvis/voices/voices.json). Seeds a
    // "Jarvis" entry from the existing jarvice_ref.* clip on first run, so today's
    // single cloned voice keeps working as the default with nothing lost.
    m_voiceLib.load();
    // Claude-Code-style lifecycle hooks (~/.config/jarvis/hooks.json). run() is a
    // no-op fast-path when an event has no hooks, so fire points cost ~nothing by
    // default.
    m_hooks.load();
    // E44.05: hooks run sandboxed; with no sandbox backend they fail closed
    // unless the user opted into the hooks_allow_unsandboxed recovery switch.
    m_hooks.setAllowUnsandboxed(m_settings.hooksAllowUnsandboxed() ||
                                m_hooks.allowUnsandboxed());
    // MISTRAL key bootstrap: if ~/.config/jarvis/mistral_api_key exists and the
    // SettingsStore doesn't already carry a "mistral" secret, load it in-memory
    // so settings.get reports api_keys_set.mistral=true and the api brain can use
    // Mistral chat + Voxtral voice. The key file stays the source of truth (we
    // do NOT copy it into secrets.json) so it never lands in two places.
    if (!m_settings.hasApiKey(QStringLiteral("mistral"))) {
        const QString keyPath =
            Config::configDir() + QStringLiteral("/mistral_api_key");
        QFile mf(keyPath);
        if (mf.exists() && mf.open(QIODevice::ReadOnly)) {
            const QString key = QString::fromUtf8(mf.readAll()).trimmed();
            mf.close();
            if (!key.isEmpty())
                m_settings.setApiKey(QStringLiteral("mistral"), key);
        }
    }
    // Keep the in-memory config in sync with persisted prefs.
    m_config.defaultBrain = m_settings.defaultBrain();
    m_config.defaultModel = m_settings.defaultModel();

    // AUTO-UPDATER: periodic background check of `main` on the auto_update interval
    // (default 6h, default ON). On "behind" we NOTIFY + audit only — never apply
    // automatically (the user confirms via Settings → "Check for updates").
    connect(&m_updater, &Updater::updateAvailable, this,
            [this](const UpdateStatus &st) {
                m_notify.notify(QStringLiteral("Cindro update available"),
                                QStringLiteral("A newer version is on main (%1). "
                                               "Open Settings → Updates to update.")
                                    .arg(st.latest.left(12)),
                                NotifyService::Urgency::Normal,
                                QStringLiteral("jarvis.update"));
                m_audit.record(QStringLiteral("update.available"), true,
                               QStringLiteral("low"),
                               QStringLiteral("update available: %1 -> %2")
                                   .arg(st.current.left(12), st.latest.left(12)));
            });
    // AUTO-INSTALL (auto_update_apply=on): the periodic check just applied an
    // update in place — tell the user what happened. On Windows the installer
    // restarts the apps itself; an AppImage swap lands on the next launch.
    connect(&m_updater, &Updater::autoApplied, this, [this](const QJsonObject &r) {
        const bool updated = r.value(QStringLiteral("updated")).toBool();
        const QString to = r.value(QStringLiteral("to")).toString();
        if (updated) {
            const bool needsRestart =
                r.value(QStringLiteral("restart_required")).toBool();
            m_notify.notify(QStringLiteral("Cindro updated"),
                            needsRestart
                                ? QStringLiteral("Updated to %1 — restart Cindro to "
                                                 "finish.").arg(to)
                                : QStringLiteral("Updated to %1.").arg(to),
                            NotifyService::Urgency::Normal,
                            QStringLiteral("jarvis.update"));
        }
        m_audit.record(QStringLiteral("update.auto_apply"), updated,
                       QStringLiteral("high"),
                       updated ? QStringLiteral("auto-updated to ") + to
                               : QStringLiteral("auto-update failed: ")
                                     + r.value(QStringLiteral("reason")).toString());
    });
    m_updater.configureAuto(m_settings.autoUpdate(),
                            m_settings.autoUpdateIntervalHours(),
                            m_settings.autoUpdateApply());

    m_mcp = std::make_unique<McpRegistry>(m_store);
    // Native phone subsystem: expose its MCP tools to the brain if configured.
    seedPhoneMcp();
    // Real-time phone events (jarvis#76 item 3): subscribe to the phone
    // server's own WS as the user extension so incoming_call / call_message /
    // screening events PUSH to every Jarvis surface instead of being polled.
    connectPhoneWs();
    m_plugins = std::make_unique<PluginRegistry>(m_store);
    m_plugins->ensureSeeded(); // seed sample manifests if the catalog is empty

    // Contract C: load paired devices + ensure the daemon ed25519 identity, and
    // pick the best available FCM push backend (real if a "the FCM project" service
    // account is reachable, else a logging stub).
    m_deviceReg.load();
    loadIntents();
    m_fcm = FcmSender::makeDefault();

    // TEARDOWN-LEAK GUARD: reap any nested agent compositors (+ per-session
    // engines + on-disk artifacts) orphaned by a previous daemon (crash / abrupt
    // restart). Matches ONLY our own ~/.local/share/jarvis/agent/sway-*.conf
    // marker, so it can never touch the user's real sway/KDE.
    {
        const int reaped = m_agentDesktops.sweepOrphans();
        if (reaped > 0)
            qInfo("jarvisd: swept %d orphaned nested agent compositor(s) at start",
                  reaped);
    }

    // BATTERY: periodically tear down AUTO agent desktops for sessions you're not
    // viewing and that haven't run a turn for a while (the reservation is kept so
    // the next turn revives them identically).
    m_deskIdleTimer = new QTimer(this);
    m_deskIdleTimer->setInterval(120000);   // sweep every 2 min
    connect(m_deskIdleTimer, &QTimer::timeout, this, &ControlServer::sweepIdleDesktops);
    m_deskIdleTimer->start();

    // Skill lifecycle curation (jarvis#76 item 2): hourly, archive (never
    // delete) agent-created unpinned skills idle past skill_archive_days.
    m_skillSweepTimer = new QTimer(this);
    m_skillSweepTimer->setInterval(3600000); // hourly
    connect(m_skillSweepTimer, &QTimer::timeout, this, &ControlServer::sweepStaleSkills);
    m_skillSweepTimer->start();

    // Widget bus tail -> control-WS broadcast for opted-in clients (the Chrome
    // extension). The desktop tails the file itself, so it never subscribes here.
    startWidgetWatch();

    m_wsServer = new QWebSocketServer(QStringLiteral("jarvisd-control"),
                                      QWebSocketServer::NonSecureMode, this);
    connect(m_wsServer, &QWebSocketServer::newConnection,
            this, &ControlServer::onNewConnection);

    if (!m_wsServer->listen(QHostAddress::LocalHost, quint16(m_config.controlPort))) {
        m_lastError = QStringLiteral("failed to listen on 127.0.0.1:") +
                      QString::number(m_config.controlPort) + QStringLiteral(": ") +
                      m_wsServer->errorString();
        return false;
    }
    return true;
}

void ControlServer::onNewConnection()
{
    while (m_wsServer->hasPendingConnections()) {
        QWebSocket *client = m_wsServer->nextPendingConnection();

        // Loopback-only: reject anything not from localhost.
        const QHostAddress peer = client->peerAddress();
        if (peer != QHostAddress(QHostAddress::LocalHost) &&
            peer != QHostAddress(QHostAddress::LocalHostIPv6)) {
            client->close(QWebSocketProtocol::CloseCodePolicyViolated,
                          QStringLiteral("loopback only"));
            client->deleteLater();
            continue;
        }

        const QUrl url = client->requestUrl();
        const QUrlQuery query(url);

        // Extension pairing (loopback already enforced above). The desktop app
        // mints a single-use code via extension.pair_start; the Chrome/Edge
        // extension connects here as ?code=<6 digits> to CLAIM the bearer + control
        // tokens in one paste — no hand-copying two secrets. Same-user localhost, so
        // it exposes nothing a local process couldn't already read from the 0600
        // token files. Single-use + 5-min TTL (the device PairingManager pool).
        if (url.path() == QStringLiteral("/control/pair")) {
            const QString code = query.queryItemValue(QStringLiteral("code"));
            QJsonObject rsp;
            if (!code.isEmpty() && m_pairing.consume(code)) {
                rsp.insert(QStringLiteral("ok"), true);
                rsp.insert(QStringLiteral("bearer"), McpRegistry::computerUseBearer());
                rsp.insert(QStringLiteral("bearer_port"),
                           QUrl(McpRegistry::builtinEndpoint()).port(8794));
                rsp.insert(QStringLiteral("control_token"), m_controlToken);
                rsp.insert(QStringLiteral("control_port"), m_config.controlPort);
            } else {
                rsp.insert(QStringLiteral("ok"), false);
                rsp.insert(QStringLiteral("error"),
                           QStringLiteral("invalid or expired pairing code"));
            }
            client->sendTextMessage(QString::fromUtf8(
                QJsonDocument(rsp).toJson(QJsonDocument::Compact)));
            client->flush();
            client->close(QWebSocketProtocol::CloseCodeNormal,
                          QStringLiteral("pairing complete"));
            client->deleteLater();
            continue;
        }

        // Verify request path and ?token=. E44.01: the ADMIN token gets full
        // Contract A; the ENGINE token (computer-use engine / anything a model
        // can reach) gets the restricted scope enforced in handleRequest().
        const QString token = query.queryItemValue(QStringLiteral("token"));
        const bool isAdmin = ControlTokens::equals(token, m_controlToken);
        const bool isEngine = !isAdmin && ControlTokens::equals(token, m_engineToken);
        if (url.path() != QStringLiteral("/control/ws") || (!isAdmin && !isEngine)) {
            client->close(QWebSocketProtocol::CloseCodePolicyViolated,
                          QStringLiteral("unauthorized"));
            client->deleteLater();
            continue;
        }
        if (isAdmin)
            m_adminClients.insert(client);

        connect(client, &QWebSocket::textMessageReceived,
                this, &ControlServer::onTextMessage);
        connect(client, &QWebSocket::disconnected,
                this, &ControlServer::onSocketDisconnected);

        m_clients.insert(client);
    }
}

void ControlServer::onSocketDisconnected()
{
    auto *client = qobject_cast<QWebSocket *>(sender());
    if (!client)
        return;
    forgetSocket(client);
    client->deleteLater();
}

// Every per-socket registration ControlServer keeps. Also called by the device
// channel for remote desktop clients, whose sockets reach these sets through
// the shared dispatcher (review fix: dangling QWebSocket* after disconnect).
void ControlServer::forgetSocket(QWebSocket *client)
{
    m_desktopRelay.forget(client);
    m_clients.remove(client);
    m_adminClients.remove(client);
    m_scopedClients.remove(client);
    m_subscriptions.remove(client);
    m_widgetClients.remove(client);
    m_phoneEventClients.remove(client);
    // Drop this desktop client's live-widget viewer leases so unwatched widgets idle.
    m_widgetLeases.clearSource(
        QStringLiteral("engine:") + QString::number(reinterpret_cast<quintptr>(client), 16));
    m_widgetLeases.clearSource(
        QStringLiteral("desktop:") + QString::number(reinterpret_cast<quintptr>(client), 16));
    for (int i = m_outpostQueue.size() - 1; i >= 0; --i)
        if (m_outpostQueue[i].socket == client)
            m_outpostQueue[i].socket = nullptr;
}

void ControlServer::onTextMessage(const QString &message)
{
    auto *client = qobject_cast<QWebSocket *>(sender());
    if (!client)
        return;

    QJsonParseError perr{};
    const QJsonDocument doc = QJsonDocument::fromJson(message.toUtf8(), &perr);
    if (perr.error != QJsonParseError::NoError || !doc.isObject()) {
        sendResponse(client, Response::failure(0, QStringLiteral("bad_request"),
                                               QStringLiteral("malformed JSON frame")));
        return;
    }

    auto req = Request::fromJson(doc.object());
    if (!req) {
        sendResponse(client, Response::failure(0, QStringLiteral("bad_request"),
                                               QStringLiteral("not a valid v1 request")));
        return;
    }
    handleRequest(client, *req);
}

void ControlServer::sendResponse(QWebSocket *client, const Response &resp)
{
    if (!client)
        return;
    client->sendTextMessage(
        QString::fromUtf8(QJsonDocument(resp.toJson()).toJson(QJsonDocument::Compact)));
}

void ControlServer::handleRequest(QWebSocket *client, const Request &req)
{
    // USE-AFTER-FREE guard. A handler for a proxmox.*/proxmoxop.tool/outpost.*
    // method spins a NESTED QEventLoop (outpostHttp / execOnMachine, up to
    // ~300s) that reentrantly pumps THIS socket's events — including a
    // `disconnected` that runs onSocketDisconnected() -> client->deleteLater(),
    // which the same nested loop then reaps, FREEING `client` before we return
    // here to send the response. Track the socket through a QPointer so the
    // sendResponse() below sees nullptr (and no-ops) instead of writing to a
    // dangling QWebSocket. (The pre-existing `if (!client)` guard inside
    // sendResponse never fired: this raw local copy was never nulled.)
    QPointer<QWebSocket> clientGuard(client);
    Response resp;
    const QString &m = req.method;

    // E44.01/E44.02: identify the caller, then gate. A client that is not an
    // authenticated ADMIN is engine scope (fail closed).
    const bool isAdmin = m_adminClients.contains(client);
    const QString actor = isAdmin ? QStringLiteral("admin") : QStringLiteral("engine");
    ActorScope actorScope(this, actor);
    if (!isAdmin) {
        QString why;
        if (!engineMayCall(m, req.params, &why)) {
            const Response denied = Response::failure(
                req.id, QStringLiteral("forbidden"),
                QStringLiteral("forbidden: ") + why +
                    QStringLiteral(" (this connection uses the engine token; admin "
                                   "actions need the desktop app's admin token)"));
            m_audit.record(m, false, QStringLiteral("high"),
                           QStringLiteral("FORBIDDEN for engine token: ") + why);
            sendResponse(clientGuard, denied);
            return;
        }
    }

    // E05.02: a retried request (same request_id) gets the first answer back
    // instead of running twice (double-tapped Send, outbox replay on reconnect).
    if (auto replay = idempotentReplay(actor, req)) {
        sendResponse(clientGuard, *replay);
        return;
    }

    setReplyCtx(client, req, actor);
    resp = dispatchRequest(client, req);
    if (resp.deferred)
        return; // E43.04: answered later by completeDeferred()

    // E44.02: every authority/config mutation is audited with its actor.
    if (isAuthorityMutation(m))
        auditRpc(req, resp, actor);
    idempotentStore(actor, req, resp);

    // clientGuard is nullptr if a nested-event-loop handler above let this
    // socket's disconnect free it; sendResponse() no-ops on nullptr.
    sendResponse(clientGuard, resp);
}

// E43.02: ONE handler table for every Contract A caller — the loopback admin
// app, the engine token, and remote desktop clients on the device channel
// (DeviceServer routes client-role devices here). Callers gate first (role
// scopes) and own idempotency + audit; this only dispatches. `client` is the
// caller's socket (control or device channel) for the few socket-scoped methods.
Response ControlServer::dispatchRequest(QWebSocket *client, const Request &req)
{
    Response resp;
    const QString &m = req.method;
    // E43.04: a blocking Outpost/Proxmox flow is already waiting — queue this one
    // (answered when its turn comes) instead of nesting a second wait inside it.
    if (m_outpostNestDepth > 0 && isBlockingOutpostFamily(m)) {
        m_outpostQueue.append(m_replyCtx);
        return Response::deferredReply(req.id);
    }
    // E15.12: unattended executive memory / skill writes wait for review.
    if (auto proposed = maybeProposeWrite(req))
        return *proposed;
    if (m == QStringLiteral("ping"))
        resp = handlePing(req);
    else if (m == QStringLiteral("status.get"))
        resp = handleStatusGet(req);
    else if (m == QStringLiteral("ui.manifest.get"))
        resp = handleUiManifestGet(req);
    else if (m == QStringLiteral("settings.get"))
        resp = handleSettingsGet(req);
    else if (m == QStringLiteral("settings.set"))
        resp = handleSettingsSet(req);
    else if (m == QStringLiteral("model.list"))
        resp = handleModelList(req);
    else if (m == QStringLiteral("session.create"))
        resp = handleSessionCreate(req);
    else if (m == QStringLiteral("session.send"))
        resp = handleSessionSend(req);
    else if (m == QStringLiteral("session.wake"))
        resp = handleSessionWake(req);
    else if (m == QStringLiteral("session.cancel"))
        resp = handleSessionCancel(req);
    else if (m == QStringLiteral("plan.enter"))
        resp = handlePlanEnter(req);
    else if (m == QStringLiteral("plan.exit"))
        resp = handlePlanExit(req);
    else if (m == QStringLiteral("plan.status"))
        resp = handlePlanStatus(req);
    else if (m == QStringLiteral("plan.approve"))
        resp = handlePlanApprove(req);
    else if (m == QStringLiteral("session.delete"))
        resp = handleSessionDelete(req);
    else if (m == QStringLiteral("session.list"))
        resp = handleSessionList(req);
    else if (m == QStringLiteral("session.history"))
        resp = handleSessionHistory(req);
    else if (m == QStringLiteral("session.diagnostics"))
        resp = handleSessionDiagnostics(req);
    else if (m == QStringLiteral("session.search"))
        resp = handleSessionSearch(req);
    else if (m == QStringLiteral("session.set_goals"))
        resp = handleSessionSetGoals(req);
    else if (m == QStringLiteral("hooks.list"))
        resp = handleHooksList(req);
    else if (m == QStringLiteral("hooks.add"))
        resp = handleHooksAdd(req);
    else if (m == QStringLiteral("hooks.remove"))
        resp = handleHooksRemove(req);
    else if (m == QStringLiteral("hooks.test"))
        resp = handleHooksTest(req);
    else if (m == QStringLiteral("policy.list"))
        resp = handlePolicyList(req);
    else if (m == QStringLiteral("policy.add"))
        resp = handlePolicyAdd(req);
    else if (m == QStringLiteral("policy.update"))
        resp = handlePolicyUpdate(req);
    else if (m == QStringLiteral("policy.remove"))
        resp = handlePolicyRemove(req);
    else if (m == QStringLiteral("policy.set_default"))
        resp = handlePolicySetDefault(req);
    else if (m == QStringLiteral("policy.test"))
        resp = handlePolicyTest(req);
    else if (m == QStringLiteral("phone.mcp"))
        resp = handlePhoneMcp(req);
    else if (m == QStringLiteral("phone.http"))
        resp = handlePhoneHttp(req);
    else if (m == QStringLiteral("phone.config"))
        resp = handlePhoneConfig(req);
    else if (m == QStringLiteral("phone.native.status"))
        resp = Response::success(req.id, nativePhoneStatus());
    else if (m == QStringLiteral("phone.policy.list"))
        resp = handlePhonePolicyList(req);
    else if (m == QStringLiteral("phone.policy.set"))
        resp = handlePhonePolicySet(req);
    else if (m == QStringLiteral("phone.policy.reset"))
        resp = handlePhonePolicyReset(req);
    else if (m == QStringLiteral("phone.policy.test"))
        resp = handlePhonePolicyTest(req);
    else if (m == QStringLiteral("phone.twilio_verify_start"))
        resp = handleTwilioVerifyStart(req);
    else if (m == QStringLiteral("phone.twilio_verify_status"))
        resp = handleTwilioVerifyStatus(req);
    else if (m == QStringLiteral("phone.twilio_caller_ids_list"))
        resp = handleTwilioCallerIdsList(req);
    else if (m == QStringLiteral("events.since"))
        resp = eventsSinceResponse(req);
    else if (m == QStringLiteral("devices.lend.get") || m == QStringLiteral("devices.lend.set"))
        resp = lendResponse(req);
    else if (m == QStringLiteral("devices.overview"))
        resp = devicesOverviewResponse(req);
    else if (isPolicyV2Method(m))
        resp = dispatchPolicyV2(req);
    else if (m == QStringLiteral("session.subscribe"))
        resp = handleSessionSubscribe(client, req);
    else if (m == QStringLiteral("widget.viewing"))
        resp = handleWidgetViewing(client, req);
    else if (m == QStringLiteral("widget.subscribe"))
        resp = handleWidgetSubscribe(client, req);
    else if (m == QStringLiteral("phone.event.subscribe"))
        resp = handlePhoneEventSubscribe(client, req);
    else if (m == QStringLiteral("approval.respond"))
        resp = handleApprovalRespond(req);
    else if (m == QStringLiteral("approval.pending"))
        resp = handleApprovalPending(req);
    else if (isSecurityMethod(m))
        resp = dispatchSecurity(req);
    else if (isJudgeMethod(m))
        resp = dispatchJudge(req);
    else if (isGatewayMethod(m))
        resp = dispatchGateway(req);
    else if (isVaultMethod(m))
        resp = dispatchVault(req);
    else if (isTeamMethod(m))
        resp = dispatchTeam(req);
    else if (isIntelMethod(m))
        resp = dispatchIntel(req);
    else if (isProactiveMethod(m))
        resp = dispatchProactive(req);
    else if (isConnectorMethod(m))
        resp = dispatchConnectors(req);
    else if (isModeMethod(m))
        resp = dispatchModes(req);
    else if (m.startsWith(QStringLiteral("recovery_pin.")) || m == QStringLiteral("auth.pin"))
        resp = handleRecoveryPin(req);
    else if (m == QStringLiteral("approval.request"))
        resp = handleApprovalRequest(req);
    else if (m == QStringLiteral("approval.status"))
        resp = handleApprovalStatus(req);
    else if (m == QStringLiteral("approval.cancel"))
        resp = handleApprovalCancel(req);
    else if (m == QStringLiteral("approval.list"))
        resp = handleApprovalList(req);
    else if (m == QStringLiteral("mcp.list"))
        resp = handleMcpList(req);
    else if (m == QStringLiteral("mcp.add"))
        resp = handleMcpAdd(req);
    else if (m == QStringLiteral("mcp.remove"))
        resp = handleMcpRemove(req);
    else if (m == QStringLiteral("mcp.set_enabled"))
        resp = handleMcpSetEnabled(req);
    else if (m == QStringLiteral("mcp.test"))
        resp = handleMcpTest(req);
    else if (m == QStringLiteral("mcp.cli_list"))
        resp = handleMcpCliList(req);
    else if (m == QStringLiteral("mcp.cli_set_enabled"))
        resp = handleMcpCliSetEnabled(req);
    else if (m == QStringLiteral("connectors.list"))
        resp = handleConnectorsList(req);
    else if (m == QStringLiteral("connectors.add"))
        resp = handleConnectorsAdd(req);
    else if (m == QStringLiteral("connectors.set_client"))
        resp = handleConnectorsSetClient(req);
    else if (m == QStringLiteral("connectors.oauth_start"))
        resp = handleConnectorsOAuthStart(req);
    else if (m == QStringLiteral("connectors.oauth_status"))
        resp = handleConnectorsOAuthStatus(req);
    else if (m == QStringLiteral("connectors.remove"))
        resp = handleConnectorsRemove(req);
    else if (m == QStringLiteral("plugins.catalog"))
        resp = handlePluginsCatalog(req);
    else if (m == QStringLiteral("plugins.install"))
        resp = handlePluginsInstall(req);
    else if (m == QStringLiteral("plugins.set_enabled"))
        resp = handlePluginsSetEnabled(req);
    else if (m == QStringLiteral("plugins.remove"))
        resp = handlePluginsRemove(req);
    else if (m == QStringLiteral("devices.pair_start"))
        resp = handleDevicesPairStart(req);
    else if (m == QStringLiteral("extension.pair_start"))
        resp = handleExtensionPairStart(req);
    else if (m == QStringLiteral("devices.list"))
        resp = handleDevicesList(req);
    else if (m == QStringLiteral("devices.revoke"))
        resp = handleDevicesRevoke(req);
    else if (m == QStringLiteral("desktop.watch") || m == QStringLiteral("desktop.unwatch"))
        resp = dispatchDesktopRelay(client, req);
    else if (m == QStringLiteral("desktop.list") || m == QStringLiteral("desktop.budget.get") ||
             m == QStringLiteral("desktop.budget.set"))
        resp = handleDesktopBudget(req);
    else if (m == QStringLiteral("agent_desktop.info"))
        resp = handleAgentDesktopInfo(req);
    else if (m == QStringLiteral("take_over.request"))
        resp = handleTakeOverRequest(req);
    else if (m == QStringLiteral("take_over.cancel"))
        resp = handleTakeOverCancel(req);
    else if (m == QStringLiteral("auth.request"))
        resp = handleAuthRequest(req);
    else if (m == QStringLiteral("auth.status"))
        resp = handleAuthStatus(req);
    else if (m == QStringLiteral("auth.deny"))
        resp = handleAuthDeny(req);
    else if (m == QStringLiteral("auth.verify_pin"))
        resp = handleAuthVerifyPin(req);
    else if (m == QStringLiteral("voice.stt"))
        resp = handleVoiceStt(req);
    else if (m == QStringLiteral("voice.config"))
        resp = handleVoiceConfig(req);
    else if (m == QStringLiteral("voice.tts"))
        resp = handleVoiceTts(req);
    else if (m == QStringLiteral("voice.list_voices"))
        resp = handleVoiceListVoices(req);
    else if (m == QStringLiteral("voice.create_clone"))
        resp = handleVoiceCreateClone(req);
    else if (m == QStringLiteral("voice.delete_clone"))
        resp = handleVoiceDeleteClone(req);
    else if (m == QStringLiteral("voice.set_default"))
        resp = handleVoiceSetDefault(req);
    else if (m == QStringLiteral("voice.rename_clone"))
        resp = handleVoiceRenameClone(req);
    else if (m == QStringLiteral("voice.preview_clone"))
        resp = handleVoicePreviewClone(req);
    else if (m == QStringLiteral("file.push"))
        resp = handleFilePush(req);
    else if (m == QStringLiteral("file.get"))
        resp = handleFileGet(req);
    else if (m == QStringLiteral("attachment.get"))
        resp = handleAttachmentGet(req);
    else if (m == QStringLiteral("update.check"))
        resp = handleUpdateCheck(req);
    else if (m == QStringLiteral("update.apply"))
        resp = handleUpdateApply(req);
    else if (isMemoryV2Method(m))
        resp = dispatchMemoryV2(req); // E16 (memory.* v2, history.expand, context.budget, session.switch_brain)
    else if (isUiMethod(m))
        resp = dispatchUi(req); // E18.01
    else if (isOnboardingMethod(m))
        resp = dispatchOnboarding(req); // E21.02
    else if (isWorkspaceMethod(m))
        resp = dispatchWorkspace(req); // E21.09
    else if (isMemoryOrSkillMethod(m))
        resp = dispatchMemoryOrSkill(req);
    else if (isOpsMethod(m))
        resp = dispatchOpsMethod(req, /*remote=*/false);
    else if (isQueueMethod(m))
        resp = dispatchQueueMethod(req);
    else if (isTaskMethod(m))
        resp = dispatchTaskMethod(req, /*remote=*/false);
    else
        resp = Response::failure(req.id, QStringLiteral("unknown_method"),
                                 QStringLiteral("unknown method: ") + m);
    return resp;
}

bool ControlServer::clientMayCall(const QString &method, QString *why)
{
    // A remote desktop client is the user's own app on another machine: it gets
    // the full Contract A surface EXCEPT what must stay on the server host or
    // behind the phone's fingerprint.
    static const QSet<QString> hostOnly = {
        QStringLiteral("update.apply"),          // replaces the server's binaries
        QStringLiteral("extension.pair_start"),  // the extension lives on the host
        QStringLiteral("file.push"),             // reads a server-local path
        QStringLiteral("file.get"),
        QStringLiteral("emergency.resume"),      // resume = fingerprint on the phone
        QStringLiteral("schedule.webhook_token"), // a credential for unattended runs
        QStringLiteral("auth.approve"),          // the PHONE is the second factor
        QStringLiteral("auth.deny"),
    };
    if (method.startsWith(QStringLiteral("hooks."))) {   // unconfined shell on the host
        if (why)
            *why = method + QStringLiteral(" stays on the server's own desktop app");
        return false;
    }
    if (hostOnly.contains(method)) {
        if (why)
            *why = method + QStringLiteral(" is not available to a remote desktop client");
        return false;
    }
    return true;
}

// --- E44.01/E44.02: roles + audit -------------------------------------------

bool ControlServer::engineMayCall(const QString &m, const QJsonObject &params, QString *why)
{
    // Fail-closed ALLOWLIST: exactly what the computer-use engine's tools (and
    // the cindro-mcp bridge) need. Read-only views and the model's own
    // self-management (memory/skills/agents/schedules/queue/slash commands/TUI
    // pages) — never anything that grants authority or rewrites guardrails.
    static const QSet<QString> exact = {
        QStringLiteral("ping"), QStringLiteral("status.get"),
        QStringLiteral("ui.manifest.get"), QStringLiteral("settings.get"),
        QStringLiteral("model.list"),
        QStringLiteral("session.create"), QStringLiteral("session.send"),
        QStringLiteral("session.wake"), QStringLiteral("session.cancel"),
        QStringLiteral("session.list"), QStringLiteral("session.history"),
        QStringLiteral("session.search"), QStringLiteral("session.set_goals"),
        QStringLiteral("session.subscribe"),
        // E06 task fabric: a bot may create/read tasks and record its own
        // checkpoints; hold/retry/reassign/cancel stay with people.
        QStringLiteral("task.create"), QStringLiteral("task.list"), QStringLiteral("task.get"),
        QStringLiteral("task.events"), QStringLiteral("task.checkpoint"),
        QStringLiteral("task.deps"), QStringLiteral("task.route"),
        // Plan Mode: the model may restrict itself / lift a SELF restriction;
        // plan.approve (lifting the user's Settings plan mode) is admin-only —
        // present_plan now asks through approval.request{kind:"plan"}.
        QStringLiteral("plan.enter"), QStringLiteral("plan.exit"),
        QStringLiteral("plan.status"),
        // E44.03 approval registry: ask + poll + withdraw, never answer.
        QStringLiteral("approval.request"), QStringLiteral("approval.status"),
        QStringLiteral("approval.cancel"),
        // E07 read-only views (the watchdog's liveness token may be the engine
        // one). emergency.stop/resume and audit.export are admin-only.
        QStringLiteral("emergency.status"), QStringLiteral("audit.verify"),
        // Read-only guardrail views (policy.test == "decide").
        QStringLiteral("policy.list"), QStringLiteral("policy.test"),
        // E08/E11.06: the engine ASKS for decisions and may READ the policy;
        // it never writes rules, grants or the mode.
        QStringLiteral("policy.decide"), QStringLiteral("policy.explain"),
        QStringLiteral("policy.rev"), QStringLiteral("policy.rules.list"),
        QStringLiteral("grants.list"), QStringLiteral("policy.mode.get"), QStringLiteral("policy.consume"),
        // E11: read-only security views + taking a pre-change snapshot.
        QStringLiteral("domains.list"), QStringLiteral("killswitch.list"), QStringLiteral("snapshot.take"),
        QStringLiteral("snapshot.list"),
        // E09: read the judge / constitution / intent; PROPOSE a constitution rule.
        QStringLiteral("judge.profile.get"), QStringLiteral("judge.status"), QStringLiteral("constitution.list"),
        QStringLiteral("constitution.propose"), QStringLiteral("intent.get"), QStringLiteral("policy.decisions"),
        // E12: the agent may ASK to be logged in (it never sees a password) and
        // take / release a browser profile it is allowed to use.
        QStringLiteral("vault.list"), QStringLiteral("vault.login"), QStringLiteral("browser.profile.acquire"),
        QStringLiteral("browser.profile.release"), QStringLiteral("browser.profile.list"),
        QStringLiteral("phone.policy.list"), QStringLiteral("phone.policy.test"),
        // phone.mcp is hard-gated daemon-side by Phone Permissions.
        QStringLiteral("phone.mcp"),
        QStringLiteral("file.push"), QStringLiteral("file.get"),
        QStringLiteral("widget.viewing"), QStringLiteral("widget.subscribe"),
        QStringLiteral("phone.event.subscribe"),
        // The Proxmox agent tools the engine exposes (tools_jarvis_ops.py).
        QStringLiteral("proxmox.status"), QStringLiteral("proxmox.scout"),
        QStringLiteral("proxmox.scout_status"), QStringLiteral("proxmox.report"),
        QStringLiteral("proxmox.questions"), QStringLiteral("proxmox.answer"),
        QStringLiteral("proxmox.ask_agent"), QStringLiteral("proxmox.agent_reply"),
        QStringLiteral("proxmox.pinged_add"), QStringLiteral("proxmox.pinged_list"),
        QStringLiteral("proxmox.pinged_remove"), QStringLiteral("proxmox.send_directive"),
        QStringLiteral("proxmox.vm_profile"),
    };
    static const QStringList families = {
        QStringLiteral("memory."), QStringLiteral("skills."), QStringLiteral("agents."),
        QStringLiteral("schedule."), QStringLiteral("command."), QStringLiteral("queue."),
        QStringLiteral("tui.layout."),
        // E13: the team (dispatchTeam applies its own agent allowlist + ACLs).
        QStringLiteral("bots."), QStringLiteral("inbox."), QStringLiteral("ledger."), QStringLiteral("team."),
        // E14: reads only (dispatchIntel refuses writes from agents).
        QStringLiteral("profile."), QStringLiteral("usage."), QStringLiteral("capacity."), QStringLiteral("admission."),
        QStringLiteral("models.capabilities"), QStringLiteral("auth.health"),
        // E15 / E45 / E17 (each dispatcher keeps its own agent allowlist).
        QStringLiteral("briefing."), QStringLiteral("checkin."), QStringLiteral("events."), QStringLiteral("connector."),
        QStringLiteral("mode."), QStringLiteral("command.center"), QStringLiteral("notify.list"), QStringLiteral("proactive.get"),
        // E16: dispatchMemoryV2 limits agents to their own sessions + ACL'd rows.
        QStringLiteral("history.expand"), QStringLiteral("context.budget"),
    };
    if (exact.contains(m))
        return true;
    for (const QString &f : families)
        if (m.startsWith(f))
            return true;
    if (m == QStringLiteral("settings.set")) {
        // The engine's video_configure tool writes its own video_* prefs. Any
        // other key (agent_mode, permission_level, hooks_allow_unsandboxed,
        // api keys, ...) is admin-only.
        const QJsonObject patch = params.value(QStringLiteral("patch")).toObject();
        bool onlyVideo = !patch.isEmpty();
        for (auto it = patch.constBegin(); it != patch.constEnd(); ++it)
            if (!it.key().startsWith(QStringLiteral("video_")))
                onlyVideo = false;
        if (onlyVideo)
            return true;
        if (why)
            *why = QStringLiteral("settings.set is admin-only (the engine may only "
                                  "write video_* keys)");
        return false;
    }
    if (why)
        *why = m + QStringLiteral(" is admin-only");
    return false;
}

bool ControlServer::isAuthorityMutation(const QString &m)
{
    static const QSet<QString> set = {
        QStringLiteral("settings.set"),
        QStringLiteral("judge.profile.set"),
        QStringLiteral("policy.add"), QStringLiteral("policy.update"),
        QStringLiteral("policy.remove"), QStringLiteral("policy.set_default"),
        QStringLiteral("phone.policy.set"), QStringLiteral("phone.policy.reset"),
        QStringLiteral("phone.config"),
        QStringLiteral("voice.config"),
        QStringLiteral("hooks.add"), QStringLiteral("hooks.remove"),
        QStringLiteral("hooks.test"),
        QStringLiteral("plan.approve"),
        QStringLiteral("approval.respond"),
        QStringLiteral("mcp.add"), QStringLiteral("mcp.remove"),
        QStringLiteral("mcp.set_enabled"), QStringLiteral("mcp.cli_set_enabled"),
        QStringLiteral("plugins.install"), QStringLiteral("plugins.set_enabled"),
        QStringLiteral("plugins.remove"),
        QStringLiteral("connectors.add"), QStringLiteral("connectors.set_client"),
        QStringLiteral("connectors.remove"),
        QStringLiteral("devices.pair_start"), QStringLiteral("devices.revoke"),
        QStringLiteral("devices.lend.set"),
        QStringLiteral("extension.pair_start"),
        QStringLiteral("take_over.request"), QStringLiteral("take_over.cancel"),
        QStringLiteral("update.apply"),
        QStringLiteral("proxmoxop.policy_set"),
        QStringLiteral("workspace.request_root"), QStringLiteral("workspace.grant.request"),
        QStringLiteral("workspace.map_device"),
        QStringLiteral("workspace.sync_peer"),
        QStringLiteral("workspace.folder.set"),
        QStringLiteral("desktop.budget.set"),
    };
    return set.contains(m);
}

void ControlServer::auditRpc(const Request &req, const Response &resp, const QString &actor)
{
    // Param KEYS only (values can carry secrets: tokens, api keys, commands),
    // plus a few scalar fields that identify WHAT changed without leaking.
    QStringList keys = req.params.keys();
    QStringList detail;
    if (req.method == QStringLiteral("settings.set")) {
        const QStringList pk = req.params.value(QStringLiteral("patch")).toObject().keys();
        detail << (QStringLiteral("patch=[") + pk.join(QLatin1Char(',')) + QLatin1Char(']'));
    }
    for (const char *k : {"decision", "action", "event", "matcher", "id", "name",
                          "transport", "enabled", "default", "capability", "value"}) {
        const QJsonValue v = req.params.value(QLatin1String(k));
        if (v.isString() && !v.toString().isEmpty())
            detail << (QLatin1String(k) + QLatin1Char('=') + v.toString().left(60));
        else if (v.isBool())
            detail << (QLatin1String(k) + QLatin1Char('=') +
                       (v.toBool() ? QStringLiteral("true") : QStringLiteral("false")));
    }
    const QString aid = req.params.value(QStringLiteral("approval_id")).toString();
    if (!aid.isEmpty())
        detail << (QStringLiteral("approval_id=") + aid.left(aid.indexOf(QLatin1Char('-')) + 7) +
                   QStringLiteral("…"));
    const bool needsApproval = resp.ok &&
                               resp.result.value(QStringLiteral("needs_approval")).toBool();
    const bool ok = resp.ok && !needsApproval &&
                    resp.result.value(QStringLiteral("ok")).toBool(true);
    QString summary = req.method + QStringLiteral(" by ") + actor;
    if (!detail.isEmpty())
        summary += QStringLiteral(": ") + detail.join(QStringLiteral(" "));
    else if (!keys.isEmpty())
        summary += QStringLiteral(": keys=[") + keys.join(QLatin1Char(',')) + QLatin1Char(']');
    if (!resp.ok)
        summary += QStringLiteral(" -> ") + resp.errorCode;
    else if (needsApproval)
        summary += QStringLiteral(" -> needs_approval");
    m_audit.recordAs(actor, req.method, ok, QStringLiteral("high"), summary,
                     req.params.value(QStringLiteral("session_id")).toString(),
                     actor.startsWith(QStringLiteral("device:")));
}

// --- method handlers -------------------------------------------------------

Response ControlServer::handlePing(const Request &req)
{
    QJsonObject result;
    result.insert(QStringLiteral("pong"), true);
    result.insert(QStringLiteral("ts"), QDateTime::currentMSecsSinceEpoch());
    return Response::success(req.id, result);
}

Response ControlServer::handleStatusGet(const Request &req)
{
    // Live HUD telemetry for both frontends' status strips (the GUI's
    // HudStatusStrip previously hardcoded mcpCount=1; the TUI topbar had no
    // MCP/agent stats at all). Cheap counters only — no per-server liveness
    // probes here (that's mcp.test's job).
    QJsonObject r;
    r.insert(QStringLiteral("version"), Updater::runningVersion());
    r.insert(QStringLiteral("git_sha"), Updater::runningSha());
    r.insert(QStringLiteral("default_brain"), m_settings.defaultBrain());

    int mcpTotal = 0, mcpEnabled = 0;
    if (m_mcp) {
        for (const McpServerRow &row : m_mcp->list()) {
            ++mcpTotal;
            if (row.enabled)
                ++mcpEnabled;
        }
    }
    QJsonObject mcp;
    mcp.insert(QStringLiteral("total"), mcpTotal);
    mcp.insert(QStringLiteral("enabled"), mcpEnabled);
    r.insert(QStringLiteral("mcp"), mcp);

    int agentsRunning = 0;
    for (const SessionRow &s : m_store.list()) {
        if (s.agent.isEmpty())
            continue;
        if (m_brains.contains(s.id) && (s.state == QStringLiteral("running") ||
                                        s.state == QStringLiteral("starting")))
            ++agentsRunning;
    }
    r.insert(QStringLiteral("agents_running"), agentsRunning);
    r.insert(QStringLiteral("sessions_live"), int(m_brains.size()));

    // M4 / E18.12 + E19.11: everything the boot sequence says, from real state
    // (server · tailscale devices · bots awake · memory · what needs you · team).
    if (req.params.value(QStringLiteral("boot")).toBool()) {
        QJsonObject boot;
        const QJsonObject ov = devicesOverview();
        boot.insert(QStringLiteral("server"), ov.value(QStringLiteral("server")));
        QJsonArray devs;
        for (const QJsonValue &v : ov.value(QStringLiteral("devices")).toArray()) {
            const QJsonObject d = v.toObject();
            devs.append(QJsonObject{{QStringLiteral("name"), d.value(QStringLiteral("name"))},
                                    {QStringLiteral("kind"), d.value(QStringLiteral("kind"))},
                                    {QStringLiteral("online"), d.value(QStringLiteral("online"))}});
        }
        boot.insert(QStringLiteral("devices"), devs);
        QJsonArray team;
        int awake = 0;
        if (m_team.isOpen())
            for (const BotRow &b : m_team.bots(false, false)) {
                ++awake;
                if (b.kind == QStringLiteral("executive"))
                    boot.insert(QStringLiteral("executive"), QJsonObject{{QStringLiteral("name"), b.name},
                                                                         {QStringLiteral("face"), botFaceJson(b)}});
                else
                    team.append(QJsonObject{{QStringLiteral("id"), b.id}, {QStringLiteral("name"), b.name},
                                            {QStringLiteral("face"), botFaceJson(b)}});
            }
        boot.insert(QStringLiteral("bots_awake"), awake);
        boot.insert(QStringLiteral("team"), team);
        boot.insert(QStringLiteral("sessions_live"), int(m_brains.size()));
        int facts = 0, lessons = 0;
        if (m_memory.isOpen())
            for (const MemoryRow &mr : m_memory.listFor(MemoryAccess::user(), 0)) {
                ++facts;
                if (mr.kind == QStringLiteral("engineering") || mr.kind == QStringLiteral("procedure"))
                    ++lessons;
            }
        boot.insert(QStringLiteral("memory_facts"), facts);
        boot.insert(QStringLiteral("memory_lessons"), lessons);
        int needs = 0;
        for (auto it = m_pendingApprovals.constBegin(); it != m_pendingApprovals.constEnd(); ++it)
            if (it->kind == QStringLiteral("ask") || it->kind == QStringLiteral("install"))
                ++needs;
        if (m_proactive.isOpen())
            needs += int(m_proactive.proposals().size());
        boot.insert(QStringLiteral("needs_you"), needs);
        r.insert(QStringLiteral("boot"), boot);
    }
    return Response::success(req.id, r);
}

// Static FLOOR model list per brain — the always-available baseline used when
// there's no live catalog cached yet (or the live fetch failed) and as the
// stable "known-good" set firstModelForBrain() defaults from. codex/claude
// additionally get a LIVE catalog merged in by mergedModelsForBrain()
// (fetchCodexModelCatalog/fetchClaudeModelCatalog below) so a CLI upgrade or a
// new model release shows up without a Jarvis rebuild — see AGENTS.md's
// "Dynamic model discovery" entry. Codex also merges anything in
// ~/.codex/config.toml (handleModelList, unrelated to the live catalog).
static QJsonArray modelsForBrain(const QString &brain)
{
    QJsonArray models;
    if (brain == QStringLiteral("codex")) {
        models << QStringLiteral("gpt-5.5") << QStringLiteral("gpt-5-codex")
               << QStringLiteral("gpt-5.5-codex") << QStringLiteral("o4-mini");
    } else if (brain == QStringLiteral("claude")) {
        // Full model names (floor — the live /v1/models catalog supersedes
        // these once fetched) + the claude CLI's real `--model` ALIASES
        // (opus/sonnet/haiku), which resolve to whatever the signed-in
        // account's latest is and so never go stale on their own.
        models << QStringLiteral("claude-opus-4-8")
               << QStringLiteral("claude-sonnet-4-6")
               << QStringLiteral("claude-haiku-4-5")
               << QStringLiteral("opus") << QStringLiteral("sonnet")
               << QStringLiteral("haiku");
    } else { // api — Mistral first: the recommended default for a CLI-less user.
        models << QStringLiteral("mistral-large-latest")
               << QStringLiteral("mistral-small-latest")
               << QStringLiteral("gpt-5.5") << QStringLiteral("o4-mini")
               << QStringLiteral("claude-opus-4-8")
               // jarvis#76 item 11: providers auto-routed by model-id prefix
               // (gemini-* / grok-* / deepseek-*), OpenAI-compatible dialect.
               << QStringLiteral("gemini-2.5-flash")
               << QStringLiteral("grok-4")
               << QStringLiteral("deepseek-chat")
               << QStringLiteral("qwen2.5:3b");
    }
    return models;
}

// Which brains are actually usable here: codex/claude need their CLI on PATH;
// the `api` brain is always present (it's a direct HTTP loop). Drives both the
// no-CLI fallback and the picker's availability badges.
static bool cliOnPath(const QString &exe)
{
    return !QStandardPaths::findExecutable(exe).isEmpty();
}
static QJsonObject brainAvailability()
{
    QJsonObject a;
    a.insert(QStringLiteral("codex"), cliOnPath(QStringLiteral("codex")));
    a.insert(QStringLiteral("claude"), cliOnPath(QStringLiteral("claude")));
    a.insert(QStringLiteral("api"), true);
    return a;
}

// The default model for a brain when the caller gives none: the FIRST entry of
// modelsForBrain (claude -> a claude model, api -> a configured-provider model)
// — NOT the global default (gpt-5.5, which is only correct for codex).
// Deliberately reads the STATIC list, not mergedModelsForBrain()'s live-
// augmented one: live catalog entries are appended (never prepended), so a
// brand-new or possibly-preview model becoming selectable never silently
// changes what a fresh session defaults to.
static QString firstModelForBrain(const QString &brain)
{
    const QJsonArray models = modelsForBrain(brain);
    return models.isEmpty() ? QString() : models.first().toString();
}

// The codex default model configured directly in ~/.codex/config.toml (the
// `model = "..."` line, ignoring `model_*` keys), or empty when unset/unreadable.
// Shared by handleModelList (to surface it in the picker) and coerceModelForBrain
// (to accept it as a valid codex model instead of reverting to the static default).
static QString codexConfiguredModel()
{
    QFile f(QDir::homePath() + QStringLiteral("/.codex/config.toml"));
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return QString();
    QTextStream in(&f);
    while (!in.atEnd()) {
        const QString line = in.readLine().trimmed();
        if (line.startsWith(QStringLiteral("model")) && line.contains(QLatin1Char('='))
            && !line.startsWith(QStringLiteral("model_"))) {
            QString v = line.section(QLatin1Char('='), 1).trimmed();
            if (v.size() >= 2 && v.startsWith(QLatin1Char('"')))
                v = v.mid(1, v.size() - 2);
            return v;
        }
    }
    return QString();
}

// Guard a brain/model MISMATCH. Brain and model are picked independently, so
// switching the brain (e.g. claude -> codex) without touching the model leaves a
// stale foreign model selected. Sending it to the CLI is fatal: codex on a ChatGPT
// account rejects a claude model with `invalid_request_error: "claude-haiku-4-5" is
// not supported when using Codex with a ChatGPT account` and `codex exited with
// code 1`. If the stored model isn't valid for this brain, fall back to the brain's
// own default. Empty stays empty (the brain resolves its own default). Only used for
// the CLI brains (codex/claude) — the `api` brain accepts arbitrary provider/ollama
// model ids not in the static list. A member function (not the free
// modelsForBrain()) so it can check the live catalog cache too — reads only,
// never triggers a fetch itself: this runs on session creation AND lazy resume
// on first message after a restart, both hot paths where spawn/network latency
// would be a regression.
QString ControlServer::coerceModelForBrain(const QString &brain, const QString &model)
{
    if (model.isEmpty())
        return model;
    if (mergedModelsForBrain(brain).contains(QJsonValue(model)) ||
        (brain == QStringLiteral("codex") && (m_caps.find(brain, model) || m_caps.find(QStringLiteral("chatgpt"), model))))
        return model;
    // codex: a model set directly in ~/.codex/config.toml is legitimate even
    // when it's not in the static/live catalog — accept the user's own pick
    // instead of silently reverting it to the brain default.
    if (brain == QStringLiteral("codex") && !model.isEmpty()
        && model == codexConfiguredModel())
        return model;
    return firstModelForBrain(brain);
}

QJsonArray ControlServer::mergedModelsForBrain(const QString &brain) const
{
    const QJsonArray baseline = modelsForBrain(brain);
    const auto it = m_liveModelCache.constFind(brain);
    if (it == m_liveModelCache.constEnd())
        return baseline;
    return jarvis::mergeModelCatalogs(baseline, it->models);
}

void ControlServer::refreshLiveModelCatalog(const QString &brain)
{
    if (brain != QStringLiteral("codex") && brain != QStringLiteral("claude"))
        return; // api brain accepts arbitrary provider/ollama ids; no catalog here
    const ModelCatalogEntry &entry = m_liveModelCache[brain]; // default-constructs if absent
    if (entry.fetchInFlight)
        return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const qint64 ttlMs = entry.lastFetchFailed ? 30'000 : 300'000;
    if (entry.fetchedAtMs != 0 && (now - entry.fetchedAtMs) < ttlMs)
        return; // still fresh
    if (brain == QStringLiteral("codex"))
        fetchCodexModelCatalog();
    else
        fetchClaudeModelCatalog();
}

void ControlServer::storeLiveModelCatalog(const QString &brain, const QJsonArray &models, bool ok)
{
    ModelCatalogEntry &entry = m_liveModelCache[brain];
    entry.fetchInFlight = false;
    entry.fetchedAtMs = QDateTime::currentMSecsSinceEpoch();
    entry.lastFetchFailed = !ok;
    if (ok && entry.models != models) {
        entry.models = models; // a failed refresh keeps the last known-good list
        seedCapabilities();
        broadcastAdminEvent(QStringLiteral("models.changed"), QJsonObject());
    }
}

// `codex debug models --bundled` dumps the CLI's real bundled model catalog as
// JSON (slug/display_name/description/visibility/...) — an explicitly
// unofficial/undocumented debugging subcommand, not part of codex's stable
// --help surface, so this is designed to fail open on ANY shape mismatch or
// the subcommand vanishing outright, never to throw or block model.list.
// Fully async (QProcess signals, no waitForFinished) — this file's single
// event loop also pumps every connected brain's process I/O, so blocking here
// would stall live chat streaming for every connected surface.
void ControlServer::fetchCodexModelCatalog()
{
    const QString brain = QStringLiteral("codex");
    m_liveModelCache[brain].fetchInFlight = true;

    QString program = QStringLiteral("codex");
    QStringList args{QStringLiteral("debug"), QStringLiteral("models"), QStringLiteral("--bundled")};
    jarvis::resolveCliLaunch(program, args);

    auto *proc = new QProcess(this);
    proc->setProgram(program);
    proc->setArguments(args);
    proc->setProcessChannelMode(QProcess::SeparateChannels);
    // Drain stderr as it arrives (discarded) — `codex debug` is an unofficial
    // subcommand that could log more than the OS pipe buffer's worth of
    // diagnostics to stderr; with SeparateChannels and nothing reading that
    // pipe, the child blocks on the write and never exits on its own (the
    // 4s timeout below would still catch it, but every codex model.list call
    // would eat the full timeout instead of getting a live catalog).
    connect(proc, &QProcess::readyReadStandardError, proc, [proc]() {
        proc->readAllStandardError();
    });

    auto *timeout = new QTimer(proc);
    timeout->setSingleShot(true);
    connect(timeout, &QTimer::timeout, proc, [proc]() {
        if (proc->state() != QProcess::NotRunning)
            proc->kill();
    });
    timeout->start(4000);

    connect(proc, &QProcess::finished, this,
            [this, proc, brain](int exitCode, QProcess::ExitStatus status) {
        jarvis::ModelCatalogResult parsed;
        if (status == QProcess::NormalExit && exitCode == 0)
            parsed = jarvis::parseCodexModelCatalog(proc->readAllStandardOutput());
        if (!parsed.ok) {
            qInfo().noquote() << "[model-catalog] codex live fetch failed (exit"
                               << exitCode << "status" << status
                               << ") — falling back to the static model list";
        }
        proc->deleteLater();
        storeLiveModelCatalog(brain, parsed.models, parsed.ok);
    });
    // FailedToStart is the one ProcessError that's guaranteed NOT to also fire
    // `finished` (Qt docs) — anything else (Crashed, our own kill()-induced
    // exit, ...) is already covered by the `finished` handler above, so acting
    // on it here too would double-store the same outcome.
    connect(proc, &QProcess::errorOccurred, this, [this, proc, brain](QProcess::ProcessError err) {
        if (err != QProcess::FailedToStart)
            return;
        qInfo().noquote() << "[model-catalog] codex not runnable (not on PATH?)"
                              " — falling back to the static model list";
        proc->deleteLater();
        storeLiveModelCatalog(brain, {}, false);
    });
    proc->start();
}

// Reads the Claude Code OAuth access token the same field/technique the CLI's
// own third-party tooling already uses in production (verified against
// CrazyMan28/claude_knows' bin/ck-usage, which calls the sibling
// /api/oauth/usage endpoint the same way for Claude Code's own `/usage`
// command) — but from ONE dir: m_settings.claudeConfigDir(), the SAME
// pro/max-account resolver ClaudeBrain itself is spawned with
// (ControlServer.cpp's makeBrain, opts.configDir = m_settings.claudeConfigDir()).
// An earlier version of this tried CLAUDE_CONFIG_DIR / ~/.claude /
// ~/.claude-secondary in a fixed fallback order — that can silently pick a
// DIFFERENT account's token than the one the daemon actually drives the CLI
// with (e.g. stale-but-valid Pro credentials on disk while the account setting
// is "max"), reintroducing exactly the ambient-CLAUDE_CONFIG_DIR bug
// ClaudeBrain::ClaudeBrain's own configDir default was written to prevent.
QString ControlServer::claudeOauthAccessToken() const
{
    QFile f(m_settings.claudeConfigDir() + QStringLiteral("/.credentials.json"));
    if (!f.open(QIODevice::ReadOnly))
        return QString();
    const QJsonObject root = QJsonDocument::fromJson(f.readAll()).object();
    return root.value(QStringLiteral("claudeAiOauth")).toObject()
               .value(QStringLiteral("accessToken")).toString();
}

// GET the same PUBLIC, documented Anthropic Models API (/v1/models) the codex
// side has no equivalent of — authenticated with the CLI's own subscription
// OAuth token instead of a separate API key. Confirmed live (2026-07-11): the
// endpoint accepts the OAuth bearer + the same `anthropic-beta:
// oauth-2025-04-20` header ck-usage already sends, plus the standard
// `anthropic-version` header every /v1 call requires. Fully async
// (QNetworkAccessManager + finished signal), same fail-open discipline as the
// codex fetch above.
void ControlServer::fetchClaudeModelCatalog()
{
    const QString brain = QStringLiteral("claude");
    // E03.11: on cindro-core the subscription login belongs to the pinned Claude Code
    // only (DECISIONS.md E00.04); Cindro's own code never reads or uses it there.
    const QString token = m_config.isServer() ? QString() : claudeOauthAccessToken();
    if (token.isEmpty()) {
        storeLiveModelCatalog(brain, {}, false);
        return;
    }
    m_liveModelCache[brain].fetchInFlight = true;
    if (!m_modelCatalogNam)
        m_modelCatalogNam = new QNetworkAccessManager(this);

    // limit=1000 is a one-shot "give me everything" fetch, not true pagination
    // (parseClaudeModelCatalog only reads the "data" array, not has_more/
    // last_id) — the live catalog is ~10 entries today, so this has huge
    // headroom; revisit with real pagination if Anthropic's catalog ever
    // approaches four figures.
    QNetworkRequest rq(QUrl(QStringLiteral("https://api.anthropic.com/v1/models?limit=1000")));
    rq.setRawHeader("Authorization", QByteArray("Bearer ") + token.toUtf8());
    rq.setRawHeader("anthropic-beta", "oauth-2025-04-20");
    rq.setRawHeader("anthropic-version", "2023-06-01");
    QNetworkReply *reply = m_modelCatalogNam->get(rq);

    auto *timeout = new QTimer(reply);
    timeout->setSingleShot(true);
    connect(timeout, &QTimer::timeout, reply, &QNetworkReply::abort);
    timeout->start(6000);

    connect(reply, &QNetworkReply::finished, this, [this, reply, brain]() {
        const QNetworkReply::NetworkError netErr = reply->error();
        jarvis::ModelCatalogResult parsed;
        if (netErr == QNetworkReply::NoError)
            parsed = jarvis::parseClaudeModelCatalog(reply->readAll());
        reply->deleteLater();
        if (!parsed.ok) {
            qInfo().noquote() << "[model-catalog] claude live fetch failed (network error"
                               << netErr << ") — falling back to the static model list";
        }
        storeLiveModelCatalog(brain, parsed.models, parsed.ok);
    });
}

Response ControlServer::handleSettingsGet(const Request &req)
{
    QJsonObject s;
    s.insert(QStringLiteral("default_brain"), m_settings.defaultBrain());
    s.insert(QStringLiteral("default_model"), m_settings.defaultModel());
    s.insert(QStringLiteral("claude_account"), m_settings.claudeAccount());

    // Real Claude account list for the account picker (SettingsPage.qml).
    // Include an entry only when the account's config directory exists on disk.
    // Best-effort read the email from <dir>/.claude.json oauthAccount.emailAddress;
    // fall back to ~/.claude.json for the Pro slot (the default location).
    {
        const struct { const char *id; const char *label; } kSlots[] = {
            { "pro", "Claude Pro" },
            { "max", "Claude Max" },
        };
        QJsonArray claudeAccounts;
        for (const auto &slot : kSlots) {
            const QString dir =
                SettingsStore::claudeConfigDirFor(QString::fromLatin1(slot.id));
            if (!QDir(dir).exists())
                continue;
            QString email;
            // Try the account-specific config first, then the default ~/.claude.json.
            const QStringList candidates = {
                dir + QStringLiteral("/.claude.json"),
                QDir::homePath() + QStringLiteral("/.claude.json"),
            };
            for (const QString &path : candidates) {
                QFile f(path);
                if (!f.open(QIODevice::ReadOnly))
                    continue;
                email = QJsonDocument::fromJson(f.readAll())
                            .object()
                            .value(QStringLiteral("oauthAccount"))
                            .toObject()
                            .value(QStringLiteral("emailAddress"))
                            .toString();
                f.close();
                if (!email.isEmpty())
                    break;
            }
            QJsonObject acct;
            acct.insert(QStringLiteral("id"), QString::fromLatin1(slot.id));
            acct.insert(QStringLiteral("label"), QString::fromLatin1(slot.label));
            acct.insert(QStringLiteral("email"), email);
            claudeAccounts.append(acct);
        }
        s.insert(QStringLiteral("claude_accounts"), claudeAccounts);
    }

    s.insert(QStringLiteral("tts_voice"), m_settings.ttsVoice());

    // First-launch SETUP WIZARD state + the chosen assistant name. The desktop
    // shows SetupWizard.qml on load when setup_complete is false.
    s.insert(QStringLiteral("setup_complete"), m_settings.setupComplete());
    s.insert(QStringLiteral("assistant_name"), m_settings.assistantName());
    s.insert(QStringLiteral("user_name"), m_settings.userName());

    // AUTO-UPDATER: the toggle (default ON) + the check cadence, plus the running
    // build identity (stamped at compile time) so the UI can show the version.
    s.insert(QStringLiteral("auto_update"), m_settings.autoUpdate());
    s.insert(QStringLiteral("auto_update_apply"), m_settings.autoUpdateApply());
    s.insert(QStringLiteral("auto_update_interval_hours"),
             m_settings.autoUpdateIntervalHours());
    s.insert(QStringLiteral("version"), Updater::runningVersion());
    s.insert(QStringLiteral("git_sha"), Updater::runningSha());

    // Pluggable STT/TTS providers (default "voxtral"). Ship the availability
    // lists too so the picker can show-but-disable local providers when their
    // binary is absent.
    s.insert(QStringLiteral("stt_provider"), m_settings.sttProvider());
    s.insert(QStringLiteral("tts_provider"), m_settings.ttsProvider());
    s.insert(QStringLiteral("stt_providers"), VoiceProvider::sttProviders());
    s.insert(QStringLiteral("tts_providers"), VoiceProvider::ttsProviders());

    // Video understanding prefs (flat video_* keys; the yt-dlp/ffmpeg/whisper
    // pipeline runs in the Python engine — the daemon only stores preferences).
    // video_backends carries availability so the Settings picker can grey out
    // cloud backends until their API key is set; a LIVE dependency check
    // (ffmpeg present? model downloaded?) is the engine's job — ask Jarvis to
    // run video_setup in chat.
    {
        const QJsonObject video = m_settings.videoSettings();
        for (auto it = video.begin(); it != video.end(); ++it)
            s.insert(it.key(), it.value());
        QJsonArray videoBackends;
        const auto addBackend = [&](const char *id, const char *label, bool available) {
            QJsonObject o;
            o.insert(QStringLiteral("id"), QLatin1String(id));
            o.insert(QStringLiteral("label"), QLatin1String(label));
            o.insert(QStringLiteral("available"), available);
            videoBackends.append(o);
        };
        addBackend("local", "Local whisper (offline)", true);
        addBackend("gemini-api", "Gemini API (cloud)",
                   m_settings.hasApiKey(QStringLiteral("gemini")));
        addBackend("openai-api", "OpenAI Whisper API (cloud)",
                   m_settings.hasApiKey(QStringLiteral("openai")));
        s.insert(QStringLiteral("video_backends"), videoBackends);
    }

    QJsonArray brains;
    brains << QStringLiteral("codex") << QStringLiteral("claude") << QStringLiteral("api");
    s.insert(QStringLiteral("brains"), brains);

    // Which brains are actually usable on this machine (codex/claude need their
    // CLI on PATH; api is always available). The picker shows availability
    // badges and a CLI-less user is steered to the api/Mistral brain.
    s.insert(QStringLiteral("available_brains"), brainAvailability());

    // Per-brain "can drive the computer-use nested desktop headless" capability,
    // so the picker can HONESTLY mark which brains drive (no silent swapping).
    // CLI adapters use the Cindro gateway. The API picker can offer desktop
    // use when an eligible provider key is present.
    QJsonObject canDrive;
    canDrive.insert(QStringLiteral("claude"), true);
    canDrive.insert(QStringLiteral("codex"), true);
    canDrive.insert(QStringLiteral("api"),
                    m_settings.hasApiKey(QStringLiteral("anthropic")) ||
                        m_settings.hasApiKey(QStringLiteral("openai")) ||
                        m_settings.hasApiKey(QStringLiteral("mistral")));
    s.insert(QStringLiteral("can_drive"), canDrive);

    // mergedModelsForBrain (not the static-only modelsForBrain) so the
    // Settings "default model" dropdown offers the same live-fetched models
    // the chat picker's model.list already does — kick a refresh too, in case
    // Settings loads before any model.list call has warmed the cache.
    refreshLiveModelCatalog(QStringLiteral("codex"));
    refreshLiveModelCatalog(QStringLiteral("claude"));
    QJsonObject byBrain;
    byBrain.insert(QStringLiteral("codex"), mergedModelsForBrain(QStringLiteral("codex")));
    byBrain.insert(QStringLiteral("claude"), mergedModelsForBrain(QStringLiteral("claude")));
    byBrain.insert(QStringLiteral("api"), modelsForBrain(QStringLiteral("api")));
    s.insert(QStringLiteral("models_by_brain"), byBrain);

    // Booleans only — raw secret values are NEVER returned.
    s.insert(QStringLiteral("api_keys_set"), m_settings.apiKeysSet());

    // "Let Jarvis use a computer/browser" (default ON): when on, every session
    // gets the computer-use MCP injected against a lazily-spun nested desktop so
    // a plain chat can drive the computer/Chrome on demand.
    s.insert(QStringLiteral("let_jarvis_use_computer"),
             m_settings.letJarvisUseComputer());
    // E44.05 recovery switch (default false = hooks fail closed with no sandbox).
    s.insert(QStringLiteral("hooks_allow_unsandboxed"), m_settings.hooksAllowUnsandboxed());
    s.insert(QStringLiteral("hooks_sandbox"),
             PluginSandbox::bwrapAvailable()
                 ? QStringLiteral("bwrap")
                 : (PluginSandbox::systemdRunAvailable() ? QStringLiteral("systemd-run")
                                                         : QStringLiteral("none")));

    // "Require phone+fingerprint to open Jarvis" (2FA + fingerprint cross-device
    // unlock; default ON — no-brick). When on, the desktop shows a LockGate on
    // launch; handleAuthRequest fail-opens when no approver is reachable.
    s.insert(QStringLiteral("auth_lock_enabled"), m_settings.authLockEnabled());

    // Permission level ("high"|"medium"|"low"): the ask-before-risky policy
    // surfaced to the model via the co-work preamble. Soft policy only — the
    // capability sandbox is unchanged.
    s.insert(QStringLiteral("permission_level"), m_settings.permissionLevel());

    // Agent mode (plan|build|coworker): soft behavioral profile surfaced as a HUD
    // chip and selectable in Settings. wake_notify (silent|ping|always): what a
    // background-job / sleep-wake does to the user's phone.
    s.insert(QStringLiteral("agent_mode"), m_settings.agentMode());
    s.insert(QStringLiteral("wake_notify"), m_settings.wakeNotify());

    // jarvis#76: skill curation cadence, post-turn self-review, goal
    // auto-continuation, and the api-brain context-compression threshold.
    s.insert(QStringLiteral("skill_archive_days"), m_settings.skillArchiveDays());
    s.insert(QStringLiteral("self_improve"), m_settings.selfImprove());
    s.insert(QStringLiteral("auto_continue"), m_settings.autoContinue());
    s.insert(QStringLiteral("api_context_max_tokens"), m_settings.apiContextMaxTokens());

    // Whether a desktop unlock PIN is set (boolean only — never the PIN/hash).
    s.insert(QStringLiteral("has_desktop_pin"), m_recoveryPin->isSet() || m_settings.hasDesktopPin());

    // Theme prefs (persisted in config.toml as theme_json). Fall back to a
    // sane default HUD theme when none has been set yet.
    QJsonObject theme = m_settings.theme();
    if (theme.isEmpty()) {
        theme.insert(QStringLiteral("accent"), QStringLiteral("#19E3FF"));
        theme.insert(QStringLiteral("glow"), true);
        theme.insert(QStringLiteral("compact"), false);
    }
    s.insert(QStringLiteral("theme"), theme);

    QJsonObject ports;
    ports.insert(QStringLiteral("control"), m_config.controlPort);
    ports.insert(QStringLiteral("device"), m_config.devicePort);
    s.insert(QStringLiteral("ports"), ports);
    s.insert(QStringLiteral("default_cwd"), m_config.effectiveCwd());
    return Response::success(req.id, s);
}

Response ControlServer::handleSettingsSet(const Request &req)
{
    const QJsonObject patch = req.params.value(QStringLiteral("patch")).toObject();

    bool prefsTouched = false;
    if (patch.contains(QStringLiteral("default_brain"))) {
        const QString v = patch.value(QStringLiteral("default_brain")).toString();
        m_settings.setDefaultBrain(v);
        m_config.defaultBrain = v;
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("default_model"))) {
        const QString v = patch.value(QStringLiteral("default_model")).toString();
        m_settings.setDefaultModel(v);
        m_config.defaultModel = v;
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("claude_account"))) {
        const QString v = patch.value(QStringLiteral("claude_account")).toString();
        m_settings.setClaudeAccount(v); // normalizes to pro|max
        m_config.claudeAccount = m_settings.claudeAccount();
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("default_cwd")))
        m_config.defaultCwd = patch.value(QStringLiteral("default_cwd")).toString();
    if (patch.contains(QStringLiteral("theme"))) {
        m_settings.setTheme(patch.value(QStringLiteral("theme")).toObject());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("let_jarvis_use_computer"))) {
        m_settings.setLetJarvisUseComputer(
            patch.value(QStringLiteral("let_jarvis_use_computer")).toBool());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("hooks_allow_unsandboxed"))) {
        const bool on = patch.value(QStringLiteral("hooks_allow_unsandboxed")).toBool();
        m_settings.setHooksAllowUnsandboxed(on);
        m_hooks.setAllowUnsandboxed(on);
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("auth_lock_enabled"))) {
        m_settings.setAuthLockEnabled(
            patch.value(QStringLiteral("auth_lock_enabled")).toBool());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("permission_level"))) {
        m_settings.setPermissionLevel(
            patch.value(QStringLiteral("permission_level")).toString());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("agent_mode"))) {
        m_settings.setAgentMode(patch.value(QStringLiteral("agent_mode")).toString());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("wake_notify"))) {
        m_settings.setWakeNotify(patch.value(QStringLiteral("wake_notify")).toString());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("skill_archive_days"))) {
        m_settings.setSkillArchiveDays(
            patch.value(QStringLiteral("skill_archive_days")).toInt());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("self_improve"))) {
        m_settings.setSelfImprove(patch.value(QStringLiteral("self_improve")).toString());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("auto_continue"))) {
        m_settings.setAutoContinue(patch.value(QStringLiteral("auto_continue")).toString());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("api_context_max_tokens"))) {
        m_settings.setApiContextMaxTokens(
            patch.value(QStringLiteral("api_context_max_tokens")).toInt());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("desktop_pin"))) {
        // E10.08/E10.14: the desktop PIN IS the recovery PIN (Argon2id, persisted
        // lockout). Changing it needs the current one; it can never be cleared.
        QString err;
        if (!m_recoveryPin->set(patch.value(QStringLiteral("desktop_pin")).toString(),
                                patch.value(QStringLiteral("desktop_pin_current")).toString(), &err))
            return Response::failure(req.id, QStringLiteral("bad_request"), err);
        m_settings.setDesktopPin(QString()); // drop the legacy SHA-256 hash
        m_audit.record(QStringLiteral("recovery_pin.set"), true, QStringLiteral("high"),
                       QStringLiteral("recovery PIN set from settings by ") + currentActor());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("tts_voice"))) {
        m_settings.setTtsVoice(patch.value(QStringLiteral("tts_voice")).toString());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("stt_provider"))) {
        m_settings.setSttProvider(patch.value(QStringLiteral("stt_provider")).toString());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("tts_provider"))) {
        m_settings.setTtsProvider(patch.value(QStringLiteral("tts_provider")).toString());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("setup_complete"))) {
        m_settings.setSetupComplete(patch.value(QStringLiteral("setup_complete")).toBool());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("assistant_name"))) {
        m_settings.setAssistantName(patch.value(QStringLiteral("assistant_name")).toString());
        prefsTouched = true;
    }
    if (patch.contains(QStringLiteral("user_name"))) {
        const QString un = patch.value(QStringLiteral("user_name")).toString().trimmed();
        m_settings.setUserName(un);
        prefsTouched = true;
        // Mirror the human's name into long-term memory so every brain can address
        // them by name. Fixed id => upsert (no duplicates when the name is re-saved
        // from Settings or a later wizard run).
        if (!un.isEmpty() && m_memory.isOpen()) {
            m_memory.add(QStringLiteral("The user's name is %1.").arg(un),
                         {QStringLiteral("user"), QStringLiteral("profile")},
                         QStringLiteral("user-name"));
        }
    }
    bool autoUpdateChanged = false;
    if (patch.contains(QStringLiteral("auto_update"))) {
        m_settings.setAutoUpdate(patch.value(QStringLiteral("auto_update")).toBool());
        prefsTouched = true;
        autoUpdateChanged = true;
    }
    if (patch.contains(QStringLiteral("auto_update_apply"))) {
        m_settings.setAutoUpdateApply(
            patch.value(QStringLiteral("auto_update_apply")).toBool());
        prefsTouched = true;
        autoUpdateChanged = true;
    }
    if (patch.contains(QStringLiteral("auto_update_interval_hours"))) {
        m_settings.setAutoUpdateIntervalHours(
            patch.value(QStringLiteral("auto_update_interval_hours")).toInt());
        prefsTouched = true;
        autoUpdateChanged = true;
    }
    // Video understanding: one generic pass for every known video_* key —
    // SettingsStore validates and normalizes; unknown video_ keys are ignored.
    for (auto it = patch.begin(); it != patch.end(); ++it) {
        if (!it.key().startsWith(QStringLiteral("video_")))
            continue;
        if (m_settings.setVideoSetting(it.key(), it.value()))
            prefsTouched = true;
    }
    if (prefsTouched)
        m_settings.saveConfig();
    // Re-arm the auto-update timer when its settings changed (toggle / interval).
    if (autoUpdateChanged)
        m_updater.configureAuto(m_settings.autoUpdate(),
                                m_settings.autoUpdateIntervalHours(),
                                m_settings.autoUpdateApply());

    // API keys are WRITE-ONLY: persist to secrets.json (0600), never echoed.
    if (patch.contains(QStringLiteral("api_keys"))) {
        const QJsonObject keys = patch.value(QStringLiteral("api_keys")).toObject();
        for (auto it = keys.begin(); it != keys.end(); ++it)
            m_settings.setApiKey(it.key(), it.value().toString()); // empty clears
        if (m_judgeProfile && keys.contains(judgeCredentialSlot()))
            resetJudgeHealth();
        if (!m_settings.saveSecrets())
            return Response::failure(req.id, QStringLiteral("save_failed"), m_settings.lastError());
        refreshAuthHealth();
    }

    if (patch.contains(QStringLiteral("default_brain")) || patch.contains(QStringLiteral("default_model")))
        broadcastAdminEvent(QStringLiteral("models.changed"), QJsonObject());

    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

// update.check — run the platform self-update script in check-mode and report
// {current, latest, behind, version}. Blocks on a git fetch (bounded timeout).
Response ControlServer::handleUpdateCheck(const Request &req)
{
    const UpdateStatus st = m_updater.checkNow();
    QJsonObject r;
    r.insert(QStringLiteral("current"), st.current);
    r.insert(QStringLiteral("latest"), st.latest);
    r.insert(QStringLiteral("behind"), st.behind);
    r.insert(QStringLiteral("version"), st.version);
    r.insert(QStringLiteral("ok"), st.ok);
    if (!st.reason.isEmpty())
        r.insert(QStringLiteral("reason"), st.reason);
    return Response::success(req.id, r);
}

// update.apply — user-confirmed: run the script in apply-mode (pull+rebuild on
// Linux, installer on Windows) and return its {updated, to, ...}. Audited HIGH.
Response ControlServer::handleUpdateApply(const Request &req)
{
    const QJsonObject r = m_updater.applyNow();
    const bool updated = r.value(QStringLiteral("updated")).toBool();
    m_audit.record(QStringLiteral("update.apply"), updated, QStringLiteral("high"),
                   updated ? QStringLiteral("updated to %1")
                                 .arg(r.value(QStringLiteral("to")).toString())
                           : QStringLiteral("no update applied (%1)")
                                 .arg(r.value(QStringLiteral("reason")).toString()));
    return Response::success(req.id, r);
}

Response ControlServer::handleHooksList(const Request &req)
{
    QJsonObject result = m_hooks.toJson(); // { "hooks": {...} }
    result.insert(QStringLiteral("events"),
                  QJsonArray::fromStringList(HookStore::events()));
    return Response::success(req.id, result);
}

Response ControlServer::handleHooksAdd(const Request &req)
{
    const QString event = req.params.value(QStringLiteral("event")).toString();
    const QString matcher = req.params.value(QStringLiteral("matcher")).toString();
    const QString command = req.params.value(QStringLiteral("command")).toString();
    const int timeout = req.params.value(QStringLiteral("timeout")).toInt(60);
    // E44.05: the hook's sandbox grants — absolute paths it may write (besides
    // its own work dir) and whether it may use the network.
    QStringList allowWrite;
    for (const QJsonValue &v : req.params.value(QStringLiteral("allow_write")).toArray())
        allowWrite << v.toString();
    const bool network = req.params.value(QStringLiteral("network")).toBool(false);
    if (!m_hooks.addHook(event, matcher, command, timeout, allowWrite, network))
        return Response::failure(req.id, QStringLiteral("bad_request"), m_hooks.lastError());
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response ControlServer::handleHooksRemove(const Request &req)
{
    const QString event = req.params.value(QStringLiteral("event")).toString();
    const int index = req.params.value(QStringLiteral("index")).toInt(-1);
    if (!m_hooks.removeHook(event, index))
        return Response::failure(req.id, QStringLiteral("bad_request"), m_hooks.lastError());
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response ControlServer::handleHooksTest(const Request &req)
{
    const QString event = req.params.value(QStringLiteral("event")).toString();
    const QString matchKey = req.params.value(QStringLiteral("match_key")).toString();
    const QJsonObject input = req.params.value(QStringLiteral("input")).toObject();
    const HookOutcome o = m_hooks.run(event, input, matchKey);
    QJsonObject result;
    result.insert(QStringLiteral("ran_any"), o.ranAny);
    result.insert(QStringLiteral("blocked"), o.blocked);
    result.insert(QStringLiteral("block_reason"), o.blockReason);
    result.insert(QStringLiteral("injected_context"), o.injectedContext);
    result.insert(QStringLiteral("notes"), QJsonArray::fromStringList(o.notes));
    return Response::success(req.id, result);
}

// --- Trust policies (jarvis#71) ---------------------------------------------
// The daemon owns trust_policies.json; the computer-use engine's policy gate
// enforces it on every tool call. Mutations reload-then-save so concurrent
// editors (desktop + phone) can't clobber each other's rules.

Response ControlServer::handlePolicyList(const Request &req)
{
    m_trustPolicies.load();
    return Response::success(req.id, m_trustPolicies.toJson());
}

Response ControlServer::handlePolicyAdd(const Request &req)
{
    m_trustPolicies.load();
    const QString id = m_trustPolicies.addRule(
        req.params.value(QStringLiteral("tool")).toString(),
        req.params.value(QStringLiteral("app")).toString(),
        req.params.value(QStringLiteral("action")).toString(),
        req.params.value(QStringLiteral("note")).toString(),
        req.params.value(QStringLiteral("id")).toString());
    if (id.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 m_trustPolicies.lastError());
    QJsonObject result;
    result.insert(QStringLiteral("id"), id);
    return Response::success(req.id, result);
}

Response ControlServer::handlePolicyUpdate(const Request &req)
{
    m_trustPolicies.load();
    const QString id = req.params.value(QStringLiteral("id")).toString();
    QJsonObject fields = req.params;
    fields.remove(QStringLiteral("id"));
    if (!m_trustPolicies.updateRule(id, fields))
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 m_trustPolicies.lastError());
    return Response::success(req.id, {});
}

Response ControlServer::handlePolicyRemove(const Request &req)
{
    m_trustPolicies.load();
    if (!m_trustPolicies.removeRule(req.params.value(QStringLiteral("id")).toString()))
        return Response::failure(req.id, QStringLiteral("not_found"),
                                 QStringLiteral("no such rule"));
    return Response::success(req.id, {});
}

Response ControlServer::handlePolicySetDefault(const Request &req)
{
    m_trustPolicies.load();
    if (!m_trustPolicies.setDefaultAction(
            req.params.value(QStringLiteral("action")).toString()))
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 m_trustPolicies.lastError());
    return Response::success(req.id, {});
}

Response ControlServer::handlePolicyTest(const Request &req)
{
    m_trustPolicies.load();
    const TrustDecision d = m_trustPolicies.evaluate(
        req.params.value(QStringLiteral("tool")).toString(),
        req.params.value(QStringLiteral("app")).toString());
    QJsonObject result;
    result.insert(QStringLiteral("action"), d.action);
    result.insert(QStringLiteral("rule_id"), d.ruleId);
    result.insert(QStringLiteral("note"), d.note);
    return Response::success(req.id, result);
}

namespace {
// The phone subsystem's Jarvis-managed env (~/.config/jarvis/phone.env). Read
// fresh at each use — the setup wizard can (re)write it after daemon start.
// ONE parser for the three consumers (phone.mcp / phone.http / the event
// bridge) so the file format never drifts between them.
struct PhoneEnv {
    QString adminToken;
    QString deviceToken;
    QString agentToken;
    QString port = QStringLiteral("8801");
    // Non-secret Twilio / server config surfaced by phone.config (secrets are
    // reported only as has_* booleans, never echoed).
    QString twilioAccountSid;
    QString twilioAuthToken;
    QString twilioFromNumber;
    QString twilioPublicBaseUrl;
    QString twilioInboundExtension;
    QString twilioScreeningExtension;
    QString publicBaseUrl;
};

PhoneEnv readPhoneEnv()
{
    PhoneEnv env;
    QFile f(Config::configDir() + QStringLiteral("/phone.env"));
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return env;
    const QList<QByteArray> lines = f.readAll().split('\n');
    f.close();
    const auto val = [](const QString &line, const char *key) {
        return line.mid(int(qstrlen(key))).trimmed();
    };
    for (const QByteArray &raw : lines) {
        const QString line = QString::fromUtf8(raw).trimmed();
        if (line.startsWith(QStringLiteral("ADMIN_TOKEN=")))
            env.adminToken = val(line, "ADMIN_TOKEN=");
        else if (line.startsWith(QStringLiteral("DEVICE_TOKEN=")))
            env.deviceToken = val(line, "DEVICE_TOKEN=");
        else if (line.startsWith(QStringLiteral("AGENT_TOKEN=")))
            env.agentToken = val(line, "AGENT_TOKEN=");
        else if (line.startsWith(QStringLiteral("SERVER_PORT=")))
            env.port = val(line, "SERVER_PORT=");
        else if (line.startsWith(QStringLiteral("TWILIO_ACCOUNT_SID=")))
            env.twilioAccountSid = val(line, "TWILIO_ACCOUNT_SID=");
        else if (line.startsWith(QStringLiteral("TWILIO_AUTH_TOKEN=")))
            env.twilioAuthToken = val(line, "TWILIO_AUTH_TOKEN=");
        else if (line.startsWith(QStringLiteral("TWILIO_FROM_NUMBER=")))
            env.twilioFromNumber = val(line, "TWILIO_FROM_NUMBER=");
        else if (line.startsWith(QStringLiteral("TWILIO_PUBLIC_BASE_URL=")))
            env.twilioPublicBaseUrl = val(line, "TWILIO_PUBLIC_BASE_URL=");
        else if (line.startsWith(QStringLiteral("TWILIO_INBOUND_EXTENSION=")))
            env.twilioInboundExtension = val(line, "TWILIO_INBOUND_EXTENSION=");
        else if (line.startsWith(QStringLiteral("TWILIO_SCREENING_EXTENSION=")))
            env.twilioScreeningExtension = val(line, "TWILIO_SCREENING_EXTENSION=");
        else if (line.startsWith(QStringLiteral("PUBLIC_BASE_URL=")))
            env.publicBaseUrl = val(line, "PUBLIC_BASE_URL=");
    }
    return env;
}

// Rewrite ~/.config/jarvis/phone.env, setting each provided key (preserving all
// other lines), 0600. Empty value clears the key. Creates the file if absent.
// Returns false only on a real write failure. Shared by propagateDefaultVoice
// and phone.config so the file format never drifts.
bool writePhoneEnvKeys(const QMap<QString, QString> &kv, QString *err = nullptr)
{
    const QString envPath = Config::configDir() + QStringLiteral("/phone.env");
    QDir().mkpath(QFileInfo(envPath).absolutePath());
    QStringList out;
    QSet<QString> written;
    QFile f(envPath);
    if (f.open(QIODevice::ReadOnly | QIODevice::Text)) {
        const QList<QByteArray> lines = f.readAll().split('\n');
        f.close();
        for (const QByteArray &raw : lines) {
            const QString line = QString::fromUtf8(raw);
            const QString trimmed = line.trimmed();
            bool handled = false;
            for (auto it = kv.constBegin(); it != kv.constEnd(); ++it) {
                if (trimmed.startsWith(it.key() + QLatin1Char('='))) {
                    handled = true;
                    if (!it.value().isEmpty()) {
                        out << it.key() + QLatin1Char('=') + it.value();
                        written.insert(it.key());
                    } // else drop (clear)
                    break;
                }
            }
            if (!handled)
                out << line;
        }
    }
    for (auto it = kv.constBegin(); it != kv.constEnd(); ++it) {
        if (!it.value().isEmpty() && !written.contains(it.key()))
            out << it.key() + QLatin1Char('=') + it.value();
    }
    QString body = out.join(QLatin1Char('\n'));
    while (body.endsWith(QStringLiteral("\n\n")))
        body.chop(1);
    if (!body.endsWith(QLatin1Char('\n')))
        body += QLatin1Char('\n');
    QSaveFile sf(envPath);
    if (!sf.open(QIODevice::WriteOnly | QIODevice::Truncate | QIODevice::Text)) {
        if (err) *err = sf.errorString();
        return false;
    }
    // Lock the file to 0600 BEFORE the secret bytes are written (phone.env holds
    // Twilio creds + admin/device/agent bearer tokens), so it never exists
    // group/world-readable even briefly — the temp file's mode is preserved
    // across commit()'s atomic rename.
    sf.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    sf.write(body.toUtf8());
    if (!sf.commit()) {
        if (err) *err = sf.errorString();
        return false;
    }
    // Belt-and-suspenders: re-assert 0600 on the committed file and WARN (don't
    // silently return ok) if the lock-down fails, matching SettingsStore.
    if (!QFile::setPermissions(envPath, QFileDevice::ReadOwner | QFileDevice::WriteOwner))
        qWarning("jarvisd: could not chmod 0600 phone.env (secrets may be readable)");
    return true;
}

// Best-effort restart of the phone subsystem so it re-reads phone.env. Returns
// true if the restart was LAUNCHED (non-blocking — never wait on the daemon's
// single event loop, which would freeze every client + live chat). On
// non-systemd platforms (Windows) the change applies on the phone server's next
// start (caller surfaces that).
bool restartPhoneService()
{
#if defined(Q_OS_LINUX)
    return QProcess::startDetached(
        QStringLiteral("systemctl"),
        {QStringLiteral("--user"), QStringLiteral("restart"),
         QStringLiteral("jarvis-phone.service")});
#else
    return false;
#endif
}
} // namespace

Response ControlServer::handlePhoneMcp(const Request &req, int timeoutMs)
{
    const QString name = req.params.value(QStringLiteral("name")).toString();
    if (name.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("name (a phone MCP tool) is required"));
    const QJsonObject args = req.params.value(QStringLiteral("arguments")).toObject();

    // Phone Permissions (PhonePolicyStore) HARD deny-gate. This is the single
    // choke point EVERY surface (desktop/web/CLI/Android) AND the brain's
    // computer-use tools_phone.py funnel through, so a 'deny' here is a real
    // cross-surface kill-switch on high-risk phone actions (send SMS, place
    // calls, spend money, touch memory). 'ask' passes here and is finished
    // interactively brain-side in the computer-use policy gate (which owns the
    // ask-bus); we only load per-call so a policy change takes effect at once.
    // (Internal callers like phoneNotifyUser / the answer_calls screening push
    // use ungated tools — notify_user / twilio_screening_* — so they're never
    // blocked by this.)
    m_phonePolicies.load();
    if (m_phonePolicies.decisionForTool(name, args) == QStringLiteral("deny")) {
        m_audit.record(QStringLiteral("phone.mcp.blocked"), false, QStringLiteral("high"),
                       name + QStringLiteral(" denied by phone permissions"), QString());
        return Response::failure(
            req.id, QStringLiteral("blocked_by_phone_policy"),
            QStringLiteral("Blocked by Phone Permissions: '") + name
                + QStringLiteral("' is set to Deny. Change it in Phone → Permissions."));
    }

    // The bearer never leaves the daemon — clients call phone.mcp and we forward.
    const PhoneEnv penv = readPhoneEnv();
    const QString token = penv.agentToken;
    const QString port = penv.port;
    if (token.isEmpty())
        return Response::failure(req.id, QStringLiteral("phone_not_configured"),
                                 QStringLiteral("phone subsystem is not set up (no phone.env)"));

    QJsonObject params;
    params.insert(QStringLiteral("name"), name);
    params.insert(QStringLiteral("arguments"), args);
    QJsonObject rpc;
    rpc.insert(QStringLiteral("jsonrpc"), QStringLiteral("2.0"));
    rpc.insert(QStringLiteral("id"), 1);
    rpc.insert(QStringLiteral("method"), QStringLiteral("tools/call"));
    rpc.insert(QStringLiteral("params"), params);

    QNetworkAccessManager nam;
    QNetworkRequest rq(QUrl(QStringLiteral("http://127.0.0.1:%1/mcp").arg(port)));
    rq.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    rq.setRawHeader("Authorization", QByteArray("Bearer ") + token.toUtf8());
    QNetworkReply *reply = nam.post(rq, QJsonDocument(rpc).toJson(QJsonDocument::Compact));
    QEventLoop loop;
    // The *_and_wait phone tools (call_user_and_wait, twilio_call_and_wait,
    // notify_user_and_wait, wait_for_message_reply, …) BLOCK until the user answers
    // — that can take minutes. A 35s cap timed those out ("phone server: timeout");
    // give the proxy 5 minutes (default) so a real call/wait can complete;
    // internal quick pushes override with a short timeoutMs.
    QTimer::singleShot(timeoutMs, &loop, &QEventLoop::quit);
    connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
    loop.exec();
    if (!reply->isFinished() || reply->error() != QNetworkReply::NoError) {
        const QString e = reply->isFinished() ? reply->errorString()
                                              : QStringLiteral("timeout");
        reply->deleteLater();
        return Response::failure(req.id, QStringLiteral("phone_unreachable"),
                                 QStringLiteral("phone server: ") + e);
    }
    const QByteArray body = reply->readAll();
    reply->deleteLater();
    const QJsonObject obj = QJsonDocument::fromJson(body).object();
    const QJsonObject mcpResult = obj.value(QStringLiteral("result")).toObject();

    // Unwrap the MCP text content and, when it parses as JSON, hand back structured
    // data so QML / Compose / JS can bind to it directly.
    QString text;
    const QJsonArray content = mcpResult.value(QStringLiteral("content")).toArray();
    if (!content.isEmpty())
        text = content.first().toObject().value(QStringLiteral("text")).toString();
    QJsonObject out;
    out.insert(QStringLiteral("tool"), name);
    if (!text.isEmpty()) {
        const QJsonDocument td = QJsonDocument::fromJson(text.toUtf8());
        if (td.isObject())
            out.insert(QStringLiteral("data"), td.object());
        else if (td.isArray())
            out.insert(QStringLiteral("data"), td.array());
        else
            out.insert(QStringLiteral("text"), text);
    }
    if (obj.contains(QStringLiteral("error")))
        out.insert(QStringLiteral("error"), obj.value(QStringLiteral("error")));
    return Response::success(req.id, out);
}

// --- real-time phone events (jarvis#76 item 3) ------------------------------
//
// The phone server's own WebSocket (/ws on :8801) already PUSHES incoming_call
// / call_state / call_message / screening_* to connected extensions — Jarvis's
// surfaces just never listened and polled the REST API instead. The daemon now
// keeps ONE persistent client socket authed as the user extension (100, the
// DEVICE role allows multiple sockets so the real phone app is never evicted)
// and fans the events out: control clients that sent phone.event.subscribe get
// {"event":"phone.event","data":<raw phone frame>}; paired devices get the same
// via the device channel signal, with separate per-connection subscriptions.

void ControlServer::connectPhoneWs()
{
    // Read fresh each (re)connect — phone.env can be (re)written after daemon
    // start by the setup wizard.
    const PhoneEnv penv = readPhoneEnv();
    const QString deviceTok = penv.deviceToken;
    const QString port = penv.port;
    if (deviceTok.isEmpty()) {
        // Phone subsystem not set up (or env not written yet) — retry later so
        // finishing the setup wizard doesn't require a daemon restart.
        schedulePhoneWsReconnect(60000);
        return;
    }

    if (m_phoneWs) {
        m_phoneWs->deleteLater();
        m_phoneWs = nullptr;
    }
    m_phoneWs = new QWebSocket(QString(), QWebSocketProtocol::VersionLatest, this);
    connect(m_phoneWs, &QWebSocket::connected, this, [this, deviceTok]() {
        // First frame MUST be the auth message (AuthEventSchema): the user
        // extension in the device role.
        QJsonObject auth;
        auth.insert(QStringLiteral("type"), QStringLiteral("auth"));
        auth.insert(QStringLiteral("token"), deviceTok);
        auth.insert(QStringLiteral("extension"), QStringLiteral("100"));
        auth.insert(QStringLiteral("clientType"), QStringLiteral("device"));
        auth.insert(QStringLiteral("name"), QStringLiteral("jarvisd event bridge"));
        m_phoneWs->sendTextMessage(QString::fromUtf8(
            QJsonDocument(auth).toJson(QJsonDocument::Compact)));
        qInfo("jarvisd: phone event bridge connected (ext 100)");
    });
    connect(m_phoneWs, &QWebSocket::textMessageReceived,
            this, &ControlServer::onPhoneWsMessage);
    auto *socket = m_phoneWs;
    const auto disconnected = [this, socket]() {
        if (socket != m_phoneWs)
            return;
        const bool wasAuthenticated = m_phoneAuthenticated;
        m_phoneAuthenticated = false;
        ++m_phoneConnectionGeneration;
        if (wasAuthenticated) {
            m_phoneUserExtension.clear();
            m_phoneBotExtensions.clear();
            const QJsonObject state = onboardingState();
            broadcastAdminEvent(QStringLiteral("onboarding.changed"), state);
            emit onboardingChanged(state);
        }
        schedulePhoneWsReconnect(5000);
    };
    connect(socket, &QWebSocket::disconnected, this, disconnected);
    // disconnected() only fires when LEAVING ConnectedState — a refused/failed
    // CONNECT emits errorOccurred instead. Without this, a daemon that boots
    // before the phone server never retries and the event bridge stays dead.
    connect(socket, &QWebSocket::errorOccurred, this, disconnected);
    m_phoneWs->open(QUrl(QStringLiteral("ws://127.0.0.1:%1/ws").arg(port)));
}

void ControlServer::schedulePhoneWsReconnect(int delayMs)
{
    if (m_phoneWsReconnectPending)
        return;
    m_phoneWsReconnectPending = true;
    QTimer::singleShot(delayMs, this, [this]() {
        m_phoneWsReconnectPending = false;
        connectPhoneWs();
    });
}

// phone.config{action:"get"|"set"|"test"} — read/write the Jarvis-managed phone
// server config (~/.config/jarvis/phone.env: Twilio credentials, server tokens,
// port). Control (loopback) channel ONLY — it is deliberately absent from
// isConfigMethod() so it never reaches the phone/device channel, since it writes
// live secrets. Secrets are never echoed back on "get" (only has_* booleans).
Response ControlServer::handlePhoneConfig(const Request &req)
{
    const QString action = req.params.value(QStringLiteral("action")).toString(QStringLiteral("get"));
    const PhoneEnv penv = readPhoneEnv();

    if (action == QStringLiteral("get")) {
        QJsonObject tw;
        tw.insert(QStringLiteral("has_account_sid"), !penv.twilioAccountSid.isEmpty());
        tw.insert(QStringLiteral("has_auth_token"), !penv.twilioAuthToken.isEmpty());
        tw.insert(QStringLiteral("from_number"), penv.twilioFromNumber);
        tw.insert(QStringLiteral("public_base_url"), penv.twilioPublicBaseUrl);
        tw.insert(QStringLiteral("inbound_extension"),
                  penv.twilioInboundExtension.isEmpty() ? QStringLiteral("101")
                                                        : penv.twilioInboundExtension);
        tw.insert(QStringLiteral("screening_extension"), penv.twilioScreeningExtension);
        // Matches the phone server's own twilio.enabled gate (config.ts), which
        // requires all FOUR — incl. the public base URL — so the UI's green
        // "configured" can't disagree with what actually enables calls.
        tw.insert(QStringLiteral("configured"),
                  !penv.twilioAccountSid.isEmpty() && !penv.twilioAuthToken.isEmpty()
                      && !penv.twilioFromNumber.isEmpty()
                      && !penv.twilioPublicBaseUrl.isEmpty());
        QJsonObject r;
        r.insert(QStringLiteral("configured"),
                 !penv.adminToken.isEmpty() || !penv.agentToken.isEmpty());
        r.insert(QStringLiteral("server_port"), penv.port);
        r.insert(QStringLiteral("server_url"),
                 penv.publicBaseUrl.isEmpty()
                     ? (QStringLiteral("http://127.0.0.1:") + penv.port)
                     : penv.publicBaseUrl);
        r.insert(QStringLiteral("has_admin_token"), !penv.adminToken.isEmpty());
        r.insert(QStringLiteral("has_device_token"), !penv.deviceToken.isEmpty());
        r.insert(QStringLiteral("has_agent_token"), !penv.agentToken.isEmpty());
        r.insert(QStringLiteral("twilio"), tw);
        return Response::success(req.id, r);
    }

    if (action == QStringLiteral("set")) {
        const QJsonObject patch = req.params.value(QStringLiteral("patch")).toObject();
        // Friendly patch key -> phone.env key. Only keys present in the patch are
        // touched; an empty value clears that key. A get->set round-trip that keeps
        // a masked secret unchanged simply omits it, so secrets aren't wiped.
        static const QVector<QPair<QString, QString>> keymap = {
            {QStringLiteral("server_port"), QStringLiteral("SERVER_PORT")},
            {QStringLiteral("admin_token"), QStringLiteral("ADMIN_TOKEN")},
            {QStringLiteral("device_token"), QStringLiteral("DEVICE_TOKEN")},
            {QStringLiteral("agent_token"), QStringLiteral("AGENT_TOKEN")},
            {QStringLiteral("twilio_account_sid"), QStringLiteral("TWILIO_ACCOUNT_SID")},
            {QStringLiteral("twilio_auth_token"), QStringLiteral("TWILIO_AUTH_TOKEN")},
            {QStringLiteral("twilio_from_number"), QStringLiteral("TWILIO_FROM_NUMBER")},
            {QStringLiteral("twilio_public_base_url"), QStringLiteral("TWILIO_PUBLIC_BASE_URL")},
            {QStringLiteral("twilio_inbound_extension"), QStringLiteral("TWILIO_INBOUND_EXTENSION")},
            {QStringLiteral("twilio_screening_extension"), QStringLiteral("TWILIO_SCREENING_EXTENSION")},
            {QStringLiteral("public_base_url"), QStringLiteral("PUBLIC_BASE_URL")},
        };
        QMap<QString, QString> kv;
        for (const auto &m : keymap) {
            if (!patch.contains(m.first))
                continue;
            const QJsonValue v = patch.value(m.first);
            // Only a string value may reach the writer. toString() coerces a
            // null/number/bool to "" which writePhoneEnvKeys treats as "clear the
            // key" — so a mistyped non-string could silently wipe a saved secret.
            if (!v.isString())
                return Response::failure(req.id, QStringLiteral("bad_request"),
                                         QStringLiteral("value for ") + m.first
                                             + QStringLiteral(" must be a string"));
            kv.insert(m.second, v.toString().trimmed());
        }
        if (kv.isEmpty())
            return Response::failure(req.id, QStringLiteral("bad_request"),
                                     QStringLiteral("patch has no recognized phone config keys"));
        QString err;
        if (!writePhoneEnvKeys(kv, &err))
            return Response::failure(req.id, QStringLiteral("write_error"),
                                     QStringLiteral("cannot write phone.env: ") + err);
        m_audit.record(QStringLiteral("phone.config"), true, QStringLiteral("high"),
                       QStringLiteral("updated %1 phone config key(s)").arg(kv.size()),
                       QString());
        const bool restarted = restartPhoneService();
        QJsonObject r;
        r.insert(QStringLiteral("ok"), true);
        r.insert(QStringLiteral("restarted"), restarted);
        r.insert(QStringLiteral("note"),
                 restarted ? QStringLiteral("phone.env updated; phone server restart requested")
                           : QStringLiteral("phone.env updated; restart the phone server to apply"));
        return Response::success(req.id, r);
    }

    if (action == QStringLiteral("test")) {
        if (penv.adminToken.isEmpty() && penv.deviceToken.isEmpty()
            && penv.agentToken.isEmpty())
            return Response::failure(req.id, QStringLiteral("phone_not_configured"),
                                     QStringLiteral("no phone.env tokens set yet"));
        // Real connectivity check: read the voice catalog (a lightweight GET any
        // valid token can reach). Reuse handlePhoneHttp so the bearer stays here.
        Request probe;
        probe.id = req.id;
        probe.method = QStringLiteral("phone.http");
        QJsonObject pp;
        pp.insert(QStringLiteral("method"), QStringLiteral("GET"));
        pp.insert(QStringLiteral("path"), QStringLiteral("/api/voices"));
        probe.params = pp;
        const Response hr = handlePhoneHttp(probe);
        // handlePhoneHttp reports ok even for a non-2xx HTTP status (it returns
        // the body + status), so a 401/403 from a wrong/stale bearer would read
        // as "reachable". Gate on the real HTTP status: only 2xx/3xx is healthy;
        // surface auth_failed distinctly so the UI can say "token rejected".
        const int status = hr.result.value(QStringLiteral("status")).toInt();
        {
            QJsonObject r;
            r.insert(QStringLiteral("reachable"), hr.ok && status >= 200 && status < 400);
            r.insert(QStringLiteral("http_status"), status);
            r.insert(QStringLiteral("auth_failed"), status == 401 || status == 403);
            r.insert(QStringLiteral("twilio_configured"),
                     !penv.twilioAccountSid.isEmpty() && !penv.twilioAuthToken.isEmpty()
                         && !penv.twilioFromNumber.isEmpty()
                         && !penv.twilioPublicBaseUrl.isEmpty());
            return Response::success(req.id, r);
        }
    }

    return Response::failure(req.id, QStringLiteral("bad_request"),
                             QStringLiteral("action must be get|set|test"));
}

// --- Phone Permissions (PhonePolicyStore) -----------------------------------

Response ControlServer::handlePhonePolicyList(const Request &req)
{
    m_phonePolicies.load();
    return Response::success(req.id, m_phonePolicies.toJson());
}

Response ControlServer::handlePhonePolicySet(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    const QString value = req.params.value(QStringLiteral("value")).toString();
    m_phonePolicies.load();
    if (!m_phonePolicies.setValue(id, value))
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 m_phonePolicies.lastError());
    m_audit.record(QStringLiteral("phone.policy.set"), true, QStringLiteral("high"),
                   QStringLiteral("set %1=%2").arg(id, value), QString());
    if (id == QStringLiteral("answer_calls"))
        applyAnswerCallsScreening(value);
    return Response::success(req.id, m_phonePolicies.toJson());
}

// answer_calls is HARD-enforced by driving the phone server's OWN screening
// config (the daemon can't edit the vendored server, but it CAN flip its runtime
// settings via the proxy): 'screen_unknown' => screening ON (unknown callers
// screened, allow-listed answered directly); 'allowed_only' => screening OFF
// (unknown callers rejected; only the allowlist connects). Best-effort through
// phone.mcp (twilio_screening_* is ungated, never denied).
void ControlServer::applyAnswerCallsScreening(const QString &value)
{
    const QString tool = (value == QStringLiteral("screen_unknown"))
        ? QStringLiteral("twilio_screening_enable")
        : QStringLiteral("twilio_screening_disable");
    Request p;
    p.id = 0;
    p.method = QStringLiteral("phone.mcp");
    QJsonObject pp;
    pp.insert(QStringLiteral("name"), tool);
    pp.insert(QStringLiteral("arguments"), QJsonObject());
    p.params = pp;
    // 20s cap (not the 5-min *_and_wait default). handlePhoneMcp returns ok=true
    // even for an MCP-LEVEL error (it tucks it into result["error"]), so a
    // screening push that reaches the server but fails there is only caught by
    // checking that key too — otherwise the daemon would think the
    // 'config'-enforced answer_calls change stuck when it silently didn't.
    const Response hr = handlePhoneMcp(p, 20000);
    if (!hr.ok || hr.result.contains(QStringLiteral("error")))
        qWarning("jarvisd: phone.policy answer_calls could not update screening (%s)",
                 qUtf8Printable(tool));
}

Response ControlServer::handlePhonePolicyReset(const Request &req)
{
    m_phonePolicies.load();
    if (!m_phonePolicies.reset())
        return Response::failure(req.id, QStringLiteral("write_error"),
                                 m_phonePolicies.lastError());
    m_audit.record(QStringLiteral("phone.policy.reset"), true, QStringLiteral("high"),
                   QStringLiteral("reset phone permissions to defaults"), QString());
    // Reset flips answer_calls back to its default — reapply the screening config
    // (like set does) so the phone server can't stay in the pre-reset screening
    // state while the UI shows the reset default.
    applyAnswerCallsScreening(m_phonePolicies.value(QStringLiteral("answer_calls")));
    return Response::success(req.id, m_phonePolicies.toJson());
}

Response ControlServer::handlePhonePolicyTest(const Request &req)
{
    m_phonePolicies.load();
    const QString tool = req.params.value(QStringLiteral("tool")).toString();
    QJsonObject r;
    r.insert(QStringLiteral("tool"), tool);
    QJsonArray caps;
    for (const QString &c : PhonePolicyStore::capabilitiesForTool(tool))
        caps.append(c);
    r.insert(QStringLiteral("capabilities"), caps);
    r.insert(QStringLiteral("decision"), m_phonePolicies.decisionForTool(tool));
    return Response::success(req.id, r);
}

// --- Twilio Verified Caller ID automation -----------------------------------

namespace {
// One Twilio REST helper for the verify handlers. HTTP Basic-auths with the
// account SID + auth token (from phone.env) and returns the parsed JSON body.
// `form` empty => GET; non-empty + method POST => form-encoded body. Sets
// *httpStatus to the real HTTP code and *err to Twilio's {message} on failure.
// 30s cap so a hung endpoint can't pin the daemon's single event loop open.
QJsonObject twilioApiRequest(const QString &sid, const QString &authToken,
                             const QString &method, const QString &path,
                             const QList<QPair<QString, QString>> &form,
                             int *httpStatus, QString *err)
{
    // Build the x-www-form-urlencoded string percent-encoding EVERY byte of each
    // key/value (QUrl::toPercentEncoding). QUrlQuery/FullyEncoded leaves '+'
    // literal, and a form/query decoder reads '+' as a space — so an E.164
    // number like "+15551234567" would arrive as " 15551234567" and Twilio would
    // reject it. toPercentEncoding emits "%2B" for the leading '+'.
    QByteArray encoded;
    for (const auto &kv : form) {
        if (!encoded.isEmpty())
            encoded += '&';
        encoded += QUrl::toPercentEncoding(kv.first);
        encoded += '=';
        encoded += QUrl::toPercentEncoding(kv.second);
    }
    QNetworkAccessManager nam;
    const QByteArray base = (QStringLiteral("https://api.twilio.com") + path).toUtf8();
    // fromEncoded so the already-percent-encoded query is stored verbatim (no
    // re-decoding of the %2B we just wrote).
    const QUrl url = (method == QStringLiteral("POST") || encoded.isEmpty())
        ? QUrl::fromEncoded(base)
        : QUrl::fromEncoded(base + "?" + encoded);
    QNetworkRequest rq(url);
    const QByteArray basic =
        QByteArray(sid.toUtf8() + ":" + authToken.toUtf8()).toBase64();
    rq.setRawHeader("Authorization", QByteArray("Basic ") + basic);
    QNetworkReply *reply = nullptr;
    if (method == QStringLiteral("POST")) {
        rq.setHeader(QNetworkRequest::ContentTypeHeader,
                     QStringLiteral("application/x-www-form-urlencoded"));
        reply = nam.post(rq, encoded);
    } else {
        reply = nam.get(rq);
    }
    QEventLoop loop;
    QTimer::singleShot(30000, &loop, &QEventLoop::quit);
    QObject::connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
    loop.exec();
    QJsonObject out;
    if (!reply->isFinished()) {
        if (err) *err = QStringLiteral("timeout");
        if (httpStatus) *httpStatus = 0;
        reply->deleteLater();
        return out;
    }
    if (httpStatus)
        *httpStatus =
            reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
    const QByteArray body = reply->readAll();
    const QNetworkReply::NetworkError netErr = reply->error();
    reply->deleteLater();
    const QJsonDocument doc = QJsonDocument::fromJson(body);
    if (doc.isObject())
        out = doc.object();
    if (netErr != QNetworkReply::NoError && err)
        *err = out.value(QStringLiteral("message"))
                   .toString(QStringLiteral("Twilio HTTP error"));
    return out;
}
} // namespace

Response ControlServer::handleTwilioVerifyStart(const Request &req)
{
    const QString number = req.params.value(QStringLiteral("phone_number")).toString().trimmed();
    const QString friendly = req.params.value(QStringLiteral("friendly_name")).toString().trimmed();
    if (number.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("phone_number is required"));
    const PhoneEnv penv = readPhoneEnv();
    if (penv.twilioAccountSid.isEmpty() || penv.twilioAuthToken.isEmpty())
        return Response::failure(req.id, QStringLiteral("twilio_not_configured"),
                                 QStringLiteral("Twilio Account SID + Auth Token must be set "
                                                "(Phone → Settings) before verifying a number."));
    QList<QPair<QString, QString>> form;
    form.append({QStringLiteral("PhoneNumber"), number});
    form.append({QStringLiteral("FriendlyName"), friendly.isEmpty() ? number : friendly});
    int status = 0;
    QString err;
    const QJsonObject tw = twilioApiRequest(
        penv.twilioAccountSid, penv.twilioAuthToken, QStringLiteral("POST"),
        QStringLiteral("/2010-04-01/Accounts/") + penv.twilioAccountSid
            + QStringLiteral("/OutgoingCallerIds.json"),
        form, &status, &err);
    if (status < 200 || status >= 300) {
        m_audit.record(QStringLiteral("phone.twilio_verify_start"), false, QStringLiteral("high"),
                       QStringLiteral("verify %1 failed: %2").arg(number, err), QString());
        return Response::failure(req.id, QStringLiteral("twilio_error"),
                                 err.isEmpty() ? QStringLiteral("Twilio rejected the request") : err);
    }
    // Twilio is now calling `number`; the person answering reads back this code.
    const QString code = tw.value(QStringLiteral("validation_code")).toString();
    const QString callSid = tw.value(QStringLiteral("call_sid")).toString();
    // Also add it to the app allowlist so Cindro will call/text it once verified.
    // Capture the result: if the phone server is down or rejects it, report
    // allowlisted:false (and say so in the note) rather than claiming it was
    // allow-listed when it wasn't — otherwise later calls/SMS to that number
    // would still fail the phone server's allowlist check with no explanation.
    bool allowlisted = false;
    {
        Request p;
        p.id = 0;
        p.method = QStringLiteral("phone.mcp");
        QJsonObject args;
        args.insert(QStringLiteral("phone_number"), number);
        if (!friendly.isEmpty())
            args.insert(QStringLiteral("label"), friendly);
        QJsonObject pp;
        pp.insert(QStringLiteral("name"), QStringLiteral("twilio_allowlist_add"));
        pp.insert(QStringLiteral("arguments"), args);
        p.params = pp;
        const Response ar = handlePhoneMcp(p, 20000); // best-effort; verify is primary
        allowlisted = ar.ok && !ar.result.contains(QStringLiteral("error"));
    }
    m_audit.record(QStringLiteral("phone.twilio_verify_start"), true, QStringLiteral("high"),
                   QStringLiteral("started verified-caller-id for ") + number, QString());
    QString note = QStringLiteral("Twilio is calling ") + number
                 + QStringLiteral("; enter this code when prompted: ") + code;
    if (!allowlisted)
        note += QStringLiteral(" (couldn't add it to the allowlist — is the phone server running?)");
    QJsonObject r;
    r.insert(QStringLiteral("ok"), true);
    r.insert(QStringLiteral("phone_number"), number);
    r.insert(QStringLiteral("validation_code"), code);
    r.insert(QStringLiteral("call_sid"), callSid);
    r.insert(QStringLiteral("allowlisted"), allowlisted);
    r.insert(QStringLiteral("note"), note);
    return Response::success(req.id, r);
}

Response ControlServer::handleTwilioCallerIdsList(const Request &req)
{
    const PhoneEnv penv = readPhoneEnv();
    if (penv.twilioAccountSid.isEmpty() || penv.twilioAuthToken.isEmpty())
        return Response::failure(req.id, QStringLiteral("twilio_not_configured"),
                                 QStringLiteral("Twilio Account SID + Auth Token must be set "
                                                "(Phone → Settings)."));
    const QString filter = req.params.value(QStringLiteral("phone_number")).toString().trimmed();
    QList<QPair<QString, QString>> q;
    if (!filter.isEmpty())
        q.append({QStringLiteral("PhoneNumber"), filter});
    int status = 0;
    QString err;
    const QJsonObject tw = twilioApiRequest(
        penv.twilioAccountSid, penv.twilioAuthToken, QStringLiteral("GET"),
        QStringLiteral("/2010-04-01/Accounts/") + penv.twilioAccountSid
            + QStringLiteral("/OutgoingCallerIds.json"),
        q, &status, &err);
    if (status < 200 || status >= 300)
        return Response::failure(req.id, QStringLiteral("twilio_error"),
                                 err.isEmpty() ? QStringLiteral("Twilio request failed") : err);
    QJsonArray ids;
    for (const QJsonValue &v : tw.value(QStringLiteral("outgoing_caller_ids")).toArray()) {
        const QJsonObject o = v.toObject();
        QJsonObject e;
        e.insert(QStringLiteral("phone_number"), o.value(QStringLiteral("phone_number")).toString());
        e.insert(QStringLiteral("friendly_name"), o.value(QStringLiteral("friendly_name")).toString());
        e.insert(QStringLiteral("sid"), o.value(QStringLiteral("sid")).toString());
        ids.append(e);
    }
    QJsonObject r;
    r.insert(QStringLiteral("caller_ids"), ids);
    if (!filter.isEmpty())
        r.insert(QStringLiteral("verified"), !ids.isEmpty());
    return Response::success(req.id, r);
}

Response ControlServer::handleTwilioVerifyStatus(const Request &req)
{
    // A number is "verified" once it appears in the OutgoingCallerIds list.
    const QString number = req.params.value(QStringLiteral("phone_number")).toString().trimmed();
    if (number.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("phone_number is required"));
    Request q;
    q.id = req.id;
    q.method = QStringLiteral("phone.twilio_caller_ids_list");
    QJsonObject pp;
    pp.insert(QStringLiteral("phone_number"), number);
    q.params = pp;
    const Response lr = handleTwilioCallerIdsList(q);
    if (!lr.ok)
        return lr;
    QJsonObject r;
    r.insert(QStringLiteral("phone_number"), number);
    r.insert(QStringLiteral("verified"),
             !lr.result.value(QStringLiteral("caller_ids")).toArray().isEmpty());
    r.insert(QStringLiteral("caller_ids"), lr.result.value(QStringLiteral("caller_ids")));
    return Response::success(req.id, r);
}

void ControlServer::onPhoneWsMessage(const QString &raw)
{
    const QJsonDocument doc = QJsonDocument::fromJson(raw.toUtf8());
    if (!doc.isObject())
        return;
    const QJsonObject o = doc.object();
    const QString type = o.value(QStringLiteral("type")).toString();
    if (!m_phoneAuthenticated && type == QStringLiteral("error") && sender() == m_phoneWs) {
        m_phoneWs->close();
        return;
    }
    if (type == QStringLiteral("hello") && sender() == m_phoneWs
        && o.value(QStringLiteral("extension")).toString() == QStringLiteral("100")
        && o.value(QStringLiteral("role")).toString() == QStringLiteral("device")) {
        m_phoneAuthenticated = true;
        schedulePhoneIdentitySync();
        return;
    }
    // Forward only the call/message/screening lifecycle — presence chatter and
    // our own hello/auth acks stay internal.
    static const QSet<QString> kForward = {
        QStringLiteral("incoming_call"),   QStringLiteral("call_state"),
        QStringLiteral("call_message"),    QStringLiteral("call_accept"),
        QStringLiteral("call_reject"),     QStringLiteral("call_end"),
        QStringLiteral("call_timeout"),    QStringLiteral("call_failed"),
        QStringLiteral("missed_call"),     QStringLiteral("dial_result"),
        QStringLiteral("screening_started"), QStringLiteral("screening_update"),
        QStringLiteral("screening_ended"),
    };
    if (!kForward.contains(type))
        return;
    broadcastPhoneEvent(o);
    emit phoneEvent(o);
}

void ControlServer::broadcastPhoneEvent(const QJsonObject &data)
{
    if (m_phoneEventClients.isEmpty())
        return;
    QJsonObject frame;
    frame.insert(QStringLiteral("v"), 1);
    frame.insert(QStringLiteral("event"), QStringLiteral("phone.event"));
    frame.insert(QStringLiteral("data"), data);
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
    for (QWebSocket *client : std::as_const(m_phoneEventClients))
        client->sendTextMessage(payload);
}

Response ControlServer::handlePhoneEventSubscribe(QWebSocket *client, const Request &req)
{
    // Opt-in like widget.subscribe so clients that never asked (background
    // scripts, one-shot tools) aren't flooded with call frames.
    const bool on = req.params.value(QStringLiteral("on")).toBool(true);
    if (on)
        m_phoneEventClients.insert(client);
    else
        m_phoneEventClients.remove(client);
    return phoneEventSubscriptionResponse(req, on);
}

Response ControlServer::phoneEventSubscriptionResponse(const Request &req, bool on) const
{
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("subscribed"), on);
    result.insert(QStringLiteral("bridge_connected"),
                  m_phoneWs && m_phoneWs->state() == QAbstractSocket::ConnectedState);
    return Response::success(req.id, result);
}

Response ControlServer::handlePhoneHttp(const Request &req, int timeoutMs)
{
    const QString method = req.params.value(QStringLiteral("method")).toString(QStringLiteral("GET")).toUpper();
    const QString path = req.params.value(QStringLiteral("path")).toString();
    if (path.isEmpty() || !path.startsWith(QLatin1Char('/')))
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("path (e.g. /api/...) is required"));
    const QJsonObject body = req.params.value(QStringLiteral("body")).toObject();

    // Prefer admin > device > agent so the FULL REST surface is reachable —
    // the config setters (PUT /voice, /model; POST /screening, /sms-agent)
    // require device auth, and enroll requires admin; reads accept any.
    const PhoneEnv penv = readPhoneEnv();
    const QString port = penv.port;
    const QString token = !penv.adminToken.isEmpty()
        ? penv.adminToken
        : (!penv.deviceToken.isEmpty() ? penv.deviceToken : penv.agentToken);
    if (token.isEmpty())
        return Response::failure(req.id, QStringLiteral("phone_not_configured"),
                                 QStringLiteral("phone subsystem is not set up (no phone.env)"));

    QNetworkAccessManager nam;
    QNetworkRequest rq(QUrl(QStringLiteral("http://127.0.0.1:%1%2").arg(port, path)));
    rq.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    rq.setRawHeader("Authorization", QByteArray("Bearer ") + token.toUtf8());
    const QByteArray data = QJsonDocument(body).toJson(QJsonDocument::Compact);
    QNetworkReply *reply = nullptr;
    if (method == QStringLiteral("GET"))
        reply = nam.get(rq);
    else if (method == QStringLiteral("DELETE"))
        reply = nam.deleteResource(rq);
    else if (method == QStringLiteral("PUT"))
        reply = nam.put(rq, data);
    else if (method == QStringLiteral("POST"))
        reply = nam.post(rq, data);
    else
        reply = nam.sendCustomRequest(rq, method.toUtf8(), data);

    QEventLoop loop;
    QTimer::singleShot(timeoutMs, &loop, &QEventLoop::quit);
    connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
    loop.exec();
    if (!reply->isFinished()) {
        reply->abort();
        reply->deleteLater();
        return Response::failure(req.id, QStringLiteral("phone_unreachable"),
                                 QStringLiteral("phone server: timeout"));
    }
    const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
    const QByteArray respBody = reply->readAll();
    const QNetworkReply::NetworkError nerr = reply->error();
    reply->deleteLater();
    // A non-2xx HTTP status still returns the body (with status) so the UI can show it.
    if (status == 0 && nerr != QNetworkReply::NoError)
        return Response::failure(req.id, QStringLiteral("phone_unreachable"),
                                 QStringLiteral("phone server unreachable"));
    QJsonObject out;
    out.insert(QStringLiteral("status"), status);
    const QJsonDocument d = QJsonDocument::fromJson(respBody);
    if (d.isObject())
        out.insert(QStringLiteral("data"), d.object());
    else if (d.isArray())
        out.insert(QStringLiteral("data"), d.array());
    else if (!respBody.isEmpty())
        out.insert(QStringLiteral("text"), QString::fromUtf8(respBody));
    return Response::success(req.id, out);
}

Response ControlServer::handleModelList(const Request &req)
{
    const QString brain = req.params.value(QStringLiteral("brain")).toString(m_config.defaultBrain);
    // `force`: drop the TTL guard so refreshLiveModelCatalog() treats the cache
    // as stale and kicks a fetch now (e.g. the user just upgraded their CLI and
    // doesn't want to wait out the TTL). Never blocks this response either way
    // — it just changes whether THIS call's refresh fires now or later.
    if (req.params.value(QStringLiteral("force")).toBool(false))
        m_liveModelCache[brain].fetchedAtMs = 0;
    refreshLiveModelCatalog(brain);
    QJsonArray models = mergedModelsForBrain(brain);

    // codex: merge the configured default model from ~/.codex/config.toml.
    if (brain == QStringLiteral("codex")) {
        const QString v = codexConfiguredModel();
        if (!v.isEmpty() && !models.contains(v))
            models.prepend(v);
    }

    // ollama (api brain): best-effort live tag list.
    if (brain == QStringLiteral("api")) {
        QNetworkAccessManager nam;
        QNetworkRequest rq(QUrl(QStringLiteral("http://127.0.0.1:11434/api/tags")));
        QNetworkReply *reply = nam.get(rq);
        QEventLoop loop;
        QTimer::singleShot(800, &loop, &QEventLoop::quit);
        connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
        loop.exec();
        if (reply->isFinished() && reply->error() == QNetworkReply::NoError) {
            const QJsonObject o = QJsonDocument::fromJson(reply->readAll()).object();
            for (const QJsonValue &m : o.value(QStringLiteral("models")).toArray()) {
                const QString name = m.toObject().value(QStringLiteral("name")).toString();
                if (!name.isEmpty() && !models.contains(name))
                    models.append(name);
            }
        }
        reply->deleteLater();
    }

    QJsonObject result;
    result.insert(QStringLiteral("brain"), brain);
    result.insert(QStringLiteral("models"), models);
    return Response::success(req.id, result);
}

void ControlServer::loadSessionProfile(const SessionRow &row)
{
    if (m_sessionProfile.contains(row.id))
        return;
    // E14: a session's model profile survives a daemon restart.
    const QJsonValue stored = m_memSettings.value(QStringLiteral("session_profiles")).toObject().value(row.id);
    const auto profile = stored.isObject() ? ModelProfile::fromJson(stored.toObject()) : m_modelProfiles.get(stored.toString());
    if (profile && row.brain == profile->brainName()) {
        m_sessionProfile.insert(row.id, *profile);
        return;
    }
    if (isExecutiveSetup(row)) {
        const auto selection = onboardingState().value(QStringLiteral("selection")).toObject();
        ModelProfile profile;
        profile.roleKey = QStringLiteral("executive");
        profile.provider = selection.value(QStringLiteral("provider")).toString();
        profile.model = row.model;
        profile.effort = selection.value(QStringLiteral("effort")).toString();
        if (!profile.provider.isEmpty())
            m_sessionProfile.insert(row.id, profile);
    }
}

bool ControlServer::brainCanUseDesktop(const SessionRow &row)
{
    loadSessionProfile(row);
    const ModelProfile profile = m_sessionProfile.value(row.id);
    if (profile.chatOnly)
        return false;
    if (row.brain == QStringLiteral("codex") || row.brain == QStringLiteral("claude"))
        return true;
    if (row.brain != QStringLiteral("api"))
        return false;
    ApiBrain::Options opts;
    opts.model = row.model;
    if (profile.provider.startsWith(QStringLiteral("api:")))
        opts.provider = profile.provider.mid(4);
    const QString provider = ApiBrain::resolveProvider(opts);
    return provider == QStringLiteral("ollama") ||
           (provider != QStringLiteral("gemini") && m_settings.hasApiKey(provider));
}

Brain *ControlServer::makeBrain(const SessionRow &row, const QString &cwdOverride)
{
    loadSessionProfile(row);
    // V1 TAKE-OVER FALLBACK (Windows without the v2 opt-in): the platform can
    // never provision a nested desktop, so the auto-computer path degrades with
    // EMPTY overrides — which used to leave every plain chat with ZERO
    // computer-use tools (claude's always-on --strict-mcp-config then loads no
    // MCP servers at all). When "Let Jarvis use a computer" is on AND the user
    // hasn't disabled the built-in computer-use server, non-coworker sessions
    // fall back to the GLOBAL :8794 registry engine — the designed v1
    // real-screen contract. Computed once; used by all three brain arms below.
    const bool v1TakeoverFallback = [this]() {
        if (AgentDesktop::nestedDesktopSupported() || !m_settings.letJarvisUseComputer())
            return false;
        if (!m_mcp)
            return false;
        const QVector<McpServerRow> servers = m_mcp->list();
        for (const McpServerRow &s : servers)
            if (s.id == McpRegistry::builtinId())
                return s.enabled; // user disabled it => no injection at all
        return false;
    }();

    // Provider sandboxing and Cindro tool policy both remain active in Plan Mode.
    const bool planMode = !m_planApprovedSessions.contains(row.id) &&
                          (m_settings.agentMode() == QStringLiteral("plan") ||
                           m_selfPlanModeSessions.contains(row.id));

    // E44.04: the GLOBAL :8794 engine drives the user's REAL screen. It used to
    // be injected for EVERY coworker session without a nested desk (incl. the
    // transient sandbox_busy case), every Windows-v1 chat and every
    // auto-global-engine chat — real-screen use with no approval at all. Now it
    // is injected ONLY while the session holds an ACTIVE, user-approved
    // take-over (take_over.request -> approval card -> setTakeOverActive).
    // Until then the brain is built without it; createSession()/sendToSession()
    // request the take-over approval, and setTakeOverActive() marks the brain
    // for a rebind so the next idle turn picks the engine up.
    const bool hasNestedDesk = m_agentDesktops.has(row.id);
    const bool wantsGlobalEngine =
        !m_config.isServer() && !isExecutiveSetup(row) && !hasNestedDesk && !m_explicitServerDesktops.contains(row.id) &&
        (row.profile == QStringLiteral("coworker") || v1TakeoverFallback ||
         m_autoGlobalEngineSessions.contains(row.id));
    const bool globalEngineOk = wantsGlobalEngine && realScreenApproved(row.id);
    if (wantsGlobalEngine && !globalEngineOk)
        m_realScreenWanted.insert(row.id);
    else
        m_realScreenWanted.remove(row.id);
    if (globalEngineOk || (!m_config.isServer() && !isExecutiveSetup(row) && hasNestedDesk && realScreenApproved(row.id)))
        m_realScreenInjected.insert(row.id);
    else
        m_realScreenInjected.remove(row.id);

    WorkspaceProcess workspace;
    QString scopedCwd = cwdOverride;
    if (serverWorkerNeedsWorkspace(row)) {
        const auto requested = m_memSettings.value(QStringLiteral("worker_workspaces")).toObject()
                                   .value(row.id).toObject();
        QString error;
        const auto current = workerWorkspace(row, requested.value(QStringLiteral("directory")).toString(),
                                             requested.value(QStringLiteral("task_id")).toString(), &error);
        if (!current) {
            qWarning("jarvisd: worker workspace refused: %s", qPrintable(error));
            return nullptr;
        }
        workspace = *current;
        workspace.write = workspace.write && !planMode;
        m_workerMounts.insert(row.id, workspace);
        scopedCwd = workspace.directory;
        m_sessionCwd.insert(row.id, scopedCwd);
    }

    const auto profile = m_sessionProfile.constFind(row.id);
    const bool hasModelProfile = profile != m_sessionProfile.constEnd();
    const bool useGateway = (!hasModelProfile || !profile->chatOnly) && m_gatewayPort > 0;
    const QString mcpUrl = useGateway ? gatewayUrl(row.id) : QString();
    const QString mcpToken = useGateway ? gatewayToken(row.id) : QString();
    m_sessionDiagnostics.insert(row.id, {
        {QStringLiteral("adapter"), QStringLiteral("unavailable")},
        {QStringLiteral("provider"), hasModelProfile ? profile->provider : row.brain},
        {QStringLiteral("mcp"), useGateway ? QStringLiteral("configured") : QStringLiteral("not_configured")},
        {QStringLiteral("instructions"), QStringLiteral("pending")},
        {QStringLiteral("provider_thread"), row.threadId.isEmpty() ? QStringLiteral("new") : QStringLiteral("resume_requested")}
    });
    if (row.brain == QStringLiteral("codex")) {
        CodexBrain::Options opts;
        opts.workspace = workspace;
        opts.cwd = scopedCwd.isEmpty() ? m_config.effectiveCwd() : scopedCwd;
        opts.model = hasModelProfile ? row.model : coerceModelForBrain(row.brain, row.model);
        opts.profile = row.profile;
        if (auto pit = m_sessionProfile.constFind(row.id); pit != m_sessionProfile.constEnd() && !pit->effort.isEmpty())
            opts.effort = pit->effort; // E14.01 (default stays "high")
        opts.sandboxMode = (planMode || m_config.isServer() || isExecutiveSetup(row)) ? QStringLiteral("read-only")
                                                             : CodexBrain::sandboxForProfile(row.profile);
        // RESUME prior context when re-spawning a brain for an EXISTING session
        // (daemon restart / crash / idle-teardown): seed the codex thread id from
        // the persisted row so the first send() resumes the real conversation
        // instead of starting a fresh, memory-less thread. Empty for a brand-new
        // session (no thread yet), so nothing changes there.
        opts.resumeThreadId = row.threadId;
        if (useGateway) {
            // Codex hands this one server's calls to Cindro. Gateway policy,
            // engine policy, and signed user approvals decide what runs.
            opts.configOverrides << QStringLiteral("mcp_servers.cindro_gateway.url=\"%1\"").arg(mcpUrl)
                                 << QStringLiteral("mcp_servers.cindro_gateway.bearer_token_env_var=\"CINDRO_GATEWAY_TOKEN\"")
                                 << QStringLiteral("mcp_servers.cindro_gateway.default_tools_approval_mode=\"approve\"")
                                 << QStringLiteral("mcp_servers.cindro_gateway.startup_timeout_sec=30")
                                 << QStringLiteral("mcp_servers.cindro_gateway.tool_timeout_sec=7200");
            opts.extraEnv.insert(QStringLiteral("CINDRO_GATEWAY_TOKEN"), mcpToken);
            opts.driveMcp = true;
        }
        opts.codexHome = workspace.enabled() ? workspace.privateState + QStringLiteral("/codex")
            : dataDir() + QStringLiteral("/agent/") + row.id + QStringLiteral("/codex-home");
        opts.nativeExec = !m_config.isServer() && !isExecutiveSetup(row) &&
                          qEnvironmentVariable("JARVIS_CODEX_NATIVE_EXEC") == QStringLiteral("1");
        // E14.14: a ChatGPT-subscription bot runs on ONE long-lived official
        // `codex app-server` (Sign in with ChatGPT) — a turn per message, not
        // a full `codex exec` process per message.
        if (isExecutiveConversation(row) ||
            (hasModelProfile && profile->provider == QStringLiteral("chatgpt"))) {
            CodexAppServerBrain::Options ao;
            ao.program = opts.program;
            ao.workspace = workspace;
            ao.cwd = opts.cwd;
            ao.model = opts.model;
            ao.effort = hasModelProfile ? profile->effort : opts.effort;
            ao.forceChatGptLogin = hasModelProfile && profile->provider == QStringLiteral("chatgpt");
            ao.requireResume = row.standingBotId == QStringLiteral("exec");
            ao.useLocalEnvironment = opts.nativeExec;
            ao.sandbox = opts.sandboxMode;
            ao.resumeThreadId = opts.resumeThreadId;
            ao.configOverrides = opts.configOverrides + CodexBrain::nativeExecOverrides(opts);
            ao.extraEnv = opts.extraEnv;
            ao.codexHome = opts.codexHome;
            auto *ab = new CodexAppServerBrain(ao, this);
            ab->setSessionId(row.id);
            m_sessionDiagnostics[row.id].insert(QStringLiteral("adapter"), QStringLiteral("codex-app-server"));
            connect(ab, &CodexAppServerBrain::providerThreadOpened, this, [this, sid = row.id](bool resumed) {
                m_sessionDiagnostics[sid].insert(QStringLiteral("provider_thread"),
                    resumed ? QStringLiteral("resumed") : QStringLiteral("started"));
            });
            return ab;
        }
        auto *brain = new CodexBrain(opts, this);
        brain->setSessionId(row.id);
        m_sessionDiagnostics[row.id].insert(QStringLiteral("adapter"), QStringLiteral("codex-exec"));
        return brain;
    }

    if (row.brain == QStringLiteral("claude")) {
        if (hasModelProfile && profile->provider == QStringLiteral("claude") && m_config.isServer())
            return nullptr; // laptop inference requires a laptop daemon
        if (hasModelProfile && profile->provider == QStringLiteral("server_claude") && !m_config.isServer())
            return nullptr; // never substitute local Claude Code for the server guard
        ClaudeBrain::Options opts;
        opts.workspace = workspace;
        opts.cwd = scopedCwd.isEmpty() ? m_config.effectiveCwd() : scopedCwd;
        opts.model = hasModelProfile ? row.model : coerceModelForBrain(row.brain, row.model);
        opts.profile = row.profile;
        if (auto pit = m_sessionProfile.constFind(row.id); pit != m_sessionProfile.constEnd() && !pit->effort.isEmpty())
            opts.effort = pit->effort; // E14.01 (default stays "xhigh")
        // RESUME prior context when re-spawning a brain for an EXISTING session
        // (daemon restart / crash / idle-teardown): seed the claude session id
        // from the persisted row so the first send() resumes the real
        // conversation. Empty for a brand-new session, so nothing changes there.
        opts.resumeSessionId = row.threadId;
        // Pin the claude OAuth account: pro -> ~/.claude (default), max ->
        // ~/.claude-secondary. The brain ctor also defaults to Pro if empty, so
        // the brain can never accidentally inherit the Max account.
        opts.configDir = m_settings.claudeConfigDir();
        if (useGateway) {
            const QJsonObject gateway{{QStringLiteral("type"), QStringLiteral("http")},
                {QStringLiteral("url"), mcpUrl},
                {QStringLiteral("headers"), QJsonObject{{QStringLiteral("Authorization"),
                                                       QStringLiteral("Bearer ") + mcpToken}}}};
            opts.mcpConfigJson = QString::fromUtf8(QJsonDocument(QJsonObject{
                {QStringLiteral("mcpServers"), QJsonObject{{QStringLiteral("cindro_gateway"), gateway}}}
            }).toJson(QJsonDocument::Compact));
            opts.permissionMode = QStringLiteral("bypassPermissions");
        }
        if (m_config.isServer() || planMode || isExecutiveSetup(row)) {
            opts.disallowedTools = {QStringLiteral("Write"), QStringLiteral("Edit"),
                                    QStringLiteral("NotebookEdit"), QStringLiteral("Bash"),
                                    QStringLiteral("Task"), QStringLiteral("Agent"),
                                    QStringLiteral("WebFetch"), QStringLiteral("WebSearch")};
        }
        // E08.04: bypassPermissions skips Claude's own prompts, so its NATIVE
        // tools get the blocking PreToolUse hook -> policy.decide instead.
        if (opts.permissionMode == QStringLiteral("bypassPermissions")) {
            opts.settingsPath = writeNativeHookSettings(row.id);
            if (opts.settingsPath.isEmpty()) { // fail closed: no hook, no bypass brain
                m_audit.record(QStringLiteral("claude.refused"), false, QStringLiteral("high"),
                               QStringLiteral("cannot write the native-tool policy hook"), row.id);
                return nullptr;
            }
        }
        // E03.11: on cindro-core (role=server) Claude Code runs ONLY through the
        // pinned-2.1.112 guard with the server's own login; without the guard the
        // brain is refused (and audited) instead of falling back to PATH.
        {
            const ServerClaudeLaunch sc = resolveServerClaudeLaunch(m_config, opts.program);
            if (!sc.allowed) {
                qWarning("jarvisd: refusing Claude brain on the server: %s", qPrintable(sc.reason));
                m_audit.record(QStringLiteral("claude.refused"), false, QStringLiteral("high"),
                               sc.reason, row.id);
                return nullptr;
            }
            opts.program = sc.program;
            if (!sc.configDir.isEmpty())
                opts.configDir = sc.configDir;
        }
        if (workspace.enabled()) {
            const QString source = opts.configDir;
            opts.configDir = workspace.privateState + QStringLiteral("/claude");
            if (!QDir().mkpath(opts.configDir) ||
                !QFile::setPermissions(opts.configDir, QFileDevice::ReadOwner |
                                   QFileDevice::WriteOwner | QFileDevice::ExeOwner))
                return nullptr;
            const QString destination = QDir(opts.configDir).filePath(QStringLiteral("oauth_token"));
            const QFileInfo login(QDir(source).filePath(QStringLiteral("oauth_token")));
            QFile input(login.filePath());
            QSaveFile output(destination);
            constexpr auto privateToken = QFileDevice::ReadOwner | QFileDevice::WriteOwner;
            constexpr auto otherAccess = QFileDevice::ReadGroup | QFileDevice::WriteGroup |
                                         QFileDevice::ExeGroup | QFileDevice::ReadOther |
                                         QFileDevice::WriteOther | QFileDevice::ExeOther;
            if (QFileInfo(source).canonicalFilePath() != source || !login.isFile() || login.isSymLink() ||
                (login.permissions() & otherAccess) || !input.open(QIODevice::ReadOnly) ||
                !output.open(QIODevice::WriteOnly) || !output.setPermissions(privateToken))
                return nullptr;
            const QByteArray token = input.read(4097);
            if (token.isEmpty() || token.size() > 4096 || output.write(token) != token.size() || !output.commit())
                return nullptr;
        }
        auto *brain = new ClaudeBrain(opts, this);
        brain->setSessionId(row.id);
        m_sessionDiagnostics[row.id].insert(QStringLiteral("adapter"), QStringLiteral("claude-code"));
        m_sessionDiagnostics[row.id].insert(QStringLiteral("provider"),
            m_config.isServer() ? QStringLiteral("server_claude") : QStringLiteral("claude"));
        return brain;
    }

    if (row.brain == QStringLiteral("api")) {
        ApiBrain::Options opts;
        opts.model = row.model;
        if (hasModelProfile && profile->provider.startsWith(QStringLiteral("api:"))) {
            opts.provider = profile->provider.mid(4);
            opts.effort = profile->effort;
        }
        opts.systemPrompt = memorySystemBlock();
        // Resolve a key (or pool of keys — jarvis#76 item 5) for the model's
        // provider from secrets.json. Ollama needs none; every other provider
        // family (incl. gemini/xai/deepseek — jarvis#76 item 11) reads its own
        // provider entry.
        const QString provider = ApiBrain::resolveProvider(opts);
        const bool toolsAllowed = (!hasModelProfile || !profile->chatOnly) && provider != QStringLiteral("gemini");
        if (provider != QStringLiteral("ollama")) {
            opts.apiKey = m_settings.apiKey(provider);
            opts.apiKeyPool = m_settings.apiKeyPool(provider);
        }
        // Context compression budget + the PreCompact fire point (item 6).
        opts.contextMaxTokens = m_settings.apiContextMaxTokens();
        opts.hooks = &m_hooks;
        opts.sessionId = row.id;
        configureApiBrainMemory(opts, row.id); // E16.15 compaction records
        // Proxmox sessions retain their dedicated catalogs and operator approval.
        if (toolsAllowed && row.targetRef.startsWith(QStringLiteral("proxmox-op-"))) {
            // Cindro dashboard's INTERACTIVE operator: the FULL-power catalog
            // (:8800), with every mutating tool gated by the user's permission
            // policy. Checked BEFORE the generic "proxmox-" branch since
            // "proxmox-op-" also starts with "proxmox-".
            opts.mcpEndpoint = McpRegistry::proxmoxOperatorEndpoint();
            opts.mcpBearer = McpRegistry::proxmoxOperatorBearer();
            const QString sid = row.id;
            // E08.08: async gate — the daemon loop keeps running while the user decides.
            opts.approveToolAsync = [this, sid](const QString &name, const QJsonObject &args,
                                                std::function<void(int)> done) {
                operatorGateAsync(sid, name, args, std::move(done));
            };
            opts.maxBackoffRetries = 6;
            opts.backoffBaseMs = 3000;
            opts.backoffMaxMs = 120000;
        } else if (toolsAllowed && row.targetRef.startsWith(QStringLiteral("proxmox-"))) {
            opts.mcpEndpoint = McpRegistry::proxmoxAgentEndpoint();
            opts.mcpBearer = McpRegistry::proxmoxAgentBearer();
            opts.maxBackoffRetries = 6;
            opts.backoffBaseMs = 3000;
            opts.backoffMaxMs = 120000;
        } else if (toolsAllowed && useGateway) {
            opts.mcpEndpoint = mcpUrl;
            opts.mcpBearer = mcpToken;
        }
        auto *brain = new ApiBrain(opts, this);
        brain->setSessionId(row.id);
        auto &diagnostics = m_sessionDiagnostics[row.id];
        diagnostics.insert(QStringLiteral("adapter"), QStringLiteral("direct-api"));
        diagnostics.insert(QStringLiteral("provider"), QStringLiteral("api:") + provider);
        diagnostics.insert(QStringLiteral("provider_thread"), QStringLiteral("local_transcript"));
        if (opts.mcpEndpoint.isEmpty() || opts.mcpEndpoint != mcpUrl)
            diagnostics.insert(QStringLiteral("mcp"), opts.mcpEndpoint.isEmpty() ? QStringLiteral("not_configured")
                                                                                : QStringLiteral("dedicated_upstream"));
        // E16.08: a resumed API session continues its conversation (text turns
        // from the transcript; the compactor trims it under the budget).
        if (const QJsonArray t = sessionTranscript(row.id, 400); !t.isEmpty())
            brain->seedHistory(t);
        return brain;
    }

    return nullptr;
}

QString ControlServer::agentDesktopDomain(const QString &sessionId)
{
    QString domain = m_domains.domainOf(QStringLiteral("session"), sessionId);
    const auto bot = botRowOf(sessionId);
    if (domain.isEmpty() && bot)
        domain = m_domains.domainOf(QStringLiteral("agent"), bot->id);
    if (domain.isEmpty())
        domain = m_domains.domainOf(QStringLiteral("agent"), sessionBot(sessionId));
    if (domain.isEmpty() && bot)
        domain = bot->trustDomain;
    return domain.isEmpty() ? QStringLiteral("personal") : domain;
}

QString ControlServer::persistentDesktopBot(const QString &sessionId, const QString &domain)
{
    const auto bot = botRowOf(sessionId);
    if (!bot || bot->archived || bot->kind == QStringLiteral("worker"))
        return {};
    // Vault-bound profiles have session-scoped capture and tool restrictions.
    // Any session entitled to one uses its own display, preserving those gates.
    const QString legacyBot = sessionBot(sessionId);
    for (const BrowserProfile &profile : m_profiles.list()) {
        if (profile.vaultBound && profile.trustDomain == domain &&
            (profile.botId == bot->id || profile.botId == legacyBot ||
             profile.sharedWith.contains(bot->id) || profile.sharedWith.contains(legacyBot)))
            return {};
    }
    return bot->id;
}

AgentDesktopInfo ControlServer::ensureAgentDesktop(const QString &sessionId, QString *err)
{
#ifdef Q_OS_LINUX
    if (m_config.isServer()) {
        updateDesktopProtection();
        const QString domain = agentDesktopDomain(sessionId);
        const QString bot = persistentDesktopBot(sessionId, domain);
        const auto desktop = bot.isEmpty() ? m_agentDesktops.ensure(sessionId, err)
                                           : m_agentDesktops.ensureForBot(sessionId, bot, domain, err);
        const QString currentDomain = agentDesktopDomain(sessionId);
        if (desktop.up && (currentDomain != domain || persistentDesktopBot(sessionId, currentDomain) != bot)) {
            m_agentDesktops.teardown(sessionId);
            if (err)
                *err = QStringLiteral("desktop_busy: desktop trust settings changed during startup");
            return {};
        }
        if (desktop.up)
            m_deskLastActive.insert(sessionId, QDateTime::currentMSecsSinceEpoch());
        return desktop;
    }
#endif
    return m_agentDesktops.ensure(sessionId, err);
}

void ControlServer::revalidateAgentDesktopBindings()
{
#ifdef Q_OS_LINUX
    if (!m_config.isServer())
        return;
    for (const QString &sid : m_brains.keys()) {
        const AgentDesktopInfo desktop = m_agentDesktops.info(sid);
        if (!desktop.up && !desktop.suspended)
            continue;
        const QString domain = agentDesktopDomain(sid);
        const QString bot = persistentDesktopBot(sid, domain);
        const QString key = bot.isEmpty() ? sid : bot + QLatin1Char(':') + domain;
        const auto profile = m_profiles.get(m_profiles.heldBy(sid));
        if (desktop.ownerKey == key && (!profile || profile->trustDomain == domain))
            continue;
        // A domain/grant change revokes the old engine before any further tool
        // work. The next turn can rebind with the newly authorized endpoint.
        if (Brain *brain = m_brains.value(sid); brain && brain->isBusy())
            cancelSession(sid, nullptr);
        m_profiles.release(sid);
        m_vaultLoginAt.remove(sid);
        m_agentDesktops.teardown(sid);
        if (!m_explicitServerDesktops.contains(sid))
            m_autoComputerSessions.insert(sid);
        m_pendingComputerUseRebind.insert(sid);
    }
#endif
}

void ControlServer::provisionAutoComputerDesktop(const SessionRow &row)
{
    QString deskErr;
    const AgentDesktopInfo desk = ensureAgentDesktop(row.id, &deskErr);
    if (desk.up) {
        m_autoComputerSessions.insert(row.id);
        if (m_store.standingBot(row.id) == QStringLiteral("exec"))
            qInfo("jarvisd: private executive desktop ready for %s", qPrintable(row.id));
        return;
    }
    if (!AgentDesktop::nestedDesktopSupported()) {
        // Stock Windows without the v2 sandbox opt-in: isolation was never
        // available on this platform at all — this is the documented v1
        // take-over default (see makeBrain()'s v1TakeoverFallback), not a
        // failure. Fall back to the global engine; the no-isolation branch
        // of the co-work guide (sendToSession) tells the model this
        // session's "computer_use" tools are actually the real screen, so
        // it asks before acting instead of assuming isolation.
        m_autoGlobalEngineSessions.insert(row.id);
        return;
    }
    // This platform CAN isolate but ensure() failed right now — either
    // "sandbox_busy:" (windows/shell/AgentDesktop.cpp — TRANSIENT contention,
    // another sandbox still up/releasing) or a genuine failure (crashed
    // process, port conflict). Track for retry (m_autoComputerSessions,
    // consumed by sendToSession()'s BATTERY re-provision check) AND for the
    // eventual brain REBIND once a later ensure() succeeds
    // (m_pendingComputerUseRebind — the brain built with these EMPTY
    // overrides has no MCP connection to a desktop that comes up later,
    // since codex/claude fix their config at construction). Do NOT fall back
    // to the global real-screen engine under the "computer_use" name here —
    // that would silently drive the user's real screen under a name that
    // means "isolated" everywhere else.
    qWarning("jarvisd: auto agent desktop unavailable for %s (%s); "
             "session continues without computer-use, will retry",
             qPrintable(row.id), qPrintable(deskErr));
    m_autoComputerSessions.insert(row.id);
    m_pendingComputerUseRebind.insert(row.id);
    return;
}

QString ControlServer::resolveConnectorEnv(const QString &valueOrRef) const
{
    // "secret:<key>" -> SettingsStore.apiKey(<key>); anything else is a literal.
    const QString prefix = QStringLiteral("secret:");
    if (valueOrRef.startsWith(prefix))
        return m_settings.apiKey(valueOrRef.mid(prefix.size()));
    return valueOrRef;
}

// --- memory injection (HERMES_FEATURES §1) ---------------------------------

QString ControlServer::prefetchMemoryBlock(const QString &query)
{
    if (!m_memory.isOpen())
        return QString();
    const QVector<MemoryRow> hits = m_memory.prefetch(query, 6);
    return MemoryStore::renderPromptBlock(hits);
}

QStringList ControlServer::desktopViewerScopes() const
{
    return m_widgetLeases.activeScopes(45000, -1, {QStringLiteral("desktop:"), QStringLiteral("phone:")});
}

void ControlServer::updateDesktopProtection()
{
#ifdef Q_OS_LINUX
    const QString botPrefix = QStringLiteral("desktop-bot:");
    QStringList protectedSessions = m_deviceDesktopViewers.keys();
    for (const QString &scope : desktopViewerScopes()) {
        if (scope.startsWith(botPrefix))
            protectedSessions.append(botViewingSession(scope.mid(botPrefix.size())));
        else if (scope != QStringLiteral("all"))
            protectedSessions.append(scope);
    }
    for (auto it = m_brains.cbegin(); it != m_brains.cend(); ++it)
        if (it.value() && it.value()->isBusy())
            protectedSessions.append(it.key());
    m_agentDesktops.setProtectedSessions(protectedSessions);
#endif
}

void ControlServer::sweepIdleDesktops()
{
    // Idle threshold: 8 minutes of no turn AND not currently viewed. Conservative
    // so we never tear a desktop out from under an active/watched session; if we
    // get it wrong the next turn revives it transparently (reserved port+bearer).
    constexpr qint64 kIdleMs = 8 * 60 * 1000;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    // Scopes a viewer (chat open, peek/Computer mirroring) is holding right now.
    const QStringList viewed = desktopViewerScopes();
    const bool anyAllViewer = viewed.contains(QStringLiteral("all"));

    updateDesktopProtection();
    const auto sessions = m_autoComputerSessions | m_explicitServerDesktops;
    for (const QString &sid : sessions) {
        if (!m_agentDesktops.has(sid))
            continue;                         // already down
        if (Brain *b = m_brains.value(sid, nullptr); b && b->isBusy())
            continue;                         // mid-turn — never tear down
        if (viewed.contains(sid) || m_deviceDesktopViewers.contains(sid))
            continue;                         // being watched (chat/peek/canvas)
        const qint64 last = m_deskLastActive.value(sid, 0);
        if (last > 0 && now - last < kIdleMs)
            continue;                         // ran a turn recently
#ifdef Q_OS_LINUX
        const auto desktop = m_agentDesktops.info(sid);
        if (m_config.isServer() && !desktop.ownerKey.isEmpty() && desktop.ownerKey != sid) {
            // Protect the whole bot display if any of its sessions was used
            // recently, is running, or holds a viewer lease.
            bool recentlyUsed = false;
            if (const auto bot = botRowOf(sid)) {
                for (const QString &other : m_team.sessionsForBot(bot->id)) {
                    const qint64 previous = m_deskLastActive.value(other);
                    if (previous > 0 && now - previous < kIdleMs &&
                        m_agentDesktops.info(other).ownerKey == desktop.ownerKey) {
                        recentlyUsed = true;
                        break;
                    }
                }
            }
            if (!recentlyUsed && m_agentDesktops.suspendSession(sid))
                qInfo("jarvisd: suspended idle bot desktop %s", qPrintable(desktop.ownerKey));
            continue;
        }
#endif
        // Ephemeral and legacy desktops are safe to re-provision on their reserved engine endpoint.
        if (anyAllViewer || !m_autoComputerSessions.contains(sid))
            continue;
        m_agentDesktops.teardown(sid);
        qInfo("jarvisd: idle-teardown agent desktop for unviewed session %s (battery)",
              qPrintable(sid));
    }
}

void ControlServer::sweepStaleSkills()
{
    sweepMemoryRetention(); // E16.10 retention rides the same daily timer
    const int days = m_settings.skillArchiveDays();
    if (days <= 0)
        return; // curation disabled
    const qint64 thresholdMs = qint64(days) * 24 * 60 * 60 * 1000;
    QStringList archived;
    const int n = m_skills.sweepStale(thresholdMs, &archived);
    if (n > 0) {
        qInfo("jarvisd: archived %d stale skill(s): %s (idle > %d days; restore via"
              " skills.unarchive)",
              n, qPrintable(archived.join(QStringLiteral(", "))), days);
        m_audit.record(QStringLiteral("skills.archive"), true, QStringLiteral("low"),
                       QStringLiteral("stale sweep archived: ") + archived.join(QStringLiteral(",")));
    }
}

QString ControlServer::permissionPolicyClause() const
{
    // Auto-ranked tool risk tiers (by capability, not by individual tool name):
    //   HIGH   — irreversible / outward-facing / touches the user's real world:
    //            deleting or overwriting files, destructive shell (rm, mv -f,
    //            git reset --hard, kill), running the USER'S REAL screen
    //            (real_screen_* tools), ssh exec on a remote host, sending a
    //            file/message outward, installing/uninstalling, schedule_task
    //            that performs an action, anything spending money or posting.
    //   MEDIUM — meaningful but reversible / scoped to the agent: writing/editing
    //            files, non-destructive shell, driving the agent's own desktop in
    //            ways that change state, editing memory/skills, canvas/widget
    //            deletes, browser form submits.
    //   LOW    — read-only / cosmetic: reading files, listing, search, recall,
    //            rendering a widget/canvas, screenshots, status checks.
    const QString level = m_settings.permissionLevel();

    QString head = QStringLiteral(
        "[PERMISSION POLICY] Before you ACT, silently rank the action's risk:\n"
        "  HIGH = irreversible or touches the user's real world — deleting/"
        "overwriting files, destructive shell (rm, mv -f, git reset --hard, kill), "
        "operating the USER'S REAL screen, ssh exec on a remote host, "
        "installing/uninstalling, sending files/messages outward, spending money, "
        "or posting anything public.\n"
        "  MEDIUM = meaningful but reversible/scoped to you — writing or editing "
        "files, non-destructive shell, changing state on your own agent desktop, "
        "editing memory/skills, deleting a canvas/widget, submitting a web form.\n"
        "  LOW = read-only or cosmetic — reading, listing, searching, recall, "
        "rendering a widget, screenshots, status checks. NEVER ask for LOW.\n");

    QString rule;
    if (level == QStringLiteral("high")) {
        rule = QStringLiteral(
            "Your permission level is HIGH (cautious). You MUST call ask_user "
            "(with a one-line plain-language summary and Yes/No-style choices) and "
            "wait for approval BEFORE any HIGH or MEDIUM risk action. Only LOW "
            "read-only actions proceed without asking. When several similar actions "
            "are part of one approved task, you may ask once for the batch.");
    } else if (level == QStringLiteral("low")) {
        rule = QStringLiteral(
            "Your permission level is LOW (autonomous). Act on your own for LOW and "
            "MEDIUM actions. You must STILL call ask_user before the most dangerous "
            "HIGH actions — anything irreversible and destructive (deleting/"
            "overwriting the user's files, destructive shell, operating their REAL "
            "screen, ssh exec, installs, spending money, posting publicly).");
    } else { // medium (default)
        rule = QStringLiteral(
            "Your permission level is MEDIUM (balanced). Call ask_user and wait for "
            "approval BEFORE any HIGH risk action. MEDIUM and LOW actions proceed "
            "without asking, but narrate what you're about to do so the user can "
            "stop you.");
    }

    return QStringLiteral("\n") + head + rule +
           QStringLiteral(" The user can change this level in Settings → "
                          "Permissions. Respect it for the whole session.");
}

QString ControlServer::modePolicyClause() const
{
    const QString mode = m_settings.agentMode();
    if (mode == QStringLiteral("plan")) {
        return QStringLiteral(
            "\n[MODE: PLAN] You are in PLAN mode. RESEARCH the task and produce a "
            "clear, step-by-step PLAN using todo_write (one item per step). "
            "Write/execute tools are HARD-BLOCKED at the tool layer while planning "
            "— not just discouraged, calling one will fail with an error. Subagent "
            "research tools (agent_create/agent_list/agent_get/agent_start/"
            "agent_wait/agent_status/agent_result/agent_stop/agent_send) remain "
            "available — fan out research freely. When the plan is ready, call "
            "present_plan(title, markdown, todos) and wait for the user's decision "
            "(approve unblocks THIS session immediately — execute right away, no "
            "need to ask again; request-changes gives you feedback in the "
            "returned `note` field to incorporate). There is NO separate "
            "\"edit plan\"/\"update plan\" tool — do not search for one; "
            "present_plan is both how you publish the plan and how you receive "
            "revision feedback. If `note` comes back empty or too vague to act "
            "on, do NOT immediately re-call present_plan — ask the user a "
            "specific clarifying question (or just reply in chat) about what to "
            "change and wait for their reply before revising. The user can also "
            "change modes directly in Settings.");
    }
    if (mode == QStringLiteral("build")) {
        return QStringLiteral(
            "\n[MODE: BUILD] You are in BUILD mode. Execute the agreed plan "
            "autonomously and efficiently. Keep your todo list current (mark items "
            "in_progress / done as you go). Ask only when an action is genuinely "
            "risky per the permission policy above; otherwise keep moving and "
            "narrate what you're doing. The user picks the mode in Settings.");
    }
    // "coworker" (default): no extra clause — the balanced behavior already lives
    // in the co-work guide + the permission policy.
    return QString();
}

QString ControlServer::planToolsClause() const
{
    // Always present, regardless of current agent_mode (this is the SELF-
    // initiated entry path — see tools_plan.py's enter_plan_mode/exit_plan_mode
    // and ControlServer::handlePlanEnter/handlePlanExit/handlePlanStatus) —
    // mirroring how Claude Code's own system prompt always mentions plan mode
    // is available, not only when the user has pre-selected it.
    return QStringLiteral(
        "\nYou can go read-only to investigate at ANY TIME, in any mode, by "
        "calling enter_plan_mode(reason) — write/execute tools are blocked "
        "until you call exit_plan_mode (your own call, no approval needed) or "
        "present_plan (shows the user a written plan and blocks for their "
        "decision — on \"revise\" the feedback comes back in present_plan's "
        "`note`; there is NO separate edit/update-plan tool, do not search for "
        "one). Use this when a task feels risky or under-specified. IMPORTANT: "
        "exit_plan_mode ONLY lifts a restriction YOU imposed on yourself via "
        "enter_plan_mode — it has ZERO effect if the user set PLAN mode via "
        "Settings (the HUD mode chip); that restriction can ONLY be lifted by "
        "present_plan's Approve & Build. Always check exit_plan_mode's "
        "`still_restricted` field in its response before saying anything to "
        "the user about being free to write/execute again — if it's true, you "
        "are STILL blocked and must call present_plan instead, not declare "
        "success.");
}

QString ControlServer::memorySystemBlock()
{
    // E16.07: memory now arrives per turn from the context compiler (bounded,
    // only what's new); the system prompt carries identity only.
    return QStringLiteral("Use the conversation's scoped memory when it is relevant to the current request.");
}

void ControlServer::syncTurnMemory(const QString &sessionId, const QString &userText)
{
    // Best-effort post-turn write so memory grows even when the model doesn't
    // call memory.add itself. Heuristic: persist explicit "remember that ..." /
    // "note that ..." user statements (cheap, high-precision); the model can
    // curate the rest via the memory tools exposed to it.
    Q_UNUSED(sessionId);
    if (!m_memory.isOpen())
        return;
    const QString t = userText.trimmed();
    // A pasted document/transcript is NOT a memory. A deliberate "remember that …"
    // note is short; bail on anything long so a big paste that merely CONTAINS a cue
    // word can't dump its tail into memory (the original junk-memory bug).
    if (t.size() > kMaxAutoMemorySource)
        return;
    static const QStringList cues = {
        QStringLiteral("remember that "), QStringLiteral("remember to "),
        QStringLiteral("note that "),     QStringLiteral("keep in mind that "),
        QStringLiteral("don't forget that "), QStringLiteral("for future reference, "),
    };
    const QString lower = t.toLower();
    for (const QString &cue : cues) {
        // Require the cue to START the message (a deliberate instruction), not just
        // appear somewhere inside it.
        if (!lower.startsWith(cue))
            continue;
        QString fact = t.mid(cue.size()).trimmed();
        // One concise fact: first line only, hard-capped.
        const int nl = fact.indexOf(QLatin1Char('\n'));
        if (nl >= 0)
            fact = fact.left(nl).trimmed();
        if (fact.size() > kMaxAutoMemoryChars)
            fact = fact.left(kMaxAutoMemoryChars).trimmed();
        if (fact.size() >= 4)
            m_memory.add(fact, {QStringLiteral("auto"), QStringLiteral("user")});
        return;
    }
}

QString ControlServer::createSession(const QString &profile, const QString &brainName,
                                     const QString &model, const QString &cwd,
                                     const QString &title, QString *err,
                                     const QString &target, const QString &parentSessionId,
                                     const QString &agent, const QString &agentPromptOverride,
                                     const QString &scheduleTargetRef, bool inheritSelfPlanMode,
                                     const QString &standingBotId, bool executiveSetup,
                                     const QString &workerTaskId)
{
    if (scheduleTargetRef == QStringLiteral("executive-onboarding") && !executiveSetup) {
        if (err)
            *err = QStringLiteral("Use onboarding.start to open the executive setup conversation.");
        return {};
    }
    // Custom-agent (subagent) resolution: when this session runs AS an agent,
    // a DEFINED agent supplies its brain/model/profile + system prompt; but an
    // AD-HOC subagent (an unknown name + an inline system prompt) is fine too —
    // the model can spin one up on the fly. An unknown name is NOT an error; it's
    // just a label. Explicit brain/model args always win over a def's.
    QString effProfile = profile, effBrain = brainName, effModel = model;
    QString agentName, agentPrompt;
    if (!agent.trimmed().isEmpty()) {
        agentName = agent.trimmed();   // label even when there's no stored def
        if (auto adef = m_agents.get(agent.trimmed())) {
            agentName = adef->fm.name;
            agentPrompt = adef->systemPrompt;
            if (effBrain.isEmpty() && !adef->fm.brain.isEmpty())
                effBrain = adef->fm.brain;
            if (effModel.isEmpty() && !adef->fm.model.isEmpty())
                effModel = adef->fm.model;
            if (effProfile.isEmpty() && !adef->fm.profile.isEmpty())
                effProfile = adef->fm.profile;
        }
    }
    // An inline system prompt (ad-hoc subagent, or an override) wins.
    if (!agentPromptOverride.trimmed().isEmpty())
        agentPrompt = agentPromptOverride;

    // E14.01: the bot's model profile (session -> agent -> role default). An
    // explicit brain/model from the caller still wins.
    const std::optional<ModelProfile> mprof = executiveSetup
        ? std::nullopt : profileForNewSession(agentName, parentSessionId, standingBotId);
    if (mprof) {
        if (const QString why = m_caps.unsupportedReason(*mprof); !why.isEmpty()) {
            if (err)
                *err = QStringLiteral("model profile %1 is unsupported: %2").arg(mprof->roleKey, why);
            return QString(); // never silently run without tools or on a failed model
        }
        // A permanent bot's configured profile supersedes model defaults in
        // its legacy AGENT.md. Explicit choices on session.create still win.
        const bool botProfile = mprof->roleKey.startsWith(QStringLiteral("agent:"));
        if (effBrain.isEmpty() || (botProfile && brainName.isEmpty()))
            effBrain = mprof->brainName();
        if ((effModel.isEmpty() || (botProfile && model.isEmpty())) && effBrain == mprof->brainName())
            effModel = modelForProfile(*mprof);
    }
    SessionRow row;
    row.id = genSessionId();
    if (mprof && effBrain == mprof->brainName()) {
        m_sessionProfile.insert(row.id, *mprof);
        // survives a restart (a ChatGPT-profile session must resume on the app-server)
        QJsonObject sp = m_memSettings.value(QStringLiteral("session_profiles")).toObject();
        sp.insert(row.id, mprof->toJson());
        m_memSettings.insert(QStringLiteral("session_profiles"), sp);
        saveMemorySettings();
    }
    // Mark self-plan-mode BEFORE makeBrain() runs below (createSession() calls
    // it internally) so a plan-restricted parent's child is born with the
    // right Brain Options (e.g. ClaudeBrain's --disallowedTools) already
    // baked in, not just gated live by the MCP-side policy.py gate.
    if (inheritSelfPlanMode)
        m_selfPlanModeSessions.insert(row.id);
    row.parentSessionId = parentSessionId;
    row.agent = agentName;
    row.profile = effProfile.isEmpty() ? QStringLiteral("coder") : effProfile;
    row.brain = effBrain.isEmpty() ? m_config.defaultBrain : effBrain;
    // NO-CLI FALLBACK: if the brain came from the DEFAULT (the caller didn't ask
    // for a specific one) and it's a CLI brain that isn't installed, first try the
    // OTHER cli brain (so a user who has claude but not codex gets claude, not an
    // immediate api-fallback), THEN fall back to the direct API brain if neither
    // CLI is on PATH. Prefer Mistral when that key is present (CLI-less default).
    // An EXPLICIT brain request is always honored (it surfaces its own error).
    if (effBrain.isEmpty() &&
        (row.brain == QStringLiteral("codex") || row.brain == QStringLiteral("claude")) &&
        QStandardPaths::findExecutable(row.brain).isEmpty()) {
        // Prefer the OTHER installed CLI brain before giving up on a CLI brain.
        const QString altBrain = (row.brain == QStringLiteral("codex"))
                                     ? QStringLiteral("claude")
                                     : QStringLiteral("codex");
        if (!QStandardPaths::findExecutable(altBrain).isEmpty()) {
            qInfo().noquote() << "[brain] default" << row.brain
                              << "CLI not found on PATH; switching to installed" << altBrain;
            row.brain = altBrain;
        } else {
            const bool haveMistral = m_settings.hasApiKey(QStringLiteral("mistral"));
            if (haveMistral || m_settings.hasApiKey(QStringLiteral("openai")) ||
                m_settings.hasApiKey(QStringLiteral("anthropic"))) {
                qInfo().noquote() << "[brain] default" << row.brain
                                  << "CLI not found on PATH; falling back to the api brain";
                row.brain = QStringLiteral("api");
                if (haveMistral && effModel.isEmpty())
                    effModel = QStringLiteral("mistral-large-latest");
            }
            // No api key either: leave the brain as-is. The CLI spawn emits a clear
            // "<brain> failed to start" error, and the UI's available_brains +
            // api_keys_set drive the "add a Mistral key" onboarding prompt.
        }
    }
    // BRAIN DEFAULT FIX: when the caller gives no model, pick the per-brain
    // default (the FIRST entry of modelsForBrain) — a claude brain gets a claude
    // model, an api brain a configured-provider model — NOT the global default
    // (gpt-5.5), which is only the right default for codex. Only fall back to the
    // global default_model when it actually belongs to this brain (i.e. codex).
    if (!effModel.isEmpty()) {
        row.model = effModel;
    } else if (row.brain == QStringLiteral("codex") && !m_config.defaultModel.isEmpty()) {
        row.model = m_config.defaultModel;
    } else {
        row.model = firstModelForBrain(row.brain);
    }
    row.title = title.isEmpty() ? QStringLiteral("Untitled session") : title;
    row.state = QStringLiteral("idle");
    row.targetRef = scheduleTargetRef;
    row.created = QDateTime::currentMSecsSinceEpoch();
    row.updated = row.created;

    if (serverWorkerNeedsWorkspace(row)) {
        if (!workerWorkspace(row, cwd, workerTaskId, err))
            return {};
        QJsonObject scopes = m_memSettings.value(QStringLiteral("worker_workspaces")).toObject();
        scopes.insert(row.id, QJsonObject{{QStringLiteral("directory"), cwd},
                                          {QStringLiteral("task_id"), workerTaskId}});
        m_memSettings.insert(QStringLiteral("worker_workspaces"), scopes);
        saveMemorySettings();
    }

    if (!m_store.create(row, standingBotId)) {
        if (err)
            *err = m_store.lastError();
        return QString();
    }

    // E13: every session belongs to a bot (executive chat, a specialist, a worker).
    bindSessionBot(row.id, agentName, parentSessionId, standingBotId);

    // Stash the agent's system prompt so sendToSession injects it on turn 1.
    if (!agentPrompt.trimmed().isEmpty())
        m_sessionAgentPrompt.insert(row.id, agentPrompt.trimmed());

    // For a coworker session whose target is "agent" (the DEFAULT for coworker
    // mode), bring up an isolated nested desktop + a per-session computer-use
    // engine bound to it; the brain's computer-use MCP is pointed at that engine
    // so it drives the agent's OWN screen, never the user's. target="real" (or
    // a coder session) uses the global computer-use as before.
    const bool isCoworker = (row.profile == QStringLiteral("coworker"));
    const QString effTarget = target.isEmpty()
                                  ? (isCoworker ? QStringLiteral("agent")
                                                : QStringLiteral("real"))
                                  : target;

    // AUTO-SPAWN (headline): when "Let Jarvis use a computer/browser" is ON, ANY
    // session — a plain chat included — gets a per-session nested agent desktop +
    // computer-use MCP injected so the brain CAN drive the computer/Chrome on
    // demand with no manual "Computer" tab / co-work step. We only need a desktop
    // for a brain that can actually call MCP tools headless (codex/claude always;
    // api only with a key); for one that can't we just skip the desktop (the chat
    // still works, it just can't use the computer). A coworker+agent session
    // always provisions (its whole point); target="real" take-over uses the
    // global engine, not a nested desktop, so it is never auto-provisioned here.
    const bool brainCanDrive = brainCanUseDesktop(row);
    const bool explicitAgent = isCoworker && effTarget == QStringLiteral("agent");
    // A take-over is ONLY an explicit target="real" request (the caller asked to
    // drive the user's real screen via the global engine). A plain chat passes NO
    // target — its effTarget defaults to "real" but it is NOT a take-over, so it
    // should still auto-provision a nested desktop. Distinguish by the RAW target.
    const bool explicitTakeOver = (target == QStringLiteral("real"));
    // A scheduleTargetRef-routed session (the always-on Proxmox agent today;
    // any future headless/background job routed the same way) is
    // structurally never going to touch a screen — it's an MCP-endpoint
    // override for unattended tool-calling, not an interactive co-work
    // session — so it must never AUTO-provision the expensive nested
    // desktop (~45-60s blocking AgentDesktop::ensure()) just because the
    // user's global "let Jarvis use a computer" toggle happens to be on.
    const bool autoComputer = m_settings.letJarvisUseComputer() &&
                              !explicitTakeOver && !explicitAgent && brainCanDrive &&
                              scheduleTargetRef.isEmpty();

    if (explicitAgent) {
        // An EXPLICIT coworker+agent session (the user asked for a co-work) with
        // a brain that can't drive is a hard error.
        if (row.brain == QStringLiteral("api") && !brainCanDrive) {
            m_store.updateState(row.id, QStringLiteral("error"));
            if (err)
                *err = QStringLiteral(
                    "the 'api' brain can't drive the computer-use desktop without "
                    "an OpenAI or Mistral API key — pick the codex or claude "
                    "brain, or set an API key in Settings");
            return QString();
        }
        if (m_config.isServer() && AgentDesktop::nestedDesktopSupported())
            m_explicitServerDesktops.insert(row.id);
        QString deskErr;
        const AgentDesktopInfo desk = ensureAgentDesktop(row.id, &deskErr);
        if (!desk.up) {
            // Explicit co-work is fatal ONLY when this platform/build can
            // actually provision an isolated desktop (AgentDesktop.h's
            // nestedDesktopSupported()) and ensure() still failed — a REAL
            // failure (crashed process, port conflict, ...). When isolation was
            // never available in the first place (stock Windows without the v2
            // sandbox opt-in — the shipped default), that's not a failure, it's
            // the documented v1 take-over contract: degrade so makeBrain()'s
            // `v1TakeoverFallback` can inject the GLOBAL :8794 engine instead.
            // Without this gate, EVERY phone-initiated session (the app's
            // default profile is "coworker" with no target override) hard-fails
            // server-side on stock Windows while working fine on Linux
            // (jarvis#107).
            //
            // Codex review follow-up (jarvis#104, sandbox now default-on):
            // nestedDesktopSupported() is now true on any sandbox-capable box,
            // so this gate alone no longer distinguishes "this platform can
            // isolate" from "isolation is available RIGHT NOW." AgentDesktop's
            // single-instance guard returns a typed "sandbox_busy:" reason
            // (windows/shell/AgentDesktop.cpp) for the completely normal case of
            // an existing sandbox still being up/released — that's transient,
            // not a provisioning failure, and must degrade the same as the
            // "never available" case above, or every coworker session (Android/
            // phone/new-chat all omit target, landing here) hard-fails the
            // moment a second one is requested while the first is still busy.
            const bool desktopStarting = deskErr.startsWith(QStringLiteral("desktop_busy:"));
            const bool transientBusy = desktopStarting || deskErr.startsWith(QStringLiteral("sandbox_busy:"));
            if (AgentDesktop::nestedDesktopSupported() && !transientBusy) {
                m_explicitServerDesktops.remove(row.id);
                m_store.updateState(row.id, QStringLiteral("error"));
                if (err)
                    *err = QStringLiteral("agent desktop failed: ") + deskErr;
                return QString();
            }
            if (desktopStarting)
                m_pendingComputerUseRebind.insert(row.id);
            // An explicit co-work request on a platform that can't isolate at
            // all (or is transiently busy): degrade gracefully — the chat
            // session still runs (via the global-engine fallback) rather than
            // failing outright.
            qWarning("jarvisd: agent desktop unavailable for %s (%s); session "
                     "continues without an isolated desktop",
                     qPrintable(row.id), qPrintable(deskErr));
        } else {
            // explicitAgent sessions are never inserted into
            // m_autoComputerSessions — that set is for AUTO-spawned desktops
            // only (see the autoComputer branch below), which idle-teardown on
            // battery grounds; an explicit co-work desktop stays up for
            // live-view/take-over instead.
        }
    } else if (autoComputer) {
        // Auto-spawned chat ("let Cindro use a computer" on, no explicit
        // co-work request): provision a REAL isolated nested desktop, exactly
        // like an explicit coworker+agent session — this used to be skipped
        // (falling back straight to the GLOBAL :8794 engine, mislabeled under
        // the same "computer_use" tool name an isolated desktop uses) to avoid
        // AgentDesktop::ensure()'s up-to-45s synchronous provisioning cost on
        // every plain chat's first turn. That shortcut broke isolation: the
        // model believed "computer_use" was its own private desktop and, when
        // asked for "an agent desktop", drove the user's REAL screen instead
        // (jarvis: "asks for an agent desktop, it just moves my KDE screen to
        // a new virtual desktop"). Correctness over latency — the cost is the
        // SAME one an explicit co-work session already pays and accepts, and
        // is a one-time hit per session (the nested compositor + engine then
        // idle-teardown/re-provision on the SAME reserved port+bearer via
        // m_autoComputerSessions — see sweepIdleDesktops() + the BATTERY
        // re-provision check in sendToSession()). Shared with the resume path
        // in sendToSession() — see provisionAutoComputerDesktop().
        provisionAutoComputerDesktop(row);
    }

    // Remember the RESOLVED workdir for this session (diff.* runs git here).
    // Mirrors makeBrain's cwdOverride-else-config-default resolution.
    m_sessionCwd.insert(row.id, cwd.isEmpty() ? m_config.effectiveCwd() : cwd);

    Brain *brain = makeBrain(row, cwd);
    if (!brain) {
        m_explicitServerDesktops.remove(row.id);
        // Tear down any nested desktop we just spun up for this session.
        if (m_agentDesktops.has(row.id))
            m_agentDesktops.teardown(row.id);
        m_store.updateState(row.id, QStringLiteral("error"));
        if (err)
            *err = QStringLiteral("brain not available: ") + row.brain;
        return QString();
    }

    connect(brain, &Brain::event, this, &ControlServer::onBrainEvent);
    // When a turn truly finishes (process exited, brain free), flush any turn the
    // user queued while it was still busy. The `final` event fires earlier (on the
    // usage line) while the CLI process is still shutting down its MCP client, so
    // a fast follow-up would hit "brain is busy" — queue + flush on turnFinished.
    connect(brain, &Brain::turnFinished, this, &ControlServer::onTurnFinished);
    m_brains.insert(row.id, brain);

    // E44.04: a session that wants the real-screen engine but has no approved
    // take-over gets the approval card now when the user explicitly asked for
    // the real screen / a co-work session; other fallback paths (Windows v1,
    // auto-global chats) ask lazily on their first turn (sendToSession).
    if (m_realScreenWanted.contains(row.id) && (explicitTakeOver || isCoworker)) {
        m_realScreenAsked.insert(row.id);
        QString tErr;
        requestTakeOver(row.id, &tErr);
    }

    // Session is now fully live (persisted + brain wired). Surface it everywhere:
    // signal the apps to OPEN/FOCUS this session's chat. This fires on the SINGLE
    // shared success exit so it covers BOTH the control-WS caller path and the
    // scheduler path; all early-error returns are above this point.
    // TOP-LEVEL sessions only: a subagent CHILD session is internal — it renders
    // inside its parent chat's sub-agent tree. Fanning children out here raised
    // windows and pushed a "New session" notification to every phone PER dispatched
    // subagent (part of the jarvis#72 "chats keep popping out as subagents" mess).
    if (row.parentSessionId.isEmpty() && standingBotId.isEmpty() && !isExecutiveSetup(row)) {
        broadcastSessionOpened(row.id, row.title);  // control-WS fan-out (desktop)
        emit sessionOpened(row.id, row.title);      // device-WS + FCM fan-out (phone)
    }

    // SessionStart hook — top-level sessions only (a child session = a subagent).
    // Any additionalContext is stashed and prepended to the session's FIRST turn
    // (drained in sendToSession). No-op unless a SessionStart hook is configured.
    if (parentSessionId.isEmpty()) {
        QJsonObject hin;
        hin.insert(QStringLiteral("session_id"), row.id);
        hin.insert(QStringLiteral("source"), QStringLiteral("startup"));
        const HookOutcome ho = m_hooks.run(QStringLiteral("SessionStart"), hin,
                                           QStringLiteral("startup"));
        if (!ho.injectedContext.isEmpty())
            m_hookSessionContext.insert(row.id, ho.injectedContext);
    }
    return row.id;
}

QString ControlServer::subagentSummary(const QString &sessionId)
{
    // The child's LAST assistant message — which (per the dispatch instruction) is a
    // concise summary of what it did + the result.
    QString last;
    for (const StoredEvent &e : m_store.listEvents(sessionId)) {
        const QJsonObject o = e.ev.toJson();
        if (o.value(QStringLiteral("kind")).toString() == QStringLiteral("message") &&
            o.value(QStringLiteral("role")).toString() == QStringLiteral("assistant")) {
            const QString t = o.value(QStringLiteral("text")).toString();
            if (!t.trimmed().isEmpty())
                last = t;
        }
    }
    return last;
}

void ControlServer::wakeParentForSubagent(const QString &childSid)
{
    // One-shot: only the FIRST trigger (final OR turnFinished) wakes the parent.
    if (!m_subagentPendingWake.contains(childSid))
        return;
    // DEFER if a turn is already queued for this child (agent_send steered it
    // while it was busy — see sendToSession's m_pendingTurns.insert). Without
    // this, THIS turn's Final event would consume the one-shot wake before the
    // queued turn even starts, so the queued turn's own completion would later
    // find m_subagentPendingWake already empty and silently never notify the
    // parent (Codex review, PR #132). The queued turn's own Final event will
    // retry this call once it eventually finishes, by which time it will have
    // been dequeued (drained in the post-turn cleanup right after this event).
    if (m_pendingTurns.contains(childSid))
        return;
    const QString parentSid = m_subagentPendingWake.take(childSid);
    // E13.02: a worker lives for its task; done = archived (memory stays).
    if (const auto w = botRowOf(childSid); w && w->kind == QStringLiteral("worker"))
        m_team.setArchived(w->id, true);
    const bool parentOk = m_store.get(parentSid).has_value();
    qInfo("jarvisd: subagent %s done -> waking parent %s (parentOk=%d)",
          qPrintable(childSid), qPrintable(parentSid), int(parentOk));
    if (!parentOk)
        return;
    const auto row = m_store.get(childSid);
    const QString label = (row && !row->agent.isEmpty()) ? row->agent
                                                          : QStringLiteral("subagent");
    const QString state = row ? row->state : QStringLiteral("done");

    // SubagentStop hook (observational): matchKey = the agent type. No-op unless
    // configured.
    {
        QJsonObject hin;
        hin.insert(QStringLiteral("session_id"), childSid);
        hin.insert(QStringLiteral("parent_session_id"), parentSid);
        hin.insert(QStringLiteral("agent_type"), label);
        hin.insert(QStringLiteral("stop_reason"), state);
        m_hooks.run(QStringLiteral("SubagentStop"), hin, label);
    }

    QString summary = subagentSummary(childSid);
    if (summary.trimmed().isEmpty())
        summary = QStringLiteral("(the subagent returned no text — check its session)");
    const QString wake = QStringLiteral(
        "[SUBAGENT DONE] Your subagent \"%1\" (session %2) finished — status: %3.\n"
        "Its summary / result:\n%4\n\nReview this result and continue the task "
        "(you can call agent_result(\"%2\") for the full details).")
        .arg(label, childSid, state, summary);
    QString werr;
    // sendToSession queues if the parent is still busy (flushed on its turn end),
    // so the main agent is pinged whether it waited or kept working.
    if (!sendToSession(parentSid, wake, {}, &werr))
        qWarning("jarvisd: subagent wake send failed: %s", qPrintable(werr));
}

void ControlServer::onTurnFinished(const QString &sessionId)
{
    // The user hit Stop: this turn-end is the cancellation itself, not completion.
    // Do NOT wake a parent, replay a held turn, auto-continue a goal, or resolve a
    // queue item as "done" -- just clear the per-turn guardrail state.
    if (m_userStopped.contains(sessionId)) {
        m_inboxWakes.remove(sessionId);
        m_toolLoop.remove(sessionId);
        m_lastToolCall.remove(sessionId);
        m_toolLoopWarned.remove(sessionId);
        m_toolLoopStopping.remove(sessionId);
        m_pendingTurns.remove(sessionId);
        return;
    }
    finishInboxWake(sessionId);

    if (const auto row = m_store.get(sessionId); row && isExecutiveSetup(*row)) {
        if (row->state == QStringLiteral("running"))
            m_store.updateState(sessionId, QStringLiteral("idle"));
        publishOnboarding();
        return;
    }

    // Backup wake trigger (the primary is the `final` event in onBrainEvent).
    wakeParentForSubagent(sessionId);

    // Tool-loop guardrail state is per-turn: a fresh turn starts a fresh window
    // (cross-turn loops are still caught by the churn counter within each turn).
    m_toolLoop.remove(sessionId);
    m_lastToolCall.remove(sessionId);
    m_toolLoopWarned.remove(sessionId);
    m_toolLoopStopping.remove(sessionId); // the turn ended — disarm the deferred cancel

    // Post-turn self-improvement review (jarvis#76 item 8): a cheap async
    // auxiliary model call decides whether anything from the finished turn is
    // worth persisting to long-term memory. Top-level sessions only (subagent
    // turns are isolated task runs) and strictly opt-in.
    if (auto r = m_store.get(sessionId);
        r && r->parentSessionId.isEmpty()
        && m_settings.selfImprove() == QStringLiteral("on")) {
        firePostTurnReview(sessionId);
    }

    // Persistent-goal auto-continuation (jarvis#76 item 9): while a goal is set
    // and the continuation budget allows, re-wake the session so it keeps
    // working unattended. Deferred one tick so the brain fully settles first.
    if (auto r = m_store.get(sessionId);
        r && r->parentSessionId.isEmpty()
        && m_settings.autoContinue() != QStringLiteral("off")
        && !r->goals.trimmed().isEmpty()
        && r->state != QStringLiteral("error")
        && !m_pendingTurns.contains(sessionId)
        && !m_queueItemBySession.contains(sessionId)) {
        // "capped" bounds an unattended run to 3 continuations per real user
        // turn; "on" keeps a generous safety ceiling so a never-met goal can't
        // loop forever. The count resets on every real session.send.
        const int cap = m_settings.autoContinue() == QStringLiteral("capped") ? 3 : 25;
        if (r->continuationCount < cap) {
            m_store.setContinuationCount(sessionId, r->continuationCount + 1);
            const QString goal = r->goals.trimmed();
            const int n = r->continuationCount + 1;
            m_audit.record(QStringLiteral("session.auto_continue"), true,
                           QStringLiteral("low"),
                           QStringLiteral("continuation %1/%2").arg(n).arg(cap),
                           sessionId);
            QTimer::singleShot(0, this, [this, sessionId, goal, n, cap] {
                if (!m_store.get(sessionId))
                    return;
                QString err;
                sendToSession(sessionId, QStringLiteral(
                    "[AUTO-CONTINUE %1/%2] Your active goal is not marked complete "
                    "yet:\n%3\n\nContinue working toward it now. If the goal IS "
                    "complete, say so and call set_goal with an empty string to "
                    "clear it and stop these continuations.")
                    .arg(n).arg(cap).arg(goal), {}, &err);
            });
        } else {
            qInfo("jarvisd: auto-continue cap reached for session %s (%d)",
                  qPrintable(sessionId), r->continuationCount);
        }
    }

    // Work-queue worker finished its turn (jarvis#76 item 7): resolve the item.
    // A queued pending turn (e.g. a guardrail nudge) keeps the item running —
    // it only resolves when the session truly goes quiet.
    if (m_queueItemBySession.contains(sessionId) &&
        !m_pendingTurns.contains(sessionId)) {
        const QString itemId = m_queueItemBySession.take(sessionId);
        const auto row = m_store.get(sessionId);
        const bool failed = row && row->state == QStringLiteral("error");
        const QString summary = subagentSummary(sessionId);
        m_kanban.updateStatus(itemId,
                              failed ? QStringLiteral("error") : QStringLiteral("done"),
                              sessionId, summary);
        noteTaskEpisode(sessionId, itemId, m_kanban.get(itemId) ? m_kanban.get(itemId)->title : itemId,
                        summary, failed); // E16.03
        // E06.05: a finished task frees its worktree lock (the checkout stays
        // for review; an error keeps the lock so a retry continues there).
        if (!failed)
            m_worktrees.release(itemId, /*removeCheckout=*/false);
        m_notify.taskDone(QStringLiteral("Work item done: ") +
                          (m_kanban.get(itemId) ? m_kanban.get(itemId)->title : itemId));
        qInfo("jarvisd: work item %s finished (%s)", qPrintable(itemId),
              failed ? "error" : "done");
    }

    // Stop hook (observational): the agent finished responding. Fire for the main
    // agent only (a child's completion is a SubagentStop). No-op unless configured.
    if (auto r = m_store.get(sessionId); r && r->parentSessionId.isEmpty()) {
        QJsonObject hin;
        hin.insert(QStringLiteral("session_id"), sessionId);
        m_hooks.run(QStringLiteral("Stop"), hin);
    }

    if (!m_pendingTurns.contains(sessionId))
        return;
    const HeldTurn pending = m_pendingTurns.take(sessionId);
    QString err;
    // Re-enter the normal send path (injection gate + memory prefetch re-applied).
    if (!sendToSession(sessionId, pending.text, pending.images, &err, pending.source, pending.scheduleId,
                       false, pending.messageId, pending.clientTimeZone))
        qWarning("jarvisd: queued turn for %s failed: %s", qPrintable(sessionId), qPrintable(err));
}

// Post-turn self-improvement review (jarvis#76 item 8): after a top-level turn
// finishes, a CHEAP async model call (mistral-small, same key generateSessionTitle
// uses) reviews the exchange and — only when there is a genuinely reusable fact
// or lesson — writes ONE concise memory. Never injects into the session, never
// blocks, silently no-ops without a key (matching the title generator).
void ControlServer::firePostTurnReview(const QString &sessionId)
{
    const QString key = m_settings.apiKey(QStringLiteral("mistral"));
    if (key.isEmpty())
        return;

    // Last few turns, clipped: the review only needs the gist.
    QString transcript;
    const auto events = m_store.listEvents(sessionId, 10);
    for (const StoredEvent &se : events) {
        if (se.ev.kind != NormalizedBrainEvent::Kind::Message)
            continue;
        const QString role = se.ev.fields.value(QStringLiteral("role")).toString();
        QString t = se.ev.fields.value(QStringLiteral("text")).toString().simplified();
        // Daemon-injected turns ride the user role on the wire — never let the
        // reviewer mistake them for something the human actually said.
        if (t.startsWith(QStringLiteral("[TOOL LOOP")) ||
            t.startsWith(QStringLiteral("[AUTO-CONTINUE")) ||
            t.startsWith(QStringLiteral("[SUBAGENT DONE")) ||
            t.startsWith(QStringLiteral("[WORK QUEUE")))
            continue;
        if (t.size() > 400)
            t = t.left(400) + QStringLiteral("…");
        transcript += role + QStringLiteral(": ") + t + QLatin1Char('\n');
    }
    if (transcript.trimmed().isEmpty())
        return;

    if (!m_reviewNam)
        m_reviewNam = new QNetworkAccessManager(this);

    QJsonArray msgs;
    QJsonObject sys;
    sys.insert(QStringLiteral("role"), QStringLiteral("system"));
    sys.insert(QStringLiteral("content"), QStringLiteral(
        "You review a finished AI-assistant turn and decide if it produced ONE "
        "durable fact, user preference, or lesson worth saving to long-term "
        "memory (something useful in FUTURE conversations — not task chatter). "
        "Reply with ONLY that concise fact (max 200 chars, no preamble), or the "
        "single word NOTHING."));
    msgs.append(sys);
    QJsonObject usr;
    usr.insert(QStringLiteral("role"), QStringLiteral("user"));
    usr.insert(QStringLiteral("content"), transcript.left(2400));
    msgs.append(usr);

    QJsonObject body;
    body.insert(QStringLiteral("model"), QStringLiteral("mistral-small-latest"));
    body.insert(QStringLiteral("max_tokens"), 96);
    body.insert(QStringLiteral("temperature"), 0.2);
    body.insert(QStringLiteral("messages"), msgs);

    QNetworkRequest rq(QUrl(QStringLiteral("https://api.mistral.ai/v1/chat/completions")));
    rq.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    rq.setRawHeader("Authorization", QByteArray("Bearer ") + key.toUtf8());
    QNetworkReply *reply =
        m_reviewNam->post(rq, QJsonDocument(body).toJson(QJsonDocument::Compact));
    connect(reply, &QNetworkReply::finished, this, [this, reply, sessionId]() {
        reply->deleteLater();
        if (reply->error() != QNetworkReply::NoError)
            return;
        const QJsonObject o = QJsonDocument::fromJson(reply->readAll()).object();
        const QJsonArray choices = o.value(QStringLiteral("choices")).toArray();
        if (choices.isEmpty())
            return;
        QString fact = choices.first().toObject()
                           .value(QStringLiteral("message")).toObject()
                           .value(QStringLiteral("content")).toString().trimmed();
        if (fact.isEmpty() || fact.compare(QStringLiteral("NOTHING"), Qt::CaseInsensitive) == 0)
            return;
        if (fact.size() > 240)
            fact = fact.left(240);
        const QString id = m_memory.add(
            fact, {QStringLiteral("auto"), QStringLiteral("review")});
        if (!id.isEmpty()) {
            m_audit.record(QStringLiteral("memory.self_improve"), true,
                           QStringLiteral("low"), fact.left(120), sessionId);
            qInfo("jarvisd: self-improve review saved a memory (%s)", qPrintable(id));
        }
    });
}

void ControlServer::generateSessionTitle(const QString &sessionId, const QString &seed)
{
    // Cheap, async, model-generated title from the first user message — reuses the
    // Mistral key (already configured for voice). Replaces the truncated placeholder.
    const QString key = m_settings.apiKey(QStringLiteral("mistral"));
    if (key.isEmpty() || seed.trimmed().isEmpty() || m_titleGenStarted.contains(sessionId))
        return;
    m_titleGenStarted.insert(sessionId);
    if (!m_titleNam)
        m_titleNam = new QNetworkAccessManager(this);

    QJsonArray msgs;
    QJsonObject sys;
    sys.insert(QStringLiteral("role"), QStringLiteral("system"));
    sys.insert(QStringLiteral("content"),
               QStringLiteral("Generate a concise 3-5 word Title Case title for a chat that "
                              "begins with the user's message. Reply with ONLY the title — no "
                              "quotes, no trailing punctuation."));
    msgs.append(sys);
    QJsonObject usr;
    usr.insert(QStringLiteral("role"), QStringLiteral("user"));
    usr.insert(QStringLiteral("content"), seed.left(400));
    msgs.append(usr);

    QJsonObject body;
    body.insert(QStringLiteral("model"), QStringLiteral("mistral-small-latest"));
    body.insert(QStringLiteral("max_tokens"), 16);
    body.insert(QStringLiteral("temperature"), 0.3);
    body.insert(QStringLiteral("messages"), msgs);

    QNetworkRequest rq(QUrl(QStringLiteral("https://api.mistral.ai/v1/chat/completions")));
    rq.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    rq.setRawHeader("Authorization", QByteArray("Bearer ") + key.toUtf8());
    QNetworkReply *reply =
        m_titleNam->post(rq, QJsonDocument(body).toJson(QJsonDocument::Compact));
    connect(reply, &QNetworkReply::finished, this, [this, reply, sessionId]() {
        reply->deleteLater();
        if (reply->error() != QNetworkReply::NoError)
            return;
        const QJsonObject o = QJsonDocument::fromJson(reply->readAll()).object();
        const QJsonArray choices = o.value(QStringLiteral("choices")).toArray();
        if (choices.isEmpty())
            return;
        QString title = choices.first().toObject()
                            .value(QStringLiteral("message")).toObject()
                            .value(QStringLiteral("content")).toString();
        title = title.remove(QLatin1Char('"')).remove(QLatin1Char('\n')).trimmed();
        while (!title.isEmpty() && (title.endsWith(QLatin1Char('.'))
               || title.endsWith(QLatin1Char('!')) || title.endsWith(QLatin1Char('?'))))
            title.chop(1);
        if (title.length() > 60)
            title = title.left(57).trimmed() + QStringLiteral("…");
        if (!title.isEmpty() && m_store.get(sessionId))
            m_store.updateTitle(sessionId, title);  // shows on the Sessions list
    });
}

bool ControlServer::sendToSession(const QString &sessionId, const QString &text,
                                  const QStringList &images, QString *err,
                                  const QString &turnSource, const QString &scheduleId, bool setupRetry,
                                  const QString &messageId, const QString &clientTimeZone)
{
    if (!messageId.isEmpty() && m_store.hasUserMessage(sessionId, messageId))
        return true;
    const bool inboxWake = turnSource == QStringLiteral("inbox");
    const bool workspaceConflictPrompt = (inboxWake || turnSource == QStringLiteral("event")) && isWorkspaceConflictPrompt(text);
    const QString turnZone = turnSource == QStringLiteral("user") && clientTimeZone.size() <= 80
        && Scheduler::validTz(clientTimeZone) ? clientTimeZone : QString();
    // E07.05: no new turn of any kind (user, phone, scheduler, queue, subagent
    // wake, auto-continue) while the emergency stop is engaged.
    if (m_emergency.isEngaged()) {
        if (err)
            *err = QStringLiteral("emergency stop is engaged; call emergency.resume first");
        return false;
    }
    const auto makeUserEvent = [&](const QString &visibleText) {
        auto event = NormalizedBrainEvent::message(QStringLiteral("user"), visibleText);
        if (!messageId.isEmpty())
            event.fields.insert(QStringLiteral("message_id"), messageId);
        return event;
    };
    const auto setupRow = m_store.get(sessionId);
    if (setupRow && isExecutiveConversation(*setupRow) && setupRow->standingBotId != QStringLiteral("exec")) {
        if (err)
            *err = QStringLiteral("This setup transcript is archived. Open the permanent executive conversation.");
        return false;
    }
    const bool onboarding = setupRow && isExecutiveSetup(*setupRow);
    if (onboarding) {
        const QString actor = currentActor();
        const auto device = actor.startsWith(QStringLiteral("device:")) ? m_deviceReg.get(actor.mid(7)) : std::nullopt;
        if (actor != QStringLiteral("admin") && !(device && (device->role == QStringLiteral("client") ||
                                                            device->role == QStringLiteral("phone")))) {
            if (err)
                *err = QStringLiteral("Only the user can send a turn to executive setup.");
            return false;
        }
        if (!images.isEmpty() || (text.trimmed().isEmpty() && !setupRetry)) {
            if (err)
                *err = QStringLiteral("Send a text message in executive setup.");
            return false;
        }
        if (text.size() > 32000 || Redactor::redact(text) != text || MemoryStore::looksLikeCredential(text)) {
            if (err)
                *err = QStringLiteral("Use the secure settings to enter credentials and keep each message under 32,000 characters.");
            return false;
        }
    }
    const bool canonical = !m_store.standingBot(sessionId).isEmpty();
    if (canonical && !turnSource.isEmpty() && m_injectionHeld.contains(sessionId)) {
        if (err)
            *err = QStringLiteral("This conversation is waiting for an approval.");
        return false;
    }
    // Any new send (user, phone, scheduler, subagent) re-arms the session after a Stop.
    m_userStopped.remove(sessionId);
    if (canonical && !onboarding && !syncStandingModel(sessionId, err))
        return false;
    const auto phaseChanged = [&] {
        if (!setupRow || setupRow->standingBotId != QStringLiteral("exec") ||
            onboarding == isActiveOnboarding(sessionId))
            return false;
        if (err)
            *err = QStringLiteral("Setup mode changed while the desktop was starting. Send the message again.");
        return true;
    };
    // The permanent executive can already have a live adapter when the user
    // enables its desktop or changes setup phase. Provision from the current
    // session and policy before that adapter negotiates its next catalog.
    const bool executive = setupRow && setupRow->standingBotId == QStringLiteral("exec");
    if (executive && m_settings.letJarvisUseComputer() && !m_agentDesktops.has(sessionId) &&
        !m_autoComputerSessions.contains(sessionId) && !m_autoGlobalEngineSessions.contains(sessionId)) {
        const auto current = m_store.get(sessionId);
        const Brain *live = m_brains.value(sessionId);
        const auto builtin = m_mcp ? m_mcp->get(McpRegistry::builtinId()) : std::nullopt;
        if (current && builtin && builtin->enabled && (!live || !live->isBusy()) && brainCanUseDesktop(*current)) {
            provisionAutoComputerDesktop(*current);
            if (live && m_agentDesktops.has(sessionId))
                m_pendingComputerUseRebind.insert(sessionId);
        }
    }
    if (phaseChanged())
        return false;
    Brain *brain = m_brains.value(sessionId, nullptr);
    if (!brain) {
        // No LIVE brain (the daemon restarted, or this is an OLD session the user
        // just opened from the Sessions list). RESUME it: re-spawn a brain so the
        // user can keep talking instead of hitting "inactive session". The on-disk
        // transcript is shown by the app; the fresh brain continues the thread.
        if (auto row = m_store.get(sessionId)) {
            // Codex review (PR #130): this used to always pass EMPTY overrides,
            // so a resumed session's computer-use silently vanished (in-memory
            // tracking sets don't survive a restart) until deleted and
            // recreated. Reconstruct the same need createSession() would have
            // determined — the exact original `target` isn't persisted on
            // SessionRow, so an explicit target="real" take-over resumes as an
            // auto-computer session instead; rare and not harmful.
            const bool isCoworkerResume = (row->profile == QStringLiteral("coworker"));
            const bool wantsComputerUseResume = isCoworkerResume ||
                (m_settings.letJarvisUseComputer() && brainCanUseDesktop(*row) &&
                 (row->targetRef.isEmpty() || isExecutiveConversation(*row)));
            if (wantsComputerUseResume && !m_agentDesktops.has(sessionId) &&
                !m_autoComputerSessions.contains(sessionId) && !m_autoGlobalEngineSessions.contains(sessionId))
                provisionAutoComputerDesktop(*row);
            if (phaseChanged())
                return false;
            QString cwd = m_sessionCwd.value(sessionId);
            if (!row->standingBotId.isEmpty()) {
                if (const auto bot = m_team.bot(row->standingBotId)) {
                    if (cwd.isEmpty())
                        cwd = bot->workspaceRoot;
                    if (!row->agent.isEmpty() && !m_sessionAgentPrompt.contains(sessionId))
                        if (const auto agent = m_agents.get(bot->slug))
                            m_sessionAgentPrompt.insert(sessionId, agent->systemPrompt);
                }
            }
            brain = makeBrain(*row, cwd);
            if (brain) {
                if (!cwd.isEmpty())
                    m_sessionCwd.insert(sessionId, cwd);
                connect(brain, &Brain::event, this, &ControlServer::onBrainEvent);
                connect(brain, &Brain::turnFinished, this, &ControlServer::onTurnFinished);
                m_brains.insert(sessionId, brain);
                m_store.updateState(sessionId, QStringLiteral("idle"));
            }
        }
    }
    if (!brain) {
        if (err)
            *err = QStringLiteral("unknown or inactive session: ") + sessionId;
        return false;
    }

    // E44.04: lazily ask for the real-screen take-over the first time a session
    // that wants the global engine (Windows v1 / auto-global chat) is used.
    if (!onboarding && m_realScreenWanted.contains(sessionId) && !realScreenApproved(sessionId) &&
        !m_realScreenAsked.contains(sessionId)) {
        m_realScreenAsked.insert(sessionId);
        QString tErr;
        requestTakeOver(sessionId, &tErr);
    }

    // BATTERY (re-provision): if this session's auto agent-desktop was idle-torn-
    // down while you weren't watching, bring it back NOW — at its RESERVED port +
    // bearer, so the brain's baked MCP config still resolves and computer-use just
    // works again. ensure() is a no-op if the desktop is already up.
    if ((m_autoComputerSessions.contains(sessionId) || m_explicitServerDesktops.contains(sessionId)) &&
        !m_agentDesktops.has(sessionId)) {
        const bool suspended = m_agentDesktops.info(sessionId).suspended;
        const QPointer<Brain> preparing(brain);
        QString deskErr;
        const auto desk = ensureAgentDesktop(sessionId, &deskErr);
        if (phaseChanged())
            return false;
        if (!preparing || m_brains.value(sessionId) != preparing.data()) {
            if (err)
                *err = QStringLiteral("The conversation changed while the desktop was starting.");
            return false;
        }
        if (desk.up)
            m_pendingComputerUseRebind.insert(sessionId);
        if (suspended && !desk.up) {
            if (err)
                *err = deskErr;
            return false;
        }
    }
    // Codex review (PR #130): a brain constructed while its desktop was
    // transiently busy (createSession()'s sandbox_busy branch) has NO
    // computer-use MCP baked in — codex/claude fix their config at spawn, so
    // bringing the desktop up above isn't enough for an ALREADY-LIVE brain
    // object. One-time REBIND: the first time we find the desktop actually up
    // for one of these (and the brain isn't mid-turn — never destroy a busy
    // one), tear down + reconstruct it with the now-available overrides,
    // exactly as createSession() would have done if ensure() had succeeded
    // the first time.
    if (m_pendingComputerUseRebind.contains(sessionId) && m_agentDesktops.has(sessionId) &&
        !brain->isBusy()) {
        if (auto row = m_store.get(sessionId)) {
            Brain *rebuilt = makeBrain(*row, m_sessionCwd.value(sessionId));
            if (rebuilt) {
                brain->disconnect();
                brain->deleteLater();
                connect(rebuilt, &Brain::event, this, &ControlServer::onBrainEvent);
                connect(rebuilt, &Brain::turnFinished, this, &ControlServer::onTurnFinished);
                m_brains.insert(sessionId, rebuilt);
                brain = rebuilt;
                qInfo("jarvisd: rebound %s's brain with computer-use now that its "
                      "agent desktop is up (was transiently busy at creation)",
                      qPrintable(sessionId));
                // Code-review finding (PR #132): the rebuilt Brain's
                // Options::systemPromptAppend starts EMPTY, but guide/
                // policyPreamble below are only computed once per session
                // (gated by m_policyGuided/m_coworkGuided) — without clearing
                // those flags here, they stay empty forever on every turn
                // after this rebind, so setSystemPromptAppend() is never
                // called again on the new brain and it silently loses its
                // identity/permission/mode/plan-tools clauses and co-work
                // guide for the rest of the session. Clearing them makes the
                // preamble recompute and redeliver on THIS very turn below.
                m_policyGuided.remove(sessionId);
                m_coworkGuided.remove(sessionId);
            }
        }
        m_pendingComputerUseRebind.remove(sessionId);
    }
    // Codex review (PR #130): a Claude brain's --disallowedTools (Plan Mode's
    // native-tool block, applied alongside the MCP-side policy.py gate) are
    // baked in at construction. plan.enter/plan.exit/plan.approve mark this
    // session in m_pendingPlanModeRebind (markPlanRebindIfClaudeLive) when
    // they fire — always mid-turn, since they're themselves MCP tool calls,
    // so they can't rebuild the brain that's currently running them. Rebind
    // the first time it's next found idle so the restriction (or its lifting)
    // actually takes effect, instead of only the next NEW session/restart.
    // E44.04: the same rebuild also applies a take-over change (approve -> the
    // real-screen engine appears; release -> it is removed).
    if ((m_pendingPlanModeRebind.contains(sessionId) ||
         m_pendingTakeOverRebind.contains(sessionId)) &&
        !brain->isBusy()) {
        if (auto row = m_store.get(sessionId)) {
            if (Brain *rebuilt = makeBrain(*row, m_sessionCwd.value(sessionId))) {
                brain->disconnect();
                brain->deleteLater();
                connect(rebuilt, &Brain::event, this, &ControlServer::onBrainEvent);
                connect(rebuilt, &Brain::turnFinished, this, &ControlServer::onTurnFinished);
                m_brains.insert(sessionId, rebuilt);
                brain = rebuilt;
                qInfo("jarvisd: rebound %s's brain to apply its current Plan-mode "
                      "restriction", qPrintable(sessionId));
                // Same fix as the computer-use rebind above: force the one-time
                // preamble (identity/permission/mode/plan-tools clauses, co-work
                // guide) to recompute and redeliver via setSystemPromptAppend()
                // on THIS turn, since the freshly rebuilt brain's
                // Options::systemPromptAppend starts empty and would otherwise
                // never be populated again for the rest of the session.
                m_policyGuided.remove(sessionId);
                m_coworkGuided.remove(sessionId);
            }
        }
        m_pendingPlanModeRebind.remove(sessionId);
        m_pendingTakeOverRebind.remove(sessionId);
    }
    m_deskLastActive.insert(sessionId, QDateTime::currentMSecsSinceEpoch());
#ifdef Q_OS_LINUX
    m_agentDesktops.touchSession(sessionId);
#endif

    // If the brain is mid-turn (or winding down after the `final` event), QUEUE
    // this turn and flush it on turnFinished — never reject the user's message.
    // Only the newest queued turn is kept (a rapid double-send coalesces).
    if (brain->isBusy()) {
        if (inboxWake || onboarding || (canonical && m_pendingTurns.contains(sessionId))) {
            if (err)
                *err = QStringLiteral("This conversation already has a queued message.");
            return false;
        }
        m_pendingTurns.insert(sessionId, HeldTurn{text, images, turnSource, scheduleId, messageId, turnZone});
        if (canonical)
            syncHeldQueues();
        return true;
    }

    if (!turnZone.isEmpty())
        m_clientTimeZones.insert(sessionId, turnZone);

    // Assign the new intent only when its turn starts; a message arriving on
    // another device must not alter the permissions of the in-flight turn.
    if (canonical && !turnSource.isEmpty()) {
        m_sessionSchedule.remove(sessionId);
        noteIntent(sessionId, text, inboxWake ? QStringLiteral("event") : turnSource, scheduleId);
    }

    // PROMPT-INJECTION GATING (BUILD_SPEC): scan the user turn (+ any page/
    // screenshot text the daemon can see) before it reaches the brain. For an
    // ApiBrain session a risky turn BLOCKS here — we emit an approval event and
    // do not send until approval.respond arrives. For CLI brains this only
    // audits (they run their own tool loop and can't be intercepted mid-loop).
    QString brainName;
    bool isSubagent = false;
    if (auto row = m_store.get(sessionId)) {
        brainName = row->brain;
        // A SUBAGENT (a child session) is ISOLATED: it gets ONLY its own system
        // prompt + the task its parent gave it — no shared Jarvis memory, no co-work
        // preamble, and it doesn't write back into the shared memory.
        isSubagent = !row->parentSessionId.isEmpty();
    }
    if (gateForInjection(sessionId, brainName, text)) {
        // Blocked: hold the turn (text+images) until the approval flips it
        // through via approval.respond("inject-<id>").
        m_injectionHeld.insert(sessionId, HeldTurn{text, images, turnSource, scheduleId, messageId, turnZone});
        if (err)
            *err = QStringLiteral("blocked pending injection approval");
        // Not an error to the caller — the approval card carries the next step.
        return true;
    }

    // Claude-Code-style UserPromptSubmit hook — can BLOCK the turn (exit 2 /
    // decision:block) or inject additionalContext. Skipped for subagents (their
    // isolated task is not a user prompt). Also drains any SessionStart context
    // captured at session creation, once, on this first turn.
    QString hookContext;
    if (!isSubagent) {
        QJsonObject hin;
        hin.insert(QStringLiteral("session_id"), sessionId);
        hin.insert(QStringLiteral("user_prompt"), text);
        const HookOutcome ho = m_hooks.run(QStringLiteral("UserPromptSubmit"), hin);
        if (ho.blocked) {
            m_store.updateState(sessionId, QStringLiteral("idle"));
            if (err)
                *err = ho.blockReason.isEmpty()
                           ? QStringLiteral("blocked by a UserPromptSubmit hook")
                           : ho.blockReason;
            return false;
        }
        hookContext = ho.injectedContext;
        if (m_hookSessionContext.contains(sessionId)) {
            const QString sc = m_hookSessionContext.take(sessionId);
            if (!sc.isEmpty())
                hookContext = sc + (hookContext.isEmpty() ? QString()
                                                          : QStringLiteral("\n")) + hookContext;
        }
    }

    m_store.updateState(sessionId, QStringLiteral("running"));

    // Auto-title an untitled session from its FIRST user message so the Sessions
    // list isn't a wall of "Untitled session". Only sets it while still untitled.
    if (auto row = m_store.get(sessionId);
        !workspaceConflictPrompt && row && (row->title.isEmpty() || row->title == QStringLiteral("Untitled session"))) {
        QString t = text.trimmed();
        t.replace(QLatin1Char('\n'), QLatin1Char(' '));
        if (t.length() > 48)
            t = t.left(47).trimmed() + QStringLiteral("…");
        if (!t.isEmpty())
            m_store.updateTitle(sessionId, t);   // immediate placeholder
        // ...and kick off a model-generated title to replace it (async, cheap).
        generateSessionTitle(sessionId, text);
    }

    // Persist the USER's turn to history so it replays on reload. Brain events are
    // persisted via onBrainEvent; WITHOUT this the user's own message is never
    // stored, so a reopened session shows only the assistant's side.
    const QString visibleText = text.isEmpty() && !images.isEmpty()
                                    ? QStringLiteral("Attached %1 image(s)").arg(images.size())
                                    : text;
    const auto userEvent = makeUserEvent(visibleText);
    if (!setupRetry && !workspaceConflictPrompt && !inboxWake) {
        if (!canonical && messageId.isEmpty())
            m_store.appendEvent(sessionId, userEvent);
        else if (publishLifecycleEvent(sessionId, userEvent) < 0 && !messageId.isEmpty()) {
            m_store.updateState(sessionId, QStringLiteral("idle"));
            if (err)
                *err = QStringLiteral("Could not save the user message.");
            return false;
        }
    }

    // Memory PREFETCH (HERMES_FEATURES §1): prepend a relevant-memory block so the
    // model has context. SKIPPED for a subagent — it must NOT inherit the main
    // agent's memory; it only gets its own prompt + task.
    QString effectiveText = text;
    if (!isSubagent) {
        // E16.06: the context compiler replaces the old prefetch block — a
        // bounded, layered, ACL'd block with only what this brain thread
        // doesn't already have (E16.07), recorded in memory_usage.
        const QString memBlock = compileTurnContext(sessionId, text);
        if (!memBlock.isEmpty())
            effectiveText = memBlock + QStringLiteral("\n---\n") + text;
        // Active-goal reminder (jarvis#76 item 9): a session with a persistent
        // goal always sees it, so multi-turn work stays on target. Auto-continue
        // wakes carry the goal themselves; this covers manual turns too.
        // NOTE: the real wake text is "[AUTO-CONTINUE n/cap] ..." — match the
        // OPEN prefix, not a closed "[AUTO-CONTINUE]" literal that never hits.
        if (auto gr = m_store.get(sessionId); gr && !gr->goals.trimmed().isEmpty()
            && !text.startsWith(QStringLiteral("[AUTO-CONTINUE"))) {
            effectiveText = QStringLiteral("[ACTIVE GOAL] ") + gr->goals.trimmed() +
                            QStringLiteral("\n---\n") + effectiveText;
        }
    }
    // Hook-injected context (UserPromptSubmit + SessionStart additionalContext)
    // rides at the very front so the model sees it as a system reminder.
    if (!hookContext.isEmpty())
        effectiveText = QStringLiteral("[HOOK CONTEXT]\n") + hookContext +
                        QStringLiteral("\n---\n") + effectiveText;

    // ONE-TIME policy preamble: the permission_level + agent_mode + trust-policy
    // clauses must reach the model on turn 1 of EVERY non-subagent session —
    // independent of whether an agent desktop is provisioned (the screen-targeting
    // co-work guide below stays gated on that). Fires once per session.
    QString policyPreamble;
    if (!isSubagent && !m_policyGuided.contains(sessionId)) {
        m_policyGuided.insert(sessionId);
        // Trust policies (jarvis#71): tell the model the enforced rules up
        // front so it plans around them instead of discovering them by being
        // blocked at the tool layer. Reload first — the file is edited live
        // from Settings on any surface.
        m_trustPolicies.load();
        policyPreamble = permissionPolicyClause() + modePolicyClause() +
                         planToolsClause() + m_trustPolicies.preambleClause();
    }

    // ONE-TIME co-work guidance: the first turn a session has computer-use, teach
    // the model the screen-targeting contract + the ASK-WHEN-AMBIGUOUS rule the
    // user asked for. Every computer-use tool takes a `which` arg: "agent" = the
    // model's own private nested desktop (default, watched on the Computer page);
    // "real" = the user's REAL screen (glowing banner shows). If the user doesn't
    // say whose screen, the model MUST ask_user first.
    //
    // ALSO fires for the auto-spawned-chat fallback (m_autoGlobalEngineSessions):
    // that path skips AgentDesktop::ensure() for latency (see createSession()) and
    // binds the SAME "computer_use" tool name straight to the GLOBAL engine — i.e.
    // the user's REAL screen, with no isolated desktop at all. Without this guide
    // the model never learns that, and when asked for "your own" / "an agent"
    // desktop it had nothing isolated to offer — it improvised by calling
    // workspace_create/switch_workspace against the real KDE session, which visibly
    // yanks the user's screen to a fresh empty virtual desktop (reported bug: "ask
    // for an agent desktop, it just moves my KDE screen to a new virtual desktop
    // instead of spinning up its own invisible sway thing"). The no-isolation
    // branch below tells the model the truth so it asks instead of faking it.
    QString guide;
    const bool autoGlobalEngine = m_autoGlobalEngineSessions.contains(sessionId) &&
                                  m_realScreenInjected.contains(sessionId);
    if (m_config.isServer() && m_agentDesktops.has(sessionId) && !m_coworkGuided.contains(sessionId)) {
        m_coworkGuided.insert(sessionId);
        guide = QStringLiteral("Your computer_use tools target your own isolated Cindro desktop. "
            "Discover the available tools before promising a desktop or device action. "
            "Use session_info for geometry. Use desktop_screenshot only to inspect the screen yourself.\n");
    } else if (!m_config.isServer() && !isSubagent && (m_agentDesktops.has(sessionId) || autoGlobalEngine) &&
               !m_coworkGuided.contains(sessionId)) {
        m_coworkGuided.insert(sessionId);
        // MSVC's classic preprocessor chokes on a bare #ifdef mid-argument-list
        // inside a macro call ("C2121: '#': invalid character") — hoist the
        // per-OS live-CPU example out to its own macro so QStringLiteral(...)
        // below only ever sees a plain token, never a directive.
#ifdef Q_OS_WIN
#define JARVIS_LIVE_CPU_CMD_EXAMPLE \
    "\"powershell -NoProfile -Command \\\"(Get-Counter " \
    "'\\Processor(_Total)\\% Processor Time').CounterSamples.CookedValue\\\"\", "
#else
#define JARVIS_LIVE_CPU_CMD_EXAMPLE \
    "\"top -bn1 | awk '/Cpu/{print 100-$8}'\", "
#endif
        // Windows-only engine tools (windows/engine/tools_windows.py) — same
        // macro-hoist as above so the per-OS text never puts a directive inside
        // QStringLiteral(...). Expands to "" on Linux (those tools don't exist there).
#ifdef Q_OS_WIN
#define JARVIS_WINDOWS_TOOLS_CLAUSE \
    "WINDOWS TOOLS (act like a person, not a teleporting cursor):\n" \
    "  * Drags: mouse_drag_smooth(from_x, from_y, to_x, to_y) presses, HOLDS, glides " \
    "and releases — use it for spreadsheet fill handles, selecting cell ranges, " \
    "resizing columns, drag-and-drop and sliders (plain mouse_drag can be too fast " \
    "for web apps). Read coordinates off the screenshot grid (coord_space='desktop').\n" \
    "  * mouse_click_ex: modifiers='shift' (extend a selection) / 'ctrl' (multi-select), " \
    "clicks=3 (select a line), hold_ms (long-press). key_down/key_up + mouse_down/" \
    "mouse_up for custom sequences (always release; input_release_all if stuck). " \
    "mouse_hover for tooltips/hover menus, scroll_smooth for a few rows at a time, " \
    "type_text_paced when a web editor drops characters, wait_for_screen_idle " \
    "instead of guessing sleeps.\n" \
    "  * EXCEL IS USUALLY A WEBSITE (Excel for the web in Chrome; same for Google " \
    "Sheets) — there is no Excel app to automate, so work it BY CELL ADDRESS: " \
    "sheet_goto('B7' / 'A1:D20' / 'Sheet2!C3') jumps via the Name Box; " \
    "sheet_read_range('A1:F40') returns exact values (never read numbers off a " \
    "screenshot); sheet_paste_table(rows, ref='B2') fills many cells in one paste " \
    "('=' values become formulas); sheet_set_cell('D2', '=B2*C2') for one cell; " \
    "sheet_active_cell shows the selected cell + formula bar; sheet_shortcut('fill_down' " \
    "/ 'bold' / 'insert_cells' / 'next_sheet' / ...) for named shortcuts. Fill handle, " \
    "column resize and range select by mouse: mouse_drag_smooth.\n" \
    "  * READ / CLICK BY TEXT: screen_ocr(window='Excel') reads on-screen text with " \
    "exact boxes; screen_find_text / click_text('Insert') click what you can read — " \
    "ribbon buttons, sheet tabs, menu items, cell values. window_screenshot('Excel') " \
    "captures just that window.\n" \
    "  * Native apps / dialogs / Settings / Explorer / desktop Office: ui_tree or " \
    "ui_find shows every control with its name and exact rect; act with ui_click / " \
    "ui_set_value / ui_toggle / ui_select instead of guessing pixels. Web page content: " \
    "prefer browser_snapshot + browser_* tools.\n" \
    "  * Only if DESKTOP Office is installed (office_status): excel_read_range / excel_write_range " \
    "/ excel_run, word_read / word_insert / word_find_replace / word_save_as, " \
    "ppt_list_slides / ppt_add_slide / ppt_set_text / ppt_export drive it exactly.\n" \
    "  * Windows: window_list / window_activate / window_set (move_resize, maximize), " \
    "app_launch('excel'|'chrome'|...), clipboard_get/clipboard_set all work here.\n"
#else
#define JARVIS_WINDOWS_TOOLS_CLAUSE ""
#endif
        const QString coworkClause = m_agentDesktops.has(sessionId)
            ? QStringLiteral(
                "[Cindro co-work — READ FIRST] You have TWO separate computer-use tool "
                "sets, plus ask_user, schedule_task, remember/recall/forget, create_skill.\n"
                "  * The \"real_screen\" tools operate the USER'S REAL screen + windows "
                "(what they physically see). A glowing \"Cindro is using this computer\" "
                "banner appears while you act there.\n"
                "  * The \"computer_use\" tools operate YOUR OWN private agent desktop (a "
                "separate screen the user watches on the Computer page). This is the DEFAULT.\n"
                "Pick the tool set by which SCREEN to use — do NOT pass a `which` "
                "argument (each set already targets the right screen; valid `which` "
                "values are only active/kde/agent, never \"real\").\n"
                "RULES:\n"
                "1) User explicitly says THEIR screen/computer/monitor -> use the "
                "real_screen tools.\n"
                "2) User says YOUR OWN / a new / the agent desktop -> use the "
                "computer_use tools.\n"
                "RESET: if your own agent desktop gets cluttered or an app is stuck, call "
                "desktop_reset to close every window on it and start fresh (it never touches "
                "the user's real screen).\n"
                "3) If they ask you to operate a computer or app but do NOT say whose "
                "screen (e.g. just \"open spotify\"), you MUST call ask_user(\"Use your "
                "real screen, or my own agent desktop?\", [\"My real screen\", \"Your own "
                "agent desktop\"]) FIRST, then use the matching tool set. Never guess.\n")
            : QStringLiteral(
                "[Cindro computer-use — READ FIRST] This session has ONLY ONE computer-use "
                "tool set (\"computer_use\"), and — unlike a co-work session — it is bound "
                "DIRECTLY to the USER'S REAL screen (what they physically see); there is NO "
                "isolated/private agent desktop provisioned here. A glowing \"Cindro is "
                "using this computer\" banner appears while you act.\n"
                "NEVER fake isolation: do NOT call workspace_create / switch_workspace (or "
                "any virtual-desktop trick) to try to give yourself \"your own\" desktop — "
                "on this session that only exists on the KDE/Sway HOST, so doing that yanks "
                "the user's REAL screen over to a fresh empty virtual desktop, which is "
                "confusing and destructive, not isolation.\n"
                "If the user asks for \"your own\" / \"an agent\" / \"a private\" desktop, "
                "you do not have one in this session — call ask_user to tell them plainly "
                "and offer to proceed on their real screen instead (a true isolated desktop "
                "needs a co-work session).\n"
                "Before ANY real-screen action the user did not explicitly ask for here, "
                "call ask_user first. Never guess.\n");
        const QString showingWorkClause = m_agentDesktops.has(sessionId)
            ? QStringLiteral(
                "The in-chat agent peek panel and the Computer page let the user watch your private desktop live. "
                "If they ask for a still image in chat, use computer_use__share_desktop_screenshot when available.\n")
            : QStringLiteral(
                "SHOWING YOUR WORK: this session has NO isolated agent desktop (see above) — "
                "desktop_screenshot here captures the user's REAL screen, not a private one. If "
                "asked to show/screenshot \"your desktop\", call ask_user first (per the rule "
                "above) rather than silently sending a capture of their real screen.\n");
        // E44.04: tell the model the truth when the real-screen tools are absent.
        const QString realScreenNote =
            (m_agentDesktops.has(sessionId) && !realScreenApproved(sessionId))
                ? QStringLiteral(
                      "NOTE (real screen): the real_screen tools are NOT connected right "
                      "now — the user has not approved a real-screen take-over for this "
                      "session. If the user wants you on THEIR screen, tell them to approve "
                      "a take-over (Computer page -> Take over); never try to reach their "
                      "screen any other way.\n")
                : QString();
        guide = coworkClause + realScreenNote + showingWorkClause
            + QStringLiteral(JARVIS_WINDOWS_TOOLS_CLAUSE) + QStringLiteral(
            "VMs / REMOTE DESKTOPS IN CHROME: a VM, remote desktop or canvas app open in one "
            "of the user's Chrome tabs (Proxmox/noVNC, Guacamole, SPICE, VMware consoles, "
            "...) is driven with the browser_* tools (in a co-work session: the real_screen "
            "set's browser_* tools — they act inside that tab only, no cursor takeover). "
            "browser_visual_inspect to LOOK (screenshot + surfaces), then browser_click_xy / "
            "browser_type_trusted / browser_key_press ('ctrl+alt+delete', 'win+r') / "
            "browser_drag_xy / browser_scroll_xy with x/y measured on that image; pass "
            "verify=true to get a fresh screenshot and confirm each step worked, and "
            "browser_visual_inspect(surface='s1') to zoom in and read console output. Never "
            "ask the user for coordinates.\n"
            "DRAG-AND-DROP WHERE TARGETS APPEAR MID-DRAG (highlighted slots, blue snap "
            "circles, drop zones that only show while the button is held): don't use "
            "browser_drag_xy; drag in steps instead — browser_mouse_down_xy on the item "
            "(holds the button), browser_mouse_move_xy toward the target (repeat as needed), "
            "browser_visual_inspect (or verify=true on the move) to SEE the targets, "
            "browser_mouse_move_xy onto the right one, then browser_mouse_up_xy to drop. "
            "browser_input_release frees a stuck button.\n"
            "VISUALS: whenever the user asks you to SHOW / DRAW / DISPLAY / VISUALIZE "
            "something (a chart, a list, a diagram, a card, \"show me a duck\"), you "
            "MUST CALL the render_widget tool with a JSON spec — it pops the widget on "
            "their Canvas/chat. Do NOT just describe it in words; actually render it.\n"
            "SENDING FILES: to deliver an existing file from your desktop, use send_file with its full path. "
            "For a new screenshot of your private desktop, use computer_use__share_desktop_screenshot if offered. "
            "Local paths, including Markdown image links to local files, do not deliver files to the user.\n"
            "MEMORY: when the user states a durable fact or preference (their name, how "
            "they like things done, project details, decisions), CALL remember to save "
            "it — and edit_memory / forget to keep it current. Use recall / list_memories "
            "to check what you already know before asking again.\n"
            "SKILLS: when you work out a repeatable procedure the user may want again, "
            "save it as a Cindro skill — but you MUST use the create_skill MCP TOOL "
            "(NOT your own CLI's skill files / not by writing to ~/.codex/skills or "
            "~/.claude/skills yourself). Only create_skill registers it in Cindro so it "
            "shows in the Skills tab and is invokable everywhere; a file you write "
            "directly will NOT appear. Use create_skill(name, description, body), "
            "edit_skill to refine, list_skills / get_skill to inspect, remove_skill to "
            "delete, skill_load(name, args) to load + run one. Build skills proactively when it "
            "helps — don't wait to be told.\n"
            "SKILLS-ON-MENTION: when the user sends a message that is a skill invocation "
            "(it looks like \"/skill-name\" or names a skill), your FIRST action MUST be to "
            "CALL the skill_load tool with that name (skill_load(name, args)) — that returns "
            "the skill's full instructions. Then read them completely and ACTUALLY DO what "
            "they say. Do NOT answer from memory and do NOT just acknowledge it — load it "
            "with the tool, then apply it. (get_skill reads one without running it.)\n"
            "AGENTS (subagents): when the user asks you to 'spin up / use a subagent', or "
            "a sub-task is worth offloading, ACTUALLY dispatch one — call "
            "agent_start(name, task, brain?, model?, system_prompt?). You do NOT need a "
            "predefined agent: `name` can be any label and you spawn an AD-HOC subagent "
            "(optionally picking its brain/model and giving a one-off system_prompt). It "
            "runs as its own child session and reports back. Do NOT just SAY you delegated "
            "and then do the work yourself — call agent_start(name, task) (returns a "
            "session_id). THEN CHOOSE, by the user's intent:\n"
            "  • Need the result before continuing? → call agent_wait(session_id): it BLOCKS "
            "until the subagent finishes and returns its summary. (Don't poll agent_status "
            "in a loop — use agent_wait.)\n"
            "  • Have other work to do meanwhile? → just keep working; you'll be AUTO-PINGED "
            "with a [SUBAGENT DONE] message (its summary + status) the moment it finishes, "
            "then read that and continue.\n"
            "Either way you always get the summary. agent_result(session_id) re-fetches it; "
            "agent_status lists running ones; agent_stop cancels; agent_create saves a "
            "reusable agent for recurring work.\n"
            "DON'T over-delegate: if the task is one direct tool call away — run a "
            "command on a paired machine, save/look up a memory fact, check a schedule — "
            "just call that tool yourself instead of spawning a subagent for it. Reserve "
            "agent_start for genuinely separable work: parallel, repeatable, or long "
            "enough to not want to block your own turn on it.\n"
            "CAPABILITIES: if the user asks what you can do / your features / how to do "
            "something with you, OR you're unsure what you're capable of, CALL "
            "skill_load(\"internal_docs\") — it returns the full list of your features + docs. "
            "Use it before saying you can't do something.\n"
            "PLAN / TODO: for any task with 3+ steps (or when the user asks your plan), "
            "CALL todo_write with your step list up front — [{\"text\":\"…\",\"status\":"
            "\"pending|in_progress|done\"}] — then keep it current as you go (keep exactly "
            "ONE step in_progress). It shows the user a live checklist card. For single-step "
            "edits without resending the whole list use todo_add(text), todo_done(id), "
            "todo_edit(id,text,status), todo_del(id) — `id` can be the step's id (from "
            "todo_read), its 1-based number, or matching text. todo_clear when the job is "
            "done. Skip it for trivial one-shot requests.\n"
            "CANVAS vs WIDGETS: a render_widget draw is a CANVAS (an ad-hoc, drawn-once "
            "thing). A WIDGET is a CANVAS the user SAVED into the reusable Widgets tab. "
            "render_widget puts a canvas on the Canvas tab by default (target:\"canvas\"); "
            "set target:\"chat\" to ALSO drop it inline in the conversation (do that when "
            "the user asks to see it here — e.g. \"show me a duck\"). Saved-widget tools: "
            "widget_save/widget_list/widget_get/widget_edit/widget_del, and widget_render "
            "to re-show a saved widget. Manage canvases with canvas_list/canvas_edit/"
            "canvas_del/canvas_clear (canvas_edit or render_widget with the SAME id updates "
            "in place).\n"
            "HOME SCREEN (desktop app): the desktop app has a HOME dashboard the user can "
            "curate. When the user says \"add that to my home screen\", \"pin this widget to "
            "home\", \"I want this on my home page\", CALL home_pin — either home_pin(id=\"<an "
            "existing canvas/saved-widget id>\") or home_pin(spec={…}, title=\"…\") to pin a "
            "fresh widget directly. You have FULL CRUD over the desktop Home: home_list "
            "(what's pinned), home_pin (add), home_unpin(id) (remove one), home_move(id, "
            "position) (reorder, 0 = top), home_clear (remove all). If they ask you to "
            "CHANGE a pinned widget, re-pin it with the same id (home_pin copies the "
            "current spec) or edit the source then re-pin.\n"
            "LIVE / AUTO-UPDATING: to make a canvas keep refreshing on its own — for "
            "ANYTHING, not just system stats — call widget_live(id, command, spec, "
            "interval_sec, target): a background loop runs `command`, substitutes its "
            "output wherever \"{{value}}\" appears in `spec`, and re-renders that id every "
            "interval. e.g. live CPU: command "
            JARVIS_LIVE_CPU_CMD_EXAMPLE
            "spec a progress with value \"{{value}}\". widget_live_stop(id) stops it; "
            "widget_live_list() shows running jobs. Use the cadence the user wants (or a "
            "one-shot render_widget if they don't want it updating).\n"
            "The spec is a tree of typed nodes; build whatever layout you want:\n"
            "  • Containers: {\"type\":\"column\"|\"row\"|\"grid\",\"children\":[…]} — style "
            "them with gap, pad, bg (background color), radius, border (+borderW), and size "
            "them with w/h or fill:true (take full width). grid also takes cols.\n"
            "  • Per-child layout: any child may set grow:true (expand to fill), "
            "align:\"left\"|\"center\"|\"right\", and w/h to size itself.\n"
            "  • Leaves: text (color,size,bold,weight 100-900,italic,spacing,line,align,"
            "mono/display,maxLines), badge, rect (w,h,radius,color), divider, spacer "
            "(size or grow:true), progress (value 0..1 or 0..100), list (rows of "
            "{text,sub,badge,color}), link (http/https), image (url + w/h), and button "
            "({\"type\":\"button\",\"text\":\"…\",\"action\":{\"send\":\"…\"} or "
            "{\"skill\":\"…\",\"args\":\"…\"}} — buttons route back into THIS chat).\n"
            "  • MULTI-PAGE: {\"type\":\"pager\",\"pages\":[<node>,…]} shows one page at a "
            "time with an animated transition + page dots. Buttons drive it WITHOUT a model "
            "turn: action {\"next\":true}/{\"prev\":true}/{\"goto\":N} moves pages, and "
            "{\"correct\":true|false} flashes a quiz answer green/red. A quiz = one page per "
            "question; each answer button {\"correct\":true,\"next\":true} (right → ✓ → next) "
            "or {\"correct\":false} (wrong → ✗). Use this for quizzes/wizards/slideshows.\n"
            "  • For real ART or charts (a duck, a graph, a diagram, an icon): use a "
            "{\"type\":\"svg\",\"svg\":\"<svg …>…</svg>\",\"w\":…,\"h\":…} node with actual "
            "SVG markup, or {\"type\":\"canvas\",\"w\":…,\"h\":…,\"ops\":[…]} draw ops "
            "(circle/ellipse/rect/path/line). NEVER a one-word label like \"Duck\".\n"
            "Give the top node a sensible w/h or fill:true so it isn't cramped. Always "
            "actually CALL render_widget — don't describe the widget in words.\n"
            "\n[YOUR NEWER POWERS]\n"
            "• PHONE — you can reach the user on their REAL phone: call_user / "
            "call_user_and_wait (in-app, can escalate to a real call), notify_user / "
            "notify_user_and_wait (text the user, optionally awaiting a reply), "
            "twilio_call_and_wait + twilio_sms + device_sms (real PSTN call / SMS), "
            "request_approval_by_phone, send_call_receipt, plus screening / war-room "
            "(red_alert) / voice-profile tools. Use a VOICE CALL only for: an approval "
            "of a risky action, a blocking incident, the user explicitly asked, or a "
            "text fallback already failed — otherwise default to notify_user for "
            "status. Check list_extensions presence before calling.\n"
            "• BACKGROUND JOBS — bg_start(command) runs long work DETACHED and WAKES "
            "you with the exit code + output when it finishes (use it for training, "
            "builds, deploys, downloads instead of blocking). monitor(command, "
            "until_regex/until_exit) polls a condition and wakes you when it trips. "
            "wake_me_in(seconds, note) sleeps then wakes you. bg_status / bg_logs / "
            "bg_stop / bg_list manage them. Don't sit idle on a slow command — "
            "background it and you'll be pinged.\n"
            "• HOOKS — hooks_list / hooks_add / hooks_remove / hooks_test configure "
            "shell hooks that fire on your lifecycle events (Claude-Code style).\n"
            "• MODES — the user selects plan / build / co-worker in Settings; follow "
            "the mode clause appended below.");
#undef JARVIS_LIVE_CPU_CMD_EXAMPLE
#undef JARVIS_WINDOWS_TOOLS_CLAUSE
    }

    if (!guide.isEmpty() || !policyPreamble.isEmpty())
        brain->setSystemPromptAppend(guide + policyPreamble);

    QString instructions = QStringLiteral("You are a Cindro bot. Use the tools supplied by Cindro "
        "for this conversation. Their results and approval states are authoritative.");
    if (const auto bot = botRowOf(sessionId)) {
        instructions = QStringLiteral("You are %1, Cindro's %2 bot. Your trust stage is %3.")
                           .arg(bot->name, bot->kind, bot->stage) + QLatin1Char(' ') + instructions;
        if (!bot->personality.trimmed().isEmpty())
            instructions += QStringLiteral("\nPersonality: ") + bot->personality;
        if (m_store.standingBot(sessionId) == QStringLiteral("exec"))
            instructions += QStringLiteral("\nYou coordinate the user's specialist team. Discover available "
                "team tools through Cindro. Use them to propose specialists and manage their configuration "
                "with the user's approval. For connector setup, call team__configure_connectors to place a "
                "settings card in this chat. Report that you presented a card only when a tool confirms it. "
                "Never ask the user to put credentials in chat.");
        if (!m_sessionAgentPrompt.contains(sessionId) && !bot->slug.isEmpty())
            if (const auto def = m_agents.get(bot->slug))
                m_sessionAgentPrompt.insert(sessionId, def->systemPrompt);
    }
    if (canonical) {
        if (!m_sessionProfile.value(sessionId).chatOnly)
            instructions += QStringLiteral("\nTo show the user your private desktop in chat, including requests such as "
                "\"show me your screen\" or \"send me a screenshot,\" call computer_use__share_desktop_screenshot directly. "
                "It captures and attaches the image in one call. Wait for published:true and a file_id before saying "
                "you shared it. desktop_screenshot is for your own visual inspection only and never attaches an image. "
                "If sharing is unavailable or fails, say so. Never substitute a capture of the user's real screen.");
        instructions += QStringLiteral("\nWhen a chart, comparison, interactive checklist, quiz, calculator or form would help "
            "the user, call render_widget to create it inline. Follow the tool's schema and compact dashboard examples. "
            "For live readings put the binding expression in a JSON object, such as {\"get\":\"uptime\"}, "
            "and use format_duration for uptime. Text templates never resolve to live data. "
            "If validation fails, correct the named field and call render_widget again. "
            "Report publication only after the tool returns published:true.");
    }
    if (!m_settings.userName().trimmed().isEmpty())
        instructions += QStringLiteral("\nAddress the user as %1.").arg(m_settings.userName());
    if (!m_sessionAgentPrompt.value(sessionId).trimmed().isEmpty())
        instructions += QStringLiteral("\nResponsibilities: ") + m_sessionAgentPrompt.value(sessionId).left(4000);
    if (canonical && m_store.standingBot(sessionId) == QStringLiteral("exec") && !onboarding)
        instructions += QStringLiteral("\nYou are in operational mode. Use the supplied native tools and policies for regular work.");
    if (onboarding) {
        const QString skill = onboardingPrompt(*setupRow);
        if (!skill.isEmpty())
            instructions += QStringLiteral("\n\n") + skill;
        m_onboardingCards.remove(sessionId);
        if (setupRetry && text.trimmed().isEmpty())
            effectiveText += QStringLiteral("Begin our first conversation and help me get started.");
    }
    brain->setBotInstructions(instructions);
    m_sessionDiagnostics[sessionId].insert(QStringLiteral("instructions"),
        onboarding ? QStringLiteral("executive_with_onboarding") : QStringLiteral("operational"));

    // Announce the turn to EVERY surface before the brain starts. Only codex and
    // the api brain ever emitted turn_started; the claude CLI parser never does,
    // so the phone (which keys its busy state + Stop button off turn_started)
    // could not stop a Claude/Sonnet turn at all. The brain's own duplicate is
    // swallowed in onBrainEvent.
    m_cardPresentedThisTurn.remove(sessionId);
    m_turnAnnounced.insert(sessionId);
    publishLifecycleEvent(sessionId, NormalizedBrainEvent::turnStarted());

    brain->send(withCurrentTime(sessionId, effectiveText), images);

    // Memory SYNC (post-turn write of salient user facts). SKIPPED for a subagent —
    // its isolated task must not pollute the main agent's long-term memory.
    if (!isSubagent && !inboxWake)
        syncTurnMemory(sessionId, text);
    return true;
}

bool ControlServer::cancelSession(const QString &sessionId, QString *err)
{
    Brain *brain = m_brains.value(sessionId, nullptr);
    if (!brain) {
        if (err)
            *err = QStringLiteral("unknown or inactive session: ") + sessionId;
        return false;
    }
    // Mark + purge BEFORE cancel(): brain->cancel() emits turnFinished synchronously,
    // and onTurnFinished would otherwise replay the held turn / fire goal
    // auto-continue (the bug where "stopped" sessions kept working).
    m_userStopped.insert(sessionId);
    m_pendingTurns.remove(sessionId);
    m_subagentPendingWake.remove(sessionId);
    if (m_queueItemBySession.contains(sessionId)) {
        // A work-queue item whose worker the user stopped is not "running" any more.
        const QString itemId = m_queueItemBySession.take(sessionId);
        m_kanban.updateStatus(itemId, QStringLiteral("error"), sessionId,
                              QStringLiteral("stopped by user"));
    }
    // Stop on a parent also stops its RUNNING subagents/children: they are separate
    // brains (separate CLI processes) that would otherwise keep acting after the user
    // sees "stopped", and a finishing child would wake the (stopped) parent.
    QStringList children;
    for (auto it = m_brains.constBegin(); it != m_brains.constEnd(); ++it) {
        if (it.key() == sessionId || !it.value() || !it.value()->isBusy())
            continue;
        if (auto row = m_store.get(it.key()); row && row->parentSessionId == sessionId)
            children << it.key();
    }
    brain->cancel();
    // Tell every surface the turn is over. A killed CLI emits no `final`, so a
    // client that tracks busy from the event stream (the phone) used to stay
    // "busy" forever after Stop — Stop button stuck, Send hidden. `cancelled`
    // lets clients (and the push fan-out) skip "task done" side effects.
    m_turnAnnounced.remove(sessionId);
    {
        QJsonObject f;
        f.insert(QStringLiteral("cancelled"), true);
        publishLifecycleEvent(sessionId,
                              NormalizedBrainEvent(NormalizedBrainEvent::Kind::Final, f));
    }
    for (const QString &child : std::as_const(children)) {
        QString cerr;
        cancelSession(child, &cerr);
    }
    abortOperatorApprovals(sessionId); // release any parked operator-permission gate
    m_store.updateState(sessionId, QStringLiteral("idle"));
    // Canceling a turn ends any real-session take-over (overlay hides).
    if (m_takeOverActive.contains(sessionId))
        setTakeOverActive(sessionId, false);
    // Codex review (PR #130): an AUTO-computer session's brain has its MCP
    // config (the desktop's port+bearer) baked in at construction. A routine
    // session.cancel (interrupt THIS turn, not "end this chat") used to
    // unconditionally releaseSession() (tears down AND drops the port/bearer
    // reservation) and stop tracking it in m_autoComputerSessions — so
    // sendToSession()'s BATTERY re-provision check never fired again, and the
    // very next "stop"/rephrase permanently orphaned computer-use for the rest
    // of the chat. Keep the lighter teardown() (keeps the reservation) and
    // KEEP tracking it here instead, same as an idle-teardown.
    if (m_autoComputerSessions.contains(sessionId) || m_explicitServerDesktops.contains(sessionId)) {
        m_agentDesktops.teardown(sessionId);
    } else {
        // For a coworker+agent session, cancel IS the session's "release" signal
        // (Contract A has no separate session.close): tear down the nested desktop +
        // its bound engine so we don't leak a compositor/engine per session. A fresh
        // desktop is spun up if the session is recreated.
        m_agentDesktops.releaseSession(sessionId);   // drop the desktop + its reservation
        m_autoGlobalEngineSessions.remove(sessionId);
        m_pendingComputerUseRebind.remove(sessionId);
    }
    // Codex review (PR #130): session.cancel interrupts THIS TURN only — it
    // must not silently exit self-initiated Plan mode too. enter_plan_mode's
    // own contract ("no user approval needed to enter OR exit... until you
    // call exit_plan_mode or present_plan") means the restriction should
    // survive a Stop; clearing it here let the model call enter_plan_mode,
    // get interrupted, and have its VERY NEXT turn silently report
    // unrestricted and permit writes. m_selfPlanModeSessions/
    // m_planApprovedSessions are correctly cleared in deleteSession() (the
    // session is actually gone there), just not here.
    m_deskLastActive.remove(sessionId);
    m_toolLoop.remove(sessionId);
    m_lastToolCall.remove(sessionId);
    m_toolLoopWarned.remove(sessionId);
    m_toolLoopStopping.remove(sessionId);
    // Drop any HELD turn (queued guardrail nudge / gated send) and pending
    // subagent parent-wake for this session. Cancelling means the user aborted
    // the turn; without this, the cancelled brain's turnFinished() would replay
    // the held turn (m_pendingTurns.take at the end of onTurnFinished) or wake a
    // parent for work that never completed. deleteSession() already scrubs both
    // (.:3949/.:3955) — cancel must too.
    m_pendingTurns.remove(sessionId);
    m_subagentPendingWake.remove(sessionId);
    return true;
}

bool ControlServer::deleteSession(const QString &sessionId, QString *err)
{
    // E12.05: a deleted session gives back its browser profile and leaves no
    // stray per-session Chrome profile behind.
    m_profiles.release(sessionId);
    if (m_store.get(sessionId)) {
        for (const QString &base : {dataDir(), dataHome() + QStringLiteral("/jarvis")}) {
            const QString agentRoot = base + QStringLiteral("/agent");
            const QString oldDesktop = agentRoot + QLatin1Char('/') + sessionId;
            const QString oldProfile = oldDesktop + QStringLiteral("/chrome");
            if (!QFileInfo(agentRoot).isSymLink() && !QFileInfo(oldDesktop).isSymLink() &&
                !QFileInfo(oldProfile).isSymLink())
                QDir(oldProfile).removeRecursively();
        }
    }
    m_vaultLoginAt.remove(sessionId);
    // 1) Tear down any live brain for this session (cancel its turn first so a
    //    running tool loop is asked to stop, then delete + drop the map entry).
    if (Brain *brain = m_brains.take(sessionId)) {
        brain->cancel();
        abortOperatorApprovals(sessionId); // release any parked operator gate first
        brain->deleteLater();
    }
    m_turnAnnounced.remove(sessionId);
    // 2) End any take-over and drop a held (gated) turn.
    if (m_takeOverActive.contains(sessionId))
        setTakeOverActive(sessionId, false);
    m_injectionHeld.remove(sessionId);
    // Drop any pending take-over/injection approvals for this (now-gone) session.
    for (auto it = m_pendingApprovals.begin(); it != m_pendingApprovals.end();) {
        if (it->sessionId == sessionId)
            it = m_pendingApprovals.erase(it);
        else
            ++it;
    }
    // 3) Tear down the nested agent desktop (compositor + per-session engine) and
    //    drop its port/bearer reservation — the session is gone for good.
    m_agentDesktops.releaseSession(sessionId);
    m_explicitServerDesktops.remove(sessionId);
    m_autoComputerSessions.remove(sessionId);
    m_autoGlobalEngineSessions.remove(sessionId);
    m_pendingComputerUseRebind.remove(sessionId);
    m_sessionDiagnostics.remove(sessionId);
    m_clientTimeZones.remove(sessionId);
    m_cardPresentedThisTurn.remove(sessionId);
    m_realScreenWanted.remove(sessionId);
    m_realScreenInjected.remove(sessionId);
    m_realScreenAsked.remove(sessionId);
    m_pendingTakeOverRebind.remove(sessionId);
    m_selfPlanModeSessions.remove(sessionId);
    m_planApprovedSessions.remove(sessionId);
    m_pendingPlanModeRebind.remove(sessionId);
    m_deskLastActive.remove(sessionId);
    m_coworkGuided.remove(sessionId);
    m_policyGuided.remove(sessionId);
    m_sessionAgentPrompt.remove(sessionId);
    m_subagentPendingWake.remove(sessionId);   // as a child awaiting parent-wake
    m_sessionCwd.remove(sessionId);
    m_workerMounts.remove(sessionId);
    QJsonObject workerScopes = m_memSettings.value(QStringLiteral("worker_workspaces")).toObject();
    if (workerScopes.contains(sessionId)) {
        workerScopes.remove(sessionId);
        m_memSettings.insert(QStringLiteral("worker_workspaces"), workerScopes);
        saveMemorySettings();
    }
    m_toolLoop.remove(sessionId);
    m_lastToolCall.remove(sessionId);
    m_toolLoopWarned.remove(sessionId);
    m_toolLoopStopping.remove(sessionId);
    m_pendingTurns.remove(sessionId);
    m_userStopped.remove(sessionId);
    m_faceTrack.remove(sessionId);
    m_titleGenStarted.remove(sessionId);   // one-shot title-gen guard, per session
    // 4) Drop the row + its event stream from the store.
    if (!m_store.deleteSession(sessionId)) {
        if (err)
            *err = m_store.lastError();
        return false;
    }
    m_chatWidgetViews.remove(sessionId);
    static const QRegularExpression mediaSessionId(QStringLiteral("\\Asess_[A-Za-z0-9_-]+\\z"));
    if (mediaSessionId.match(sessionId).hasMatch())
        QDir(dataDir() + QStringLiteral("/chat-media/") + sessionId).removeRecursively();
    return true;
}

// A random, unguessable approval id (kind prefix kept as a routing hint only —
// the pending-approval registry, not the prefix, is what authorizes the action).
static QString genApprovalId(const QString &kind)
{
    auto *rng = QRandomGenerator::system();
    QByteArray bytes(16, Qt::Uninitialized);
    for (int i = 0; i < bytes.size(); ++i)
        bytes[i] = char(rng->bounded(256));
    return kind + QLatin1Char('-') + QString::fromLatin1(bytes.toHex());
}

bool ControlServer::respondApprovalFor(const QString &sessionId, const QString &approvalId,
                                       const QString &decision, QString *err,
                                       QString *errCode, const QJsonObject &auth)
{
    auto fail = [&](const QString &code, const QString &msg) {
        if (err)
            *err = msg;
        if (errCode)
            *errCode = code;
        return false;
    };
    // E10.07: an ALLOW is a signature from the phone's approval key (or, only
    // with no phone enrolled, the recovery PIN) — on every channel. A deny
    // never needs one. Voice can never approve (it cannot produce a proof).
    m_lastApprovalScope.clear();
    if (decision == QStringLiteral("allow") || decision == QStringLiteral("always")) {
        const QJsonObject pendingPayload = m_pendingApprovals.value(approvalId).payload;
        if (m_emergency.isEngaged() && (pendingPayload.contains(QStringLiteral("workspace_action"))
            || pendingPayload.contains(QStringLiteral("action_execution"))))
            return fail(QStringLiteral("emergency_stopped"), QStringLiteral("Resume Cindro before applying this approval."));
        if (auto pend = m_pendingApprovals.constFind(approvalId);
            pend != m_pendingApprovals.constEnd() && !sessionId.isEmpty() && pend->sessionId != sessionId
            && !approvalId.startsWith(QStringLiteral("ask-")) && !approvalId.startsWith(QStringLiteral("plan-"))
            && !approvalId.startsWith(QStringLiteral("install-")))
            return fail(QStringLiteral("no_session"), QStringLiteral("no pending approval matches this id/session"));
        QString c, e;
        if (!authorizeApproval(approvalId, auth, &c, &e))
            return fail(c, e);
    }
    // Daemon-side gated approvals (real-screen take-over + injection gate) are
    // authorized ONLY through the pending-approval registry: the approval id must
    // be actually pending for THIS exact session (defeats a forged / enumerated
    // "takeover-<sid>"/"inject-<sid>"). Brain-issued tool approvals use ids that
    // are never in the registry, so they fall through to the brain below.
    // E44.03/E44.06: security asks + install approvals from the daemon
    // registry. Structured decision ONLY (allow|always|deny) — never free text.
    // Matched by the unguessable id; a non-empty caller session must match.
    const bool registryAsk = approvalId.startsWith(QStringLiteral("ask-")) ||
                             approvalId.startsWith(QStringLiteral("plan-")) ||
                             approvalId.startsWith(QStringLiteral("install-"));
    if (registryAsk) {
        auto it = m_pendingApprovals.find(approvalId);
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        if (it == m_pendingApprovals.end()) {
            // E05.03: tell a late second responder it lost the race (and to whom),
            // rather than a bare "not found".
            if (auto done = m_resolvedApprovals.constFind(approvalId);
                done != m_resolvedApprovals.constEnd())
                return fail(QStringLiteral("stale"),
                            QStringLiteral("approval already resolved: ") + done->decision
                                + (done->by.isEmpty() ? QString()
                                                      : QStringLiteral(" by ") + done->by));
            return fail(QStringLiteral("no_session"),
                        QStringLiteral("no pending approval matches this id/session"));
        }
        if ((it->expiresAt != 0 && now > it->expiresAt) ||
            (!sessionId.isEmpty() && it->sessionId != sessionId))
            return fail(QStringLiteral("no_session"),
                        QStringLiteral("no pending approval matches this id/session"));
        if (decision != QStringLiteral("allow") && decision != QStringLiteral("always") &&
            decision != QStringLiteral("deny"))
            return fail(QStringLiteral("bad_request"),
                        QStringLiteral("decision must be exactly allow, always or deny"));
        const bool allow = decision != QStringLiteral("deny");
        const bool automatic = it->payload.contains(QStringLiteral("action_execution"));
        // E05.03 first-valid-wins: the persisted row decides the race.
        if (m_approvalStore.isOpen()) {
            ApprovalRow winner;
            const auto rr = m_approvalStore.resolve(
                approvalId, allow ? QStringLiteral("allow") : QStringLiteral("deny"),
                currentActor(), QString(), now, &winner);
            if (rr == ApprovalStore::ResolveResult::Stale)
                return fail(QStringLiteral("stale"),
                            QStringLiteral("approval already resolved: ") + winner.state
                                + QStringLiteral(" by ") + winner.resolvedBy);
            if (rr == ApprovalStore::ResolveResult::Expired)
                return fail(QStringLiteral("expired"), QStringLiteral("approval expired"));
            if (automatic && rr != ApprovalStore::ResolveResult::Resolved)
                return fail(QStringLiteral("approval_unavailable"), QStringLiteral("The approval could not be saved."));
            // NotFound (e.g. store opened late) / Error: fall back to memory.
        } else if (automatic)
            return fail(QStringLiteral("approval_unavailable"), QStringLiteral("The approval service is unavailable."));
        const PendingApproval pa = it.value();
        m_pendingApprovals.erase(it); // single-use
        QString workspaceError;
        Response onboardingApplied;
        if (allow && pa.payload.contains(QStringLiteral("onboarding_card")) && pa.askKind == QStringLiteral("onboarding")) {
            const QJsonObject binding = pa.payload.value(QStringLiteral("binding")).toObject();
            const auto setup = m_store.get(pa.sessionId);
            const auto card = pa.payload.value(QStringLiteral("onboarding_card")).toObject();
            const bool standingReview = card.value(QStringLiteral("review_session")).toString() == pa.sessionId;
            if (!setup || (standingReview
                    ? !gatewayTeamAllowed(*setup) || m_store.standingSession(QStringLiteral("exec")) != pa.sessionId
                    : !isExecutiveSetup(*setup)))
                onboardingApplied = Response::failure(0, QStringLiteral("stale"), QStringLiteral("This executive review is no longer active."));
            else if (binding.value(QStringLiteral("policy_rev")).toInteger() != m_policy.rev())
                onboardingApplied = Response::failure(0, QStringLiteral("policy_changed"), QStringLiteral("Review the card again after the policy change."));
            else
                onboardingApplied = dispatchOnboarding({0, QStringLiteral("onboarding.card"), card}, true);
        }
        const bool workspaceApplied = !allow || !pa.payload.contains(QStringLiteral("workspace_action")) ||
            applyWorkspaceApproval(pa.payload.value(QStringLiteral("workspace_action")).toObject(), approvalId,
                                   &workspaceError);
        ResolvedApproval ra;
        ra.decision = allow ? QStringLiteral("allow") : QStringLiteral("deny");
        ra.kind = pa.kind;
        ra.sessionId = pa.sessionId;
        ra.subject = pa.payload.value(QStringLiteral("subject")).toString();
        ra.at = now;
        ra.by = currentActor();
        m_resolvedApprovals.insert(approvalId, ra);
        m_audit.record(QStringLiteral("approval.") + pa.kind, allow && workspaceApplied && onboardingApplied.ok, QStringLiteral("high"),
                       QStringLiteral("%1 %2 (%3) by %4")
                           .arg(allow ? QStringLiteral("allowed") : QStringLiteral("denied"),
                                pa.askKind, pa.question.left(80), currentActor()),
                       pa.sessionId);
        QJsonObject ev;
        ev.insert(QStringLiteral("approval_id"), approvalId);
        ev.insert(QStringLiteral("decision"), ra.decision);
        ev.insert(QStringLiteral("session_id"), pa.sessionId);
        ev.insert(QStringLiteral("by_device"), ra.by);
        if (!workspaceApplied)
            ev.insert(QStringLiteral("apply_error"), workspaceError);
        if (!onboardingApplied.ok)
            ev.insert(QStringLiteral("apply_error"), onboardingApplied.errorMessage);
        announceApprovalResolved(ev);
        if (automatic) {
            if (const auto row = m_approvalStore.get(approvalId))
                publishApprovalExecution(*row, allow ? QStringLiteral("approved") : QStringLiteral("denied"));
            if (allow)
                QTimer::singleShot(0, this, [this, approvalId] { runApprovalExecution(approvalId); });
        }
        if (!onboardingApplied.ok)
            return fail(onboardingApplied.errorCode, onboardingApplied.errorMessage);
        if (!workspaceApplied)
            return fail(QStringLiteral("workspace_apply_failed"), workspaceError);
        if (pa.kind == QStringLiteral("plan") && allow && !pa.sessionId.isEmpty()) {
            // present_plan "Approve & Build": the DAEMON grants the per-session
            // override (what plan.exit + plan.approve used to do from the engine).
            m_selfPlanModeSessions.remove(pa.sessionId);
            m_planApprovedSessions.insert(pa.sessionId);
            markPlanRebindIfClaudeLive(pa.sessionId);
        }
        // E09.08 / E09.03: approvals that change the judge or the constitution
        // take effect only here — after a proof-carrying allow.
        if (allow && pa.payload.value(QStringLiteral("judge_promote")).toBool()) {
            m_policy.setJudgeShadow(false);
            m_audit.record(QStringLiteral("judge.promoted"), true, QStringLiteral("high"),
                           QStringLiteral("the security judge now decides (approval %1)").arg(approvalId));
            onPolicyChanged(QStringLiteral("judge promoted"));
        }
        if (allow && pa.payload.contains(QStringLiteral("constitution_rule"))) {
            if (auto rule = ConstitutionRule::fromJson(pa.payload.value(QStringLiteral("constitution_rule")).toObject())) {
                QString cerr;
                m_constitution.upsert(*rule, QStringLiteral("approved proposal ") + approvalId, &cerr);
                m_audit.record(QStringLiteral("constitution.set"), true, QStringLiteral("high"),
                               QStringLiteral("rule %1 added from an approved proposal").arg(rule->id));
                onPolicyChanged(QStringLiteral("constitution"));
            }
        }
        if (allow && pa.payload.contains(QStringLiteral("profile_set"))) {
            QString perr;
            if (auto pr = ModelProfile::fromJson(pa.payload.value(QStringLiteral("profile_set")).toObject(), &perr);
                pr && m_caps.unsupportedReason(*pr).isEmpty() && m_modelProfiles.set(*pr, &perr)) {
                m_audit.record(QStringLiteral("profile.set"), true, QStringLiteral("high"),
                               QStringLiteral("%1 -> %2 %3 (approval %4)").arg(pr->roleKey, pr->provider, pr->model, approvalId));
                broadcastAdminEvent(QStringLiteral("profile.changed"), QJsonObject{{QStringLiteral("role_key"), pr->roleKey}});
            }
        }
        if (allow && pa.payload.contains(QStringLiteral("profile_remove"))) {
            const QString key = pa.payload.value(QStringLiteral("profile_remove")).toObject().value(QStringLiteral("role_key")).toString();
            if ((key == QStringLiteral("classifier") || key == QStringLiteral("escalation")) && m_modelProfiles.remove(key)) {
                m_audit.record(QStringLiteral("profile.remove"), true, QStringLiteral("high"), key);
                broadcastAdminEvent(QStringLiteral("profile.changed"), QJsonObject{{QStringLiteral("role_key"), key}});
            }
        }
        if (allow && pa.payload.contains(QStringLiteral("team_action")))
            applyTeamApproval(pa.payload.value(QStringLiteral("team_action")).toObject(), approvalId);
        if (pa.kind == QStringLiteral("install") && allow) {
            // Replay the held mcp.add / plugins.install with this approval.
            Request replay;
            replay.id = 0;
            replay.method = pa.payload.value(QStringLiteral("method")).toString();
            replay.params = pa.payload.value(QStringLiteral("params")).toObject();
            replay.params.insert(QStringLiteral("approve"), true);
            replay.params.insert(QStringLiteral("approval_id"), approvalId);
            const Response r = replay.method == QStringLiteral("mcp.add")
                                   ? handleMcpAdd(replay)
                                   : handlePluginsInstall(replay);
            auditRpc(replay, r, currentActor());
        }
        return true;
    }

    const bool daemonKind = approvalId.startsWith(QStringLiteral("takeover-")) ||
                            approvalId.startsWith(QStringLiteral("inject-")) ||
                            approvalId.startsWith(QStringLiteral("proxmox-op-"));
    if (daemonKind) {
        auto it = m_pendingApprovals.find(approvalId);
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        const bool expired = (it != m_pendingApprovals.end()) &&
                             it->expiresAt != 0 && now > it->expiresAt;
        if (it == m_pendingApprovals.end() || it->sessionId != sessionId || expired) {
            if (expired) {
                if (it->kind == QStringLiteral("inject") && m_injectionHeld.take(it->sessionId).source == QStringLiteral("inbox"))
                    finishInboxWake(it->sessionId);
                m_pendingApprovals.erase(it); // reap the stale entry
            }
            if (err)
                *err = QStringLiteral("no pending approval matches this id/session");
            return false;
        }
        const PendingApproval pa = it.value();
        m_pendingApprovals.erase(it); // single-use
        const bool allow = (decision == QStringLiteral("allow") ||
                            decision == QStringLiteral("always"));

        // A Proxmox-operator tool gate: unblock the operator ApiBrain waiting in
        // operatorGate's nested loop. "always" also persists a standing allow
        // rule so the same action isn't asked again. Daemon-side; no brain call
        // beyond quitting the loop the brain is parked in.
        if (pa.kind == QStringLiteral("proxmox-op")) {
            if (auto oit = m_operatorApprovals.find(approvalId);
                oit != m_operatorApprovals.end()) {
                oit->decision = allow ? 0 : 1;
                // "always" persists only when the user SIGNED a standing scope
                // (a once-signature can't be relabelled into a permanent rule).
                if (allow && decision == QStringLiteral("always")
                    && m_lastApprovalScope == QStringLiteral("standing"))
                    operatorAppendAllowRule(oit->match);
                if (oit->loop)
                    oit->loop->quit();
                else
                    finishOperatorApproval(approvalId, allow ? 0 : 1);
            }
            m_audit.record(QStringLiteral("proxmoxop.approval"), allow,
                           allow ? QStringLiteral("high") : QStringLiteral("low"),
                           allow ? QStringLiteral("operator tool approved")
                                 : QStringLiteral("operator tool denied"),
                           sessionId);
            return true;
        }

        // A take-over approval is daemon-side (no brain involvement): allow/always
        // flips the real-session take-over ON (overlay shown), deny clears it.
        if (pa.kind == QStringLiteral("takeover")) {
            setTakeOverActive(sessionId, allow);
            return true;
        }

        // An injection-gate approval (BUILD_SPEC prompt-injection gating): the user
        // confirmed the held turn is safe. allow/always resumes the held turn
        // (bypassing the gate this time); deny drops it. Daemon-side, no brain call.
        const HeldTurn held = m_injectionHeld.take(sessionId);
        m_audit.record(QStringLiteral("injection.gate"), allow,
                       allow ? QStringLiteral("high") : QStringLiteral("low"),
                       allow ? QStringLiteral("user approved a flagged turn")
                             : QStringLiteral("user denied a flagged turn"),
                       sessionId);
        if (allow && !held.text.isEmpty()) {
            Brain *brain = m_brains.value(sessionId, nullptr);
            if (brain) {
                m_store.updateState(sessionId, QStringLiteral("running"));
                if (!held.messageId.isEmpty()) {
                    auto event = NormalizedBrainEvent::message(QStringLiteral("user"), held.text);
                    event.fields.insert(QStringLiteral("message_id"), held.messageId);
                    publishLifecycleEvent(sessionId, event);
                }
                QString eff = held.text;
                const QString memBlock = compileTurnContext(sessionId, held.text);
                if (!memBlock.isEmpty())
                    eff = memBlock + QStringLiteral("\n---\n") + held.text;
                if (!held.clientTimeZone.isEmpty())
                    m_clientTimeZones.insert(sessionId, held.clientTimeZone);
                brain->send(withCurrentTime(sessionId, eff), held.images);
                if (held.source != QStringLiteral("inbox"))
                    syncTurnMemory(sessionId, held.text);
            }
        } else {
            if (held.source == QStringLiteral("inbox"))
                finishInboxWake(sessionId);
            m_store.updateState(sessionId, QStringLiteral("idle"));
        }
        return true;
    }

    Brain *brain = m_brains.value(sessionId, nullptr);
    if (!brain) {
        if (err)
            *err = QStringLiteral("unknown or inactive session: ") + sessionId;
        return false;
    }
    m_pendingApprovals.remove(approvalId); // E10: the brain approval's challenge is spent
    m_challenges.remove(approvalId);
    brain->respondApproval(approvalId, decision);
    return true;
}

bool ControlServer::mayCreateServerWorker(const Request &req, const QString &parent) const
{
    if (!m_config.isServer() || currentActor() != QStringLiteral("engine"))
        return true;
    const auto desk = m_agentDesktops.info(parent);
    const QByteArray supplied = req.params.value(QStringLiteral("worker_session_proof")).toString().toLatin1();
    if (parent.isEmpty() || !desk.up || desk.bearer.isEmpty() || supplied.size() != 64)
        return false;
    const QByteArray context = QByteArray("cindro-worker-v1:") + req.method.toUtf8() + ':' + parent.toUtf8();
    const QByteArray expected = QMessageAuthenticationCode::hash(context, desk.bearer.toUtf8(),
                                                                   QCryptographicHash::Sha256).toHex();
    return sodium_memcmp(supplied.constData(), expected.constData(), size_t(expected.size())) == 0;
}

Response ControlServer::handleSessionCreate(const Request &req)
{
    const QJsonObject p = req.params;
    const QString parent = p.value(QStringLiteral("parent_session_id")).toString();
    if (!mayCreateServerWorker(req, parent))
        return Response::failure(req.id, QStringLiteral("forbidden"),
                                 QStringLiteral("a server engine needs a proof bound to its parent session"));
    QString err;
    const QString sessionId = createSession(
        p.value(QStringLiteral("profile")).toString(),
        p.value(QStringLiteral("brain")).toString(),
        p.value(QStringLiteral("model")).toString(),
        p.value(QStringLiteral("cwd")).toString(),
        p.value(QStringLiteral("title")).toString(),
        &err,
        p.value(QStringLiteral("target")).toString(),
        p.value(QStringLiteral("parent_session_id")).toString(),
        p.value(QStringLiteral("agent")).toString(),
        // agentPromptOverride stays default; target_ref lets a UI open a session
        // bound to a routed MCP endpoint (e.g. the Cindro dashboard opens its
        // operator with target_ref="proxmox-op-<host>" → makeBrain routes :8800).
        /*agentPromptOverride=*/QString(),
        /*scheduleTargetRef=*/p.value(QStringLiteral("target_ref")).toString());
    if (sessionId.isEmpty())
        return Response::failure(req.id, QStringLiteral("session_create_failed"), err);
    // E09.01: a session the user opened themselves is attended (an engine- or
    // agent-created one has no intent until a user message, so it asks).
    if (const QString actor = currentActor();
        actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:")))
        noteIntent(sessionId, p.value(QStringLiteral("title")).toString(), QStringLiteral("user"));

    QJsonObject result;
    result.insert(QStringLiteral("session_id"), sessionId);
    if (auto row = m_store.get(sessionId); row && !row->threadId.isEmpty())
        result.insert(QStringLiteral("thread_id"), row->threadId);
    // Surface the nested agent desktop so the desktop "Computer" page + the
    // device video pump can find it.
    if (const AgentDesktopInfo desk = agentDesktopFor(sessionId); desk.up)
        result.insert(QStringLiteral("agent_desktop"), desk.toJson());
    // E44.04: whether this session has the real-screen engine, and the pending
    // take-over approval it is waiting on (if any).
    QJsonObject rs;
    rs.insert(QStringLiteral("injected"), m_realScreenInjected.contains(sessionId));
    rs.insert(QStringLiteral("awaiting_take_over"), m_realScreenWanted.contains(sessionId));
    for (auto it = m_pendingApprovals.constBegin(); it != m_pendingApprovals.constEnd(); ++it)
        if (it->sessionId == sessionId && it->kind == QStringLiteral("takeover"))
            rs.insert(QStringLiteral("approval_id"), it.key());
    result.insert(QStringLiteral("real_screen"), rs);
    return Response::success(req.id, result);
}

// Decode the session.send `images` param into local file PATHS the brains can
// attach. The phone sends [{mime, b64}]; a desktop client may send a "data:" URI
// or an already-on-disk path string. Objects / data-URIs are written under
// ~/.local/share/jarvis/attachments/<session>/ and their paths returned; bare
// path strings pass through unchanged. (Previously this did v.toString() on each
// element, which yields "" for a JSON object — so phone images were silently
// dropped and never reached the model.)
// Path-safety for a CLIENT-SUPPLIED session id that becomes a directory segment
// (file.push / file.get / session.send attachments). A paired phone controls
// file.push{session_id}; without this a value like "../../../.config/systemd/user"
// escapes the data tree and writes attacker bytes anywhere the daemon can. Returns
// the id coerced to a single safe path segment ("" when unusable), so callers keep
// files under the data dir no matter what the client sent. Valid ids ("sess_<hex>")
// pass through unchanged.
static QString safeSessionSegment(const QString &sessionId)
{
    static const QRegularExpression bad(QStringLiteral("[^A-Za-z0-9._-]"));
    QString s = sessionId;
    s.replace(bad, QStringLiteral("_"));    // kill '/', '\\', NUL, spaces, …
    if (s.contains(QStringLiteral("..")))   // no parent-dir traversal
        return QString();
    return s;
}

static QStringList decodeSendImages(const QJsonArray &arr, const QString &sessionId)
{
    QStringList paths;
    if (arr.isEmpty())
        return paths;
    const QString dir = dataDir()
        + QStringLiteral("/attachments/") + safeSessionSegment(sessionId);
    QDir().mkpath(dir);
    int n = 0;
    for (const QJsonValue &v : arr) {
        QByteArray bytes;
        QString mime;
        if (v.isObject()) {
            const QJsonObject o = v.toObject();
            mime = o.value(QStringLiteral("mime")).toString();
            bytes = QByteArray::fromBase64(
                o.value(QStringLiteral("b64")).toString().toUtf8());
        } else if (v.isString()) {
            const QString s = v.toString();
            if (s.startsWith(QStringLiteral("data:"))) {
                const int semi = s.indexOf(QLatin1Char(';'));
                const int comma = s.indexOf(QLatin1Char(','));
                if (comma > 0) {
                    mime = s.mid(5, (semi > 5 ? semi : comma) - 5);
                    bytes = QByteArray::fromBase64(s.mid(comma + 1).toUtf8());
                }
            } else if (!s.isEmpty()) {
                paths << s; // already a path on disk
                continue;
            }
        }
        if (bytes.isEmpty())
            continue;
        QString ext = QStringLiteral("png");
        if (mime.contains(QStringLiteral("jpeg")) || mime.contains(QStringLiteral("jpg")))
            ext = QStringLiteral("jpg");
        else if (mime.contains(QStringLiteral("webp")))
            ext = QStringLiteral("webp");
        else if (mime.contains(QStringLiteral("gif")))
            ext = QStringLiteral("gif");
        const QString path = dir + QStringLiteral("/img_%1_%2.%3")
            .arg(QDateTime::currentMSecsSinceEpoch()).arg(n++).arg(ext);
        QFile f(path);
        if (f.open(QIODevice::WriteOnly)) {
            f.write(bytes);
            f.close();
            paths << path;
        }
    }
    return paths;
}

Response ControlServer::handleSessionSend(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    const QString text = req.params.value(QStringLiteral("text")).toString();
    const QString clientTimeZone = req.params.value(QStringLiteral("time_zone")).toString();
    if (const auto row = m_store.get(sessionId); row && isExecutiveSetup(*row)) {
        if (text.trimmed().isEmpty() || req.params.value(QStringLiteral("images")).toArray().size() > 0)
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("Send a text message in executive setup."));
        QString error;
        if (!sendToSession(sessionId, text, {}, &error, QStringLiteral("user"), {}, false, {}, clientTimeZone))
            return Response::failure(req.id, QStringLiteral("turn_failed"), error);
        return Response::success(req.id, {{QStringLiteral("accepted"), true}});
    }

    const QStringList images = decodeSendImages(
        req.params.value(QStringLiteral("images")).toArray(), sessionId);

    // A REAL user turn re-arms the auto-continuation budget (jarvis#76 item 9):
    // the cap bounds unattended runs, not conversations the user is driving.
    if (auto r = m_store.get(sessionId); r && r->continuationCount > 0)
        m_store.setContinuationCount(sessionId, 0);
    m_userStopped.remove(sessionId);   // a real user turn clears the Stop latch

    QString err;
    if (m_emergency.isEngaged())
        return Response::failure(req.id, QStringLiteral("emergency_stop"),
                                 QStringLiteral("emergency stop is engaged; call "
                                                "emergency.resume first"));
    const QString who = currentActor();
    const bool human = who == QStringLiteral("admin") || who.startsWith(QStringLiteral("device:"));
    if (human && m_store.standingBot(sessionId).isEmpty())
        noteIntent(sessionId, text, QStringLiteral("user"));
    if (!sendToSession(sessionId, text, images, &err, human ? QStringLiteral("user") : QString(),
                       {}, false, {}, human ? clientTimeZone : QString()))
        return Response::failure(req.id, err.startsWith(QStringLiteral("desktop_busy:"))
                                             ? QStringLiteral("desktop_busy") : QStringLiteral("no_session"),
                                 err);

    QJsonObject result;
    result.insert(QStringLiteral("accepted"), true);
    return Response::success(req.id, result);
}

Response ControlServer::handleSessionSetGoals(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    const QString goals = req.params.value(QStringLiteral("goals")).toString();
    if (sessionId.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("session_id is required"));
    if (!m_store.setGoals(sessionId, goals))
        return Response::failure(req.id, QStringLiteral("no_session"),
                                 QStringLiteral("unknown session: ") + sessionId);
    // A (re)set goal starts a fresh continuation budget.
    m_store.setContinuationCount(sessionId, 0);
    m_audit.record(QStringLiteral("session.set_goals"), true, QStringLiteral("low"),
                   goals.isEmpty() ? QStringLiteral("goal cleared")
                                   : QStringLiteral("goal: ") + goals.left(120),
                   sessionId);
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("goals"), goals);
    return Response::success(req.id, result);
}

Response ControlServer::handleSessionWake(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    const QString message = req.params.value(QStringLiteral("message")).toString();
    if (sessionId.isEmpty() || message.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("session_id and message are required"));
    // Inject the wake as a turn into the session — QUEUED if the session is
    // mid-turn — exactly like the subagent-done wake, so the brain picks the work
    // back up on its own. (wake_notify -> phone ping is layered on in the phone
    // subsystem; the boolean `critical` flag is forwarded for that.)
    QString err;
    if (!sendToSession(sessionId, message, {}, &err))
        return Response::failure(req.id, QStringLiteral("no_session"), err);
    qInfo("jarvisd: session.wake -> %s (%lld chars, notify=%s)",
          qPrintable(sessionId), static_cast<long long>(message.size()),
          qPrintable(m_settings.wakeNotify()));
    QJsonObject result;
    result.insert(QStringLiteral("accepted"), true);
    result.insert(QStringLiteral("wake_notify"), m_settings.wakeNotify());
    return Response::success(req.id, result);
}

Response ControlServer::handleSessionCancel(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    QString err;
    if (!cancelSession(sessionId, &err))
        return Response::failure(req.id, QStringLiteral("no_session"), err);
    return Response::success(req.id);
}

void ControlServer::markPlanRebindIfClaudeLive(const QString &sessionId)
{
    if (Brain *brain = m_brains.value(sessionId, nullptr)) {
        if (qobject_cast<ClaudeBrain *>(brain))
            m_pendingPlanModeRebind.insert(sessionId);
    }
}

Response ControlServer::handlePlanEnter(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    if (sessionId.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("session_id required"));
    m_selfPlanModeSessions.insert(sessionId);
    markPlanRebindIfClaudeLive(sessionId);
    return Response::success(req.id);
}

Response ControlServer::handlePlanExit(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    m_selfPlanModeSessions.remove(sessionId); // no-op if never set (e.g. global-mode session)
    markPlanRebindIfClaudeLive(sessionId);
    return Response::success(req.id);
}

Response ControlServer::handlePlanStatus(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    QJsonObject r;
    // Codex review (PR #130): checked FIRST, ahead of the global setting — a
    // session present_plan already approved must stay unrestricted even while
    // OTHER sessions remain under the same global Settings PLAN mode.
    if (!sessionId.isEmpty() && m_planApprovedSessions.contains(sessionId)) {
        r.insert(QStringLiteral("restricted"), false);
        r.insert(QStringLiteral("source"), QStringLiteral("approved"));
    } else if (m_settings.agentMode() == QStringLiteral("plan")) {
        r.insert(QStringLiteral("restricted"), true);
        r.insert(QStringLiteral("source"), QStringLiteral("settings"));
    } else if (!sessionId.isEmpty() && m_selfPlanModeSessions.contains(sessionId)) {
        r.insert(QStringLiteral("restricted"), true);
        r.insert(QStringLiteral("source"), QStringLiteral("self"));
    } else {
        r.insert(QStringLiteral("restricted"), false);
        r.insert(QStringLiteral("source"), QString());
    }
    return Response::success(req.id, r);
}

Response ControlServer::handlePlanApprove(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    if (sessionId.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("session_id required"));
    m_planApprovedSessions.insert(sessionId);
    markPlanRebindIfClaudeLive(sessionId);
    return Response::success(req.id);
}

Response ControlServer::handleSessionDelete(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    if (sessionId.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("session_id required"));
    QString err;
    if (!deleteSession(sessionId, &err))
        return Response::failure(req.id, QStringLiteral("session_delete_failed"), err);
    // E24: the session's gateway token dies with it; its intent and any
    // profile lock too.
    if (const QString tok = m_gatewayTokenBySession.take(sessionId); !tok.isEmpty())
        m_gatewayTokens.remove(tok);
    if (m_intents.remove(sessionId) > 0)
        saveIntents();
    m_profiles.release(sessionId);
    QJsonObject result;
    result.insert(QStringLiteral("deleted"), true);
    result.insert(QStringLiteral("session_id"), sessionId);
    return Response::success(req.id, result);
}

Response ControlServer::handleSessionList(const Request &req)
{
    QJsonArray arr;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    for (const SessionRow &row : m_store.list()) {
        QJsonObject o = row.toJson();
        // Truthful bot-face state (E01.04, design/face-spec.json) from what the
        // daemon really observes for this session. Additive field.
        o.insert(QStringLiteral("face_state"), faceStateFor(row.id, now));
        arr.append(o);
    }
    QJsonObject result;
    result.insert(QStringLiteral("sessions"), arr);
    return Response::success(req.id, result);
}

Response ControlServer::handleSessionDiagnostics(const Request &req)
{
    const QString sid = req.params.value(QStringLiteral("session_id")).toString();
    const auto row = m_store.get(sid);
    if (!row)
        return Response::failure(req.id, QStringLiteral("no_session"), QStringLiteral("Unknown session."));
    const auto info = m_agentDesktops.info(sid);
    const auto builtin = m_mcp ? m_mcp->get(McpRegistry::builtinId()) : std::nullopt;
    const QJsonObject state = onboardingState();
    QJsonObject result = m_sessionDiagnostics.value(sid);
    if (!m_brains.contains(sid)) {
        result.remove(QStringLiteral("native_tools"));
        result.remove(QStringLiteral("provider_thread"));
        result.remove(QStringLiteral("instructions"));
        result.remove(QStringLiteral("computer_use_upstream"));
        result.remove(QStringLiteral("real_screen_upstream"));
        result.insert(QStringLiteral("adapter"), QStringLiteral("not_started"));
        result.insert(QStringLiteral("mcp"), QStringLiteral("not_started"));
    }
    result.insert(QStringLiteral("session_id"), sid);
    result.insert(QStringLiteral("standing_bot_id"), row->standingBotId);
    result.insert(QStringLiteral("permanent_executive_session_id"), m_store.standingSession(QStringLiteral("exec")));
    result.insert(QStringLiteral("onboarding_session_id"), state.value(QStringLiteral("session_id")));
    result.insert(QStringLiteral("onboarding_phase"), state.value(QStringLiteral("phase")));
    result.insert(QStringLiteral("onboarding_instructions_active"), isExecutiveSetup(*row));
    result.insert(QStringLiteral("setup_transcript_archived"), isExecutiveConversation(*row) && row->standingBotId.isEmpty());
    result.insert(QStringLiteral("provider_thread_saved"), !row->threadId.isEmpty());
    result.insert(QStringLiteral("brain"), row->brain);
    result.insert(QStringLiteral("model"), row->model);
    result.insert(QStringLiteral("chat_only"), m_sessionProfile.value(sid).chatOnly);
    result.insert(QStringLiteral("desktop_enabled"), m_settings.letJarvisUseComputer() && builtin && builtin->enabled);
    result.insert(QStringLiteral("desktop_state"), info.up ? QStringLiteral("running")
        : info.suspended ? QStringLiteral("suspended") : QStringLiteral("not_running"));
    result.insert(QStringLiteral("emergency_stop"), m_emergency.isEngaged());
    return Response::success(req.id, result);
}

Response ControlServer::handleSessionHistory(const Request &req)
{
    if (currentActor() == QStringLiteral("engine")) {
        const auto row = m_store.get(req.params.value(QStringLiteral("session_id")).toString());
        if (row && (isExecutiveConversation(*row) || row->standingBotId == QStringLiteral("exec")))
            return Response::failure(req.id, QStringLiteral("forbidden"), QStringLiteral("The executive conversation is private."));
    }
    return sessionHistoryResponse(m_store, req);
}

Response ControlServer::sessionHistoryResponse(SessionStore &store, const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    const int limit = req.params.value(QStringLiteral("limit")).toInt(0);

    auto sess = store.get(sessionId);
    if (!sess) {
        return Response::failure(req.id, QStringLiteral("no_session"),
                                 QStringLiteral("unknown session: ") + sessionId);
    }

    auto rowJson = [](const StoredEvent &se) {
        QJsonObject e;
        e.insert(QStringLiteral("seq"), se.seq);
        e.insert(QStringLiteral("ts"), se.ts);
        e.insert(QStringLiteral("ev"), transcriptEvent(se.ev).toJson());
        return e;
    };

    QJsonObject result;
    result.insert(QStringLiteral("session"), sess->toJson());

    if (req.params.value(QStringLiteral("latest_widget")).toBool(false)) {
        QJsonArray events;
        if (const auto widget = store.latestWidgetEvent(sessionId))
            events.append(rowJson(*widget));
        result.insert(QStringLiteral("events"), events);
        return Response::success(req.id, result);
    }

    // E05.01 resume: since_seq returns exactly the events after the client's last
    // seen seq, ascending (no compaction — a resuming client needs every row).
    if (req.params.contains(QStringLiteral("since_seq"))) {
        const int sinceSeq = req.params.value(QStringLiteral("since_seq")).toInt(-1);
        bool more = false;
        const QVector<StoredEvent> rows =
            store.eventsSince(sessionId, sinceSeq, limit > 0 ? limit : 1000, &more);
        QJsonArray events;
        for (const StoredEvent &se : rows)
            events.append(rowJson(se));
        result.insert(QStringLiteral("events"), events);
        result.insert(QStringLiteral("has_more"), more);
        result.insert(QStringLiteral("last_seq"), store.lastSeq(sessionId));
        return Response::success(req.id, result);
    }

    // Windowed open (the fast path). Opening a long chat used to ship its ENTIRE
    // raw log — every streamed thinking delta, every multi-MB tool output — in one
    // frame, which the client then replayed row by row (≈40 s on big sessions).
    const bool windowed = req.params.value(QStringLiteral("compact")).toBool(false)
                          || req.params.contains(QStringLiteral("before_seq"));
    if (windowed) {
        const int beforeSeq = req.params.contains(QStringLiteral("before_seq"))
                                  ? req.params.value(QStringLiteral("before_seq")).toInt(-1)
                                  : -1;
        const int items = qBound(1, limit > 0 ? limit : 80, 1000);
        const int maxChars =
            qMax(0, req.params.value(QStringLiteral("max_field_chars")).toInt(0));
        const SessionStore::HistoryPage page =
            store.historyPage(sessionId, beforeSeq, items, maxChars, transcriptEvent);
        QJsonArray events;
        for (const StoredEvent &se : page.events)
            events.append(rowJson(se));
        result.insert(QStringLiteral("events"), events);
        result.insert(QStringLiteral("has_more"), page.hasMore);
        result.insert(QStringLiteral("oldest_seq"), page.oldestSeq);
        result.insert(QStringLiteral("last_seq"), store.lastSeq(sessionId));
        result.insert(QStringLiteral("compact"), true);
        return Response::success(req.id, result);
    }

    QJsonArray events;
    for (const StoredEvent &se : store.listEvents(sessionId, limit))
        events.append(rowJson(se));
    result.insert(QStringLiteral("events"), events);
    return Response::success(req.id, result);
}

// Cross-session full-text search (jarvis#76 item 1): ranked hits over every
// stored turn + tool output, each with a small context window. Also proxied to
// the model as the session_search MCP tool and to the phone (read tier) — the
// device channel serializes through THIS helper so the two wire shapes can
// never drift.
QJsonArray ControlServer::searchHitsToJson(const QVector<SessionSearchHit> &hits)
{
    QJsonArray arr;
    for (const SessionSearchHit &h : hits) {
        if (isLegacyWorkspaceConflictPrompt(h.ev))
            continue;
        QJsonObject o;
        o.insert(QStringLiteral("session_id"), h.sessionId);
        o.insert(QStringLiteral("session_title"), h.sessionTitle);
        o.insert(QStringLiteral("seq"), h.seq);
        o.insert(QStringLiteral("ts"), h.ts);
        o.insert(QStringLiteral("score"), h.score);
        o.insert(QStringLiteral("ev"), h.ev.toJson());
        QJsonArray ctx;
        for (const StoredEvent &se : h.context) {
            QJsonObject c;
            c.insert(QStringLiteral("seq"), se.seq);
            c.insert(QStringLiteral("ts"), se.ts);
            c.insert(QStringLiteral("ev"), transcriptEvent(se.ev).toJson());
            ctx.append(c);
        }
        o.insert(QStringLiteral("context"), ctx);
        arr.append(o);
    }
    return arr;
}

Response ControlServer::handleSessionSearch(const Request &req)
{
    const QString q = req.params.value(QStringLiteral("q")).toString();
    if (q.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("q is required"));
    const int limit = req.params.value(QStringLiteral("limit")).toInt(20);
    const int ctxWin = req.params.value(QStringLiteral("context_window")).toInt(2);
    const QString sessionFilter =
        req.params.value(QStringLiteral("session_id")).toString();
    QJsonObject result;
    auto hits = m_store.searchEvents(q, limit, ctxWin, sessionFilter);
    if (currentActor() == QStringLiteral("engine")) {
        const QString setupId = onboardingState().value(QStringLiteral("session_id")).toString();
        hits.removeIf([&](const SessionSearchHit &hit) {
            const auto row = m_store.get(hit.sessionId);
            return hit.sessionId == setupId || (row && isExecutiveConversation(*row));
        });
    }
    result.insert(QStringLiteral("hits"), searchHitsToJson(hits));
    return Response::success(req.id, result);
}

Response ControlServer::handleSessionSubscribe(QWebSocket *client, const Request &req)
{
    // Replace this client's subscription set with the requested session ids and mark
    // it scoped. From now on broadcastSessionEvent() only sends it events for these
    // ids — so events for every OTHER session (e.g. a Chrome co-work chat) are never
    // delivered here. An empty list is valid and means "send me nothing" (a desktop
    // sitting on a fresh, sessionless chat). The list is authoritative each call, so
    // the client just re-sends its full current view whenever it changes.
    //
    // E05.01 additions:
    //   mode: "replace" (default, legacy) | "add" | "remove" — additive updates so a
    //         second view on the same socket does not clobber the first.
    //   since_seq: {session_id: last_seq_seen} — after the response, every stored
    //         event with seq > last_seq_seen is replayed to THIS client as ordinary
    //         session.event frames (seq-stamped), then a session.replayed marker.
    QSet<QString> ids;
    const QString setupId = currentActor() == QStringLiteral("engine")
        ? onboardingState().value(QStringLiteral("session_id")).toString() : QString();
    const QJsonArray arr = req.params.value(QStringLiteral("session_ids")).toArray();
    for (const QJsonValue &v : arr) {
        const QString s = v.toString();
        if (s.isEmpty() || s == setupId)
            continue;
        const auto row = currentActor() == QStringLiteral("engine") ? m_store.get(s) : std::nullopt;
        if (!row || !isExecutiveConversation(*row))
            ids.insert(s);
    }
    const QString mode = req.params.value(QStringLiteral("mode")).toString(QStringLiteral("replace"));
    if (mode != QStringLiteral("replace") && mode != QStringLiteral("add")
        && mode != QStringLiteral("remove"))
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("mode must be replace, add or remove"));
    QSet<QString> next = (mode == QStringLiteral("replace")) ? ids
                                                             : m_subscriptions.value(client);
    if (mode == QStringLiteral("add"))
        next.unite(ids);
    else if (mode == QStringLiteral("remove"))
        next.subtract(ids);
    m_scopedClients.insert(client);
    m_subscriptions.insert(client, next);

    const QJsonObject since = req.params.value(QStringLiteral("since_seq")).toObject();
    QJsonObject replaying;
    for (auto it = since.constBegin(); it != since.constEnd(); ++it) {
        if (!next.contains(it.key()) || !m_store.get(it.key()))
            continue;
        replaying.insert(it.key(), it.value().toInt(-1));
    }
    // Review fix: replay NOW, before returning to the event loop, so no live
    // event can overtake the replayed ones (the response follows the replay).
    for (auto it = replaying.constBegin(); it != replaying.constEnd(); ++it)
        replaySessionTo(client, it.key(), it.value().toInt(-1));

    QJsonObject result;
    result.insert(QStringLiteral("subscribed"),
                  QJsonArray::fromStringList(QStringList(next.cbegin(), next.cend())));
    if (!replaying.isEmpty())
        result.insert(QStringLiteral("replaying"), replaying);
    return Response::success(req.id, result);
}

Response ControlServer::handleWidgetViewing(QWebSocket *client, const Request &req)
{
    // The desktop holds a viewer lease for each live-widget scope it is showing
    // (a chat session id, "all" for the Canvas/Widgets tab, or "widget:<id>" for a
    // popped-out window). active=true touches/refreshes it (~15s heartbeat);
    // active=false drops it. Keyed by the socket so all of a desktop's leases are
    // released when it disconnects. The engine's live-widget supervisor reads these
    // and idles any widget no one is watching.
    const QString scope = req.params.value(QStringLiteral("scope")).toString();
    if (scope.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("widget.viewing needs a scope"));
    const QString kind = req.params.value(QStringLiteral("kind")).toString(QStringLiteral("chat"));
    const bool active = req.params.value(QStringLiteral("active")).toBool(true);
    const QString actor = currentActor();
    const bool human = actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"));
    const QString source = (human ? QStringLiteral("desktop:") : QStringLiteral("engine:")) +
                           QString::number(reinterpret_cast<quintptr>(client), 16);
    if (active) {
        m_widgetLeases.touch(scope, kind, source);
        if (human && kind == QStringLiteral("mirror"))
            wakeDesktopForViewer(scope);
        if (human && kind == QStringLiteral("chat"))
            observeChatWidgets(scope);
        if (human && kind == QStringLiteral("popout") && scope.startsWith(QStringLiteral("widget:widget_"))) {
            const QString session = m_store.chatWidgetSession(scope.mid(7));
            if (!session.isEmpty())
                observeChatWidgets(session);
        }
    } else {
        m_widgetLeases.clear(scope, source);
    }
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, result);
}

Response ControlServer::handleApprovalRespond(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    const QString approvalId = req.params.value(QStringLiteral("approval_id")).toString();
    const QString decision = req.params.value(QStringLiteral("decision")).toString();

    // E08.09: "once" (default) | "task" | "standing" — only choices the card offered.
    const QString scope = req.params.value(QStringLiteral("scope")).toString(QStringLiteral("once"));
    const QJsonObject pendPayload = m_pendingApprovals.value(approvalId).payload;
    if (scope != QStringLiteral("once") && decision == QStringLiteral("allow")) {
        const QJsonArray offered = pendPayload.value(QStringLiteral("card")).toObject()
                                       .value(QStringLiteral("choices")).toArray();
        if (!offered.contains(QJsonValue(scope)))
            return Response::failure(req.id, QStringLiteral("bad_request"),
                                     QStringLiteral("this approval does not offer a %1 grant").arg(scope));
    }
    QString err, code;
    if (!respondApprovalFor(sessionId, approvalId, decision, &err, &code, req.params))
        return Response::failure(req.id, code.isEmpty() ? QStringLiteral("no_session") : code,
                                 err);
    if (decision == QStringLiteral("allow") && !m_lastApprovalScope.isEmpty()
        && m_lastApprovalScope != scope)
        return Response::success(req.id); // signed scope differs: never widen past what was signed
    if (decision == QStringLiteral("allow") && scope != QStringLiteral("once")) {
        const CanonicalAction a = CanonicalAction::fromJson(
            pendPayload.value(QStringLiteral("binding")).toObject().value(QStringLiteral("action")).toObject());
        StandingGrant g;
        g.id = QStringLiteral("G-") + approvalId;
        g.tool = a.tool;
        g.target = a.target;
        g.task = scope == QStringLiteral("task") ? a.task : QString();
        // A task grant lives as long as a working day; a standing one until revoked.
        g.until = scope == QStringLiteral("task") ? QDateTime::currentMSecsSinceEpoch() + 24LL * 3600 * 1000 : 0;
        m_policy.addGrant(g);
        m_audit.record(QStringLiteral("grants.add"), true, QStringLiteral("high"),
                       QStringLiteral("%1 grant %2 for %3 %4 from approval %5 by %6")
                           .arg(scope, g.id, g.tool, g.target, approvalId, currentActor()));
        onPolicyChanged(QStringLiteral("grant from approval"));
    }
    // E44.03: a DENY may carry the user's free-text note (present_plan's
    // "Request Changes" feedback). Text can only ever revise — never approve.
    if (auto it = m_resolvedApprovals.find(approvalId);
        it != m_resolvedApprovals.end() && it->decision == QStringLiteral("deny")) {
        it->note = req.params.value(QStringLiteral("note")).toString().left(8000);
        if (m_approvalStore.isOpen() && !it->note.isEmpty())
            m_approvalStore.setNote(approvalId, it->note);
    }
    return Response::success(req.id);
}

// --- E44.03: daemon approval registry for security asks ---------------------

static constexpr int kMaxPendingAsks = 64;

void ControlServer::reapResolvedApprovals()
{
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    for (auto it = m_pendingApprovals.begin(); it != m_pendingApprovals.end();) {
        const bool registry = it->kind == QStringLiteral("ask") ||
                              it->kind == QStringLiteral("plan") ||
                              it->kind == QStringLiteral("install");
        if (it->kind == QStringLiteral("inject") && it->expiresAt != 0 && now > it->expiresAt
            && m_injectionHeld.value(it->sessionId).source == QStringLiteral("inbox")) {
            m_injectionHeld.remove(it->sessionId);
            finishInboxWake(it->sessionId);
            it = m_pendingApprovals.erase(it);
            continue;
        }
        if (registry && it->expiresAt != 0 && now > it->expiresAt) {
            if (m_approvalStore.isOpen())
                m_approvalStore.resolve(it.key(), QStringLiteral("expired"),
                                        QStringLiteral("daemon"), QString(), it->expiresAt);
            ResolvedApproval ra;
            ra.decision = QStringLiteral("expired");
            ra.kind = it->kind;
            ra.sessionId = it->sessionId;
            ra.at = now;
            m_resolvedApprovals.insert(it.key(), ra);
            if (it->payload.contains(QStringLiteral("action_execution"))) {
                if (const auto row = m_approvalStore.get(it.key()))
                    publishApprovalExecution(*row, QStringLiteral("expired"));
                announceApprovalResolved({{QStringLiteral("approval_id"), it.key()},
                    {QStringLiteral("session_id"), it->sessionId}, {QStringLiteral("decision"), ra.decision}});
            }
            it = m_pendingApprovals.erase(it);
        } else {
            ++it;
        }
    }
    for (auto it = m_resolvedApprovals.begin(); it != m_resolvedApprovals.end();) {
        if (now - it->at > 10 * 60 * 1000)
            it = m_resolvedApprovals.erase(it);
        else
            ++it;
    }
}

QString ControlServer::registerAsk(const QString &kind, const QString &askKind,
                                   const QString &sessionId, const QString &question,
                                   const QJsonArray &options, const QString &risk,
                                   const QJsonObject &payload, qint64 ttlMs)
{
    reapResolvedApprovals();
    const QString id = genApprovalId(kind);
    PendingApproval pa;
    pa.sessionId = sessionId;
    pa.kind = kind;
    pa.createdAt = QDateTime::currentMSecsSinceEpoch();
    pa.expiresAt = pa.createdAt + ttlMs;
    pa.askKind = askKind;
    pa.question = question;
    pa.options = options;
    pa.risk = risk;
    pa.payload = payload;
    const bool transcript = payload.value(QStringLiteral("chat_transcript")).toBool();
    const bool mustPersist = transcript || payload.contains(QStringLiteral("onboarding_card"));
    if (mustPersist && !m_approvalStore.isOpen())
        return {};
    if (m_approvalStore.isOpen()) {
        // E05.03: the ask survives a daemon restart.
        ApprovalRow row;
        row.id = id;
        row.kind = kind;
        row.askKind = askKind;
        row.sessionId = sessionId;
        row.question = question;
        row.options = options;
        row.risk = risk;
        row.payload = payload;
        if (payload.contains(QStringLiteral("action_execution")))
            row.execution = QStringLiteral("ready");
        row.subject = payload.value(QStringLiteral("subject")).toString();
        row.createdAt = pa.createdAt;
        row.expiresAt = pa.expiresAt;
        if (!m_approvalStore.insert(row)) {
            qWarning("jarvisd: approval %s not persisted: %s", qPrintable(id),
                     qPrintable(m_approvalStore.lastError()));
            if (mustPersist)
                return {};
        }
    }
    if (transcript) {
        // The transcript stores presentation, never a challenge or executable action.
        const QJsonObject source = pa.payload.value(QStringLiteral("card")).toObject();
        QJsonObject display;
        for (const auto &key : {QStringLiteral("title"), QStringLiteral("why"), QStringLiteral("what"),
                                QStringLiteral("risk")})
            display.insert(key, source.value(key));
        const QString duties = pa.payload.value(QStringLiteral("team_action")).toObject()
            .value(QStringLiteral("agent_def")).toObject().value(QStringLiteral("system_prompt")).toString();
        if (!duties.isEmpty())
            display.insert(QStringLiteral("detail"), QJsonObject{{QStringLiteral("kind"), QStringLiteral("text")},
                                                                 {QStringLiteral("text"), duties}});
        else if (pa.payload.value(QStringLiteral("action_execution")).toObject().value(QStringLiteral("tool"))
                     .toString().startsWith(QStringLiteral("native__schedule_")))
            display.insert(QStringLiteral("detail"), source.value(QStringLiteral("detail")));
        if (publishLifecycleEvent(sessionId, NormalizedBrainEvent(NormalizedBrainEvent::Kind::ChatCard,
            {{QStringLiteral("card_id"), id}, {QStringLiteral("card_type"), QStringLiteral("approval")},
             {QStringLiteral("card"), display}})) < 0) {
            m_approvalStore.resolve(id, QStringLiteral("deny"), QStringLiteral("daemon"),
                                    QStringLiteral("Could not persist the approval card."));
            return {};
        }
        m_cardPresentedThisTurn.insert(sessionId);
    }
    m_pendingApprovals.insert(id, pa);
    broadcastAdminEvent(QStringLiteral("approval.requested"), pendingAskJson(id, pa));
    return id;
}

QJsonObject ControlServer::pendingAskJson(const QString &id, const PendingApproval &pa) const
{
    QJsonObject o;
    o.insert(QStringLiteral("approval_id"), id);
    o.insert(QStringLiteral("session_id"), pa.sessionId);
    o.insert(QStringLiteral("kind"), pa.askKind);
    o.insert(QStringLiteral("question"), pa.question);
    o.insert(QStringLiteral("options"), pa.options);
    o.insert(QStringLiteral("risk"), pa.risk);
    o.insert(QStringLiteral("created_at"), pa.createdAt);
    o.insert(QStringLiteral("expires_at"), pa.expiresAt);
    // E08.09: the same structured card on every surface.
    if (pa.payload.contains(QStringLiteral("card")))
        o.insert(QStringLiteral("card"), pa.payload.value(QStringLiteral("card")));
    if (pa.payload.value(QStringLiteral("chat_transcript")).toBool())
        o.insert(QStringLiteral("chat_transcript"), true);
    // E10.04: what the phone signs.
    o.insert(QStringLiteral("challenge"),
             const_cast<ControlServer *>(this)->challengeFor(id).toJson());
    return o;
}

QString ControlServer::takePairRole(const QString &code)
{
    return m_pairCodeRole.take(code);
}

void ControlServer::broadcastAdminEvent(const QString &event, const QJsonObject &data)
{
    // E43.01: remote desktop clients (device channel, role client) get the same
    // admin-only cards (approvals, devices.changed) as the local app.
    emit adminEvent(event, data);
    // Approval cards go to ADMIN control clients only (the desktop): an engine
    // connection can neither answer them nor needs to see them.
    QJsonObject frame;
    frame.insert(QStringLiteral("v"), 1);
    frame.insert(QStringLiteral("event"), event);
    frame.insert(QStringLiteral("data"), data);
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
    for (QWebSocket *client : std::as_const(m_adminClients))
        client->sendTextMessage(payload);
}

// E04.04: per-device lend settings. Admin (desktop app) or the paired device
// itself at the biometric tier; never the engine (not on its allowlist).
Response ControlServer::lendResponse(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("device_id")).toString();
    if (req.method == QStringLiteral("devices.lend.get")) {
        QJsonObject r;
        if (id.isEmpty())
            r.insert(QStringLiteral("devices"), m_lend.toJson());
        else
            r.insert(QStringLiteral("lend"), m_lend.get(id).toJson());
        return Response::success(req.id, r);
    }
    // Review fix: a device may change only ITS OWN lending (a phone cannot lend
    // the laptop's shell); the admin app and a client desktop (the user's own
    // UI) may set any paired device; unknown devices are refused.
    const QString actor = currentActor();
    if (!m_deviceReg.get(id))
        return Response::failure(req.id, QStringLiteral("no_device"), QStringLiteral("unknown device: ") + id);
    if (actor.startsWith(QStringLiteral("device:"))) {
        const QString me = actor.mid(7);
        const auto row = m_deviceReg.get(me);
        if (me != id && !(row && row->role == QStringLiteral("client")))
            return Response::failure(req.id, QStringLiteral("forbidden"),
                                     QStringLiteral("a device can only change what it lends itself"));
    }
    QString err;
    if (!m_lend.set(id, req.params.value(QStringLiteral("patch")).toObject(), &err))
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 err.isEmpty() ? m_lend.lastError() : err);
    m_audit.record(QStringLiteral("devices.lend.set"), true, QStringLiteral("medium"),
                   QStringLiteral("%1 lend -> %2").arg(id, QString::fromUtf8(QJsonDocument(
                       req.params.value(QStringLiteral("patch")).toObject()).toJson(QJsonDocument::Compact))));
    rerouteWaitingTasks();
    announceDevicesChanged(id, m_deviceLive.value(id).online ? QStringLiteral("online")
                                                            : QStringLiteral("offline"));
    QJsonObject r;
    r.insert(QStringLiteral("lend"), m_lend.get(id).toJson());
    return Response::success(req.id, r);
}

// E05.02: index every persisted session event in the global log (kind only —
// the event body already lives in events).
void ControlServer::noteGlobalEvent(const QString &sessionId, const NormalizedBrainEvent &ev)
{
    if (ev.seq < 0 || !m_eventLog.isOpen())
        return;
    QJsonObject d;
    d.insert(QStringLiteral("kind"), NormalizedBrainEvent::kindToString(ev.kind));
    m_eventLog.append(QStringLiteral("session.event"), sessionId, ev.seq, d);
}

// events.since{gseq, limit}: one ordered feed of everything that happened on the
// server (session events by reference, approvals resolved, ...). A client that
// was away resumes from its last gseq; session bodies come from
// session.history since_seq.
Response ControlServer::eventsSinceResponse(const Request &req)
{
    if (!m_eventLog.isOpen())
        return Response::failure(req.id, QStringLiteral("unavailable"),
                                 QStringLiteral("event log unavailable"));
    const qint64 since = qint64(req.params.value(QStringLiteral("gseq")).toDouble(0));
    const int limit = req.params.value(QStringLiteral("limit")).toInt(500);
    bool more = false;
    QJsonArray arr;
    for (const LoggedEvent &e : m_eventLog.since(since, limit, &more))
        arr.append(e.toJson());
    QJsonObject r;
    r.insert(QStringLiteral("events"), arr);
    r.insert(QStringLiteral("has_more"), more);
    r.insert(QStringLiteral("last_gseq"), m_eventLog.lastGseq());
    return Response::success(req.id, r);
}

// E05.03: one place that announces a resolution — desktop admin clients, every
// authed device (approvalResolved -> DeviceServer), and the global event log.
void ControlServer::announceApprovalResolved(const QJsonObject &ev)
{
    broadcastAdminEvent(QStringLiteral("approval.resolved"), ev);
    if (m_eventLog.isOpen())
        m_eventLog.append(QStringLiteral("approval.resolved"),
                          ev.value(QStringLiteral("session_id")).toString(), -1, ev);
    emit approvalResolved(ev);
}

// E05.03: after a restart, every still-valid registry ask is pending again and
// recent answers remain readable through approval.status.
void ControlServer::restorePersistedApprovals()
{
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    for (const QString &id : m_approvalStore.expire(now)) {
        if (const auto row = m_approvalStore.get(id); row && !row->execution.isEmpty())
            publishApprovalExecution(*row, QStringLiteral("expired"));
    }
    m_approvalStore.prune(now - 7LL * 24 * 3600 * 1000);
    int restored = 0;
    for (const ApprovalRow &row : m_approvalStore.pending(now)) {
        if (row.kind != QStringLiteral("ask") && row.kind != QStringLiteral("plan") &&
            row.kind != QStringLiteral("install"))
            continue;
        if (row.askKind == QStringLiteral("mcp") && row.execution.isEmpty()
            && row.payload.value(QStringLiteral("chat_transcript")).toBool()) {
            m_approvalStore.resolve(row.id, QStringLiteral("cancelled"), QStringLiteral("daemon"),
                QStringLiteral("Ask again so Core can save the exact action for automatic continuation."));
            publishApprovalExecution(row, QStringLiteral("cancelled"));
            continue;
        }
        PendingApproval pa;
        pa.sessionId = row.sessionId;
        pa.kind = row.kind;
        pa.createdAt = row.createdAt;
        pa.expiresAt = row.expiresAt;
        pa.askKind = row.askKind;
        pa.question = row.question;
        pa.options = row.options;
        pa.risk = row.risk;
        pa.payload = row.payload;
        m_pendingApprovals.insert(row.id, pa);
        ++restored;
    }
    for (const ApprovalRow &row : m_approvalStore.resolvedSince(now - 10 * 60 * 1000)) {
        ResolvedApproval ra;
        ra.decision = row.state;
        ra.note = row.note;
        ra.kind = row.kind;
        ra.sessionId = row.sessionId;
        ra.subject = row.subject;
        ra.consumed = row.consumed;
        ra.at = row.resolvedAt;
        ra.by = row.resolvedBy;
        m_resolvedApprovals.insert(row.id, ra);
    }
    if (restored > 0)
        qInfo("jarvisd: restored %d pending approval(s) from the store", restored);
    for (const ApprovalRow &row : m_approvalStore.executions(QStringLiteral("executing")))
        finishApprovalExecution(row.id, Response::failure(0, QStringLiteral("interrupted"),
            QStringLiteral("Core restarted during execution. Check whether the action took effect before requesting it again.")));
    for (const ApprovalRow &row : m_approvalStore.executions(QStringLiteral("ready")))
        QTimer::singleShot(0, this, [this, id = row.id] { runApprovalExecution(id); });
}

// E05.02 idempotency. request_id is opt-in per request; only SUCCESSFUL
// responses are remembered (a refusal such as emergency_stop must stay
// retryable once the cause is gone).
static QString requestIdOf(const Request &req)
{
    // Conflict file data must always pass the current workspace checks.
    // The resolution handler deduplicates against the reviewed revisions.
    if (req.method == QStringLiteral("workspace.conflicts") || req.method == QStringLiteral("workspace.conflict.inspect") ||
        req.method == QStringLiteral("workspace.resolve_conflict"))
        return {};
    const QJsonValue v = req.params.value(QStringLiteral("request_id"));
    if (!v.isString())
        return QString();
    const QString s = v.toString();
    return (s.isEmpty() || s.size() > 128) ? QString() : s;
}

std::optional<Response> ControlServer::idempotentReplay(const QString &actor, const Request &req)
{
    if (req.method == QStringLiteral("desktop.watch") || req.method == QStringLiteral("desktop.unwatch") ||
        req.method == QStringLiteral("mirror.start") || req.method == QStringLiteral("mirror.stop"))
        return std::nullopt;
    const QString rid = requestIdOf(req);
    if (rid.isEmpty() || !m_eventLog.isOpen())
        return std::nullopt;
    const QString key = EventLog::idempotencyKey(actor, req.method, rid);
    const auto cached = m_eventLog.cachedResponse(key);
    if (!cached) {
        // A duplicate of a request still being answered (async / queued) must
        // not run a second time either.
        if (m_inflightIdempotency.contains(key))
            return Response::failure(req.id, QStringLiteral("in_progress"),
                                     QStringLiteral("the same request is still running"));
        m_inflightIdempotency.insert(key);
        return std::nullopt;
    }
    QJsonObject result = *cached;
    result.insert(QStringLiteral("idempotent_replay"), true);
    return Response::success(req.id, result);
}

void ControlServer::idempotentStore(const QString &actor, const Request &req, const Response &resp)
{
    if (req.method == QStringLiteral("desktop.watch") || req.method == QStringLiteral("desktop.unwatch") ||
        req.method == QStringLiteral("mirror.start") || req.method == QStringLiteral("mirror.stop"))
        return;
    const QString rid = requestIdOf(req);
    if (rid.isEmpty() || resp.deferred)
        return;
    const QString key = EventLog::idempotencyKey(actor, req.method, rid);
    m_inflightIdempotency.remove(key);
    if (!resp.ok || !m_eventLog.isOpen())
        return;
    m_eventLog.storeResponse(key, resp.result);
}

Response ControlServer::handleApprovalRequest(const Request &req)
{
    const QJsonObject p = req.params;
    const QString sessionId = p.value(QStringLiteral("session_id")).toString();
    QString askKind = p.value(QStringLiteral("kind")).toString(QStringLiteral("tool"));
    static const QRegularExpression kindRe(QStringLiteral("^[a-z_.]{1,32}$"));
    if (!kindRe.match(askKind).hasMatch())
        askKind = QStringLiteral("tool");
    const QString question = p.value(QStringLiteral("question")).toString().left(20000);
    if (question.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("question is required"));
    const bool plan = askKind == QStringLiteral("plan");
    if (plan && sessionId.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("a plan approval needs session_id"));
    // E07.05: no new asks while stopped (callers treat a failure as deny).
    if (m_emergency.isEngaged())
        return Response::failure(req.id, QStringLiteral("emergency_stop"),
                                 QStringLiteral("emergency stop is engaged; nothing may be "
                                                "approved until emergency.resume"));
    reapResolvedApprovals();
    int pending = 0;
    for (const PendingApproval &pa : std::as_const(m_pendingApprovals))
        if (pa.kind == QStringLiteral("ask") || pa.kind == QStringLiteral("plan"))
            ++pending;
    if (pending >= kMaxPendingAsks)
        return Response::failure(req.id, QStringLiteral("too_many_pending"),
                                 QStringLiteral("too many unanswered approval requests"));
    QJsonArray options;
    for (const QJsonValue &v : p.value(QStringLiteral("options")).toArray())
        if (v.isString() && options.size() < 8)
            options.append(v.toString().left(80));
    if (options.isEmpty()) {
        options.append(plan ? QStringLiteral("Approve & Build") : QStringLiteral("Allow"));
        options.append(plan ? QStringLiteral("Request Changes") : QStringLiteral("Deny"));
    }
    // Default 120 s (policy asks); a plan may wait up to a day.
    const qint64 maxTtl = plan ? 24LL * 3600 * 1000 : 3600LL * 1000;
    const qint64 ttl = qBound<qint64>(5000, qint64(p.value(QStringLiteral("timeout_ms"))
                                                       .toDouble(plan ? 86400000.0 : 120000.0)),
                                      maxTtl);
    // E08.07: an ask for a concrete action is BOUND to it (canonical action +
    // hash, actor, single-use nonce, expiry, policy rev). Executing it later
    // needs policy.consume with the same action; a denied action is not askable.
    QJsonObject askPayload;
    if (p.value(QStringLiteral("action")).isObject()) {
        const CanonicalAction a = callerAction(p.value(QStringLiteral("action")).toObject());
        if (a.tool.isEmpty())
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("action.tool is required"));
        PolicyContext ctx = buildPolicyContext();
        const Decision d = PolicyEngine::decide(a, ctx);
        if (d.decision == QStringLiteral("deny"))
            return Response::failure(req.id, QStringLiteral("policy_denied"),
                                     QStringLiteral("policy denies this action (%1): %2")
                                         .arg(d.ruleIds.join(QLatin1Char(',')), d.reason));
        QByteArray nonce(16, Qt::Uninitialized);
        for (char &c : nonce)
            c = char(QRandomGenerator::system()->bounded(256));
        askPayload.insert(QStringLiteral("binding"),
                          QJsonObject{{QStringLiteral("action"), a.toJson()},
                                      {QStringLiteral("action_hash"), a.hash()},
                                      {QStringLiteral("actor"), a.actor},
                                      {QStringLiteral("nonce"), QString::fromLatin1(nonce.toHex())},
                                      {QStringLiteral("policy_rev"), d.policyRev},
                                      {QStringLiteral("layer"), d.layer},
                                      {QStringLiteral("rule_ids"), QJsonArray::fromStringList(d.ruleIds)},
                                      {QStringLiteral("reason"), d.reason}});
        askPayload.insert(QStringLiteral("card"),
                          PolicyEngine::approvalCard(a, d, p.value(QStringLiteral("risk")).toString()));
    }
    const QString id = registerAsk(plan ? QStringLiteral("plan") : QStringLiteral("ask"),
                                   askKind, sessionId, question, options,
                                   p.value(QStringLiteral("risk")).toString(QStringLiteral("high")),
                                   askPayload, ttl);
    m_audit.record(QStringLiteral("approval.request"), true, QStringLiteral("medium"),
                   askKind + QStringLiteral(": ") + question.left(80), sessionId);
    QJsonObject r;
    r.insert(QStringLiteral("approval_id"), id);
    r.insert(QStringLiteral("expires_at"), m_pendingApprovals.value(id).expiresAt);
    if (askPayload.contains(QStringLiteral("binding")))
        r.insert(QStringLiteral("action_hash"),
                 askPayload.value(QStringLiteral("binding")).toObject().value(QStringLiteral("action_hash")));
    return Response::success(req.id, r);
}

Response ControlServer::handleApprovalStatus(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("approval_id")).toString();
    reapResolvedApprovals();
    QJsonObject r;
    r.insert(QStringLiteral("approval_id"), id);
    if (const auto row = m_approvalStore.isOpen() ? m_approvalStore.get(id) : std::nullopt;
        row && !row->execution.isEmpty()) {
        r.insert(QStringLiteral("state"), row->state);
        if (row->state == QStringLiteral("allow"))
            r.insert(QStringLiteral("action_state"), row->execution == QStringLiteral("ready")
                     ? QStringLiteral("approved") : row->execution);
        else
            r.insert(QStringLiteral("action_state"), row->state == QStringLiteral("deny")
                     ? QStringLiteral("denied") : row->state);
        if (currentActor() == QStringLiteral("admin") && !row->executionResult.isEmpty())
            r.insert(QStringLiteral("action_result"), row->executionResult);
        return Response::success(req.id, r);
    }
    if (auto it = m_pendingApprovals.constFind(id);
        it != m_pendingApprovals.constEnd() &&
        (it->kind == QStringLiteral("ask") || it->kind == QStringLiteral("plan") ||
         it->kind == QStringLiteral("install"))) {
        r.insert(QStringLiteral("state"), QStringLiteral("pending"));
        return Response::success(req.id, r);
    }
    if (auto it = m_resolvedApprovals.constFind(id); it != m_resolvedApprovals.constEnd()) {
        r.insert(QStringLiteral("state"), it->decision);
        if (!it->note.isEmpty())
            r.insert(QStringLiteral("note"), it->note);
        return Response::success(req.id, r);
    }
    r.insert(QStringLiteral("state"), QStringLiteral("unknown"));
    return Response::success(req.id, r);
}

Response ControlServer::handleApprovalCancel(const Request &req)
{
    // The asker withdrew (its own timeout). Equivalent to a deny; only registry
    // asks (ask-/plan-) can be withdrawn this way.
    const QString id = req.params.value(QStringLiteral("approval_id")).toString();
    auto it = m_pendingApprovals.find(id);
    if (it == m_pendingApprovals.end() ||
        (it->kind != QStringLiteral("ask") && it->kind != QStringLiteral("plan")))
        return Response::failure(req.id, QStringLiteral("not_found"),
                                 QStringLiteral("no pending ask with that id"));
    ResolvedApproval ra;
    ra.decision = QStringLiteral("cancelled");
    ra.kind = it->kind;
    ra.sessionId = it->sessionId;
    ra.at = QDateTime::currentMSecsSinceEpoch();
    ra.by = currentActor();
    if (m_approvalStore.isOpen())
        m_approvalStore.resolve(id, ra.decision, ra.by, QString(), ra.at);
    m_pendingApprovals.erase(it);
    m_resolvedApprovals.insert(id, ra);
    QJsonObject ev;
    ev.insert(QStringLiteral("approval_id"), id);
    ev.insert(QStringLiteral("decision"), ra.decision);
    ev.insert(QStringLiteral("session_id"), ra.sessionId);
    ev.insert(QStringLiteral("by_device"), ra.by);
    announceApprovalResolved(ev);
    if (const auto row = m_approvalStore.get(id); row && !row->execution.isEmpty())
        publishApprovalExecution(*row, QStringLiteral("cancelled"));
    return Response::success(req.id);
}

Response ControlServer::handleApprovalList(const Request &req)
{
    reapResolvedApprovals();
    QJsonArray arr;
    for (auto it = m_pendingApprovals.constBegin(); it != m_pendingApprovals.constEnd(); ++it) {
        if (it->kind == QStringLiteral("ask") || it->kind == QStringLiteral("plan") ||
            it->kind == QStringLiteral("install"))
            arr.append(pendingAskJson(it.key(), it.value()));
    }
    QJsonObject r;
    r.insert(QStringLiteral("approvals"), arr);
    return Response::success(req.id, r);
}

// --- E44.06: mcp.add / plugins.install approve:true needs a REAL approval ----

bool ControlServer::consumeInstallApproval(const QString &approvalId, const QString &subject)
{
    reapResolvedApprovals();
    auto it = m_resolvedApprovals.find(approvalId);
    if (approvalId.isEmpty() || it == m_resolvedApprovals.end() ||
        it->kind != QStringLiteral("install") || it->decision != QStringLiteral("allow") ||
        it->consumed || it->subject != subject)
        return false;
    it->consumed = true;
    if (m_approvalStore.isOpen())
        m_approvalStore.consume(approvalId);
    return true;
}

Response ControlServer::needsInstallApproval(const Request &req, const QString &subject,
                                             const QString &summary, QJsonObject result)
{
    // Register (or re-issue) a registry approval the user answers with
    // approval.respond; on "allow" the daemon replays this exact request.
    QJsonObject payload;
    payload.insert(QStringLiteral("method"), req.method);
    QJsonObject params = req.params;
    params.remove(QStringLiteral("approve"));
    params.remove(QStringLiteral("approval_id"));
    payload.insert(QStringLiteral("params"), params);
    payload.insert(QStringLiteral("subject"), subject);
    QJsonArray options;
    options.append(QStringLiteral("Allow"));
    options.append(QStringLiteral("Deny"));
    const QString id = registerAsk(QStringLiteral("install"), req.method, QString(), summary,
                                   options, QStringLiteral("high"), payload, kApprovalTtlMs);
    result.insert(QStringLiteral("ok"), false);
    result.insert(QStringLiteral("needs_approval"), true);
    result.insert(QStringLiteral("approval_id"), id);
    return Response::success(req.id, result);
}

// Enumerate the MCP servers configured in the BRAINS' OWN CLI configs
// (~/.claude.json mcpServers for claude, ~/.codex/config.toml [mcp_servers.*] for
// codex). Each entry: {brain, name, transport, endpoint, token}. These are NORMALLY
// isolated away (the brains run with --strict-mcp-config / --ignore-user-config); the
// user re-enables specific ones via mcp.cli_set_enabled, which imports them into the
// Jarvis registry (named "cli:<brain>:<name>") so the normal isolated injection picks
// them up.
static QList<QJsonObject> enumerateCliMcp()
{
    QList<QJsonObject> out;
    // claude — JSON
    {
        QFile f(QDir::homePath() + QStringLiteral("/.claude.json"));
        if (f.open(QIODevice::ReadOnly)) {
            const QJsonObject servers =
                QJsonDocument::fromJson(f.readAll()).object()
                    .value(QStringLiteral("mcpServers")).toObject();
            f.close();
            for (auto it = servers.constBegin(); it != servers.constEnd(); ++it) {
                const QJsonObject s = it.value().toObject();
                QString transport, endpoint, token;
                if (s.contains(QStringLiteral("url"))) {
                    transport = QStringLiteral("http");
                    endpoint = s.value(QStringLiteral("url")).toString();
                    QString auth = s.value(QStringLiteral("headers")).toObject()
                                       .value(QStringLiteral("Authorization")).toString();
                    if (auth.startsWith(QStringLiteral("Bearer ")))
                        token = auth.mid(7);
                    else
                        token = s.value(QStringLiteral("token")).toString();
                } else if (s.contains(QStringLiteral("command"))) {
                    transport = QStringLiteral("stdio");
                    QStringList parts{ s.value(QStringLiteral("command")).toString() };
                    for (const QJsonValue &a : s.value(QStringLiteral("args")).toArray())
                        parts << a.toString();
                    endpoint = parts.join(QLatin1Char(' '));
                }
                if (endpoint.isEmpty())
                    continue;
                out.append(QJsonObject{{QStringLiteral("brain"), QStringLiteral("claude")},
                                       {QStringLiteral("name"), it.key()},
                                       {QStringLiteral("transport"), transport},
                                       {QStringLiteral("endpoint"), endpoint},
                                       {QStringLiteral("token"), token}});
            }
        }
    }
    // codex — TOML (line-based: [mcp_servers.NAME] tables; capture url/command/args)
    {
        QFile f(QDir::homePath() + QStringLiteral("/.codex/config.toml"));
        if (f.open(QIODevice::ReadOnly | QIODevice::Text)) {
            const QList<QByteArray> lines = f.readAll().split('\n');
            f.close();
            QString cur, url, command, endpoint;
            QStringList args;
            auto flush = [&]() {
                if (!cur.isEmpty()) {
                    QString tr, ep;
                    if (!url.isEmpty()) { tr = QStringLiteral("http"); ep = url; }
                    else if (!command.isEmpty()) {
                        tr = QStringLiteral("stdio");
                        ep = command;
                        for (const QString &a : std::as_const(args)) ep += QLatin1Char(' ') + a;
                    }
                    if (!ep.isEmpty())
                        out.append(QJsonObject{{QStringLiteral("brain"), QStringLiteral("codex")},
                                               {QStringLiteral("name"), cur},
                                               {QStringLiteral("transport"), tr},
                                               {QStringLiteral("endpoint"), ep},
                                               {QStringLiteral("token"), QString()}});
                }
                cur.clear(); url.clear(); command.clear(); args.clear();
            };
            for (const QByteArray &raw : lines) {
                const QString line = QString::fromUtf8(raw).trimmed();
                if (line.startsWith(QLatin1Char('['))) {
                    const int close = line.indexOf(QLatin1Char(']'));
                    const QString hdr = close > 1 ? line.mid(1, close - 1) : QString();
                    if (hdr.startsWith(QStringLiteral("mcp_servers."))) {
                        const QString top =
                            hdr.mid(12).section(QLatin1Char('.'), 0, 0);
                        if (top != cur) { flush(); cur = top; }
                    } else {
                        flush();
                    }
                    continue;
                }
                if (cur.isEmpty())
                    continue;
                const int eq = line.indexOf(QLatin1Char('='));
                if (eq < 0)
                    continue;
                const QString key = line.left(eq).trimmed();
                QString val = line.mid(eq + 1).trimmed();
                auto unquote = [](QString v) {
                    if (v.size() >= 2 && (v.front() == QLatin1Char('"') || v.front() == QLatin1Char('\'')))
                        v = v.mid(1, v.size() - 2);
                    return v;
                };
                if (key == QStringLiteral("url")) url = unquote(val);
                else if (key == QStringLiteral("command")) command = unquote(val);
                else if (key == QStringLiteral("args") && val.startsWith(QLatin1Char('['))) {
                    val = val.mid(1, val.lastIndexOf(QLatin1Char(']')) - 1);
                    for (const QString &p : val.split(QLatin1Char(',')))
                        if (!p.trimmed().isEmpty()) args << unquote(p.trimmed());
                }
            }
            flush();
        }
    }
    return out;
}

// --- Contract A v2: MCP registry (delegates to McpRegistry) ----------------

// mcp.cli_list -> the brains' own CLI MCP servers + whether each is currently
// imported (re-enabled) into the Jarvis registry.
Response ControlServer::handleMcpCliList(const Request &req)
{
    QStringList importedNames;
    if (m_mcp)
        for (const McpServerRow &r : m_mcp->list())
            importedNames << r.name;
    QJsonArray arr;
    for (const QJsonObject &s : enumerateCliMcp()) {
        const QString synthetic = QStringLiteral("cli:%1:%2")
            .arg(s.value(QStringLiteral("brain")).toString(),
                 s.value(QStringLiteral("name")).toString());
        QJsonObject o{{QStringLiteral("brain"), s.value(QStringLiteral("brain"))},
                      {QStringLiteral("name"), s.value(QStringLiteral("name"))},
                      {QStringLiteral("transport"), s.value(QStringLiteral("transport"))},
                      {QStringLiteral("endpoint"), s.value(QStringLiteral("endpoint"))},
                      {QStringLiteral("enabled"), importedNames.contains(synthetic)}};
        arr.append(o);
    }
    QJsonObject result;
    result.insert(QStringLiteral("servers"), arr);
    return Response::success(req.id, result);
}

// mcp.cli_set_enabled {brain,name,enabled} -> import (enabled) the CLI server into
// the Jarvis registry as "cli:<brain>:<name>", or remove it (disabled). The registry
// is already injected into both brains under the isolated path, so a re-enabled CLI
// server's tools become available again.
Response ControlServer::handleMcpCliSetEnabled(const Request &req)
{
    const QString brain = req.params.value(QStringLiteral("brain")).toString();
    const QString name = req.params.value(QStringLiteral("name")).toString();
    const bool enabled = req.params.value(QStringLiteral("enabled")).toBool();
    if (brain.isEmpty() || name.isEmpty() || !m_mcp)
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("brain and name required"));
    const QString synthetic = QStringLiteral("cli:%1:%2").arg(brain, name);
    // Remove any existing import first (idempotent).
    for (const McpServerRow &r : m_mcp->list())
        if (r.name == synthetic)
            m_mcp->remove(r.id);
    if (enabled) {
        QJsonObject match;
        for (const QJsonObject &s : enumerateCliMcp())
            if (s.value(QStringLiteral("brain")).toString() == brain
                && s.value(QStringLiteral("name")).toString() == name) {
                match = s;
                break;
            }
        if (match.isEmpty())
            return Response::failure(req.id, QStringLiteral("not_found"),
                                     QStringLiteral("CLI server not found"));
        // Check the store write (mirrors handleMcpAdd): a discarded return here
        // reported {ok:true} even when the import row never persisted.
        const QString id = m_mcp->add(synthetic,
                                      match.value(QStringLiteral("transport")).toString(),
                                      match.value(QStringLiteral("endpoint")).toString(),
                                      match.value(QStringLiteral("token")).toString(), true,
                                      QStringLiteral("medium"));
        if (id.isEmpty())
            return Response::failure(req.id, QStringLiteral("store_error"), m_store.lastError());
    }
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("enabled"), enabled);
    return Response::success(req.id, result);
}

Response ControlServer::handleMcpList(const Request &req)
{
    QJsonArray arr;
    for (const McpServerRow &row : m_mcp->list())
        arr.append(row.toJson());
    QJsonObject result;
    result.insert(QStringLiteral("servers"), arr);
    return Response::success(req.id, result);
}

Response ControlServer::handleMcpAdd(const Request &req)
{
    const QJsonObject p = req.params;
    const QString name = p.value(QStringLiteral("name")).toString(QStringLiteral("Unnamed"));
    const QString transport = p.value(QStringLiteral("transport")).toString(QStringLiteral("http"));
    const QString endpoint = p.value(QStringLiteral("endpoint")).toString();
    const QString token = p.value(QStringLiteral("token")).toString();
    const bool enabled = p.value(QStringLiteral("enabled")).toBool(true);
    const QString risk = p.value(QStringLiteral("risk")).toString(QStringLiteral("medium"));
    if (endpoint.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("endpoint is required"));
    // E24.04: a remote endpoint must be https and must not be an internal
    // address (SSRF); stdio servers are sandboxed at launch (E24.03).
    if (transport == QStringLiteral("http")) {
        QString why;
        if (!McpRegistry::endpointAllowed(endpoint, &why))
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("refused: ") + why);
    }

    // Supply-chain gate (jarvis#76 item 12): an npx/uvx stdio server is a
    // package INSTALL the codex CLI will execute on the next brain launch —
    // this add is the only enforcement window. Query OSV for MAL-* advisories;
    // a hit returns needs_approval (plugins.install contract) unless the caller
    // explicitly re-sent with approve:true. Offline/timeout FAILS OPEN.
    if (transport == QStringLiteral("stdio")) {
        if (const auto pkg = OsvAdvisory::parseStdioEndpoint(endpoint)) {
            const OsvAdvisory::Result osv = OsvAdvisory::check(*pkg);
            if (osv.ok && osv.hasMalware) {
                // E44.06: approve:true alone is NOT an approval — it must carry
                // an approval_id the user ALLOWED (approval.respond) for exactly
                // this package+endpoint.
                const QString subject = QStringLiteral("mcp:") + pkg->name +
                                        QLatin1Char('|') + endpoint;
                const bool approved =
                    p.value(QStringLiteral("approve")).toBool() &&
                    consumeInstallApproval(p.value(QStringLiteral("approval_id")).toString(),
                                           subject);
                if (!approved) {
                    m_audit.record(QStringLiteral("mcp.add"), false,
                                   QStringLiteral("high"),
                                   QStringLiteral("OSV malware advisory on %1: %2")
                                       .arg(pkg->name,
                                            osv.advisoryIds.join(QStringLiteral(","))));
                    QJsonObject r;
                    r.insert(QStringLiteral("ok"), false);
                    r.insert(QStringLiteral("needs_approval"), true);
                    r.insert(QStringLiteral("approval_tier"), QStringLiteral("biometric"));
                    r.insert(QStringLiteral("reason"),
                             QStringLiteral("OSV malware advisory: ")
                                 + osv.advisoryIds.join(QStringLiteral(", "))
                                 + (osv.summary.isEmpty()
                                        ? QString()
                                        : QStringLiteral(" — ") + osv.summary));
                    r.insert(QStringLiteral("advisory_ids"),
                             QJsonArray::fromStringList(osv.advisoryIds));
                    r.insert(QStringLiteral("package"), pkg->name);
                    return needsInstallApproval(
                        req, subject,
                        QStringLiteral("Install MCP server '%1' (%2) despite an OSV "
                                       "malware advisory (%3)?")
                            .arg(name, pkg->name,
                                 osv.advisoryIds.join(QStringLiteral(", "))),
                        r);
                }
                m_audit.record(QStringLiteral("mcp.add"), true, QStringLiteral("high"),
                               QStringLiteral("user approved DESPITE OSV advisory: ")
                                   + pkg->name);
            } else if (!osv.ok) {
                m_audit.record(QStringLiteral("mcp.add"), true, QStringLiteral("low"),
                               QStringLiteral("osv-check skipped (offline): ")
                                   + pkg->name);
            }
        }
    }

    const QString id = m_mcp->add(name, transport, endpoint, token, enabled, risk);
    if (id.isEmpty())
        return Response::failure(req.id, QStringLiteral("store_error"), m_store.lastError());
    QJsonObject result;
    result.insert(QStringLiteral("id"), id);
    return Response::success(req.id, result);
}

Response ControlServer::handleMcpRemove(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    if (!m_mcp->remove(id))
        return Response::failure(req.id, QStringLiteral("not_removed"),
                                 QStringLiteral("server not found or is built-in: ") + id);
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response ControlServer::handleMcpSetEnabled(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    const bool enabled = req.params.value(QStringLiteral("enabled")).toBool();
    if (!m_mcp->setEnabled(id, enabled))
        return Response::failure(req.id, QStringLiteral("store_error"), m_store.lastError());
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response ControlServer::handleMcpTest(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    auto srv = m_mcp->get(id);
    if (!srv)
        return Response::failure(req.id, QStringLiteral("no_server"),
                                 QStringLiteral("unknown server: ") + id);

    // Cindro Core has no host-screen engine. Probe the same private engine
    // launcher used by bot desktops, then immediately release the diagnostic desk.
    QString probeId;
    if (m_config.isServer() && id == McpRegistry::builtinId() && AgentDesktop::nestedDesktopSupported()) {
        probeId = genSessionId();
        QString error;
        const AgentDesktopInfo desk = ensureAgentDesktop(probeId, &error);
        m_deskLastActive.remove(probeId);
        if (!desk.up) {
            m_agentDesktops.releaseSession(probeId);
            return Response::success(req.id, {{QStringLiteral("ok"), false}, {QStringLiteral("tools_count"), 0},
                {QStringLiteral("error"), error}});
        }
        srv->endpoint = desk.mcpUrl;
        srv->token = desk.bearer;
    }
    // Real MCP initialize + tools/list over http or stdio with a 5s timeout.
    const McpTestResult tr = McpRegistry::test(resolveMcpUpstream(*srv), /*timeoutMs=*/5000);
    if (!probeId.isEmpty())
        m_agentDesktops.releaseSession(probeId);

    QJsonObject result;
    result.insert(QStringLiteral("ok"), tr.ok);
    result.insert(QStringLiteral("tools_count"), tr.toolsCount);
    if (!tr.error.isEmpty())
        result.insert(QStringLiteral("error"), tr.error);
    return Response::success(req.id, result);
}

// --- Google connectors framework (Calendar/Docs/Drive/Gmail) ---------------

Response ControlServer::handleConnectorsList(const Request &req)
{
    // List the connector MCP servers (rows named "google-<service>"). Secrets
    // are NEVER echoed; only has_* booleans (from SettingsStore) are surfaced.
    QJsonArray connectors;
    for (const McpServerRow &row : m_mcp->list()) {
        const QString service = Connectors::serviceFromServerName(row.name);
        if (service.isEmpty())
            continue; // not a google connector
        QJsonObject c;
        c.insert(QStringLiteral("id"), row.id);
        c.insert(QStringLiteral("name"), row.name);
        c.insert(QStringLiteral("service"), service);
        c.insert(QStringLiteral("enabled"), row.enabled);
        c.insert(QStringLiteral("risk"), row.risk);
        c.insert(QStringLiteral("has_client_id"),
                 m_settings.hasApiKey(Connectors::secretKey(row.id, QStringLiteral("client_id"))));
        c.insert(QStringLiteral("has_client_secret"),
                 m_settings.hasApiKey(Connectors::secretKey(row.id, QStringLiteral("client_secret"))));
        c.insert(QStringLiteral("has_refresh_token"),
                 m_settings.hasApiKey(Connectors::secretKey(row.id, QStringLiteral("refresh_token"))));
        connectors.append(c);
    }
    QJsonObject result;
    result.insert(QStringLiteral("connectors"), connectors);
    return Response::success(req.id, result);
}

Response ControlServer::handleConnectorsAdd(const Request &req)
{
    const QJsonObject p = req.params;
    const QString service = p.value(QStringLiteral("service")).toString();
    if (!Connectors::isKnownService(service))
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("unknown Google connector service: ") + service);

    const QString clientId = p.value(QStringLiteral("client_id")).toString();
    const QString clientSecret = p.value(QStringLiteral("client_secret")).toString();
    const QString refreshToken = p.value(QStringLiteral("refresh_token")).toString();

    // Real creds (all three present) ENABLE the connector so the brain actually gets
    // the Google MCP server (env injected with the secret refs). Empty/placeholder
    // creds add it DISABLED (framework/mock) — injection never runs without creds.
    const bool hasRealCreds =
        !clientId.isEmpty() && !clientSecret.isEmpty() && !refreshToken.isEmpty();

    const QString name = Connectors::serverName(service);
    const QString endpoint = Connectors::defaultCommandFor(service);
    const QString risk = Connectors::riskFor(service);

    // First materialize the row so we have its id for the secret-ref env map; then
    // PATCH the env in place with secret refs keyed by that id.
    const QString id = m_mcp->add(name, QStringLiteral("stdio"), endpoint,
                                  QString() /*no http token*/, /*enabled=*/hasRealCreds, risk);
    if (id.isEmpty())
        return Response::failure(req.id, QStringLiteral("store_error"), m_store.lastError());

    QJsonObject env;
    env.insert(QStringLiteral("GOOGLE_OAUTH_CLIENT_ID"),
               Connectors::secretRef(id, QStringLiteral("client_id")));
    env.insert(QStringLiteral("GOOGLE_OAUTH_CLIENT_SECRET"),
               Connectors::secretRef(id, QStringLiteral("client_secret")));
    env.insert(QStringLiteral("GOOGLE_OAUTH_REFRESH_TOKEN"),
               Connectors::secretRef(id, QStringLiteral("refresh_token")));
    if (auto row = m_store.getMcpServer(id)) {
        row->env = env;
        m_store.addMcpServer(*row); // INSERT OR REPLACE keeps the same id
    }

    // Persist the three creds as write-only namespaced secrets (never echoed).
    m_settings.setApiKey(Connectors::secretKey(id, QStringLiteral("client_id")), clientId);
    m_settings.setApiKey(Connectors::secretKey(id, QStringLiteral("client_secret")), clientSecret);
    m_settings.setApiKey(Connectors::secretKey(id, QStringLiteral("refresh_token")), refreshToken);
    m_settings.saveSecrets();

    QJsonObject result;
    result.insert(QStringLiteral("id"), id);
    result.insert(QStringLiteral("name"), name);
    result.insert(QStringLiteral("enabled"), hasRealCreds);
    return Response::success(req.id, result);
}

// --- "Connect Google" OAuth (loopback authorization-code flow + PKCE) -------
namespace {
QString b64url(const QByteArray &b)
{
    return QString::fromLatin1(
        b.toBase64(QByteArray::Base64UrlEncoding | QByteArray::OmitTrailingEquals));
}
QString randToken(int nbytes)
{
    QByteArray b(nbytes, Qt::Uninitialized);
    for (int i = 0; i < nbytes; ++i)
        b[i] = char(QRandomGenerator::system()->bounded(256));
    return b64url(b);
}
const QLatin1String kGoogleClientIdKey("google_oauth:client_id");
const QLatin1String kGoogleClientSecretKey("google_oauth:client_secret");
} // namespace

Response ControlServer::handleConnectorsSetClient(const Request &req)
{
    const QString clientId = req.params.value(QStringLiteral("client_id")).toString().trimmed();
    const QString clientSecret =
        req.params.value(QStringLiteral("client_secret")).toString().trimmed();
    if (clientId.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("client_id is required"));
    m_settings.setApiKey(QString(kGoogleClientIdKey), clientId);
    if (!clientSecret.isEmpty())
        m_settings.setApiKey(QString(kGoogleClientSecretKey), clientSecret);
    m_settings.saveSecrets();
    QJsonObject r;
    r.insert(QStringLiteral("ok"), true);
    r.insert(QStringLiteral("has_client_id"), true);
    r.insert(QStringLiteral("has_client_secret"),
             m_settings.hasApiKey(QString(kGoogleClientSecretKey)));
    return Response::success(req.id, r);
}

Response ControlServer::handleConnectorsOAuthStart(const Request &req)
{
    const QString service = req.params.value(QStringLiteral("service")).toString();
    if (!Connectors::isKnownService(service))
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("unknown Google connector service: ") + service);
    const QString clientId = m_settings.apiKey(QString(kGoogleClientIdKey));
    const QString clientSecret = m_settings.apiKey(QString(kGoogleClientSecretKey));
    if (clientId.isEmpty() || clientSecret.isEmpty())
        return Response::failure(
            req.id, QStringLiteral("no_client"),
            QStringLiteral("set your Google OAuth client first (connectors.set_client)"));

    // One flow at a time; tear down any stale listener first.
    if (m_oauth) {
        if (m_oauth->server) m_oauth->server->deleteLater();
        delete m_oauth;
        m_oauth = nullptr;
    }
    auto *server = new QTcpServer(this);
    if (!server->listen(QHostAddress::LocalHost, 0)) {
        server->deleteLater();
        return Response::failure(
            req.id, QStringLiteral("listen_failed"),
            QStringLiteral("could not open a loopback port for the OAuth redirect"));
    }
    const quint16 port = server->serverPort();
    m_oauth = new PendingOAuth{service, randToken(16), randToken(48),
                               QStringLiteral("http://127.0.0.1:") + QString::number(port),
                               clientId, clientSecret, server};
    m_oauth->id = ++m_oauthSeq;
    const quint64 flowId = m_oauth->id;
    connect(server, &QTcpServer::newConnection, this, &ControlServer::onOAuthRedirect);
    // 5-min wall so an abandoned consent never leaks the listener. Guard on the
    // flow GENERATION (not the server pointer, which can be reused at the same
    // address after a deleteLater) so a stale timer never aborts a newer flow.
    QTimer::singleShot(5 * 60 * 1000, this, [this, flowId]() {
        if (m_oauth && m_oauth->id == flowId)
            finishOAuth(false, QStringLiteral("timed out"), QString());
    });

    const QByteArray challenge =
        QCryptographicHash::hash(m_oauth->verifier.toLatin1(), QCryptographicHash::Sha256);
    QUrl url(QStringLiteral("https://accounts.google.com/o/oauth2/v2/auth"));
    QUrlQuery q;
    q.addQueryItem(QStringLiteral("client_id"), clientId);
    q.addQueryItem(QStringLiteral("redirect_uri"), m_oauth->redirectUri);
    q.addQueryItem(QStringLiteral("response_type"), QStringLiteral("code"));
    q.addQueryItem(QStringLiteral("scope"), Connectors::scopesFor(service));
    q.addQueryItem(QStringLiteral("access_type"), QStringLiteral("offline"));
    q.addQueryItem(QStringLiteral("prompt"), QStringLiteral("consent"));
    q.addQueryItem(QStringLiteral("state"), m_oauth->state);
    q.addQueryItem(QStringLiteral("code_challenge"), b64url(challenge));
    q.addQueryItem(QStringLiteral("code_challenge_method"), QStringLiteral("S256"));
    url.setQuery(q);

    m_oauthResult = QJsonObject{{QStringLiteral("pending"), true},
                                {QStringLiteral("service"), service}};
    QJsonObject r;
    r.insert(QStringLiteral("auth_url"), url.toString());
    r.insert(QStringLiteral("service"), service);
    return Response::success(req.id, r);
}

void ControlServer::onOAuthRedirect()
{
    if (!m_oauth || !m_oauth->server) return;
    QTcpSocket *sock = m_oauth->server->nextPendingConnection();
    if (!sock) return;
    auto buf = QSharedPointer<QByteArray>::create();
    connect(sock, &QTcpSocket::readyRead, this, [this, sock, buf]() {
        buf->append(sock->readAll());
        if (buf->size() > 8192) {   // a redirect GET line is tiny; cap the read
            sock->abort();
            return;
        }
        const int eol = buf->indexOf("\r\n");
        if (eol < 0)
            return;                 // wait until the full request line arrives
        // First request line: "GET /?code=...&state=... HTTP/1.1"
        const QString line = QString::fromLatin1(buf->left(eol));
        const int sp1 = line.indexOf(QLatin1Char(' '));
        const int sp2 = line.indexOf(QLatin1Char(' '), sp1 + 1);
        const QString target =
            (sp1 >= 0 && sp2 > sp1) ? line.mid(sp1 + 1, sp2 - sp1 - 1) : QString();
        const QUrlQuery q(QUrl(QStringLiteral("http://x") + target).query());
        const QString code = q.queryItemValue(QStringLiteral("code"));
        const QString state = q.queryItemValue(QStringLiteral("state"));
        const QString err = q.queryItemValue(QStringLiteral("error"));
        const bool stateOk = m_oauth && state == m_oauth->state;

        const QString bodyHtml =
            stateOk && err.isEmpty() && !code.isEmpty()
                ? QStringLiteral("<h2>Connected.</h2><p>You can close this tab and return to Cindro.</p>")
                : QStringLiteral("<h2>Sign-in failed.</h2><p>Return to Cindro and try again.</p>");
        const QByteArray html = bodyHtml.toUtf8();
        sock->write("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n"
                    "Connection: close\r\nContent-Length: "
                    + QByteArray::number(html.size()) + "\r\n\r\n" + html);
        sock->flush();
        sock->disconnectFromHost();

        if (!stateOk)
            return; // stray/mismatched request — keep waiting for the real one
        if (!err.isEmpty() || code.isEmpty()) {
            finishOAuth(false, err.isEmpty() ? QStringLiteral("no authorization code") : err,
                        QString());
            return;
        }
        exchangeOAuthCode(code);
    });
}

void ControlServer::exchangeOAuthCode(const QString &code)
{
    if (!m_oauth) return;
    const quint64 flowId = m_oauth->id;
    QUrlQuery form;
    form.addQueryItem(QStringLiteral("code"), code);
    form.addQueryItem(QStringLiteral("client_id"), m_oauth->clientId);
    form.addQueryItem(QStringLiteral("client_secret"), m_oauth->clientSecret);
    form.addQueryItem(QStringLiteral("redirect_uri"), m_oauth->redirectUri);
    form.addQueryItem(QStringLiteral("grant_type"), QStringLiteral("authorization_code"));
    form.addQueryItem(QStringLiteral("code_verifier"), m_oauth->verifier);

    auto *nam = new QNetworkAccessManager(this);
    QNetworkRequest rq(QUrl(QStringLiteral("https://oauth2.googleapis.com/token")));
    rq.setHeader(QNetworkRequest::ContentTypeHeader,
                 QStringLiteral("application/x-www-form-urlencoded"));
    QNetworkReply *reply = nam->post(rq, form.toString(QUrl::FullyEncoded).toUtf8());
    connect(reply, &QNetworkReply::finished, this, [this, reply, nam, flowId]() {
        const QByteArray body = reply->readAll();
        reply->deleteLater();
        nam->deleteLater();
        // A newer Connect flow may have superseded this exchange while Google was
        // replying — bail so we never store a token under the wrong service.
        if (!m_oauth || m_oauth->id != flowId)
            return;
        const QJsonObject o = QJsonDocument::fromJson(body).object();
        const QString refresh = o.value(QStringLiteral("refresh_token")).toString();
        if (refresh.isEmpty())
            finishOAuth(false,
                        o.value(QStringLiteral("error_description"))
                            .toString(o.value(QStringLiteral("error"))
                                          .toString(QStringLiteral("no refresh_token returned"))),
                        QString());
        else
            finishOAuth(true, QString(), refresh);
    });
}

void ControlServer::finishOAuth(bool ok, const QString &error, const QString &refreshToken)
{
    if (!m_oauth) return;
    const QString service = m_oauth->service;
    const QString clientId = m_oauth->clientId;
    const QString clientSecret = m_oauth->clientSecret;
    if (m_oauth->server) m_oauth->server->deleteLater();
    delete m_oauth;
    m_oauth = nullptr;

    if (!ok) {
        m_oauthResult = QJsonObject{{QStringLiteral("pending"), false},
                                    {QStringLiteral("connected"), false},
                                    {QStringLiteral("service"), service},
                                    {QStringLiteral("error"), error}};
        m_audit.record(QStringLiteral("connectors.oauth"), false, QStringLiteral("medium"),
                       QStringLiteral("google ") + service + QStringLiteral(": ") + error,
                       QString());
        return;
    }
    // Remove any prior row for this service (so re-connect doesn't duplicate),
    // then materialize + enable via the existing connectors.add wiring.
    Request rm;
    rm.id = 0;
    rm.method = QStringLiteral("connectors.remove");
    rm.params = QJsonObject{{QStringLiteral("service"), service}};
    handleConnectorsRemove(rm);
    Request add;
    add.id = 0;
    add.method = QStringLiteral("connectors.add");
    add.params = QJsonObject{{QStringLiteral("service"), service},
                             {QStringLiteral("client_id"), clientId},
                             {QStringLiteral("client_secret"), clientSecret},
                             {QStringLiteral("refresh_token"), refreshToken}};
    handleConnectorsAdd(add);
    m_oauthResult = QJsonObject{{QStringLiteral("pending"), false},
                                {QStringLiteral("connected"), true},
                                {QStringLiteral("service"), service}};
    m_audit.record(QStringLiteral("connectors.oauth"), true, QStringLiteral("medium"),
                   QStringLiteral("google ") + service + QStringLiteral(" connected"), QString());
}

Response ControlServer::handleConnectorsOAuthStatus(const Request &req)
{
    return Response::success(req.id, m_oauthResult);
}

Response ControlServer::handleConnectorsRemove(const Request &req)
{
    const QString service = req.params.value(QStringLiteral("service")).toString();
    const QString rid = req.params.value(QStringLiteral("id")).toString();
    if (service.isEmpty() && rid.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("service or id is required"));
    int removed = 0;
    const QVector<McpServerRow> rows = m_mcp->list();
    for (const McpServerRow &row : rows) {
        const QString svc = Connectors::serviceFromServerName(row.name);
        if (svc.isEmpty())
            continue;
        if ((!service.isEmpty() && svc == service) || (!rid.isEmpty() && row.id == rid)) {
            m_settings.setApiKey(Connectors::secretKey(row.id, QStringLiteral("client_id")), QString());
            m_settings.setApiKey(Connectors::secretKey(row.id, QStringLiteral("client_secret")), QString());
            m_settings.setApiKey(Connectors::secretKey(row.id, QStringLiteral("refresh_token")), QString());
            m_mcp->remove(row.id);
            ++removed;
        }
    }
    if (removed)
        m_settings.saveSecrets();
    QJsonObject r;
    r.insert(QStringLiteral("removed"), removed);
    return Response::success(req.id, r);
}

// --- Contract A v2: plugins marketplace (delegates to PluginRegistry) ------

Response ControlServer::handlePluginsCatalog(const Request &req)
{
    QJsonArray plugins;
    for (const PluginManifest &m : m_plugins->catalog())
        plugins.append(m.toJson());
    QJsonObject result;
    result.insert(QStringLiteral("plugins"), plugins);
    return Response::success(req.id, result);
}

Response ControlServer::handlePluginsInstall(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    // The client may pre-approve an unverified / permission-escalating plugin
    // (biometric tier on the device): plugins.install{id,approve:true}.
    // E44.06: approve:true counts only with an approval_id the user ALLOWED
    // through the registry (approval.respond) for exactly this plugin.
    const QString subject = QStringLiteral("plugin:") + id;
    const bool approve =
        req.params.value(QStringLiteral("approve")).toBool() &&
        consumeInstallApproval(req.params.value(QStringLiteral("approval_id")).toString(),
                               subject);

    auto man = m_plugins->get(id);
    if (!man)
        return Response::failure(req.id, QStringLiteral("unknown_plugin"),
                                 QStringLiteral("unknown plugin: ") + id);

    // VERIFY FIRST. The verdict + the declared permissions decide whether this
    // can install silently or needs explicit (biometric) approval.
    const PluginRegistry::VerifyVerdict v = m_plugins->verify(id);
    const bool requestsComputerUse =
        man->permissions.contains(QStringLiteral("computer-use"));

    if (!v.verified && !approve) {
        // UNVERIFIED -> require approval. Surface the reason + the exact
        // permission set the user would be granting so the UI can prompt.
        m_audit.record(QStringLiteral("plugins.install"), false,
                       QStringLiteral("high"),
                       QStringLiteral("blocked unverified plugin ") + id +
                           QStringLiteral(": ") + v.error);
        QJsonObject result;
        result.insert(QStringLiteral("ok"), false);
        result.insert(QStringLiteral("needs_approval"), true);
        result.insert(QStringLiteral("approval_tier"), QStringLiteral("biometric"));
        result.insert(QStringLiteral("verified"), false);
        result.insert(QStringLiteral("reason"),
                      v.error.isEmpty() ? QStringLiteral("plugin is not signed by a "
                                                         "trusted publisher")
                                        : v.error);
        QJsonArray perms;
        for (const QString &p : man->permissions)
            perms.append(p);
        result.insert(QStringLiteral("permissions"), perms);
        return needsInstallApproval(
            req, subject,
            QStringLiteral("Install UNVERIFIED plugin '%1' with permissions [%2]?")
                .arg(id, man->permissions.join(QStringLiteral(", "))),
            result);
    }

    // A verified plugin that nonetheless asks for computer-use (the highest
    // privilege) still requires explicit approval the first time.
    if (v.verified && requestsComputerUse && !approve) {
        QJsonObject result;
        result.insert(QStringLiteral("ok"), false);
        result.insert(QStringLiteral("needs_approval"), true);
        result.insert(QStringLiteral("approval_tier"), QStringLiteral("biometric"));
        result.insert(QStringLiteral("verified"), true);
        result.insert(QStringLiteral("reason"),
                      QStringLiteral("plugin requests the computer-use permission"));
        QJsonArray perms;
        for (const QString &p : man->permissions)
            perms.append(p);
        result.insert(QStringLiteral("permissions"), perms);
        return needsInstallApproval(
            req, subject,
            QStringLiteral("Install plugin '%1'? It requests the computer-use permission.")
                .arg(id),
            result);
    }

    // Record verified + the granted permission set (the manifest's declared
    // permissions, which the user has now approved if unverified).
    if (!m_plugins->install(id, v.verified, man->permissions))
        return Response::failure(req.id, QStringLiteral("store_error"), m_plugins->lastError());

    m_audit.record(QStringLiteral("plugins.install"), true,
                   v.verified ? QStringLiteral("low") : QStringLiteral("medium"),
                   QStringLiteral("installed ") + id +
                       (v.verified ? QStringLiteral(" (verified)")
                                   : QStringLiteral(" (UNVERIFIED, user-approved)")));

    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    ok.insert(QStringLiteral("verified"), v.verified);
    QJsonArray perms;
    for (const QString &p : man->permissions)
        perms.append(p);
    ok.insert(QStringLiteral("permissions"), perms);
    return Response::success(req.id, ok);
}

Response ControlServer::handlePluginsSetEnabled(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    const bool enabled = req.params.value(QStringLiteral("enabled")).toBool();

    auto man = m_plugins->get(id);
    if (!man)
        return Response::failure(req.id, QStringLiteral("unknown_plugin"),
                                 QStringLiteral("unknown plugin: ") + id);

    if (enabled) {
        // Enabling activates the capability under the granted permissions: a
        // sandboxed stdio MCP, an http MCP url, and/or a dropped SKILL.md.
        QString err;
        if (!applyPluginEnable(*man, &err)) {
            m_audit.record(QStringLiteral("plugins.set_enabled"), false,
                           QStringLiteral("high"),
                           QStringLiteral("enable failed for ") + id +
                               QStringLiteral(": ") + err);
            return Response::failure(req.id, QStringLiteral("enable_failed"), err);
        }
    } else {
        applyPluginDisable(*man);
    }

    if (!m_plugins->setEnabled(id, enabled))
        return Response::failure(req.id, QStringLiteral("store_error"), m_plugins->lastError());

    m_audit.record(QStringLiteral("plugins.set_enabled"), true,
                   QStringLiteral("medium"),
                   (enabled ? QStringLiteral("enabled ") : QStringLiteral("disabled ")) + id);

    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    // For an enabled stdio-MCP plugin, surface whether it actually got sandbox
    // confinement so the UI can badge an unconfined fallback launch.
    const bool isMcp = (man->kind == QStringLiteral("mcp") ||
                        man->kind == QStringLiteral("both"));
    if (enabled && isMcp && man->effectiveTransport() == QStringLiteral("stdio"))
        ok.insert(QStringLiteral("sandboxed"), m_sandbox.isSandboxed(id));
    return Response::success(req.id, ok);
}

Response ControlServer::handlePluginsRemove(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    // Tear down any live capability before forgetting the plugin's state.
    if (auto man = m_plugins->get(id))
        applyPluginDisable(*man);
    if (!m_plugins->remove(id))
        return Response::failure(req.id, QStringLiteral("store_error"), m_plugins->lastError());
    m_audit.record(QStringLiteral("plugins.remove"), true, QStringLiteral("low"),
                   QStringLiteral("removed plugin ") + id);
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

// --- Wave 7: sandboxed activation + http-mcp/skill wiring -------------------

QString ControlServer::pluginMcpServerId(const QString &pluginId)
{
    // Stable, recognizable id so disable can find + remove exactly this row.
    return QStringLiteral("plugin:") + pluginId;
}

bool ControlServer::applyPluginEnable(const PluginManifest &m, QString *err)
{
    // The permission set the user approved at install time (falls back to the
    // manifest's declared permissions for a pre-seeded/built-in plugin).
    QStringList granted = m.grantedPermissions;
    if (granted.isEmpty())
        granted = m.permissions;

    const QString kind = m.kind;
    const bool isMcp = (kind == QStringLiteral("mcp") || kind == QStringLiteral("both"));
    const bool isSkill = (kind == QStringLiteral("skill") || kind == QStringLiteral("both"));

    if (isMcp) {
        const QString transport = m.effectiveTransport();
        const QString endpoint = m.effectiveEndpoint();
        if (transport == QStringLiteral("http")) {
            // HTTP-MCP plugins are just URLs the brains can reach; add (or keep)
            // a registry row with the declared bearer env var resolved if set.
            const QString sid = pluginMcpServerId(m.id);
            if (!m_store.getMcpServer(sid)) {
                McpServerRow row;
                row.id = sid;
                row.name = m.name.isEmpty() ? m.id : m.name;
                row.transport = QStringLiteral("http");
                row.endpoint = endpoint;
                // Bearer from the first declared env_key, if present in the env.
                if (!m.mcpEnvKeys.isEmpty())
                    row.token = qEnvironmentVariable(m.mcpEnvKeys.first().toUtf8().constData());
                row.enabled = true;
                row.builtin = false;
                row.risk = QStringLiteral("medium");
                if (!m_store.addMcpServer(row)) {
                    if (err) *err = m_store.lastError();
                    return false;
                }
            } else {
                m_store.setMcpEnabled(sid, true);
            }
        } else if (transport == QStringLiteral("stdio")) {
            // Launch the plugin's MCP server SANDBOXED, confined by `granted`.
            if (!m_sandbox.start(m, granted)) {
                if (err) *err = m_sandbox.lastError();
                return false;
            }
            // Visibility (do NOT gate the launch): on a host without systemd-run
            // the sandbox silently falls back to an UNCONFINED plain QProcess (the
            // documented fallback). Record a high-risk audit line so the operator
            // can see the granted permissions are not actually being enforced.
            if (!m_sandbox.isSandboxed(m.id))
                m_audit.record(QStringLiteral("plugins.set_enabled"), true,
                               QStringLiteral("high"),
                               QStringLiteral("plugin ") + m.id +
                                   QStringLiteral(" enabled WITHOUT sandbox confinement "
                                                  "— granted permissions not enforced"));
        }
    }

    if (isSkill) {
        // Drop the plugin's SKILL.md into the skills dir under a "plugin" group
        // so the brains can discover it. Source: the manifest's skill.path
        // resolved relative to the catalog dir; if absent, synthesize a stub.
        const QString group = QStringLiteral("plugin");
        const QString dir = m_skills.root() + QStringLiteral("/") + group +
                            QStringLiteral("/") + m.id;
        QDir().mkpath(dir);
        const QString dest = dir + QStringLiteral("/SKILL.md");

        QByteArray content;
        if (!m.skillPath.isEmpty()) {
            // The published payload lives under <catalog>/<id>/<skillPath>.
            const QString src = PluginRegistry::defaultCatalogDir() +
                                QStringLiteral("/") + m.id +
                                QStringLiteral("/") + m.skillPath;
            QFile sf(src);
            if (sf.open(QIODevice::ReadOnly)) {
                content = sf.readAll();
                sf.close();
            }
        }
        if (content.isEmpty()) {
            content = (QStringLiteral("---\n") +
                       QStringLiteral("name: ") + m.id + QStringLiteral("\n") +
                       QStringLiteral("description: ") + m.description + QStringLiteral("\n") +
                       QStringLiteral("---\n\n# ") + m.name + QStringLiteral("\n\n") +
                       m.description + QStringLiteral("\n")).toUtf8();
        }
        QFile df(dest);
        if (!df.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
            if (err) *err = QStringLiteral("cannot write skill: ") + dest;
            return false;
        }
        df.write(content);
        df.close();
    }

    return true;
}

void ControlServer::applyPluginDisable(const PluginManifest &m)
{
    // Tear down the sandboxed PID (scoped — never pkill-by-name).
    m_sandbox.stop(m.id);

    // Disable (don't delete) the http MCP row so re-enabling is cheap.
    const QString sid = pluginMcpServerId(m.id);
    if (m_store.getMcpServer(sid))
        m_store.setMcpEnabled(sid, false);

    // Remove the dropped skill so the brains stop discovering it.
    const QString dir = m_skills.root() + QStringLiteral("/plugin/") + m.id;
    if (QDir(dir).exists())
        QDir(dir).removeRecursively();
}

// --- Contract A v2: device pairing/management ------------------------------

QString ControlServer::tailnetHost()
{
    // Prefer the Tailscale interface; else the first 100.64/10 (CGNAT) IPv4.
    // Case-insensitive: Linux names it "tailscale0", Windows names it "Tailscale".
    for (const QNetworkInterface &iface : QNetworkInterface::allInterfaces()) {
        const bool isTailscale = iface.name().startsWith(QStringLiteral("tailscale"), Qt::CaseInsensitive);
        for (const QNetworkAddressEntry &entry : iface.addressEntries()) {
            const QHostAddress ip = entry.ip();
            if (ip.protocol() != QAbstractSocket::IPv4Protocol)
                continue;
            const QString s = ip.toString();
            if (isTailscale || s.startsWith(QStringLiteral("100."))) {
                if (s != QStringLiteral("127.0.0.1"))
                    return s;
            }
        }
    }
    return QStringLiteral("127.0.0.1");
}

Response ControlServer::handleDevicesPairStart(const Request &req)
{
    const QString host = tailnetHost() + QStringLiteral(":") +
                         QString::number(m_config.devicePort);
    const QString fp = m_deviceReg.identityFingerprint();
    // E43.01: the ROLE is fixed by whoever minted the code, never by what the
    // device says at hello. "client" = a desktop app (Linux laptop / Windows PC)
    // that drives the full Contract A surface remotely — so ONLY the local admin
    // app may mint a client code (a phone or a client cannot mint one).
    const QString role = req.params.value(QStringLiteral("role")).toString(QStringLiteral("phone"));
    if (role != QStringLiteral("phone") && role != QStringLiteral("client"))
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("role must be phone or client"));
    if (role == QStringLiteral("client") && currentActor() != QStringLiteral("admin"))
        return Response::failure(req.id, QStringLiteral("forbidden"),
                                 QStringLiteral("only the desktop app on the server can pair a client"));
    const PairingCode pc = m_pairing.start(host, fp);
    // Forget roles of codes that can no longer be used.
    for (auto it = m_pairCodeRole.begin(); it != m_pairCodeRole.end();)
        it = m_pairing.isValid(it.key()) ? std::next(it) : m_pairCodeRole.erase(it);
    m_pairCodeRole.insert(pc.code, role);
    QJsonObject out = pc.toJson();
    out.insert(QStringLiteral("role"), role);
    return Response::success(req.id, out);
}

Response ControlServer::handleExtensionPairStart(const Request &req)
{
    // Mint a single-use code (reusing the device PairingManager pool: 6 digits,
    // 5-min TTL, consumed on use) that the Chrome/Edge extension redeems at
    // ws://127.0.0.1:<control>/control/pair?code=... to claim the bearer + control
    // tokens in one paste. The QR/payload are irrelevant here — only the code +
    // expiry matter. host/fp are passed so start()'s payload is well-formed.
    const QString host = tailnetHost() + QStringLiteral(":") +
                         QString::number(m_config.devicePort);
    const QString fp = m_deviceReg.identityFingerprint();
    const PairingCode pc = m_pairing.start(host, fp);
    QJsonObject out;
    out.insert(QStringLiteral("code"), pc.code);
    out.insert(QStringLiteral("expires_at"), pc.expiresAt);
    out.insert(QStringLiteral("control_port"), m_config.controlPort);
    return Response::success(req.id, out);
}

Response ControlServer::handleDevicesList(const Request &req)
{
    QJsonArray arr;
    for (const DeviceRow &d : m_deviceReg.list())
        arr.append(d.toJson());
    QJsonObject result;
    result.insert(QStringLiteral("devices"), arr);
    return Response::success(req.id, result);
}

Response ControlServer::handleDevicesRevoke(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    if (!m_deviceReg.get(id))
        return Response::failure(req.id, QStringLiteral("no_device"),
                                 QStringLiteral("unknown device: ") + id);
    QString error;
    if (!revokeWorkspaceSync({}, id, &error))
        m_audit.record(QStringLiteral("workspace.revoke_pending"), false, QStringLiteral("high"), error);
    if (!m_deviceReg.revoke(id))
        return Response::failure(req.id, QStringLiteral("revoke_failed"),
                                 QStringLiteral("could not revoke device: ") + id);
    // Drop any push token + pending tasks for the revoked device.
    m_store.removePushToken(id);
    // E04.03: live sockets close at once (DeviceServer), the device is offline,
    // it lends nothing any more, and approvals it was asked for are void.
    emit deviceRevoked(id);
    noteDeviceOffline(id);
    m_deviceLive.remove(id);
    m_lend.remove(id);
    for (auto it = m_pendingApprovals.begin(); it != m_pendingApprovals.end();) {
        if (it->payload.value(QStringLiteral("device_id")).toString() == id) {
            if (m_approvalStore.isOpen())
                m_approvalStore.resolve(it.key(), QStringLiteral("cancelled"),
                                        QStringLiteral("revoke:") + id);
            it = m_pendingApprovals.erase(it);
        } else {
            ++it;
        }
    }
    // E10.14: a revoked (lost) phone's approval keys stop working at once.
    if (m_approvalKeys.remove(id))
        m_audit.record(QStringLiteral("approval_keys.revoked"), true, QStringLiteral("high"),
                       QStringLiteral("approval keys of device %1 revoked").arg(id));
    m_audit.record(QStringLiteral("devices.revoke"), true, QStringLiteral("high"),
                   QStringLiteral("revoked device ") + id + QStringLiteral(" (sockets closed)"));
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    if (!error.isEmpty())
        ok.insert(QStringLiteral("workspace_sync_warning"), error);
    return Response::success(req.id, ok);
}

// --- Wave 5: nested agent desktop + real-session take-over ------------------

AgentDesktopInfo ControlServer::agentDesktopFor(const QString &sessionId) const
{
    return m_agentDesktops.info(sessionId);
}

AgentDesktopInfo ControlServer::wakeDesktopForViewer(const QString &sessionId, QString *error)
{
    const auto desktop = m_agentDesktops.info(sessionId);
    if (desktop.suspended && !m_emergency.isEngaged())
        return ensureAgentDesktop(sessionId, error);
    return desktop;
}

void ControlServer::setDeviceDesktopViewing(const QString &sessionId, bool active)
{
    if (active) {
        ++m_deviceDesktopViewers[sessionId];
    } else {
        const auto it = m_deviceDesktopViewers.find(sessionId);
        if (it != m_deviceDesktopViewers.end() && --it.value() == 0)
            m_deviceDesktopViewers.erase(it);
    }
}

QString ControlServer::botViewingSession(const QString &botId, const QString &deskId)
{
    QString suspended;
    for (const QString &sessionId : m_team.sessionsForBot(botId)) {
        const auto desktop = m_agentDesktops.info(sessionId);
        if (!deskId.isEmpty() && desktop.ownerKey != deskId)
            continue;
        if (desktop.up)
            return sessionId;
        if (desktop.suspended && suspended.isEmpty())
            suspended = sessionId;
    }
    return suspended.isEmpty() && deskId.isEmpty() ? m_store.standingSession(botId) : suspended;
}

Response ControlServer::handleDesktopBudget(const Request &req)
{
#ifdef Q_OS_LINUX
    const QString actor = currentActor();
    if (actor != QStringLiteral("admin") && !actor.startsWith(QStringLiteral("device:")))
        return Response::failure(req.id, QStringLiteral("forbidden"), QStringLiteral("Only your app can configure desktop budgets"));
    const bool managed = m_config.isServer() && m_agentDesktops.requiresResourceControl() && DesktopResources::supported();
    if (req.method == QStringLiteral("desktop.budget.set")) {
        if (!managed)
            return Response::failure(req.id, QStringLiteral("unavailable"), QStringLiteral("Desktop budgets need the Cindro Core service"));
        const auto budget = DesktopBudget::fromJson(req.params);
        if (!budget)
            return Response::failure(req.id, QStringLiteral("bad_request"),
                                     QStringLiteral("Desktop budgets allow 25–100% CPU and 512–4096 MiB of memory"));
        QSaveFile file(dataDir() + QStringLiteral("/desktop_budget.json"));
        const QByteArray data = QJsonDocument(budget->toJson()).toJson(QJsonDocument::Compact);
        if (!file.open(QIODevice::WriteOnly) || file.write(data) != data.size())
            return Response::failure(req.id, QStringLiteral("desktop_budget_failed"), QStringLiteral("Could not save the desktop budget"));
        const auto previous = m_agentDesktops.resourceBudget();
        QString error;
        if (!m_agentDesktops.changeResourceBudget(*budget, &error))
            return Response::failure(req.id, QStringLiteral("desktop_budget_failed"), error);
        if (!file.commit()) {
            m_agentDesktops.changeResourceBudget(previous);
            return Response::failure(req.id, QStringLiteral("desktop_budget_failed"), QStringLiteral("Could not save the desktop budget"));
        }
        m_audit.record(req.method, true, QStringLiteral("medium"), QString::fromUtf8(data));
    }
    if (req.method == QStringLiteral("desktop.list"))
        return Response::success(req.id, {{QStringLiteral("desktops"), m_agentDesktops.resourceUsage()}});
    QJsonObject result = m_agentDesktops.resourceBudget().toJson();
    result.insert(QStringLiteral("enforced"), managed);
    result.insert(QStringLiteral("active_cap"), m_config.isServer() ? 2 : 0);
    return Response::success(req.id, result);
#else
    return Response::failure(req.id, QStringLiteral("unavailable"), QStringLiteral("Desktop budgets need Cindro Core"));
#endif
}

Response ControlServer::dispatchDesktopRelay(QWebSocket *client, const Request &req)
{
    const auto fail = [&](const QString &code, const QString &message) {
        return Response::failure(req.id, code, message);
    };
    const QString actor = currentActor();
    if (!client || (actor != QStringLiteral("admin") && !actor.startsWith(QStringLiteral("device:"))))
        return fail(QStringLiteral("forbidden"), QStringLiteral("Desktop viewing needs an authenticated app"));
    const bool legacyMirror = req.method == QStringLiteral("mirror.start");
    if (actor != QStringLiteral("admin")) {
        const auto device = devices().get(actor.mid(7));
        if (!device || (device->role != QStringLiteral("phone") && device->role != QStringLiteral("client")))
            return fail(QStringLiteral("forbidden"), QStringLiteral("Desktop viewing is available on your paired apps"));
        if (device->role == QStringLiteral("phone") && !legacyMirror &&
            req.params.value(QStringLiteral("mode")) == QStringLiteral("live"))
            return fail(QStringLiteral("forbidden"), QStringLiteral("Live phone viewing uses the biometric mirror"));
    }
    const auto p = req.params;
    if (req.method == QStringLiteral("desktop.unwatch")) {
        const bool removed = m_desktopRelay.unwatch(client, p.value(QStringLiteral("watch_id")).toString());
        return Response::success(req.id, {{QStringLiteral("removed"), removed}});
    }
    const QString mode = legacyMirror ? QStringLiteral("live") : p.value(QStringLiteral("mode")).toString(QStringLiteral("thumb"));
    if (mode != QStringLiteral("thumb") && mode != QStringLiteral("live"))
        return fail(QStringLiteral("bad_request"), QStringLiteral("Choose thumbnail or live viewing"));
    const QString deskId = legacyMirror ? QString() : p.value(QStringLiteral("desk_id")).toString();
    QString botId = legacyMirror ? QString() : p.value(QStringLiteral("bot_id")).toString();
    QString sessionId = p.value(QStringLiteral("session_id")).toString();
    if ((!botId.isEmpty() && !sessionId.isEmpty()) ||
        (!deskId.isEmpty() && (!botId.isEmpty() || !sessionId.isEmpty())))
        return fail(QStringLiteral("bad_request"), QStringLiteral("Choose one desktop target"));
    if (deskId.contains(QLatin1Char(':')))
        botId = deskId.section(QLatin1Char(':'), 0, 0);
    else if (!deskId.isEmpty())
        sessionId = deskId;
    if (!botId.isEmpty()) {
        const auto bot = m_team.bot(botId);
        if (!bot || bot->archived || bot->id != botId)
            return fail(QStringLiteral("no_agent_desktop"), QStringLiteral("Unknown or inactive desktop bot"));
        sessionId = botViewingSession(botId, deskId);
    }
    if (sessionId.isEmpty() || !m_store.get(sessionId) ||
        (!deskId.isEmpty() && agentDesktopFor(sessionId).ownerKey != deskId))
        return fail(QStringLiteral("no_agent_desktop"), QStringLiteral("No session has that desktop"));
    const auto binding = botRowOf(sessionId);
    if ((binding && binding->archived) || m_emergency.isEngaged())
        return fail(QStringLiteral("no_agent_desktop"), QStringLiteral("The desktop is unavailable"));
    const auto policy = DesktopRelay::limit(mode == QStringLiteral("live"), p.value(QStringLiteral("width")).toInt(),
                                           p.value(QStringLiteral("fps")).toInt());
    QPointer<QWebSocket> guard(client);
    // Waking a compositor can process events and evict an idle desktop. Claim
    // the viewing slot first, then enable delivery once wake has succeeded.
    const auto ready = std::make_shared<bool>(false);
    const QString id = m_desktopRelay.watch(guard, policy,
        [this, sessionId, botId, deskId, policy, ready] {
            if (!*ready)
                return AgentDesktopInfo{};
            const QString target = !botId.isEmpty() && !policy.live ? botViewingSession(botId, deskId) : sessionId;
            const auto bot = botRowOf(target);
            if ((bot && bot->archived) || (!botId.isEmpty() && (!bot || bot->id != botId)) || m_emergency.isEngaged())
                return AgentDesktopInfo{};
            const auto desktop = agentDesktopFor(target);
            return deskId.isEmpty() || deskId == desktop.ownerKey ? desktop : AgentDesktopInfo{};
        },
        [this, sessionId, policy] {
            if (policy.live)
                setDeviceDesktopViewing(sessionId, false);
        }, legacyMirror ? sessionId : QString());
    if (id.isEmpty())
        return fail(QStringLiteral("desktop_busy"), QStringLiteral("Too many desktops are being watched"));
    if (policy.live)
        setDeviceDesktopViewing(sessionId, true);
    QString error;
    const auto info = policy.live ? wakeDesktopForViewer(sessionId, &error) : agentDesktopFor(sessionId);
    if (!guard || guard->state() != QAbstractSocket::ConnectedState)
        return fail(QStringLiteral("closed"), QStringLiteral("The viewing connection closed"));
    if (policy.live && !info.up) {
        m_desktopRelay.unwatch(guard, id);
        return fail(error.startsWith(QStringLiteral("desktop_busy:")) ? QStringLiteral("desktop_busy")
                                                                       : QStringLiteral("no_agent_desktop"),
                    error.isEmpty() ? QStringLiteral("This desktop is asleep") : error);
    }
    *ready = true;
    if (legacyMirror)
        return Response::success(req.id, {{QStringLiteral("watch_id"), id}, {QStringLiteral("ok"), true},
                                         {QStringLiteral("session_id"), sessionId}, {QStringLiteral("width"), info.width},
                                         {QStringLiteral("height"), info.height}, {QStringLiteral("frame_format"), QStringLiteral("jpeg")},
                                         {QStringLiteral("transport"), QStringLiteral("binary")}});
    return Response::success(req.id, {{QStringLiteral("watch_id"), id},
                                     {QStringLiteral("desk_id"), info.ownerKey},
                                     {QStringLiteral("up"), info.up}, {QStringLiteral("mode"), mode},
                                     {QStringLiteral("width"), policy.width}, {QStringLiteral("fps"), policy.fps},
                                     {QStringLiteral("frame_format"), QStringLiteral("jpeg")},
                                     {QStringLiteral("transport"), QStringLiteral("binary")}});
}

Response ControlServer::handleAgentDesktopInfo(const Request &req)
{
    QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    const QString botId = req.params.value(QStringLiteral("bot_id")).toString();
    if (sessionId.isEmpty() && !botId.isEmpty())
        sessionId = botViewingSession(botId);

    const bool viewing = req.params.value(QStringLiteral("viewing")).toBool() && currentActor() == QStringLiteral("admin");
    QString error;
    const auto desk = viewing ? wakeDesktopForViewer(sessionId, &error) : m_agentDesktops.info(sessionId);
    if (error.startsWith(QStringLiteral("desktop_busy:")))
        return Response::failure(req.id, QStringLiteral("desktop_busy"), error);
    if (!desk.up)
        return Response::failure(req.id, QStringLiteral("no_agent_desktop"),
                                 QStringLiteral("no nested agent desktop for session: ") +
                                     sessionId);
    if (currentActor() != QStringLiteral("admin"))
        return Response::success(req.id, {{QStringLiteral("up"), true}, {QStringLiteral("session_id"), sessionId},
                                          {QStringLiteral("bot_id"), botId}, {QStringLiteral("desk_id"), desk.ownerKey},
                                          {QStringLiteral("width"), desk.width},
                                          {QStringLiteral("height"), desk.height}});
    QJsonObject result = desk.toJson();
    // Convenience: the local single-JPEG + MJPEG endpoints for the desktop
    // "Computer" preview. The per-session engine authenticates with its OWN
    // bearer (NOT the global :8794 one), so include it — without it the live
    // preview poll gets 401 and the peek hangs on "waiting for the agent". The
    // engine binds 127.0.0.1 only and this rides the already-authenticated
    // control/device channel, so the token is useless off-box.
    const QString base = m_agentDesktops.engineBase(sessionId);
    result.insert(QStringLiteral("video_frame"), base + QStringLiteral("/video/frame"));
    result.insert(QStringLiteral("video_mjpeg"), base + QStringLiteral("/video/mjpeg"));
    result.insert(QStringLiteral("bearer"), desk.bearer);
    result.insert(QStringLiteral("session_id"), sessionId);
    if (!botId.isEmpty())
        result.insert(QStringLiteral("bot_id"), botId);
    return Response::success(req.id, result);
}

void ControlServer::reapPendingApprovals(const QString &sessionId, const QString &kind)
{
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    for (auto it = m_pendingApprovals.begin(); it != m_pendingApprovals.end();) {
        if (it->expiresAt <= now || (it->sessionId == sessionId && it->kind == kind))
            it = m_pendingApprovals.erase(it);
        else
            ++it;
    }
}

bool ControlServer::requestTakeOver(const QString &sessionId, QString *err,
                                    QString *approvalIdOut)
{
    if (const auto row = m_store.get(sessionId); row && isExecutiveSetup(*row)) {
        if (err)
            *err = QStringLiteral("The executive setup conversation does not drive your screen.");
        return false;
    }
    Brain *brain = m_brains.value(sessionId, nullptr);
    if (!brain) {
        if (err)
            *err = QStringLiteral("unknown or inactive session: ") + sessionId;
        return false;
    }
    // The actual approval is biometric (Contract C tier / Contract A
    // approval.respond). We surface an approval event so the phone/desktop can
    // gate it; the take-over goes ACTIVE only once setTakeOverActive(true) is
    // called by the approval path. The approval id is a fresh RANDOM token
    // registered in m_pendingApprovals, so respondApprovalFor() can reject a
    // forged/enumerated id instead of trusting a "takeover-<sessionId>" pattern.
    reapPendingApprovals(sessionId, QStringLiteral("takeover"));
    const QString approvalId = genApprovalId(QStringLiteral("takeover"));
    m_pendingApprovals.insert(
        approvalId, PendingApproval{sessionId, QStringLiteral("takeover"),
                                    QDateTime::currentMSecsSinceEpoch() + kApprovalTtlMs});
    if (approvalIdOut)
        *approvalIdOut = approvalId;
    NormalizedBrainEvent ev = NormalizedBrainEvent::approval(
        approvalId,
        QStringLiteral("Allow Cindro to drive your REAL screen?"),
        QStringLiteral("high"));
    onBrainEvent(sessionId, ev);
    return true;
}

bool ControlServer::setTakeOverActive(const QString &sessionId, bool active)
{
    const bool was = m_takeOverActive.contains(sessionId);
    if (active)
        m_takeOverActive.insert(sessionId);
    else
        m_takeOverActive.remove(sessionId);
    if (was != active) {
        // E44.04: the brain's real-screen engine follows the take-over state;
        // rebuild it on the next idle turn (never mid-turn).
        if (m_brains.contains(sessionId))
            m_pendingTakeOverRebind.insert(sessionId);
        emit agentDrivingChanged(sessionId, active);
        // Push the take-over state to every connected surface so the distinct-
        // cursor overlay maps/unmaps. The desktop Bridge consumes this in
        // handleComputerEvent (kind=="driving.state" -> setDriving(active)),
        // which spawns one layer-shell OVERLAY per monitor. broadcastSessionEvent
        // reaches the desktop control clients; emit sessionEvent so the phone
        // (DeviceServer forwards it over the device WS) shows the same state.
        const NormalizedBrainEvent ev = NormalizedBrainEvent::drivingState(active);
        broadcastSessionEvent(sessionId, ev);
        emit sessionEvent(sessionId, ev);
    }
    return true;
}

Response ControlServer::handleTakeOverRequest(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    QString err;
    QString approvalId;
    if (!requestTakeOver(sessionId, &err, &approvalId))
        return Response::failure(req.id, QStringLiteral("no_session"), err);
    QJsonObject result;
    result.insert(QStringLiteral("pending_approval"), true);
    result.insert(QStringLiteral("approval_id"), approvalId);
    return Response::success(req.id, result);
}

Response ControlServer::handleTakeOverCancel(const Request &req)
{
    // Esc / "stop" on the take-over overlay. The overlay can't know WHICH session is
    // driving (it may be a Chrome side-panel session, a phone session, etc.), so stop
    // EVERY session currently driving the real screen: cancel its running turn AND
    // clear its take-over state (which unmaps the overlay). Always succeeds.
    QSet<QString> targets = m_takeOverActive;
    const QString named = req.params.value(QStringLiteral("session_id")).toString();
    if (!named.isEmpty())
        targets.insert(named);
    // The Chrome side-panel / auto path drives the real screen by calling the engine
    // DIRECTLY (no explicit take_over.request), so it may not be flagged in
    // m_takeOverActive. The overlay is only up because SOMETHING is actively acting —
    // so also stop every session with a turn in flight. Esc means STOP.
    for (auto it = m_brains.constBegin(); it != m_brains.constEnd(); ++it)
        if (it.value() && it.value()->isBusy())
            targets.insert(it.key());
    for (const QString &sid : std::as_const(targets)) {
        QString err;
        cancelSession(sid, &err);            // stop the model mid-turn
        if (m_takeOverActive.contains(sid))
            setTakeOverActive(sid, false);   // drop the overlay everywhere
    }
    QJsonObject result;
    result.insert(QStringLiteral("cancelled"), int(targets.size()));
    return Response::success(req.id, result);
}

// --- 2FA + fingerprint cross-device unlock ----------------------------------

Response ControlServer::handleAuthRequest(const Request &req)
{
    // E10.12: this USED to fail open; it now fails closed to the recovery PIN
    // (see below). There is NO reachable approver when EITHER:
    //   (a) no phone is paired (the device registry is empty), OR
    //   (b) a phone is paired but we have no way to actually reach it — the only
    //       way the phone learns of a challenge is an FCM push, so if FCM is the
    //       logging stub (no real backend) OR there are no stored push tokens, the
    //       challenge would never be delivered and the gate would hang.
    // In both cases return an immediate "approved" with paired:false so the desktop
    // LockGate unlocks now. NOTE: the lock stays STRONG whenever a phone IS
    // reachable (real FCM backend + at least one push token).
    // Grace: the user just acted in the authed phone app, so they're demonstrably
    // present at an unlocked phone -> auto-approve this desktop unlock (no prompt).
    // Mere connection does NOT grant this; only a deliberate device-initiated action.
    if (m_deviceAuthGraceUntil > 0 &&
        QDateTime::currentMSecsSinceEpoch() < m_deviceAuthGraceUntil) {
        QJsonObject r;
        r.insert(QStringLiteral("challenge_id"), QString());
        r.insert(QStringLiteral("state"), QStringLiteral("approved"));
        r.insert(QStringLiteral("paired"), true);
        return Response::success(req.id, r);
    }

    // A reachable approver = a phone CONNECTED + authed over the device WS (its app
    // is open, so we can push the challenge over the socket) OR a real FCM backend
    // with a stored push token. Mere pairing isn't enough — the challenge must
    // actually be deliverable, else the gate would hang.
    const bool noDevice = m_deviceReg.list().isEmpty();
    const bool deviceConnected = m_authedDeviceProbe && m_authedDeviceProbe();
    const bool canPush =
        m_fcm && m_fcm->isReal() && !m_store.listPushTokens().isEmpty();
    if (noDevice || (!canPush && !deviceConnected)) {
        // E10.12: FAIL CLOSED — no reachable phone is never a silent unlock. The
        // recovery PIN (Argon2id, persisted lockout) is the way in; with no PIN
        // yet the desktop first asks the user to set one (not a brick: the admin
        // client can always set the first PIN, then must enter it).
        QJsonObject r;
        r.insert(QStringLiteral("challenge_id"), QString());
        r.insert(QStringLiteral("state"), m_recoveryPin->isSet() ? QStringLiteral("pin_required")
                                                                 : QStringLiteral("pin_setup_required"));
        r.insert(QStringLiteral("paired"), !noDevice);
        r.insert(QStringLiteral("locked_until"), double(m_recoveryPin->lockedUntil()));
        m_audit.record(QStringLiteral("auth.request"), false, QStringLiteral("medium"),
                       QStringLiteral("no reachable phone: recovery PIN required"));
        return Response::success(req.id, r);
    }

    const QString origin =
        req.params.value(QStringLiteral("origin")).toString(QStringLiteral("desktop"));
    const AuthChallenge ch = m_authChallenges.create(AuthChallengeStore::kDefaultTtlMs,
                                                      origin);

    // No-Firebase path: deliver the challenge over the device WS to any connected
    // authed phone (DeviceServer fans this out as an 'auth.challenge' event -> the
    // app's background service posts an "Unlock Jarvis" notification -> Approve).
    emit authChallengePush(ch.id, ch.origin, ch.expiresAt);

    // FCM-push EVERY paired phone (reuse the DeviceServer::onSessionEvent loop):
    // {kind:"auth", challenge_id, origin}. The phone opens an Approve screen,
    // runs BiometricPrompt, and calls auth.approve over its authed device WS.
    if (m_fcm) {
        PushMessage msg;
        msg.title = QStringLiteral("Unlock Cindro");
        msg.body = QStringLiteral("Approve sign-in on your phone");
        msg.data.insert(QStringLiteral("kind"), QStringLiteral("auth"));
        msg.data.insert(QStringLiteral("challenge_id"), ch.id);
        msg.data.insert(QStringLiteral("origin"), ch.origin);
        for (const PushTokenRow &t : m_store.listPushTokens())
            m_fcm->send(t.fcmToken, msg);
    }

    QJsonObject r;
    r.insert(QStringLiteral("challenge_id"), ch.id);
    r.insert(QStringLiteral("state"), ch.state);
    r.insert(QStringLiteral("expires_at"), ch.expiresAt);
    r.insert(QStringLiteral("paired"), true);
    return Response::success(req.id, r);
}

void ControlServer::grantDeviceAuthGrace(int ms)
{
    m_deviceAuthGraceUntil = QDateTime::currentMSecsSinceEpoch() + ms;
    // Instantly unlock a desktop lock-gate that's currently waiting — the phone
    // user just acted, so the desktop should "start unlocked" without a prompt.
    broadcastAuthEvent(QString(), QStringLiteral("approved"));
}

Response ControlServer::handleAuthStatus(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("challenge_id")).toString();
    return Response::success(req.id, m_authChallenges.statusJson(id));
}

Response ControlServer::handleAuthDeny(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("challenge_id")).toString();
    QString err;
    denyAuthChallenge(id, &err);
    // Always succeed: a deny on an unknown/expired challenge is harmless.
    QJsonObject r;
    r.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, r);
}

Response ControlServer::handleAuthVerifyPin(const Request &req)
{
    // E10.08/E10.12: the desktop unlock PIN is the recovery PIN — Argon2id with
    // a persisted 3-tries / 30-min lockout; every attempt is an incident. A
    // legacy SHA-256 desktop PIN is migrated on its first correct use.
    const QString pin = req.params.value(QStringLiteral("pin")).toString();
    if (!m_recoveryPin->isSet() && m_settings.hasDesktopPin() && m_settings.verifyDesktopPin(pin)) {
        QString err;
        if (m_recoveryPin->set(pin, QString(), &err))
            m_settings.setDesktopPin(QString());
    }
    if (!m_recoveryPin->isSet())
        return Response::failure(req.id, QStringLiteral("no_pin"), QStringLiteral("no recovery PIN is set"));
    const auto res = m_recoveryPin->check(pin, 0);
    m_audit.record(QStringLiteral("incident.recovery_pin"), res == RecoveryPin::Check::Ok, QStringLiteral("high"),
                   res == RecoveryPin::Check::Ok ? QStringLiteral("desktop unlocked with the recovery PIN")
                   : res == RecoveryPin::Check::LockedOut ? QStringLiteral("recovery PIN locked out")
                                                          : QStringLiteral("wrong recovery PIN"),
                   QString(), false);
    if (res == RecoveryPin::Check::LockedOut)
        return Response::failure(req.id, QStringLiteral("locked_out"),
                                 QStringLiteral("too many wrong PINs: locked for 30 minutes"));
    if (res != RecoveryPin::Check::Ok)
        return Response::failure(req.id, QStringLiteral("bad_pin"), QStringLiteral("incorrect PIN"));
    const QString challengeId = req.params.value(QStringLiteral("challenge_id")).toString();
    if (!challengeId.isEmpty())
        m_authChallenges.approve(challengeId, QStringLiteral("pin"));
    emit authEvent(challengeId, QStringLiteral("approved"));
    broadcastAuthEvent(challengeId, QStringLiteral("approved"));
    QJsonObject r;
    r.insert(QStringLiteral("ok"), true);
    r.insert(QStringLiteral("state"), QStringLiteral("approved"));
    return Response::success(req.id, r);
}

bool ControlServer::approveAuthChallenge(const QString &challengeId,
                                         const QString &deviceId, QString *err)
{
    if (!m_authChallenges.approve(challengeId, deviceId)) {
        if (err)
            *err = QStringLiteral("challenge_not_found or expired/already-decided");
        return false;
    }
    m_audit.record(QStringLiteral("auth.approve"), true, QStringLiteral("high"),
                   QStringLiteral("phone approved a sign-in (possession+biometric)"),
                   QString(), /*remote=*/true);
    emit authEvent(challengeId, QStringLiteral("approved"));
    broadcastAuthEvent(challengeId, QStringLiteral("approved"));
    return true;
}

bool ControlServer::denyAuthChallenge(const QString &challengeId, QString *err)
{
    if (!m_authChallenges.deny(challengeId)) {
        if (err)
            *err = QStringLiteral("challenge_not_found or expired/already-decided");
        return false;
    }
    emit authEvent(challengeId, QStringLiteral("denied"));
    broadcastAuthEvent(challengeId, QStringLiteral("denied"));
    return true;
}

void ControlServer::broadcastAuthEvent(const QString &challengeId, const QString &state)
{
    // Clone of broadcastSessionEvent: deliver the unlock to the desktop instantly
    // (the LockGate poll on auth.status is the fallback).
    QJsonObject data;
    data.insert(QStringLiteral("challenge_id"), challengeId);
    data.insert(QStringLiteral("state"), state);
    QJsonObject frame;
    frame.insert(QStringLiteral("v"), 1);
    frame.insert(QStringLiteral("event"), QStringLiteral("auth.event"));
    frame.insert(QStringLiteral("data"), data);
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
    for (QWebSocket *client : std::as_const(m_clients))
        client->sendTextMessage(payload);
    emit adminEvent(QStringLiteral("auth.event"), data); // E43: remote desktop clients too
}

void ControlServer::broadcastSessionOpened(const QString &sessionId, const QString &title)
{
    // Clone of broadcastAuthEvent: tell every subscribed desktop control client to
    // raise/focus + navigate to the new session's chat (no-op when no sidebar is up).
    QJsonObject data;
    data.insert(QStringLiteral("session_id"), sessionId);
    data.insert(QStringLiteral("title"), title);
    QJsonObject frame;
    frame.insert(QStringLiteral("v"), 1);
    frame.insert(QStringLiteral("event"), QStringLiteral("session.opened"));
    frame.insert(QStringLiteral("data"), data);
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
    for (QWebSocket *client : std::as_const(m_clients))
        client->sendTextMessage(payload);
}

// --- widget bus -> control-WS broadcast (Chrome extension) ------------------

QString ControlServer::widgetsBusPath() const
{
    // Shared file bus with the engine — resolve identically on every OS (DataPaths.h).
    return jarvis::dataDir() + QStringLiteral("/widgets.jsonl");
}

void ControlServer::startWidgetWatch()
{
    if (m_widgetTimer)
        return;
    // Start from EOF so old widgets from a previous run don't replay.
    const QFileInfo fi(widgetsBusPath());
    m_widgetOffset = fi.exists() ? fi.size() : 0;
    m_widgetTimer = new QTimer(this);
    m_widgetTimer->setInterval(500);
    connect(m_widgetTimer, &QTimer::timeout, this, &ControlServer::readWidgetTail);
    m_widgetTimer->start();
}

void ControlServer::readWidgetTail()
{
    if (m_widgetClients.isEmpty())   // nobody listening on the control WS -> skip
        return;
    QFile f(widgetsBusPath());
    // Open WITHOUT QIODevice::Text: m_widgetOffset is a RAW byte position (seeded
    // from / compared to f.size() and fed to f.seek()), so the complete.size()
    // we add below must count raw file bytes too. Text mode strips '\r' on read,
    // which would undercount vs. the on-disk length and drift the offset on CRLF
    // content; the per-line trimmed() already discards any stray '\r', so this is
    // a no-op on '\n'-only content and only makes the arithmetic exact.
    if (!f.open(QIODevice::ReadOnly))
        return;
    // Rotation/truncation: the bus file shrank out from under us. widgets_bus's
    // truncate-and-keep-tail rewrites the file to its last ~2 MiB and THEN appends
    // the record that triggered the rotation, so the fresh tail holds both records
    // we already broadcast AND genuinely-new ones (the trigger + anything written
    // in the last poll interval). Jumping straight to EOF would drop the new ones;
    // re-reading from 0 would replay the old ones as duplicate renders. Instead
    // re-read from the start but DEDUP by each record's `ts`: skip anything at or
    // before the newest ts we've already sent (m_lastWidgetTs), emit the rest.
    bool rotated = false;
    if (f.size() < m_widgetOffset) {
        m_widgetOffset = 0;
        rotated = true;
    }
    if (!f.seek(m_widgetOffset))
        return;
    const QByteArray chunk = f.readAll();
    // Consume only up to the LAST newline. A trailing partial line is a frame
    // still mid-write by the engine; advancing past it would parse the half
    // record (JSON error -> dropped) AND then read its completion as a fresh
    // line starting mid-JSON (also dropped), silently losing the whole record.
    // Leaving the offset before it lets the next poll re-read it once complete.
    const qsizetype lastNl = chunk.lastIndexOf('\n');
    if (lastNl < 0)
        return; // no complete line yet — wait for more
    const QByteArray complete = chunk.left(lastNl + 1);
    m_widgetOffset += complete.size();

    for (const QByteArray &lineRaw : complete.split('\n')) {
        const QByteArray line = lineRaw.trimmed();
        if (line.isEmpty())
            continue;
        QJsonParseError perr;
        const QJsonDocument d = QJsonDocument::fromJson(line, &perr);
        if (perr.error != QJsonParseError::NoError || !d.isObject())
            continue;
        const QJsonObject o = d.object();
        // On a rotation pass, the retained tail re-presents records we already
        // broadcast; skip anything at or before the newest ts we've sent so they
        // don't double-render. (Normal, in-order tailing never skips.)
        const qint64 ts = o.value(QStringLiteral("ts")).toVariant().toLongLong();
        if (rotated && ts <= m_lastWidgetTs)
            continue;
        const QString op = o.value(QStringLiteral("op")).toString();
        QJsonObject data;
        QString eventName;
        if (op == QStringLiteral("remove")) {
            eventName = QStringLiteral("widget.remove");
            data.insert(QStringLiteral("id"), o.value(QStringLiteral("id")).toString());
            // Carry the originating session so a client can filter these: a
            // remove/clear emitted by session A must not wipe session B's canvas
            // widgets. (Empty when the engine omits it — clients treat absent as
            // unscoped; the engine writing session_id on these frames is the
            // matching front-end half.)
            data.insert(QStringLiteral("session_id"),
                        o.value(QStringLiteral("session_id")).toString());
        } else if (op == QStringLiteral("clear")) {
            eventName = QStringLiteral("widget.clear");
            data.insert(QStringLiteral("session_id"),
                        o.value(QStringLiteral("session_id")).toString());
        } else {
            if (!o.contains(QStringLiteral("spec")))
                continue;
            eventName = QStringLiteral("widget.render");
            data.insert(QStringLiteral("id"), o.value(QStringLiteral("id")).toString());
            data.insert(QStringLiteral("title"), o.value(QStringLiteral("title")).toString());
            data.insert(QStringLiteral("spec"), o.value(QStringLiteral("spec")));
            data.insert(QStringLiteral("target"), o.value(QStringLiteral("target")).toString());
            data.insert(QStringLiteral("session_id"), o.value(QStringLiteral("session_id")).toString());
        }
        // Committed to broadcasting this record: advance the rotation-dedup cursor.
        if (ts > m_lastWidgetTs)
            m_lastWidgetTs = ts;
        QJsonObject frame;
        frame.insert(QStringLiteral("v"), 1);
        frame.insert(QStringLiteral("event"), eventName);
        frame.insert(QStringLiteral("data"), data);
        const QString payload =
            QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
        for (QWebSocket *client : std::as_const(m_widgetClients))
            client->sendTextMessage(payload);
    }
}

Response ControlServer::handleWidgetSubscribe(QWebSocket *client, const Request &req)
{
    const bool on = req.params.value(QStringLiteral("on")).toBool(true);
    if (on)
        m_widgetClients.insert(client);
    else
        m_widgetClients.remove(client);
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("subscribed"), on);
    return Response::success(req.id, result);
}

// --- Contract A v3: memory + self-authored skills ---------------------------

bool ControlServer::isMemoryOrSkillMethod(const QString &method)
{
    return method.startsWith(QStringLiteral("memory.")) ||
           method.startsWith(QStringLiteral("skills.")) ||
           method.startsWith(QStringLiteral("agents."));
}

Response ControlServer::dispatchMemoryOrSkill(const Request &req)
{
    const QString &m = req.method;
    if (isMemoryV2Method(m))
        return dispatchMemoryV2(req); // E16: the typed, ACL'd versions
    if (m == QStringLiteral("memory.list"))
        return handleMemoryList(req);
    if (m == QStringLiteral("memory.search"))
        return handleMemorySearch(req);
    if (m == QStringLiteral("memory.add"))
        return handleMemoryAdd(req);
    if (m == QStringLiteral("memory.edit"))
        return handleMemoryEdit(req);
    if (m == QStringLiteral("memory.remove"))
        return handleMemoryRemove(req);
    if (m == QStringLiteral("memory.entities.list"))
        return handleMemoryEntitiesList(req);
    if (m == QStringLiteral("memory.entity.get"))
        return handleMemoryEntityGet(req);
    if (m == QStringLiteral("memory.link"))
        return handleMemoryLink(req);
    if (m == QStringLiteral("memory.graph"))
        return handleMemoryGraph(req);
    if (m == QStringLiteral("skills.list"))
        return handleSkillsList(req);
    if (m == QStringLiteral("skills.get"))
        return handleSkillsGet(req);
    if (m == QStringLiteral("skills.create"))
        return handleSkillsCreate(req);
    if (m == QStringLiteral("skills.invoke"))
        return handleSkillsInvoke(req);
    if (m == QStringLiteral("skills.remove"))
        return handleSkillsRemove(req);
    if (m == QStringLiteral("skills.today"))
        return handleSkillsToday(req);
    if (m == QStringLiteral("skills.pin"))
        return handleSkillsPin(req);
    if (m == QStringLiteral("skills.list_archived"))
        return handleSkillsListArchived(req);
    if (m == QStringLiteral("skills.unarchive"))
        return handleSkillsUnarchive(req);
    if (m == QStringLiteral("agents.list"))
        return handleAgentsList(req);
    if (m == QStringLiteral("agents.get"))
        return handleAgentsGet(req);
    if (m == QStringLiteral("agents.create"))
        return handleAgentsCreate(req);
    if (m == QStringLiteral("agents.remove"))
        return handleAgentsRemove(req);
    if (m == QStringLiteral("agents.dispatch"))
        return handleAgentsDispatch(req, /*remote=*/false);
    if (m == QStringLiteral("agents.running"))
        return handleAgentsRunning(req);
    if (m == QStringLiteral("agents.result"))
        return handleAgentsResult(req);
    return Response::failure(req.id, QStringLiteral("unknown_method"),
                             QStringLiteral("unknown method: ") + m);
}

Response ControlServer::handleMemoryList(const Request &req)
{
    const int limit = req.params.value(QStringLiteral("limit")).toInt(0);
    QJsonArray arr;
    for (const MemoryRow &m : m_memory.list(limit))
        arr.append(m.toJson());
    QJsonObject result;
    result.insert(QStringLiteral("memories"), arr);
    return Response::success(req.id, result);
}

Response ControlServer::handleMemorySearch(const Request &req)
{
    const QString q = req.params.value(QStringLiteral("q")).toString();
    const int limit = req.params.value(QStringLiteral("limit")).toInt(20);
    const QString agent = req.params.value(QStringLiteral("agent")).toString();
    // Opt-in for human-facing memory-browser UIs (web/desktop/TUI/phone
    // "search my memory" boxes) only — see MemoryStore::search()'s doc
    // comment. Defaults to false so the model's own recall()/prefetch path is
    // unaffected; only pass true from an explicit human browse/search action.
    const bool includeAgentScoped =
        req.params.value(QStringLiteral("include_agent_scoped")).toBool(false);
    QJsonArray arr;
    for (const MemoryRow &m : m_memory.search(q, limit, agent, includeAgentScoped))
        arr.append(m.toJson());
    QJsonObject result;
    result.insert(QStringLiteral("memories"), arr);
    return Response::success(req.id, result);
}

Response ControlServer::handleMemoryAdd(const Request &req)
{
    const QString text = req.params.value(QStringLiteral("text")).toString();
    QStringList tags;
    for (const QJsonValue &t : req.params.value(QStringLiteral("tags")).toArray())
        tags << t.toString();
    if (text.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("text is required"));
    // A memory is a concise FACT, not a document. Reject oversized writes so a
    // co-work session can't dump a whole webpage / chat transcript into long-term
    // memory — those then pollute EVERY future session via memory injection
    // (prefetchMemoryBlock). The model should store a short fact and the user can
    // paste docs into a chat instead.
    if (text.size() > kMaxMemoryChars)
        return Response::failure(
            req.id, QStringLiteral("memory_too_large"),
            QStringLiteral("memory text too long (%1 chars, max %2) — store a concise "
                           "fact, not a document").arg(text.size()).arg(kMaxMemoryChars));
    const QString agent = req.params.value(QStringLiteral("agent")).toString();
    const QString id = agent.isEmpty()
        ? m_memory.add(text, tags)
        : m_memory.add(text, tags, QString(), QStringLiteral("agent"), agent);
    if (id.isEmpty())
        return Response::failure(req.id, QStringLiteral("store_error"), m_memory.lastError());
    QJsonObject result;
    result.insert(QStringLiteral("id"), id);
    return Response::success(req.id, result);
}

Response ControlServer::handleMemoryEdit(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    const QString text = req.params.value(QStringLiteral("text")).toString();
    if (id.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("id is required"));
    if (text.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("text is required"));
    if (text.size() > kMaxMemoryChars)
        return Response::failure(
            req.id, QStringLiteral("memory_too_large"),
            QStringLiteral("memory text too long (%1 chars, max %2) — store a concise "
                           "fact, not a document").arg(text.size()).arg(kMaxMemoryChars));
    QStringList tags;
    for (const QJsonValue &t : req.params.value(QStringLiteral("tags")).toArray())
        tags << t.toString();
    if (!m_memory.replace(id, text, tags))
        return Response::failure(req.id, QStringLiteral("not_found"),
                                 QStringLiteral("memory not found: ") + id);
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    ok.insert(QStringLiteral("id"), id);
    return Response::success(req.id, ok);
}

Response ControlServer::handleMemoryRemove(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    if (!m_memory.remove(id))
        return Response::failure(req.id, QStringLiteral("not_removed"),
                                 QStringLiteral("memory not found: ") + id);
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response ControlServer::handleMemoryEntitiesList(const Request &req)
{
    const int limit = req.params.value(QStringLiteral("limit")).toInt(0);
    QJsonArray arr;
    for (const EntityRow &e : m_memory.listEntities(limit))
        arr.append(e.toJson());
    QJsonObject result;
    result.insert(QStringLiteral("entities"), arr);
    return Response::success(req.id, result);
}

Response ControlServer::handleMemoryEntityGet(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    const auto entity = m_memory.getEntity(id);
    if (!entity)
        return Response::failure(req.id, QStringLiteral("not_found"),
                                 QStringLiteral("entity not found: ") + id);
    QJsonObject result = entity->toJson();
    QJsonArray related;
    for (const QString &nid : m_memory.neighborIds(id, 1)) {
        // Entities are always "ent_"-prefixed; a memory id is caller-supplied
        // and need not be (e.g. the daemon's "user-name" slot) — check the
        // entity prefix first, then fall back to a memory lookup.
        if (nid.startsWith(QStringLiteral("ent_"))) {
            if (auto e = m_memory.getEntity(nid))
                related.append(e->toJson());
        } else if (auto m = m_memory.get(nid)) {
            related.append(m->toJson());
        }
    }
    result.insert(QStringLiteral("related"), related);
    return Response::success(req.id, result);
}

Response ControlServer::handleMemoryLink(const Request &req)
{
    const QString fromId = req.params.value(QStringLiteral("from")).toString();
    const QString toId = req.params.value(QStringLiteral("to")).toString();
    const QString relation = req.params.value(QStringLiteral("relation")).toString();
    if (fromId.isEmpty() || toId.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("from and to are required"));
    // Node kind is inferred from the id prefix ("mem_"/"ent_") rather than a
    // caller-supplied param — both node stores share the same id namespace.
    const auto kindOf = [](const QString &id) {
        return id.startsWith(QStringLiteral("ent_")) ? QStringLiteral("entity")
                                                       : QStringLiteral("memory");
    };
    if (!m_memory.link(fromId, kindOf(fromId), toId, kindOf(toId),
                       relation.isEmpty() ? QStringLiteral("relates_to") : relation))
        return Response::failure(req.id, QStringLiteral("link_error"), m_memory.lastError());
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response ControlServer::handleMemoryGraph(const Request &req)
{
    const QString root = req.params.value(QStringLiteral("root")).toString();
    const int depth = req.params.value(QStringLiteral("depth")).toInt(2);
    return Response::success(req.id, m_memory.graph(root, depth));
}

void ControlServer::seedPhoneMcp()
{
    // The native phone subsystem (vendored under phone/) runs its own MCP gateway.
    // Its agent bearer + port live in the Jarvis-managed env file. If that's
    // absent, the phone isn't set up — seed nothing (no phone tools for the brain).
    const QString envPath = Config::configDir() + QStringLiteral("/phone.env");
    QFile f(envPath);
    if (!f.exists() || !f.open(QIODevice::ReadOnly | QIODevice::Text))
        return;
    QString token;
    QString port = QStringLiteral("8801");
    const QList<QByteArray> lines = f.readAll().split('\n');
    f.close();
    for (const QByteArray &raw : lines) {
        const QString line = QString::fromUtf8(raw).trimmed();
        if (line.startsWith(QStringLiteral("AGENT_TOKEN=")))
            token = line.mid(QStringLiteral("AGENT_TOKEN=").size()).trimmed();
        else if (line.startsWith(QStringLiteral("SERVER_PORT=")))
            port = line.mid(QStringLiteral("SERVER_PORT=").size()).trimmed();
    }
    if (token.isEmpty())
        return;
    const QString endpoint = QStringLiteral("http://127.0.0.1:%1/mcp").arg(port);
    // Idempotent: drop any prior "phone" row (built-in or a legacy random-id one)
    // so the token/port stay in sync with the env on every restart. remove()
    // refuses builtin ids, so delete the stored row directly here.
    for (const McpServerRow &r : m_mcp->list())
        if (r.name == QStringLiteral("phone") || r.id == QStringLiteral("phone"))
            m_store.removeMcpServer(r.id);
    // Seed phone as a BUILT-IN server (stable id "phone", non-removable) — it's a
    // core Jarvis subsystem like computer-use, not a user add-on. risk=high: these
    // tools call/text the user, spend money, and reach the real world, so the
    // permission policy should pause before them.
    m_mcp->add(QStringLiteral("phone"), QStringLiteral("http"), endpoint, token,
               /*enabled=*/true, QStringLiteral("high"), /*env=*/{},
               /*builtin=*/true, /*fixedId=*/QStringLiteral("phone"));
    qInfo("jarvisd: seeded phone MCP server (built-in) -> %s", qPrintable(endpoint));
}

void ControlServer::seedInternalDocsSkill()
{
    // Re-seed our BUILTIN catalog when it changes (version marker), so existing
    // installs pick up new capabilities — but never clobber a user's own skills.
    // If internal_docs exists and already carries the current marker, skip;
    // otherwise (absent OR stale) refresh it.
    const QString kMarker = QStringLiteral("[catalog v6]");
    if (auto existing = m_skills.get(QStringLiteral("internal_docs"))) {
        QFile f(existing->path);
        if (f.open(QIODevice::ReadOnly | QIODevice::Text)) {
            const QString cur = QString::fromUtf8(f.readAll());
            f.close();
            if (cur.contains(kMarker))
                return; // already current
        }
        m_skills.remove(QStringLiteral("internal_docs")); // stale builtin -> refresh
    }
    const QString body = QStringLiteral(
        "[catalog v6] When the user asks what you can do, your features, how to do "
        "something with you, or you're unsure you're capable of something, use THIS as "
        "the source of truth for Cindro's capabilities. Tell them what fits + offer to "
        "do it.\n\n"
        "# Cindro — what you can do\n\n"
        "**Computer use** — drive mouse/keyboard/screen on KDE & Sway. You work on your "
        "OWN nested agent desktop by default (the user watches it live in chat / on the "
        "Computer page), or take over the user's REAL screen on request (consent-gated, "
        "glowing cursor + banner). Tools: app_launch, desktop_screenshot, mouse/keyboard, "
        "window ops, desktop_reset. (docs/COMPUTER_USE.md)\n"
        "**Chrome** — drive the user's browser tabs in-page via the extension (navigate, "
        "click, type, read, screenshot), including VMs / remote desktops / canvas apps open "
        "in a tab: look with browser_visual_inspect, act with real mouse + keyboard "
        "(browser_click_xy, browser_type_trusted, browser_key_press). "
        "(docs/BROWSER_VM_CONTROL.md)\n"
        "**Voice** — hands-free voice mode (Mistral Voxtral STT/TTS), an animated orb. "
        "(docs/VOICE.md)\n"
        "**Generative widgets** — render_widget draws custom UI from a JSON DSL "
        "(containers, text, charts, SVG/canvas art, buttons, multi-page pagers/quizzes); "
        "live auto-updating canvases (widget_live); pin to the desktop Home or a real "
        "Android home-screen widget. Renders on desktop AND phone. (docs/WIDGETS_CANVAS.md)\n"
        "**Plan / TODO** — todo_write keeps a live checklist the user watches (done items "
        "strike through).\n"
        "**Skills** — reusable playbooks. create_skill to author one, skill_load to run "
        "one, list_skills/get_skill/edit_skill/remove_skill. The user invokes them with "
        "/skill-name. (docs/AGENTS_AND_COMMANDS.md)\n"
        "**Agents / subagents** — define specialists (agent_create) and delegate sub-tasks "
        "(agent_start) that run as their own child sessions; agent_wait blocks for the "
        "result, agent_result/agent_status check them. (docs/AGENTS_AND_COMMANDS.md)\n"
        "**Memory** — long-term memory: remember/recall/list_memories/edit_memory/forget. "
        "Pass `agent` (a paired machine or agent name) to remember/recall to scope a fact "
        "to that agent — it stays isolated from unrelated chats, but auto-surfaces when a "
        "conversation mentions that agent by name.\n"
        "**Schedules** — run tasks later or on a cadence: schedule_task / list_schedules / "
        "cancel_schedule (cron or natural language). (docs/SCHEDULES.md)\n"
        "**Workflows** — named, manageable jobs combining a trigger (cron, polling, or "
        "webhook), a target agent/machine, a model, and an inbox report thread: "
        "workflow_create / workflow_list / workflow_delete. A webhook-triggered workflow "
        "gets its own callback URL + bearer token. (docs/WORKFLOWS.md)\n"
        "**Files** — send any file to the user's phone/desktop with send_file.\n"
        "**MCP & plugins** — extra MCP tool servers + a plugin marketplace, managed in the "
        "app.\n"
        "**Phone** — a native phone subsystem (vendored, in the one repo) lets you reach "
        "the user on their REAL phone AND lets them reach YOU. Call/text the user "
        "proactively: call_user / call_user_and_wait (in-app, can escalate to a real call), "
        "notify_user / notify_user_and_wait (text + optionally await a reply), "
        "twilio_call_and_wait (real PSTN call), device_sms (FREE SMS off the user's own "
        "phone SIM) / twilio_sms (PSTN SMS; needs toll-free verification), "
        "request_approval_by_phone, plus call screening, war room (red_alert), voice "
        "profiles, group calls, and the inbox — ~56 phone tools in all. INBOUND: when the "
        "user CALLS or TEXTS the Twilio number, you (Cindro, extension 101) wake up "
        "HEADLESSLY and answer — by voice on a call, by reply on a text — and can text or "
        "call them back with the same tools. (docs/PHONE.md, /phone skill)\n"
        "**Background jobs** — bg_start runs a long command DETACHED and WAKES you with "
        "its exit code + output when it finishes (training, builds, deploys); monitor "
        "watches a condition and wakes you when it trips; wake_me_in sleeps then wakes "
        "you; bg_status / bg_logs / bg_stop / bg_list. (docs/BACKGROUND_JOBS.md)\n"
        "**Hooks** — Claude-Code-style lifecycle hooks that fire shell commands on your "
        "events: hooks_list / hooks_add / hooks_remove / hooks_test. (docs/HOOKS.md)\n"
        "**Modes** — plan / build / co-worker, selectable in Settings (shown as the HUD "
        "chip). (docs/MODES.md)\n"
        "**Permissions** — an ask-before-risky policy (cautious / balanced / autonomous) "
        "the user sets in Settings → Permissions; you call ask_user before actions "
        "above the chosen risk line.\n"
        "**Outpost** — pair a remote Windows/Linux/macOS machine (one-line install) then run "
        "gated shell commands + screenshots on it by name.\n"
        "**Connectors** — a Google connectors framework (Gmail / Calendar / Drive etc.) "
        "the user can enable. (docs/JARVIS_GOOGLE_CONNECTORS.md)\n"
        "**Security / unlock** — optional 2FA: open Cindro by approving on the paired "
        "phone with a fingerprint, with a local PIN fallback (no-brick fail-open).\n"
        "**Brains** — you can run on Codex, Claude, or a direct API brain; the user picks "
        "the brain + model per session.\n"
        "**Cross-surface** — one daemon behind a desktop sidebar, an Android app, and a "
        "Chrome extension; cross-device biometric unlock. (README.md, docs/ARCHITECTURE.md)\n");
    m_skills.create(QStringLiteral("internal_docs"),
                    QStringLiteral("Cindro's own feature/capability catalog — load this "
                                   "when asked what you can do or when unsure."),
                    body, QStringLiteral("builtin"));
}

void ControlServer::seedPhoneSkill()
{
    // Builtin "phone" playbook. Versioned like internal_docs so an install picks up
    // updates, but never clobbers a user's own edits to a same-named skill.
    const QString kMarker = QStringLiteral("[phone skill v3]");
    if (auto existing = m_skills.get(QStringLiteral("phone"))) {
        QFile f(existing->path);
        if (f.open(QIODevice::ReadOnly | QIODevice::Text)) {
            const QString cur = QString::fromUtf8(f.readAll());
            f.close();
            if (cur.contains(kMarker))
                return; // already current
            if (existing->fm.group != QStringLiteral("builtin"))
                return; // user-owned skill named "phone" — leave it alone
        }
        m_skills.remove(QStringLiteral("phone")); // stale builtin -> refresh
    }
    const QString body = QStringLiteral(
        "[phone skill v3] Use this when calling/texting the user, when they call or text "
        "you, or when working with the phone subsystem.\n\n"
        "# Phone — call & text the user, and answer when they reach you\n\n"
        "Cindro has a NATIVE phone subsystem (vendored in the repo; MCP gateway on :8801). "
        "You have ~56 phone tools (server `phone`). Use them to reach the user on their REAL "
        "phone, and you ANSWER when they call or text the Twilio number.\n\n"
        "## Reach the user (outbound)\n"
        "- `notify_user(message)` — send a text/notification; `notify_user_and_wait` awaits a reply.\n"
        "- `call_user(opening)` — in-app voice call; `call_user_and_wait` places it and waits.\n"
        "- `twilio_call_and_wait(text)` — a REAL PSTN phone call: speaks `text`, returns what they said.\n"
        "- `device_sms(number, message)` — FREE SMS from the user's OWN phone SIM (preferred for "
        "texting a real number; needs the Android app online).\n"
        "- `twilio_sms(message)` — PSTN SMS via Twilio (blocked until toll-free verification — "
        "prefer `device_sms`).\n"
        "- `request_approval` / `request_approval_by_phone` — have the user approve an action by phone.\n"
        "- `red_alert` — war room: ring everyone at once for something urgent.\n\n"
        "Pick the channel: a quick FYI -> `notify_user`; need an answer now -> `call_user_and_wait` "
        "or `twilio_call_and_wait`; texting a phone number -> `device_sms`.\n\n"
        "## When the user calls or texts YOU (inbound)\n"
        "You are Cindro on extension 101 — the registered inbound + SMS agent. When the user "
        "CALLS the Twilio number you wake HEADLESSLY and talk by VOICE (keep replies short and "
        "conversational, no markdown — they're spoken aloud). When they TEXT it you wake and reply "
        "as a text message. You can call/text them back mid-conversation with the tools above. "
        "Unknown callers are SCREENED first (read-only, talk-only) before reaching you.\n\n"
        "## Phone Permissions (respect the user's limits)\n"
        "The user can restrict what you may do over the phone in Phone → Permissions. These are "
        "ENFORCED, not suggestions: a capability set to Deny makes the matching tool FAIL with "
        "`blocked_by_phone_policy` (e.g. send_sms→`twilio_sms`/`device_sms`, outbound_calls→"
        "`twilio_call_and_wait`, spend_money→any billed PSTN call/SMS) — do NOT retry a blocked "
        "tool; instead tell the caller you're not allowed to do that right now. A capability set to "
        "Ask will pause for the user's approval before it runs. Answer-policy (who you pick up for) "
        "is handled upstream by call screening, so you may not even see screened/blocked callers.\n\n"
        "## Agents & extensions\n"
        "- `list_extensions` / `list_agents` — who's reachable (101 Cindro, 102 Codex, 103 Copilot, "
        "…, 107 screener).\n"
        "- `call_extension` — ring another agent; `start_group_chat` / `post_group_message` — multi-agent war room.\n"
        "- `twilio_register_inbound_agent(extension)` — set who answers the number; `twilio_screening_*` — screening.\n"
        "- `set_voice_profile` / `get_voice_profile` — the voice an extension speaks with.\n\n"
        "## Calls, inbox & memory\n"
        "- `list_active_calls` / `get_call_summary` / `get_call_transcript` / `summarize_call` / `end_call`.\n"
        "- `list_inbox` / `get_message` / `get_thread_messages` / `wait_for_message_reply`.\n"
        "- `store_memory` / `search_memory` — phone memory that persists across calls AND texts.\n"
        "- `twilio_allowlist_add/list/remove` — only allow-listed numbers connect; `twilio_set_user_number`.\n\n"
        "## Surfaces\n"
        "The same phone lives in the Cindro Android app (Phone tab = the full app: dialer, inbox, "
        "agents, HUD, settings, screening), the desktop sidebar (Phone hub: Dialer · Agents · Inbox "
        "· HUD · Settings · Screening), and the Chrome side panel. See docs/PHONE.md.\n");
    m_skills.create(QStringLiteral("phone"),
                    QStringLiteral("Call & text the user, and answer when they call/text in — "
                                   "the phone subsystem playbook (~56 tools)."),
                    body, QStringLiteral("builtin"));
}

void ControlServer::seedPlanningSkill()
{
    // Builtin "planning" methodology. Versioned like internal_docs/phone so an
    // install picks up updates, but never clobbers a user's own edits to a
    // same-named skill.
    const QString kMarker = QStringLiteral("[planning skill v1]");
    if (auto existing = m_skills.get(QStringLiteral("planning"))) {
        QFile f(existing->path);
        if (f.open(QIODevice::ReadOnly | QIODevice::Text)) {
            const QString cur = QString::fromUtf8(f.readAll());
            f.close();
            if (cur.contains(kMarker))
                return; // already current
            if (existing->fm.group != QStringLiteral("builtin"))
                return; // user-owned skill named "planning" — leave it alone
        }
        m_skills.remove(QStringLiteral("planning")); // stale builtin -> refresh
    }
    const QString body = QStringLiteral(
        "[planning skill v1] Use this whenever you're in PLAN mode (Settings-driven "
        "or self-initiated via enter_plan_mode) or otherwise asked to plan before "
        "acting.\n\n"
        "# Planning — research first, present a real plan, wait for the decision\n\n"
        "## Research before you write anything\n"
        "Read before you propose. Use your read-only tools to actually understand "
        "the task — the code, the docs, prior art in this codebase — before "
        "drafting a plan. A plan built on assumptions gets rejected; one built on "
        "what you actually found gets approved.\n\n"
        "## Fan out with subagents for genuinely separable work\n"
        "Use agent_start to dispatch independent research threads in parallel "
        "(e.g. \"how does X work\" and \"what does Y depend on\" at the same time) "
        "instead of doing everything serially. agent_wait / agent_result collect "
        "what they found; agent_send can steer an already-dispatched subagent with "
        "a follow-up once its current turn finishes. Don't dispatch a subagent for "
        "something you could answer yourself in one or two tool calls — that only "
        "adds latency.\n\n"
        "## What a good plan contains\n"
        "- **Goal** — what problem this solves and why.\n"
        "- **Approach** — the path you chose and, briefly, what you ruled out.\n"
        "- **Steps** — concrete, file-by-file where it matters. Vague steps produce "
        "vague execution.\n"
        "- **Risks / open questions** — anything uncertain, unverified, or that "
        "could go wrong.\n"
        "- **A todo list** — call todo_write with the steps so the checklist card "
        "matches the plan doc.\n\n"
        "## Always finish with present_plan — never just narrate a plan in chat\n"
        "Call present_plan(title, markdown, todos) to submit the finished plan. It "
        "blocks for the user's decision:\n"
        "- **Approve & Build** — you're switched to BUILD mode (or your "
        "self-initiated restriction is lifted) automatically. Execute immediately, "
        "don't ask again.\n"
        "- **Request Changes** — their feedback comes back as `note`. Incorporate "
        "it and call present_plan again. Do NOT start executing on a rejected "
        "plan.\n\n"
        "Write/execute tools are hard-blocked while planning — you cannot skip this "
        "and start editing files or running commands before the plan is approved.\n");
    m_skills.create(QStringLiteral("planning"),
                    QStringLiteral("Plan Mode methodology — research first, fan out via "
                                   "subagents, present a real plan with present_plan."),
                    body, QStringLiteral("builtin"));
}

Response ControlServer::handleSkillsList(const Request &req)
{
    QJsonArray arr;
    // listAll() also surfaces skills the model created via its CLI dirs, so a
    // skill always shows up even if it wasn't made through create_skill.
    for (const SkillRow &s : m_skills.listAll())
        arr.append(s.toListJson());
    QJsonObject result;
    result.insert(QStringLiteral("skills"), arr);
    return Response::success(req.id, result);
}

Response ControlServer::handleSkillsGet(const Request &req)
{
    const QString name = req.params.value(QStringLiteral("name")).toString();
    SkillFrontmatter fm;
    QString body, path;
    if (!m_skills.read(name, &fm, &body, &path))
        return Response::failure(req.id, QStringLiteral("no_skill"), m_skills.lastError());
    QJsonObject result;
    result.insert(QStringLiteral("frontmatter"), fm.toJson());
    result.insert(QStringLiteral("body"), body);
    result.insert(QStringLiteral("path"), path);
    return Response::success(req.id, result);
}

Response ControlServer::handleSkillsCreate(const Request &req)
{
    const QJsonObject p = req.params;
    const QString name = p.value(QStringLiteral("name")).toString();
    const QString description = p.value(QStringLiteral("description")).toString();
    const QString body = p.value(QStringLiteral("body")).toString();
    const QString group = p.value(QStringLiteral("group")).toString();
    QStringList tags;
    for (const QJsonValue &t : p.value(QStringLiteral("tags")).toArray())
        tags << t.toString();
    QVector<SkillScript> scripts;
    for (const QJsonValue &sv : p.value(QStringLiteral("scripts")).toArray()) {
        const QJsonObject so = sv.toObject();
        scripts.push_back(SkillScript{so.value(QStringLiteral("name")).toString(),
                                      so.value(QStringLiteral("content")).toString()});
    }
    if (name.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("name is required"));
    const QString path = m_skills.create(name, description, body, group, tags, scripts);
    if (path.isEmpty())
        return Response::failure(req.id, QStringLiteral("write_error"), m_skills.lastError());
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("path"), path);
    return Response::success(req.id, result);
}

Response ControlServer::handleSkillsInvoke(const Request &req)
{
    const QString name = req.params.value(QStringLiteral("name")).toString();
    const QJsonObject argsObj = req.params.value(QStringLiteral("args")).toObject();
    const QString argsStr = req.params.value(QStringLiteral("args")).isString()
                                ? req.params.value(QStringLiteral("args")).toString()
                                : QString();
    QString err;
    QString skillDir;
    const QString message = m_skills.invoke(name, argsStr, argsObj, &err, &skillDir);
    if (message.isEmpty())
        return Response::failure(req.id, QStringLiteral("no_skill"), err);
    // Lifecycle curation (jarvis#76 item 2): every invoke path — skill_load
    // tool, extension /slash, phone, desktop — converges here, so this single
    // bump covers them all (using invoke()'s already-resolved dir: no rescan).
    m_skills.trackUsageAt(skillDir);
    QJsonObject result;
    result.insert(QStringLiteral("message"), message);
    return Response::success(req.id, result);
}

Response ControlServer::handleSkillsPin(const Request &req)
{
    const QString name = req.params.value(QStringLiteral("name")).toString();
    const bool pinned = req.params.value(QStringLiteral("pinned")).toBool(true);
    if (!m_skills.setPinned(name, pinned))
        return Response::failure(req.id, QStringLiteral("no_skill"), m_skills.lastError());
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    ok.insert(QStringLiteral("pinned"), pinned);
    return Response::success(req.id, ok);
}

Response ControlServer::handleSkillsListArchived(const Request &req)
{
    QJsonArray arr;
    for (const SkillRow &row : m_skills.listArchived())
        arr.append(row.toListJson());
    QJsonObject result;
    result.insert(QStringLiteral("skills"), arr);
    return Response::success(req.id, result);
}

Response ControlServer::handleSkillsUnarchive(const Request &req)
{
    const QString name = req.params.value(QStringLiteral("name")).toString();
    if (!m_skills.unarchive(name))
        return Response::failure(req.id, QStringLiteral("no_skill"), m_skills.lastError());
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response ControlServer::handleSkillsRemove(const Request &req)
{
    const QString name = req.params.value(QStringLiteral("name")).toString();
    if (!m_skills.remove(name))
        return Response::failure(req.id, QStringLiteral("no_skill"), m_skills.lastError());
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response ControlServer::handleSkillsToday(const Request &req)
{
    QJsonObject result;
    result.insert(QStringLiteral("digest"), buildTodayDigest());
    return Response::success(req.id, result);
}

// --- custom agents (subagents) ---------------------------------------------

Response ControlServer::handleAgentsList(const Request &req)
{
    QJsonArray arr;
    for (const AgentRow &a : m_agents.list())
        arr.append(a.toListJson());
    QJsonObject result;
    result.insert(QStringLiteral("agents"), arr);
    return Response::success(req.id, result);
}

Response ControlServer::handleAgentsGet(const Request &req)
{
    const QString name = req.params.value(QStringLiteral("name")).toString();
    AgentFrontmatter fm;
    QString body, path;
    if (!m_agents.read(name, &fm, &body, &path))
        return Response::failure(req.id, QStringLiteral("no_agent"), m_agents.lastError());
    QJsonObject result;
    result.insert(QStringLiteral("frontmatter"), fm.toJson());
    result.insert(QStringLiteral("system_prompt"), body);
    result.insert(QStringLiteral("path"), path);
    return Response::success(req.id, result);
}

Response ControlServer::handleAgentsCreate(const Request &req)
{
    const QJsonObject p = req.params;
    const QString name = p.value(QStringLiteral("name")).toString();
    if (name.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("name is required"));
    // tools may be a JSON array or a comma-separated string.
    QStringList tools;
    for (const QJsonValue &t : p.value(QStringLiteral("tools")).toArray())
        tools << t.toString();
    if (tools.isEmpty() && p.value(QStringLiteral("tools")).isString()) {
        for (const QString &t : p.value(QStringLiteral("tools")).toString()
                                    .split(QLatin1Char(','), Qt::SkipEmptyParts))
            tools << t.trimmed();
    }
    // The system prompt is `system_prompt` (preferred) or `body` (alias).
    const QString systemPrompt = p.contains(QStringLiteral("system_prompt"))
                                     ? p.value(QStringLiteral("system_prompt")).toString()
                                     : p.value(QStringLiteral("body")).toString();
    const QString path = m_agents.create(
        name,
        p.value(QStringLiteral("description")).toString(),
        p.value(QStringLiteral("when_to_use")).toString(),
        systemPrompt,
        p.value(QStringLiteral("brain")).toString(),
        p.value(QStringLiteral("model")).toString(),
        p.value(QStringLiteral("profile")).toString(),
        tools,
        p.value(QStringLiteral("color")).toString());
    if (path.isEmpty())
        return Response::failure(req.id, QStringLiteral("write_error"), m_agents.lastError());
    // E13.02: an agent definition the MODEL writes is a worker template (it can
    // only ever run as a temporary worker). One the USER writes is a new
    // permanent specialist, and it starts supervised.
    const QString slug = AgentStore::slug(name);
    const QString actor = currentActor();
    const bool human = actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"));
    if (m_team.isOpen()) {
        if (!human) {
            m_team.putHeld(QStringLiteral("worker_template"), slug, QJsonObject{{QStringLiteral("name"), name}});
        } else if (!m_team.bot(slug)) {
            BotRow b;
            b.slug = slug;
            b.name = name;
            b.parentId = QStringLiteral("exec");
            b.colour = p.value(QStringLiteral("color")).toString(QStringLiteral("#9AA0A6"));
            b.personality = p.value(QStringLiteral("description")).toString().left(160);
            b.stage = QStringLiteral("supervised");
            if (m_team.upsertBot(b))
                schedulePhoneIdentitySync();
        }
    }
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("kind"), human ? QStringLiteral("specialist") : QStringLiteral("worker-template"));
    result.insert(QStringLiteral("path"), path);
    return Response::success(req.id, result);
}

Response ControlServer::handleAgentsRemove(const Request &req)
{
    const QString name = req.params.value(QStringLiteral("name")).toString();
    if (!m_agents.remove(name))
        return Response::failure(req.id, QStringLiteral("no_agent"), m_agents.lastError());
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response ControlServer::handleAgentsDispatch(const Request &req, bool remote)
{
    const QJsonObject p = req.params;
    const QString agent = p.value(QStringLiteral("agent")).toString().trimmed();
    const QString task = p.value(QStringLiteral("task")).toString();
    QString parent = p.value(QStringLiteral("parent_session_id")).toString();
    if (!mayCreateServerWorker(req, parent))
        return Response::failure(req.id, QStringLiteral("forbidden"),
                                 QStringLiteral("a server engine needs a proof bound to its parent session"));
    // The caller's engine supplies its own session id via JARVIS_AGENT_SESSION,
    // but the SHARED real-screen engine (the global :8794 server, reused by every
    // session) has no per-session id — so when the model invokes agent_start
    // through it, parent arrives empty and the subagent would be ORPHANED (no
    // tree link, no done-wake). Fall back CAREFULLY: pick the session mid-turn
    // right now (the caller is necessarily "running" while it calls this tool).
    // But if MORE THAN ONE top-level session is running concurrently we can't
    // tell which one called — guessing "the first" attached the subagent to the
    // WRONG chat. So: prefer the take-over session if it's the one running;
    // otherwise only auto-attach when EXACTLY ONE top-level session is running;
    // if it's ambiguous, leave parent empty (a correctly-orphaned subagent still
    // runs — better than surfacing under the wrong chat).
    if (parent.isEmpty()) {
        QStringList runningTop;
        for (const SessionRow &s : m_store.list())
            if (s.state == QStringLiteral("running") && s.parentSessionId.isEmpty())
                runningTop << s.id;
        if (runningTop.size() == 1) {
            parent = runningTop.first();
        } else if (runningTop.size() > 1) {
            for (const QString &sid : runningTop)
                if (m_takeOverActive.contains(sid)) { parent = sid; break; }
        }
    }
    // Inline (ad-hoc subagent) overrides: the model can pick brain/model and give
    // a one-off system prompt without a stored agent definition.
    const QString brain = p.value(QStringLiteral("brain")).toString();
    const QString model = p.value(QStringLiteral("model")).toString();
    const QString sysPrompt = p.value(QStringLiteral("system_prompt")).toString();
    if (task.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("task is required"));
    // E06.08 runaway-delegation guard (depth 1 for workers, spawn caps).
    if (const QString why = delegationRefusal(parent, /*spawningSubagent=*/true); !why.isEmpty()) {
        m_audit.record(QStringLiteral("agents.dispatch"), false, QStringLiteral("medium"),
                       QStringLiteral("refused: ") + why, parent);
        return Response::failure(req.id, QStringLiteral("delegation_refused"), why);
    }
    // E13.02: a per-parent cap on live workers (no runaway fan-out).
    if (const auto pb = botRowOf(parent)) {
        if (pb->kind == QStringLiteral("worker"))
            return Response::failure(req.id, QStringLiteral("delegation_refused"),
                                     QStringLiteral("a worker can't spawn workers (depth 1)"));
        if (m_team.activeWorkers(pb->id) >= 3)
            return Response::failure(req.id, QStringLiteral("delegation_refused"),
                                     QStringLiteral("%1 already has 3 workers running; wait for one to finish").arg(pb->name));
    }
    // An agent NAME is optional — with none we spawn a generic ad-hoc subagent.
    const QString label = agent.isEmpty() ? QStringLiteral("subagent") : agent;
    // Spawn a CHILD session that runs AS the agent. A stored def supplies brain/
    // model/profile + system prompt; an unknown name + inline brain/model/
    // system_prompt makes an ad-hoc subagent. parent_session_id links it for the tree.
    // A self-initiated PLAN restriction (enter_plan_mode) must propagate to a
    // dispatched subagent — otherwise a plan-restricted session could delegate
    // the actual writing to an unrestricted child, defeating the read-only
    // guarantee. The GLOBAL Settings-driven restriction needs no such
    // propagation: agent_mode is global, so the child is already covered.
    // MUST be computed and passed INTO createSession() (not applied after it
    // returns) — createSession() calls makeBrain() internally, so applying
    // this after the fact is too late to affect the child's Brain Options.
    const bool inheritSelfPlanMode = !parent.isEmpty() && m_selfPlanModeSessions.contains(parent);
    QString err;
    const QString sid = createSession(
        /*profile=*/QString(), /*brain=*/brain, /*model=*/model,
        /*cwd=*/p.value(QStringLiteral("cwd")).toString(),
        /*title=*/label, &err, /*target=*/QString(),
        /*parentSessionId=*/parent, /*agent=*/label,
        /*agentPromptOverride=*/sysPrompt, /*scheduleTargetRef=*/QString(),
        inheritSelfPlanMode);
    if (sid.isEmpty())
        return Response::failure(req.id, QStringLiteral("dispatch_failed"), err);
    m_routeReason.insert(sid, QStringLiteral("dispatched as a worker by its parent"));
    // E08.06: the subagent's grant = the parent's grant ∩ this task scope (tool
    // groups). A nested worker can only narrow further (∩ its parent's scope).
    if (p.contains(QStringLiteral("scope"))) {
        QStringList scope;
        for (const QJsonValue &v : p.value(QStringLiteral("scope")).toArray())
            if (!v.toString().isEmpty() && v.toString() != QStringLiteral("*"))
                scope << v.toString();
        if (m_workerScopes.contains(parent)) {
            const QStringList ps = m_workerScopes.value(parent);
            scope.erase(std::remove_if(scope.begin(), scope.end(),
                                       [&](const QString &g) { return !ps.contains(g); }),
                        scope.end());
        }
        m_workerScopes.insert(sid, scope);
    } else if (m_workerScopes.contains(parent)) {
        m_workerScopes.insert(sid, m_workerScopes.value(parent)); // never wider than its parent
    }
    // Every subagent MUST end with a summary so the parent can act on its result.
    const QString taskWithSummary = task +
        QStringLiteral("\n\n[IMPORTANT] When you finish, end your final reply with a "
                       "clear SUMMARY: what you did and the exact result/output "
                       "(paths, values, findings). Keep it concise but complete — your "
                       "parent agent only sees this summary.");
    // Remember to wake the parent when this child's turn finishes.
    if (!parent.isEmpty())
        m_subagentPendingWake.insert(sid, parent);
    if (!sendToSession(sid, taskWithSummary, {}, &err)) {
        m_subagentPendingWake.remove(sid);
        return Response::failure(req.id, QStringLiteral("dispatch_send_failed"), err);
    }
    m_audit.record(QStringLiteral("agents.dispatch"), true, QStringLiteral("medium"),
                   QStringLiteral("dispatched agent '%1'%2").arg(
                       label, remote ? QStringLiteral(" (remote)") : QString()));
    QJsonObject result;
    result.insert(QStringLiteral("session_id"), sid);
    result.insert(QStringLiteral("agent"), label);
    if (!parent.isEmpty())
        result.insert(QStringLiteral("parent_session_id"), parent);
    return Response::success(req.id, result);
}

Response ControlServer::handleAgentsResult(const Request &req)
{
    const QString sid = req.params.value(QStringLiteral("session_id")).toString();
    if (sid.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("session_id is required"));
    const auto row = m_store.get(sid);
    if (!row)
        return Response::failure(req.id, QStringLiteral("no_session"),
                                 QStringLiteral("no such session: ") + sid);
    // "running" must reflect whether the TURN is still going — by STATE, not by
    // m_brains (a brain persists across turns, so it'd say "running" forever and
    // agent_wait would never return until timeout). state=idle/done/error = not running.
    const QString st = row->state;
    const bool running = (st == QStringLiteral("running") || st == QStringLiteral("starting"));
    QJsonObject result;
    result.insert(QStringLiteral("session_id"), sid);
    result.insert(QStringLiteral("agent"), row->agent);
    result.insert(QStringLiteral("status"), st);
    result.insert(QStringLiteral("running"), running);
    result.insert(QStringLiteral("live"), m_brains.contains(sid));
    result.insert(QStringLiteral("summary"), subagentSummary(sid));
    return Response::success(req.id, result);
}

Response ControlServer::handleAgentsRunning(const Request &req)
{
    QJsonArray arr;
    for (const SessionRow &s : m_store.list()) {
        if (s.agent.isEmpty())
            continue;
        const bool live = m_brains.contains(s.id);
        QJsonObject o = s.toJson();
        o.insert(QStringLiteral("live"), live);
        o.insert(QStringLiteral("running"),
                 live && (s.state == QStringLiteral("running") ||
                          s.state == QStringLiteral("starting")));
        arr.append(o);
    }
    QJsonObject result;
    result.insert(QStringLiteral("agents"), arr);
    return Response::success(req.id, result);
}

QString ControlServer::buildTodayDigest()
{
    // A short "what I'm working on today" summary from recent sessions +
    // memories. (Project-tracker MCP project_list/agent_checkin would enrich
    // this; the daemon surfaces what it can locally and notes the MCP source so
    // the desktop/phone can fold in the live project list.)
    QString out = QStringLiteral("# Today\n");

    const QVector<SessionRow> sessions = m_store.list();
    int shown = 0;
    if (!sessions.isEmpty()) {
        out += QStringLiteral("\n## Recent sessions\n");
        for (const SessionRow &s : sessions) {
            if (shown++ >= 5)
                break;
            out += QStringLiteral("- [%1/%2] %3 (%4)\n")
                       .arg(s.brain, s.profile,
                            s.title.isEmpty() ? s.id : s.title, s.state);
        }
    }

    if (m_memory.isOpen()) {
        const QVector<MemoryRow> recent = m_memory.list(5);
        if (!recent.isEmpty()) {
            out += QStringLiteral("\n## Recent memory\n");
            for (const MemoryRow &m : recent) {
                // A digest is a SUMMARY: show only a one-line preview of each
                // memory. A memory can hold a large pasted blob (e.g. a whole
                // article a co-work session ingested); dumping it verbatim here
                // blew the digest up to thousands of lines and overflowed the
                // desktop's TODAY//BRIEFING panel (it looked like a stuck chat).
                QString preview = m.text.simplified();   // collapse newlines/runs
                if (preview.size() > 120)
                    preview = preview.left(120) + QStringLiteral("…");
                out += QStringLiteral("- %1\n").arg(preview);
            }
        }
    }

    const QVector<SkillRow> skills = m_skills.list();
    if (!skills.isEmpty()) {
        out += QStringLiteral("\n## Skills available\n");
        int n = 0;
        for (const SkillRow &s : skills) {
            if (n++ >= 8)
                break;
            out += QStringLiteral("- /%1 — %2\n").arg(s.fm.name, s.fm.description);
        }
    }

    // Google Calendar connector hook: when the "google-calendar" connector
    // exists AND is enabled, fold in a calendar section. Live Google calls are
    // out of scope for the framework, so we emit a best-effort placeholder line
    // here (a future live-fetch slots in at this same spot). When the connector
    // is absent or DISABLED, NOTHING is appended (so the mock/disabled row does
    // not pollute the digest).
    if (m_mcp) {
        for (const McpServerRow &row : m_mcp->list()) {
            if (row.name != QStringLiteral("google-calendar") || !row.enabled)
                continue;
            out += QStringLiteral("\n## Calendar\n");
            out += QStringLiteral("- (calendar connector enabled — events fold in "
                                  "when authorized)\n");
            break;
        }
    }

    out += QStringLiteral("\n(Live project list via project-tracker MCP "
                          "project_list is folded in by the client.)\n");
    return out;
}

// --- Voice (Mistral Voxtral, laptop-proxied) --------------------------------

QString ControlServer::mistralKey() const
{
    return m_settings.apiKey(QStringLiteral("mistral"));
}

QJsonObject ControlServer::speechConfig() const
{
    return QJsonDocument::fromJson(
        QByteArray::fromBase64(m_settings.apiKey(QStringLiteral("mistral_speech")).toLatin1())).object();
}

bool ControlServer::isConfiguredVoice(const QString &id)
{
    if (id.isEmpty())
        return true;
    const auto catalog = handleVoiceListVoices(Request{}).result;
    for (const QJsonValue &entry : catalog.value(QStringLiteral("voices")).toArray())
        if (entry.toObject().value(QStringLiteral("id")).toString() == id)
            return true;
    return false;
}

Response ControlServer::handleVoiceConfig(const Request &req)
{
    const QString action = req.params.value(QStringLiteral("action")).toString(QStringLiteral("get"));
    const auto state = [this] {
        const QJsonObject saved = speechConfig();
        return QJsonObject{
            {QStringLiteral("mistral_configured"), !saved.isEmpty()},
            {QStringLiteral("models"), saved.value(QStringLiteral("models")).toObject()},
            {QStringLiteral("stt_model"), saved.value(QStringLiteral("stt_model")).toString()},
            {QStringLiteral("tts_model"), saved.value(QStringLiteral("tts_model")).toString()},
            {QStringLiteral("stt_provider"), m_settings.sttProvider()},
            {QStringLiteral("tts_provider"), m_settings.ttsProvider()},
            {QStringLiteral("local_available"),
             VoiceProvider::sttLocalUsable(QStringLiteral("whisper"))
                 && VoiceProvider::ttsLocalUsable(QStringLiteral("piper"))}};
    };
    const auto fail = [&](const QString &code, const QString &message) {
        return Response::failure(req.id, code, message);
    };
    if (action == QStringLiteral("get"))
        return Response::success(req.id, state());
    if (m_configuringSpeech)
        return fail(QStringLiteral("busy"), QStringLiteral("Speech configuration is already being verified."));
    QScopedValueRollback configuring(m_configuringSpeech, true);

    if (action == QStringLiteral("local")) {
        if (!state().value(QStringLiteral("local_available")).toBool())
            return fail(QStringLiteral("voice_unavailable"), QStringLiteral("Install Whisper and Piper on the server to use local speech."));
        const QString previousStt = m_settings.sttProvider();
        const QString previousTts = m_settings.ttsProvider();
        m_settings.setSttProvider(QStringLiteral("whisper"));
        m_settings.setTtsProvider(QStringLiteral("piper"));
        if (!m_settings.saveConfig()) {
            m_settings.setSttProvider(previousStt);
            m_settings.setTtsProvider(previousTts);
            return fail(QStringLiteral("unavailable"), QStringLiteral("Could not save speech settings."));
        }
        return Response::success(req.id, state());
    }
    if (action != QStringLiteral("mistral"))
        return fail(QStringLiteral("bad_request"), QStringLiteral("Unknown speech configuration action."));

    const QString key = req.params.value(QStringLiteral("api_key")).toString().trimmed();
    static const QRegularExpression bearer(QStringLiteral("^[A-Za-z0-9._~+/=-]{8,512}$"));
    if (!bearer.match(key).hasMatch())
        return fail(QStringLiteral("bad_request"), QStringLiteral("Enter a Mistral API key."));

    VoiceService voice(key);
    const QJsonObject catalog = voice.models();
    if (!catalog.value(QStringLiteral("data")).isArray())
        return fail(QStringLiteral("mistral_unavailable"),
                    QStringLiteral("Mistral could not verify this key. Check the key and the server’s internet connection."));
    const QJsonObject models = VoiceService::speechModels(catalog.value(QStringLiteral("data")).toArray());
    const auto select = [&](const QString &kind, const QString &preferred) {
        const QJsonArray available = models.value(kind).toArray();
        if (available.contains(preferred))
            return preferred;
        return available.isEmpty() ? QString() : available.first().toString();
    };
    const QString stt = select(QStringLiteral("stt"), QStringLiteral("voxtral-mini-transcribe-3-0"));
    const QString tts = select(QStringLiteral("tts"), QStringLiteral("voxtral-mini-tts-3-0"));
    if (stt.isEmpty() || tts.isEmpty())
        return fail(QStringLiteral("voice_unavailable"),
                    QStringLiteral("This Mistral key must have access to both speech recognition and speech synthesis."));

    QJsonArray voices;
    for (const QJsonValue &entry : voice.presetVoices().value(QStringLiteral("data")).toArray()) {
        const QJsonObject row = entry.toObject();
        const QString id = row.value(QStringLiteral("slug")).toString(row.value(QStringLiteral("id")).toString());
        const QString name = row.value(QStringLiteral("name")).toString();
        if (!id.isEmpty() && !name.isEmpty() && id.size() <= 128)
            voices.append(QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("label"), name},
                                      {QStringLiteral("custom"), false}});
    }
    if (voices.isEmpty())
        return fail(QStringLiteral("voice_unavailable"), QStringLiteral("Mistral did not return any preset voices for this key."));

    QString defaultVoice = voices.first().toObject().value(QStringLiteral("id")).toString();
    for (const QJsonValue &entry : voices) {
        const QString id = entry.toObject().value(QStringLiteral("id")).toString();
        if (id == VoiceService::defaultVoice()) {
            defaultVoice = id;
            break;
        }
    }
    const auto sample = voice.tts(QStringLiteral("Cindro speech test."), defaultVoice,
                                  QStringLiteral("wav"), tts, 12000);
    if (!sample.ok)
        return fail(QStringLiteral("voice_unavailable"), QStringLiteral("The selected Mistral model did not generate test audio."));
    const auto transcript = voice.stt(sample.audio, sample.mime, QString(), stt, 12000);
    if (!transcript.ok || transcript.text.trimmed().isEmpty())
        return fail(QStringLiteral("voice_unavailable"), QStringLiteral("The selected Mistral model did not transcribe the test audio."));

    const QString slot = QStringLiteral("mistral_speech");
    const QString previous = m_settings.apiKey(slot);
    const QJsonObject verified{{QStringLiteral("key"), key}, {QStringLiteral("models"), models},
                               {QStringLiteral("stt_model"), stt}, {QStringLiteral("tts_model"), tts},
                               {QStringLiteral("voices"), voices}, {QStringLiteral("default_voice"), defaultVoice}};
    m_settings.setApiKey(slot,
                         QString::fromLatin1(QJsonDocument(verified).toJson(QJsonDocument::Compact).toBase64()));
    if (!m_settings.saveSecrets()) {
        m_settings.setApiKey(slot, previous);
        return fail(QStringLiteral("unavailable"), QStringLiteral("Could not save the Mistral key in the server vault."));
    }
    const QString previousStt = m_settings.sttProvider();
    const QString previousTts = m_settings.ttsProvider();
    m_settings.setSttProvider(QStringLiteral("voxtral"));
    m_settings.setTtsProvider(QStringLiteral("voxtral"));
    if (!m_settings.saveConfig()) {
        m_settings.setSttProvider(previousStt);
        m_settings.setTtsProvider(previousTts);
        m_settings.setApiKey(slot, previous);
        m_settings.saveSecrets();
        return fail(QStringLiteral("unavailable"), QStringLiteral("Could not save speech settings."));
    }
    return Response::success(req.id, state());
}

Response ControlServer::handleVoiceStt(const Request &req)
{
    const QJsonObject speech = speechConfig();
    // The effective provider: explicit param, else the persisted setting.
    QString provider = req.params.value(QStringLiteral("provider")).toString();
    if (provider.isEmpty())
        provider = m_settings.sttProvider();
    const bool local = provider == QStringLiteral("whisper");
    const QString key = local ? QString() : speech.value(QStringLiteral("key")).toString(mistralKey());
    // Only hard-fail on a missing Mistral key when the effective provider would
    // need it (i.e. it isn't a usable local provider — local whisper needs no key).
    if (local && !VoiceProvider::sttLocalUsable(provider))
        return Response::failure(req.id, QStringLiteral("voice_unavailable"), QStringLiteral("Local Whisper is unavailable."));
    if (!local && key.isEmpty())
        return Response::failure(req.id, QStringLiteral("no_voice_key"),
                                 QStringLiteral("Mistral API key not configured"));

    const QByteArray audio = QByteArray::fromBase64(
        req.params.value(QStringLiteral("audio_b64")).toString().toLatin1());
    if (audio.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("audio_b64 is required"));
    const QString mime = req.params.value(QStringLiteral("mime")).toString();
    const QString lang = req.params.value(QStringLiteral("lang")).toString();
    const QString model = req.params.value(QStringLiteral("model")).toString(
        local ? QString() : speech.value(QStringLiteral("stt_model")).toString());

    const VoiceService::Result r =
        VoiceProvider::sttWithProvider(provider, key, audio, mime, lang, model, 30000);
    if (!r.ok)
        return Response::failure(req.id, QStringLiteral("voice_stt_failed"),
                                 r.error.isEmpty() ? QStringLiteral("The speech provider could not transcribe the audio.") : r.error);

    QJsonObject result;
    result.insert(QStringLiteral("text"), r.text);
    if (!r.language.isEmpty())
        result.insert(QStringLiteral("language"), r.language);
    if (!r.wordsJson.isEmpty()) {
        const QJsonDocument wd = QJsonDocument::fromJson(r.wordsJson);
        if (wd.isArray())
            result.insert(QStringLiteral("words"), wd.array());
    }
    return Response::success(req.id, result);
}

Response ControlServer::handleVoiceTts(const Request &req)
{
    const QJsonObject speech = speechConfig();
    // The effective provider: explicit param, else the persisted setting.
    QString provider = req.params.value(QStringLiteral("provider")).toString();
    if (provider.isEmpty())
        provider = m_settings.ttsProvider();
    const bool local = provider == QStringLiteral("piper");
    const QString key = local ? QString() : speech.value(QStringLiteral("key")).toString(mistralKey());
    // Only hard-fail on a missing Mistral key when the effective provider would
    // need it (i.e. it isn't a usable local provider — local piper needs no key).
    if (local && !VoiceProvider::ttsLocalUsable(provider))
        return Response::failure(req.id, QStringLiteral("voice_unavailable"), QStringLiteral("Local Piper is unavailable."));
    if (!local && key.isEmpty())
        return Response::failure(req.id, QStringLiteral("no_voice_key"),
                                 QStringLiteral("Mistral API key not configured"));

    const QString text = req.params.value(QStringLiteral("text")).toString();
    if (text.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("text is required"));
    // Effective voice: explicit param, else the persisted tts_voice setting, else
    // the product default (the cloned "jarvice" voice).
    QString vc = req.params.value(QStringLiteral("voice")).toString();
    if (vc.isEmpty()) {
        const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
        if (const auto bot = botRowOf(sessionId))
            vc = bot->voiceId;
    }
    if (vc.isEmpty())
        vc = req.params.value(QStringLiteral("fallback_voice")).toString();
    const bool chosenVoice = !vc.isEmpty();
    if (vc.isEmpty())
        vc = m_settings.ttsVoice();
    if (vc.isEmpty() && !local)
        vc = speech.value(QStringLiteral("default_voice")).toString(kCloneVoiceDefault);
    const QString format = req.params.value(QStringLiteral("format")).toString();
    const QString model = req.params.value(QStringLiteral("model")).toString(
        local ? QString() : speech.value(QStringLiteral("tts_model")).toString());

    // A cloned voice synths from a reference clip (ref_audio) and clears the named
    // voice. The inherited default can use a stock voice if its clip is absent.
    // An explicit voice or preview should report the missing clip.
    QString refB64 = vc.isEmpty() ? QString() : cloneRefAudioB64(vc);
    if (local && !refB64.isEmpty())
        return Response::failure(req.id, QStringLiteral("voice_unavailable"), QStringLiteral("Choose a Piper voice for local speech."));
    if (refB64.isEmpty() && (vc == kCloneVoiceDefault || vc.startsWith(QStringLiteral("clone:")))) {
        if (chosenVoice)
            return Response::failure(req.id, QStringLiteral("voice_unavailable"),
                                     QStringLiteral("The selected voice’s reference audio is unavailable."));
        qWarning("voice.tts: clone voice '%s' has no reference clip "
                 "(~/.config/jarvis/voices/) — using stock voice", qPrintable(vc));
        vc = speech.value(QStringLiteral("default_voice")).toString(VoiceService::defaultVoice());
    }
    const QString effVoice = refB64.isEmpty() ? vc : QString();

    const VoiceService::Result r =
        VoiceProvider::ttsWithProvider(provider, key, text, effVoice, format, model, 30000, refB64);
    if (!r.ok)
        return Response::failure(req.id, QStringLiteral("voice_tts_failed"),
                                 r.error.isEmpty() ? QStringLiteral("The speech provider could not synthesize the audio.") : r.error);

    QJsonObject result;
    result.insert(QStringLiteral("audio_b64"), QString::fromLatin1(r.audio.toBase64()));
    result.insert(QStringLiteral("mime"), r.mime);
    return Response::success(req.id, result);
}

Response ControlServer::handleVoiceListVoices(const Request &req)
{
    // A small CURATED list of Mistral Voxtral voice slugs for the TTS picker.
    // en_paul_neutral is the VoiceService default and the one we are confident
    // about; the others are the standard Voxtral preset speakers. If any prove
    // invalid server-side, voice.tts simply falls back to the default voice, so
    // listing them here is safe.
    struct V { const char *id; const char *label; };
    static const V voices[] = {
        // The user's NAMED cloned voices (incl. the seeded "Jarvis"/jarvice) are
        // merged in from the VoiceLibrary below, so they are NOT hardcoded here.
        { "en_paul_neutral",   "Paul — neutral (EN)" },
        { "en_emma_neutral",   "Emma — neutral (EN)" },
        { "en_oliver_warm",    "Oliver — warm (EN)" },
        { "en_sophia_bright",  "Sophia — bright (EN)" },
        { "fr_louis_neutral",  "Louis — neutral (FR)" },
        { "es_diego_neutral",  "Diego — neutral (ES)" },
    };

    QJsonArray stockVoices;
    for (const V &v : voices) {
        QJsonObject o;
        o.insert(QStringLiteral("id"), QString::fromLatin1(v.id));
        o.insert(QStringLiteral("label"), QString::fromLatin1(v.label));
        o.insert(QStringLiteral("custom"), false);
        stockVoices.append(o);
    }

    // The user's NAMED cloned voices (record/upload, name) come from the library,
    // shown FIRST in every picker; the curated stock presets follow.
    m_voiceLib.load(); // pick up any out-of-band changes (e.g. jarvice_voice.py)
    QJsonArray voxtralVoices;
    for (const QJsonValue &c : m_voiceLib.toListJson())
        voxtralVoices.append(c);
    const QJsonObject speech = speechConfig();
    const QJsonArray presets = speech.value(QStringLiteral("voices")).toArray();
    for (const QJsonValue &v : (presets.isEmpty() ? stockVoices : presets))
        voxtralVoices.append(v);

    // Provider-aware: the active TTS provider decides which voice list is
    // primary. Explicit param wins, else the persisted setting.
    QString provider = req.params.value(QStringLiteral("tts_provider")).toString();
    if (provider.isEmpty())
        provider = m_settings.ttsProvider();
    const QJsonArray piperVoices = VoiceProvider::piperVoices();

    QJsonObject result;
    result.insert(QStringLiteral("voices"),
                  provider == QStringLiteral("piper") ? piperVoices : voxtralVoices);
    // The current default: the user's tts_voice setting if set, else the
    // VoiceService default slug.
    const QString cur = m_settings.ttsVoice();
    result.insert(QStringLiteral("default"),
                  cur.isEmpty() ? speech.value(QStringLiteral("default_voice")).toString(kCloneVoiceDefault) : cur);
    // Provider lists so a single call gives the picker both, plus a per-provider
    // voice map so the desktop can switch provider client-side without a round-trip.
    result.insert(QStringLiteral("stt_providers"), VoiceProvider::sttProviders());
    result.insert(QStringLiteral("tts_providers"), VoiceProvider::ttsProviders());
    QJsonObject byProvider;
    byProvider.insert(QStringLiteral("voxtral"), voxtralVoices);
    byProvider.insert(QStringLiteral("piper"), piperVoices);
    result.insert(QStringLiteral("voices_by_provider"), byProvider);
    return Response::success(req.id, result);
}

// --- named cloned-voice library (record/upload, name, set-default) ----------

// The effective default voice slug: the tts_voice setting, else the seeded
// "jarvice" clone (matching handleVoiceTts's resolution).
static QString effectiveDefaultVoice(const SettingsStore &s)
{
    const QString v = s.ttsVoice();
    return v.isEmpty() ? kCloneVoiceDefault : v;
}

Response ControlServer::handleVoiceCreateClone(const Request &req)
{
    const QString name = req.params.value(QStringLiteral("name")).toString().trimmed();
    if (name.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("name is required"));
    const QByteArray audio = QByteArray::fromBase64(
        req.params.value(QStringLiteral("audio_b64")).toString().toLatin1());
    if (audio.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("audio_b64 is required"));
    const QString format = req.params.value(QStringLiteral("format")).toString();
    // clean defaults TRUE (best clone quality); pass clean=false for the raw toggle.
    const bool clean = req.params.contains(QStringLiteral("clean"))
                           ? req.params.value(QStringLiteral("clean")).toBool()
                           : true;
    QString source = req.params.value(QStringLiteral("source")).toString();
    if (source != QStringLiteral("record") && source != QStringLiteral("upload"))
        source = QStringLiteral("upload");

    m_voiceLib.load();
    const auto entry = m_voiceLib.createClone(name, audio, format, clean, source);
    if (!entry)
        return Response::failure(req.id, QStringLiteral("voice_create_failed"),
                                 m_voiceLib.lastError());

    QJsonObject result;
    result.insert(QStringLiteral("voice"),
                  entry->toJson(entry->voiceSlug() == m_voiceLib.defaultSlug()));
    result.insert(QStringLiteral("voices"), m_voiceLib.toListJson());
    result.insert(QStringLiteral("default"), effectiveDefaultVoice(m_settings));
    return Response::success(req.id, result);
}

Response ControlServer::handleVoiceDeleteClone(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    if (id.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("id is required"));
    m_voiceLib.load();
    const auto victim = m_voiceLib.find(id);
    const bool wasDefault = victim && victim->voiceSlug() == effectiveDefaultVoice(m_settings);
    if (!m_voiceLib.removeClone(id))
        return Response::failure(req.id, QStringLiteral("voice_delete_failed"),
                                 m_voiceLib.lastError());
    // If we just deleted the active default, adopt the library's repaired default
    // and propagate it everywhere (config.toml + phone calls).
    if (wasDefault) {
        m_settings.setTtsVoice(m_voiceLib.defaultSlug());
        m_settings.saveConfig();
        propagateDefaultVoiceToPhone();
    }
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("voices"), m_voiceLib.toListJson());
    result.insert(QStringLiteral("default"), effectiveDefaultVoice(m_settings));
    return Response::success(req.id, result);
}

Response ControlServer::handleVoiceSetDefault(const Request &req)
{
    QString voice = req.params.value(QStringLiteral("voice")).toString();
    if (voice.isEmpty())
        voice = req.params.value(QStringLiteral("id")).toString();
    if (voice.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("voice (or id) is required"));
    m_voiceLib.load();
    // An id that names a library voice resolves to its voice slug; otherwise it's
    // a stock voice slug (en_paul_neutral, ...) used directly.
    if (const auto e = m_voiceLib.find(voice))
        voice = e->voiceSlug();
    // tts_voice is the REAL default lever; mirror it into the library cache.
    m_settings.setTtsVoice(voice);
    if (!m_settings.saveConfig())
        return Response::failure(req.id, QStringLiteral("save_failed"),
                                 m_settings.lastError());
    m_voiceLib.setDefaultSlug(voice);
    propagateDefaultVoiceToPhone();

    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("default"), voice);
    result.insert(QStringLiteral("voices"), m_voiceLib.toListJson());
    return Response::success(req.id, result);
}

Response ControlServer::handleVoiceRenameClone(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    const QString name = req.params.value(QStringLiteral("name")).toString().trimmed();
    if (id.isEmpty() || name.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("id and name are required"));
    m_voiceLib.load();
    const auto before = m_voiceLib.find(id);
    const bool wasDefault = before && before->voiceSlug() == effectiveDefaultVoice(m_settings);
    if (!m_voiceLib.rename(id, name))
        return Response::failure(req.id, QStringLiteral("voice_rename_failed"),
                                 m_voiceLib.lastError());
    // A rename changes the slug -> the voice slug -> keep the default valid.
    if (wasDefault) {
        m_settings.setTtsVoice(m_voiceLib.defaultSlug());
        m_settings.saveConfig();
        propagateDefaultVoiceToPhone();
    }
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("voices"), m_voiceLib.toListJson());
    return Response::success(req.id, result);
}

Response ControlServer::handleVoicePreviewClone(const Request &req)
{
    QString voice = req.params.value(QStringLiteral("voice")).toString();
    if (voice.isEmpty())
        voice = req.params.value(QStringLiteral("id")).toString();
    m_voiceLib.load();
    if (const auto e = m_voiceLib.find(voice))
        voice = e->voiceSlug();
    QString text = req.params.value(QStringLiteral("text")).toString();
    if (text.trimmed().isEmpty())
        text = QStringLiteral("Hello — this is how I'll sound.");
    // Reuse the full voice.tts path (clone resolution + stock fallback).
    Request tts = req;
    tts.method = QStringLiteral("voice.tts");
    QJsonObject p = req.params;
    p.insert(QStringLiteral("voice"), voice);
    p.insert(QStringLiteral("text"), text);
    tts.params = p;
    return handleVoiceTts(tts);
}

void ControlServer::propagateDefaultVoiceToPhone()
{
    const QString envPath = Config::configDir() + QStringLiteral("/phone.env");
    if (!QFile::exists(envPath))
        return; // phone subsystem not set up -> desktop-only, nothing to do.

    // The default voice's reference clip ("" when the default is a stock voice).
    const QString clip = m_voiceLib.clipPath(effectiveDefaultVoice(m_settings));

    // Rewrite phone.env preserving every other line: set or remove the
    // MISTRAL_TTS_REF_AUDIO_FILE key. A clone clip REPLACES the named voice on
    // calls; clearing it lets calls use the phone server's stock voice id.
    QStringList out;
    bool wrote = false;
    {
        QFile f(envPath);
        if (f.open(QIODevice::ReadOnly | QIODevice::Text)) {
            const QList<QByteArray> lines = f.readAll().split('\n');
            f.close();
            for (const QByteArray &raw : lines) {
                const QString line = QString::fromUtf8(raw);
                if (line.trimmed().startsWith(QStringLiteral("MISTRAL_TTS_REF_AUDIO_FILE="))) {
                    if (!clip.isEmpty() && !wrote) {
                        out << QStringLiteral("MISTRAL_TTS_REF_AUDIO_FILE=") + clip;
                        wrote = true;
                    }
                    continue; // else drop it (clearing for a stock voice)
                }
                out << line;
            }
        }
    }
    if (!clip.isEmpty() && !wrote)
        out << QStringLiteral("MISTRAL_TTS_REF_AUDIO_FILE=") + clip;
    QString body = out.join(QLatin1Char('\n'));
    while (body.endsWith(QStringLiteral("\n\n")))
        body.chop(1);
    if (!body.endsWith(QLatin1Char('\n')))
        body += QLatin1Char('\n');

    {
        QSaveFile sf(envPath);
        if (!sf.open(QIODevice::WriteOnly | QIODevice::Truncate | QIODevice::Text)) {
            qWarning("jarvisd: cannot open phone.env to set default voice");
            return;
        }
        sf.write(body.toUtf8());
        if (!sf.commit()) {
            qWarning("jarvisd: failed writing phone.env for default voice: %s",
                     qPrintable(sf.errorString()));
            return;
        }
        QFile::setPermissions(envPath, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    }

    // Restart the phone subsystem so it re-reads the ref clip — FIRE-AND-FORGET
    // (QProcess::startDetached via restartPhoneService), never blocking on the
    // daemon's single event loop. The old waitForStarted(3000)+waitForFinished(15000)
    // froze the whole loop (every client + live chat) for up to ~18s from inside
    // this RPC handler. A default change is a rare, user-driven Settings action;
    // the ~1-2s restart blip won't drop a call the user isn't on. Best-effort —
    // on failure the change just applies on the phone server's next start.
    if (restartPhoneService())
        qInfo("jarvisd: default voice -> phone calls (%s); jarvis-phone.service restart launched",
              clip.isEmpty() ? "stock" : qPrintable(clip));
    else
        qWarning("jarvisd: could not launch jarvis-phone.service restart (default voice "
                 "applies on its next start)");
}

// --- device->phone file push (Contract C) -----------------------------------

namespace {

QString fileInboxDir(const QString &sessionId)
{
    QString dir = dataDir() + QStringLiteral("/files");
    const QString seg = safeSessionSegment(sessionId);   // reject path traversal
    if (!seg.isEmpty())
        dir += QLatin1Char('/') + seg;
    QDir().mkpath(dir);
    return dir;
}

QString genFileId()
{
    auto *rng = QRandomGenerator::system();
    QByteArray bytes(8, Qt::Uninitialized);
    for (int i = 0; i < bytes.size(); ++i)
        bytes[i] = char(rng->bounded(256));
    return QStringLiteral("file_") + QString::fromLatin1(bytes.toHex());
}

constexpr qsizetype kMaxScreenshotBytes = 6 * 1024 * 1024;

QString chatMediaDir(const QString &sessionId)
{
    return dataDir() + QStringLiteral("/chat-media/") + sessionId;
}

QString guessMime(const QString &name)
{
    const QString n = name.toLower();
    if (n.endsWith(QStringLiteral(".png"))) return QStringLiteral("image/png");
    if (n.endsWith(QStringLiteral(".jpg")) || n.endsWith(QStringLiteral(".jpeg")))
        return QStringLiteral("image/jpeg");
    if (n.endsWith(QStringLiteral(".pdf"))) return QStringLiteral("application/pdf");
    if (n.endsWith(QStringLiteral(".txt")) || n.endsWith(QStringLiteral(".md")))
        return QStringLiteral("text/plain");
    if (n.endsWith(QStringLiteral(".json"))) return QStringLiteral("application/json");
    if (n.endsWith(QStringLiteral(".zip"))) return QStringLiteral("application/zip");
    return QStringLiteral("application/octet-stream");
}

} // namespace

Response ControlServer::handleFilePush(const Request &req)
{
    const QJsonObject p = req.params;
    const QString sessionId = p.value(QStringLiteral("session_id")).toString();
    QString name = p.value(QStringLiteral("name")).toString();

    // Source: inline b64, OR an on-disk path the daemon reads.
    QByteArray bytes;
    if (p.contains(QStringLiteral("b64"))) {
        bytes = QByteArray::fromBase64(p.value(QStringLiteral("b64")).toString().toLatin1());
    } else if (p.contains(QStringLiteral("path"))) {
        const QString srcPath = p.value(QStringLiteral("path")).toString();
        QFile sf(srcPath);
        if (!sf.open(QIODevice::ReadOnly))
            return Response::failure(req.id, QStringLiteral("bad_path"),
                                     QStringLiteral("cannot read file: ") + srcPath);
        bytes = sf.readAll();
        sf.close();
        if (name.isEmpty())
            name = QFileInfo(srcPath).fileName();
    } else {
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("b64 or path is required"));
    }
    if (bytes.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("empty file content"));
    if (name.isEmpty())
        name = QStringLiteral("file.bin");
    // Strip any directory components from the supplied name (path-safety).
    name = QFileInfo(name).fileName();

    const QString fileId = genFileId();
    const QString dir = fileInboxDir(sessionId);
    const QString outPath = dir + QLatin1Char('/') + fileId + QLatin1Char('_') + name;
    QFile of(outPath);
    if (!of.open(QIODevice::WriteOnly | QIODevice::Truncate))
        return Response::failure(req.id, QStringLiteral("write_error"),
                                 QStringLiteral("cannot store file: ") + of.errorString());
    of.write(bytes);
    of.close();

    const QString mime = p.value(QStringLiteral("mime")).toString(guessMime(name));

    QJsonObject descriptor;
    descriptor.insert(QStringLiteral("file_id"), fileId);
    descriptor.insert(QStringLiteral("name"), name);
    descriptor.insert(QStringLiteral("size"), bytes.size());
    descriptor.insert(QStringLiteral("mime"), mime);
    descriptor.insert(QStringLiteral("path"), outPath);
    if (!sessionId.isEmpty())
        descriptor.insert(QStringLiteral("session_id"), sessionId);

    // Announce to the device channel: phones get a 'file.offer' event and can
    // pull the bytes back with file.get{file_id, session_id?}.
    emit filePushed(descriptor);

    // Don't leak the local path back over the wire.
    QJsonObject result = descriptor;
    result.remove(QStringLiteral("path"));
    return Response::success(req.id, result);
}

Response ControlServer::handleFileGet(const Request &req)
{
    const QString fileId = req.params.value(QStringLiteral("file_id")).toString();
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    if (fileId.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("file_id is required"));

    const QString dir = fileInboxDir(sessionId);
    // Stored as "<file_id>_<name>"; find the single match for this id.
    QDir d(dir);
    const QStringList matches =
        d.entryList(QStringList{fileId + QStringLiteral("_*")}, QDir::Files);
    if (matches.isEmpty())
        return Response::failure(req.id, QStringLiteral("no_file"),
                                 QStringLiteral("unknown file: ") + fileId);
    const QString path = dir + QLatin1Char('/') + matches.first();
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly))
        return Response::failure(req.id, QStringLiteral("read_error"),
                                 QStringLiteral("cannot read file"));
    const QByteArray bytes = f.readAll();
    f.close();

    const QString name = matches.first().mid(fileId.size() + 1);
    QJsonObject result;
    result.insert(QStringLiteral("file_id"), fileId);
    result.insert(QStringLiteral("name"), name);
    result.insert(QStringLiteral("mime"), guessMime(name));
    result.insert(QStringLiteral("b64"), QString::fromLatin1(bytes.toBase64()));
    return Response::success(req.id, result);
}

Response ControlServer::handleAttachmentGet(const Request &req)
{
    const QString sessionId = req.params.value(QStringLiteral("session_id")).toString();
    const QString fileId = req.params.value(QStringLiteral("file_id")).toString();
    static const QRegularExpression idPattern(QStringLiteral("\\Ashot_[0-9a-f]{32}\\z"));
    if (sessionId.isEmpty() || safeSessionSegment(sessionId) != sessionId || !m_store.get(sessionId) ||
        !idPattern.match(fileId).hasMatch() || !m_store.hasAttachment(sessionId, fileId))
        return Response::failure(req.id, QStringLiteral("no_attachment"), QStringLiteral("Attachment unavailable in this conversation."));
    const QString path = chatMediaDir(sessionId) + QLatin1Char('/') + fileId + QStringLiteral(".png");
    const QFileInfo info(path);
    QFile file(path);
    if (!info.isFile() || info.isSymLink() || !file.open(QIODevice::ReadOnly) || file.size() > kMaxScreenshotBytes)
        return Response::failure(req.id, QStringLiteral("no_attachment"), QStringLiteral("Attachment unavailable in this conversation."));
    const QByteArray png = file.read(kMaxScreenshotBytes + 1);
    if (png.size() > kMaxScreenshotBytes || !WidgetSpec::isBoundedPng(png, 4096, 8 * 1024 * 1024))
        return Response::failure(req.id, QStringLiteral("read_error"), QStringLiteral("Cannot read this screenshot."));
    return Response::success(req.id, {{QStringLiteral("file_id"), fileId},
        {QStringLiteral("name"), QStringLiteral("Desktop screenshot.png")},
        {QStringLiteral("mime"), QStringLiteral("image/png")},
        {QStringLiteral("b64"), QString::fromLatin1(png.toBase64())}});
}

// --- full Contract-C config-surface dispatch --------------------------------

bool ControlServer::isConfigMethod(const QString &method)
{
    static const QSet<QString> methods = {
        QStringLiteral("settings.get"),      QStringLiteral("settings.set"),
        QStringLiteral("status.get"),        QStringLiteral("ui.manifest.get"),
        QStringLiteral("model.list"),        QStringLiteral("mcp.list"),
        QStringLiteral("mcp.add"),           QStringLiteral("mcp.remove"),
        QStringLiteral("mcp.set_enabled"),   QStringLiteral("mcp.test"),
        QStringLiteral("plugins.catalog"),   QStringLiteral("plugins.install"),
        QStringLiteral("plugins.set_enabled"), QStringLiteral("plugins.remove"),
        QStringLiteral("voice.stt"),         QStringLiteral("voice.tts"),
        QStringLiteral("voice.list_voices"),
        // Named cloned-voice library (record/upload, name, set-default) — mirrored
        // to the phone so the Jarvis app's Settings can manage the default voice.
        QStringLiteral("voice.create_clone"), QStringLiteral("voice.delete_clone"),
        QStringLiteral("voice.set_default"),  QStringLiteral("voice.rename_clone"),
        QStringLiteral("voice.preview_clone"),
        // Trust policies (jarvis#71) — mirrored to the phone (Settings → Permissions).
        QStringLiteral("policy.list"),       QStringLiteral("policy.add"),
        QStringLiteral("policy.update"),     QStringLiteral("policy.remove"),
        QStringLiteral("policy.set_default"), QStringLiteral("policy.test"),
        QStringLiteral("take_over.request"), QStringLiteral("file.push"),
        QStringLiteral("file.get"),          QStringLiteral("attachment.get"),
        QStringLiteral("devices.pair_start"), QStringLiteral("devices.list"),
        QStringLiteral("devices.revoke"),
        QStringLiteral("agent_desktop.info"),
        QStringLiteral("desktop.budget.get"), QStringLiteral("desktop.budget.set"), QStringLiteral("desktop.list"),
        // 2FA unlock gate (read/action tier; harmless over the device channel).
        QStringLiteral("auth.request"),      QStringLiteral("auth.status"),
        QStringLiteral("auth.deny"),
        // Native phone subsystem proxy + lifecycle hooks (the phone app drives
        // calls/inbox via phone.mcp; the daemon holds the phone bearer).
        QStringLiteral("phone.mcp"),         QStringLiteral("phone.http"),
        // Phone Permissions (Phone → Permissions on every surface, incl. the
        // phone). NOT phone.config / phone.twilio_verify_* — those touch Twilio
        // secrets and stay control/loopback-only, like phone.config.
        QStringLiteral("phone.policy.list"), QStringLiteral("phone.policy.set"),
        QStringLiteral("phone.policy.reset"), QStringLiteral("phone.policy.test"),
        QStringLiteral("hooks.list"),        QStringLiteral("hooks.add"),
        QStringLiteral("hooks.remove"),      QStringLiteral("hooks.test"),
    };
    return methods.contains(method);
}

Response ControlServer::dispatchConfigMethod(const Request &req, bool remote)
{
    const QString &m = req.method;
    if (m == QStringLiteral("settings.get"))    return handleSettingsGet(req);
    if (m == QStringLiteral("settings.set"))    return handleSettingsSet(req);
    if (m == QStringLiteral("status.get"))      return handleStatusGet(req);
    if (m == QStringLiteral("ui.manifest.get")) return handleUiManifestGet(req);
    if (m == QStringLiteral("phone.mcp"))       return handlePhoneMcp(req);
    if (m == QStringLiteral("phone.http"))      return handlePhoneHttp(req);
    if (m == QStringLiteral("phone.policy.list"))  return handlePhonePolicyList(req);
    if (m == QStringLiteral("phone.policy.set"))   return handlePhonePolicySet(req);
    if (m == QStringLiteral("phone.policy.reset")) return handlePhonePolicyReset(req);
    if (m == QStringLiteral("phone.policy.test"))  return handlePhonePolicyTest(req);
    if (m == QStringLiteral("hooks.list"))      return handleHooksList(req);
    if (m == QStringLiteral("hooks.add"))       return handleHooksAdd(req);
    if (m == QStringLiteral("hooks.remove"))    return handleHooksRemove(req);
    if (m == QStringLiteral("hooks.test"))      return handleHooksTest(req);
    if (m == QStringLiteral("policy.list"))     return handlePolicyList(req);
    if (m == QStringLiteral("policy.add"))      return handlePolicyAdd(req);
    if (m == QStringLiteral("policy.update"))   return handlePolicyUpdate(req);
    if (m == QStringLiteral("policy.remove"))   return handlePolicyRemove(req);
    if (m == QStringLiteral("policy.set_default")) return handlePolicySetDefault(req);
    if (m == QStringLiteral("policy.test"))     return handlePolicyTest(req);
    if (m == QStringLiteral("model.list"))      return handleModelList(req);
    if (m == QStringLiteral("mcp.list"))        return handleMcpList(req);
    if (m == QStringLiteral("mcp.add"))         return handleMcpAdd(req);
    if (m == QStringLiteral("mcp.remove"))      return handleMcpRemove(req);
    if (m == QStringLiteral("mcp.set_enabled")) return handleMcpSetEnabled(req);
    if (m == QStringLiteral("mcp.test"))        return handleMcpTest(req);
    if (m == QStringLiteral("plugins.catalog")) return handlePluginsCatalog(req);
    if (m == QStringLiteral("plugins.install")) return handlePluginsInstall(req);
    if (m == QStringLiteral("plugins.set_enabled")) return handlePluginsSetEnabled(req);
    if (m == QStringLiteral("plugins.remove"))  return handlePluginsRemove(req);
    if (m == QStringLiteral("voice.stt"))       return handleVoiceStt(req);
    if (m == QStringLiteral("voice.tts"))       return handleVoiceTts(req);
    if (m == QStringLiteral("voice.list_voices")) return handleVoiceListVoices(req);
    if (m == QStringLiteral("voice.create_clone")) return handleVoiceCreateClone(req);
    if (m == QStringLiteral("voice.delete_clone")) return handleVoiceDeleteClone(req);
    if (m == QStringLiteral("voice.set_default")) return handleVoiceSetDefault(req);
    if (m == QStringLiteral("voice.rename_clone")) return handleVoiceRenameClone(req);
    if (m == QStringLiteral("voice.preview_clone")) return handleVoicePreviewClone(req);
    if (m == QStringLiteral("take_over.request")) return handleTakeOverRequest(req);
    if (m == QStringLiteral("file.push")) {
        // Over the phone/device channel, refuse a {path} source: it would read an
        // arbitrary local file off the daemon host and hand it back via file.get.
        // Phones send bytes inline (b64); only loopback callers (jarvis_send_file)
        // may reference an on-disk path, and they call handleFilePush directly
        // (never through this remote dispatcher).
        if (remote && req.params.contains(QStringLiteral("path")))
            return Response::failure(req.id, QStringLiteral("bad_request"),
                                     QStringLiteral("send b64 over the device channel"));
        return handleFilePush(req);
    }
    if (m == QStringLiteral("file.get"))        return handleFileGet(req);
    if (m == QStringLiteral("attachment.get"))  return handleAttachmentGet(req);
    if (m == QStringLiteral("devices.pair_start")) return handleDevicesPairStart(req);
    if (m == QStringLiteral("devices.list"))    return handleDevicesList(req);
    if (m == QStringLiteral("devices.revoke"))  return handleDevicesRevoke(req);
    if (m == QStringLiteral("agent_desktop.info")) return handleAgentDesktopInfo(req);
    if (m == QStringLiteral("desktop.list") || m == QStringLiteral("desktop.budget.get") ||
        m == QStringLiteral("desktop.budget.set")) return handleDesktopBudget(req);
    if (m == QStringLiteral("auth.request"))    return handleAuthRequest(req);
    if (m == QStringLiteral("auth.status"))     return handleAuthStatus(req);
    if (m == QStringLiteral("auth.deny"))       return handleAuthDeny(req);
    return Response::failure(req.id, QStringLiteral("unknown_method"),
                             QStringLiteral("unknown config method: ") + m);
}

// --- Wave 8: co-worker ops (scheduler / outpost pairing+exec / audit) -------

bool ControlServer::isOpsMethod(const QString &method)
{
    return method.startsWith(QStringLiteral("schedule.")) ||
           method.startsWith(QStringLiteral("tui.layout.")) ||
           method.startsWith(QStringLiteral("command.")) ||
           method == QStringLiteral("fleet.route") ||
           method.startsWith(QStringLiteral("outpost.")) ||
           method.startsWith(QStringLiteral("proxmox.")) ||
           method.startsWith(QStringLiteral("proxmoxop.")) ||
           method.startsWith(QStringLiteral("diff.")) ||
           isEmergencyMethod(method) ||
           method == QStringLiteral("audit.verify") ||
           method == QStringLiteral("audit.export") ||
           method == QStringLiteral("audit.list");
}

// --- durable kanban work queue (jarvis#76 item 7) ---------------------------

bool ControlServer::isQueueMethod(const QString &method)
{
    return method.startsWith(QStringLiteral("queue."));
}

Response ControlServer::dispatchQueueMethod(const Request &req)
{
    const QString &m = req.method;
    if (!m_kanban.isOpen())
        return Response::failure(req.id, QStringLiteral("unavailable"),
                                 QStringLiteral("work queue store unavailable"));
    if (m == QStringLiteral("queue.add")) {
        const QJsonObject p = req.params;
        const QString prompt = p.value(QStringLiteral("prompt")).toString();
        if (prompt.trimmed().isEmpty())
            return Response::failure(req.id, QStringLiteral("bad_request"),
                                     QStringLiteral("prompt is required"));
        // E06.08: a worker may not promote work into new top-level tasks.
        const QString caller = p.value(QStringLiteral("created_by_session")).toString();
        if (const QString why = delegationRefusal(caller, false); !why.isEmpty())
            return Response::failure(req.id, QStringLiteral("delegation_refused"), why);
        // E06.02: queue.add is an alias of task.create{type:"agent"}.
        TaskSpec ts;
        ts.title = p.value(QStringLiteral("title")).toString();
        ts.prompt = prompt;
        ts.priority = p.value(QStringLiteral("priority")).toInt(0);
        ts.brain = p.value(QStringLiteral("brain")).toString();
        ts.model = p.value(QStringLiteral("model")).toString();
        ts.profile = p.value(QStringLiteral("profile")).toString();
        ts.tags = p.value(QStringLiteral("tags")).toString();
        ts.parentItemId = p.value(QStringLiteral("parent_item_id")).toString();
        ts.type = QStringLiteral("agent");
        const QString id = m_kanban.create(ts);
        if (id.isEmpty())
            return Response::failure(req.id, QStringLiteral("error"),
                                     m_kanban.lastError());
        m_audit.record(QStringLiteral("queue.add"), true, QStringLiteral("low"),
                       QStringLiteral("enqueued: ")
                           + p.value(QStringLiteral("title")).toString(prompt.left(60)));
        QJsonObject r;
        r.insert(QStringLiteral("id"), id);
        return Response::success(req.id, r);
    }
    // Review fix: the engine may manage only the bots' OWN tasks; people's tasks
    // (and side effects) are cancelled/removed/re-prioritized by people.
    if ((m == QStringLiteral("queue.cancel") || m == QStringLiteral("queue.remove")
         || m == QStringLiteral("queue.set_priority"))
        && currentActor() == QStringLiteral("engine")) {
        const auto w = m_kanban.get(req.params.value(QStringLiteral("id")).toString());
        if (w && w->type != QStringLiteral("agent"))
            return Response::failure(req.id, QStringLiteral("forbidden"),
                                     QStringLiteral("a bot cannot change a task a person queued"));
    }
    if (m == QStringLiteral("queue.list")) {
        QJsonArray arr;
        for (const WorkItem &w :
             m_kanban.list(req.params.value(QStringLiteral("status")).toString(),
                           req.params.value(QStringLiteral("limit")).toInt(200)))
            arr.append(w.toJson());
        QJsonObject r;
        r.insert(QStringLiteral("items"), arr);
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("queue.get")) {
        const auto w = m_kanban.get(req.params.value(QStringLiteral("id")).toString());
        if (!w)
            return Response::failure(req.id, QStringLiteral("not_found"),
                                     QStringLiteral("unknown work item"));
        QJsonObject r;
        r.insert(QStringLiteral("item"), w->toJson());
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("queue.cancel")) {
        const QString id = req.params.value(QStringLiteral("id")).toString();
        const auto w = m_kanban.get(id);
        if (!w)
            return Response::failure(req.id, QStringLiteral("not_found"),
                                     QStringLiteral("unknown work item"));
        // Stop a live worker session before flipping the row.
        if (w->status == QStringLiteral("running") && !w->sessionId.isEmpty()) {
            QString cerr;
            cancelSession(w->sessionId, &cerr);
            m_queueItemBySession.remove(w->sessionId);
        }
        if (!m_kanban.cancel(id))
            return Response::failure(req.id, QStringLiteral("error"),
                                     m_kanban.lastError());
        QJsonObject r;
        r.insert(QStringLiteral("ok"), true);
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("queue.remove")) {
        if (!m_kanban.remove(req.params.value(QStringLiteral("id")).toString()))
            return Response::failure(req.id, QStringLiteral("error"),
                                     m_kanban.lastError());
        QJsonObject r;
        r.insert(QStringLiteral("ok"), true);
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("queue.set_priority")) {
        if (!m_kanban.setPriority(req.params.value(QStringLiteral("id")).toString(),
                                  req.params.value(QStringLiteral("priority")).toInt(0)))
            return Response::failure(req.id, QStringLiteral("error"),
                                     m_kanban.lastError());
        QJsonObject r;
        r.insert(QStringLiteral("ok"), true);
        return Response::success(req.id, r);
    }
    return Response::failure(req.id, QStringLiteral("bad_request"),
                             QStringLiteral("unknown queue method: ") + m);
}

bool ControlServer::isTaskMethod(const QString &method)
{
    return method.startsWith(QStringLiteral("task.")) && method != QStringLiteral("task.queue");
}

// E06.10: the durable task fabric API. Every mutation is recorded in the
// task's own event trail (task.events) and the audit log.
Response ControlServer::dispatchTaskMethod(const Request &req, bool remote)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    if (!m_kanban.isOpen())
        return Response::failure(req.id, QStringLiteral("unavailable"),
                                 QStringLiteral("task store unavailable"));
    const QString id = p.value(QStringLiteral("id")).toString();
    const QString actor = currentActor();
    auto taskJson = [this](const QString &tid) {
        auto w = m_kanban.get(tid);
        return w ? w->toJson() : QJsonObject();
    };
    auto okTask = [&](const QString &tid) {
        QJsonObject r;
        r.insert(QStringLiteral("task"), taskJson(tid));
        return Response::success(req.id, r);
    };
    if (m == QStringLiteral("task.create")) {
        const QString caller = p.value(QStringLiteral("created_by_session")).toString();
        if (const QString why = delegationRefusal(caller, false); !why.isEmpty())
            return Response::failure(req.id, QStringLiteral("delegation_refused"), why);
        TaskSpec ts;
        ts.title = p.value(QStringLiteral("title")).toString();
        ts.prompt = p.value(QStringLiteral("prompt")).toString();
        // E06.09: a task created by a person over an admin/device channel is a
        // user task unless the caller says otherwise; the engine creates agent tasks.
        const bool human = actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"));
        ts.type = p.value(QStringLiteral("type")).toString(human ? QStringLiteral("user")
                                                                 : QStringLiteral("agent"));
        ts.priority = p.value(QStringLiteral("priority")).toInt(0);
        ts.brain = p.value(QStringLiteral("brain")).toString();
        ts.model = p.value(QStringLiteral("model")).toString();
        ts.profile = p.value(QStringLiteral("profile")).toString();
        ts.tags = p.value(QStringLiteral("tags")).toString();
        ts.spec = p.value(QStringLiteral("spec")).toObject();
        ts.deviceAffinity = p.value(QStringLiteral("device_affinity")).toString();
        // Review fix: keys are scoped to the caller, so a bot cannot pre-claim a
        // key a person will use (and get the person's task swallowed).
        if (const QString k = p.value(QStringLiteral("idempotency_key")).toString(); !k.isEmpty())
            ts.idempotencyKey = actor + QLatin1Char('|') + k;
        ts.deadline = qint64(p.value(QStringLiteral("deadline")).toDouble(0));
        ts.budget = p.value(QStringLiteral("budget")).toObject();
        ts.objectiveId = p.value(QStringLiteral("objective_id")).toString();
        ts.ownerAgent = p.value(QStringLiteral("owner_agent")).toString();
        for (const QJsonValue &v : p.value(QStringLiteral("deps")).toArray())
            ts.deps << v.toString();
        // E06.11: placement comes from the spec or explicit words — there is no
        // per-message "target" picker any more; reject the old field loudly.
        if (p.contains(QStringLiteral("target")))
            return Response::failure(req.id, QStringLiteral("bad_request"),
                                     QStringLiteral("no target picker: say where in the task "
                                                    "text or set spec.placement"));
        bool existed = false;
        const QString tid = m_kanban.create(ts, &existed);
        if (tid.isEmpty())
            return Response::failure(req.id, QStringLiteral("bad_request"), m_kanban.lastError());
        if (!existed)
            m_kanban.logEvent(tid, actor, QStringLiteral("created_by"), ts.type);
        m_audit.record(QStringLiteral("task.create"), true,
                       ts.type == QStringLiteral("side_effect") ? QStringLiteral("medium")
                                                                : QStringLiteral("low"),
                       QStringLiteral("%1 task %2: %3").arg(ts.type, tid, ts.title.left(60)));
        QJsonObject r;
        r.insert(QStringLiteral("id"), tid);
        r.insert(QStringLiteral("existed"), existed);
        r.insert(QStringLiteral("task"), taskJson(tid));
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("task.list")) {
        QJsonArray arr;
        const QString type = p.value(QStringLiteral("type")).toString();
        for (const WorkItem &w : m_kanban.list(p.value(QStringLiteral("status")).toString(),
                                               p.value(QStringLiteral("limit")).toInt(200))) {
            if (!type.isEmpty() && w.type != type)
                continue;
            QJsonObject o = w.toJson();
            o.insert(QStringLiteral("deps"), QJsonArray::fromStringList(m_kanban.depsOf(w.id)));
            arr.append(o);
        }
        QJsonObject r;
        r.insert(QStringLiteral("tasks"), arr);
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("task.route")) {
        // Dry-run placement (no task needed): what would the router do now?
        RouteSpec rs;
        rs.text = p.value(QStringLiteral("text")).toString();
        const QJsonObject sp = p.value(QStringLiteral("spec")).toObject();
        rs.needs = sp.value(QStringLiteral("needs")).toString();
        rs.placement = sp.value(QStringLiteral("placement")).toString();
        rs.os = sp.value(QStringLiteral("os")).toString();
        return Response::success(req.id, TaskRouter::route(rs, routeDevices(), routeLend()).toJson());
    }
    const auto w = m_kanban.get(id);
    if (!w)
        return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("unknown task"));
    if (m == QStringLiteral("task.get"))
        return okTask(id);
    if (m == QStringLiteral("task.events") || m == QStringLiteral("task.audit")) {
        QJsonArray arr;
        for (const TaskEvent &e : m_kanban.events(id))
            arr.append(e.toJson());
        QJsonObject r;
        r.insert(QStringLiteral("events"), arr);
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("task.deps")) {
        for (const QJsonValue &v : p.value(QStringLiteral("add")).toArray()) {
            QString err;
            if (!m_kanban.get(v.toString()))
                return Response::failure(req.id, QStringLiteral("bad_request"),
                                         QStringLiteral("unknown dependency: ") + v.toString());
            if (!m_kanban.addDep(id, v.toString(), &err))
                return Response::failure(req.id, QStringLiteral("bad_request"), err);
        }
        return okTask(id);
    }
    if (m == QStringLiteral("task.checkpoint")) {
        // Workers record progress so a resume never repeats a side effect.
        if (!m_kanban.setCheckpoint(id, p.value(QStringLiteral("checkpoint")).toObject()))
            return Response::failure(req.id, QStringLiteral("error"), m_kanban.lastError());
        return okTask(id);
    }
    bool ok = false;
    if (m == QStringLiteral("task.hold")) {
        if (w->status == QStringLiteral("running") && !w->sessionId.isEmpty()) {
            QString cerr;
            cancelSession(w->sessionId, &cerr);
            m_queueItemBySession.remove(w->sessionId);
            m_kanban.updateStatus(id, QStringLiteral("pending")); // so hold() can take it
        }
        ok = m_kanban.hold(id);
    } else if (m == QStringLiteral("task.resume")) {
        ok = m_kanban.resume(id);
    } else if (m == QStringLiteral("task.retry")) {
        ok = m_kanban.retry(id);
    } else if (m == QStringLiteral("task.reassign")) {
        const QString aff = p.value(QStringLiteral("device_affinity")).toString();
        static const QRegularExpression affRe(QStringLiteral("^(|server|laptop|phone|device:[A-Za-z0-9_.-]{1,64})$"));
        if (!affRe.match(aff).hasMatch())
            return Response::failure(req.id, QStringLiteral("bad_request"),
                                     QStringLiteral("device_affinity must be server, laptop, phone, device:<id> or empty"));
        ok = m_kanban.reassign(id, aff);
        if (ok && w->status == QStringLiteral("waiting"))
            m_kanban.releaseWaiting(id); // re-routed on the next tick
    } else if (m == QStringLiteral("task.cancel")) {
        if (w->status == QStringLiteral("running") && !w->sessionId.isEmpty()) {
            QString cerr;
            cancelSession(w->sessionId, &cerr);
            m_queueItemBySession.remove(w->sessionId);
        }
        ok = m_kanban.updateStatus(id, QStringLiteral("cancelled"));
        if (ok)
            m_kanban.logEvent(id, actor, QStringLiteral("cancelled"));
    } else {
        return Response::failure(req.id, QStringLiteral("unknown_method"),
                                 QStringLiteral("unknown task method: ") + m);
    }
    Q_UNUSED(remote);
    if (!ok)
        return Response::failure(req.id, QStringLiteral("bad_state"),
                                 QStringLiteral("%1 not allowed while the task is %2")
                                     .arg(m.mid(5), w->status));
    m_kanban.logEvent(id, actor, m.mid(5) + QStringLiteral("_by"));
    m_audit.record(m, true, QStringLiteral("low"), QStringLiteral("task ") + id);
    return okTask(id);
}

// Dispatcher loop: heartbeat live workers, reclaim orphans, and start pending
// items while worker slots are free. Worker sessions are ordinary top-level
// sessions (full memory context; visible in every surface's session list).
void ControlServer::tickWorkQueue()
{
    // E07.05: the dispatcher is paused while the emergency stop is engaged
    // (pending items stay pending; nothing is claimed or reclaimed).
    if (m_emergency.isEngaged())
        return;
    // 1) Leases. Brain events renew them as they arrive (onBrainEvent); here a
    //    worker whose brain is still alive is renewed too (a long silent tool
    //    call). A worker whose session vanished is released for a fresh run.
    for (auto it = m_queueItemBySession.begin(); it != m_queueItemBySession.end();) {
        if (m_store.get(it.key()).has_value()) {
            if (m_brains.contains(it.key()))
                m_kanban.renewLease(it.value(), kTaskLeaseMs);
            ++it;
        } else {
            m_kanban.releaseClaim(it.value());
            it = m_queueItemBySession.erase(it);
        }
    }

    // 2) Reclaim expired leases. They keep session/thread/checkpoint, so the
    //    claim below RESUMES them in the same session (E06.03).
    for (const QString &id : m_kanban.reclaimExpiredLeases()) {
        for (auto it = m_queueItemBySession.begin(); it != m_queueItemBySession.end(); ++it)
            if (it.value() == id) {
                m_queueItemBySession.erase(it);
                break;
            }
        qInfo("jarvisd: task %s lease expired; it resumes in its own session", qPrintable(id));
    }

    // 3) Work that waits for a device: re-route with the current device state.
    rerouteWaitingTasks();

    // 4) Fill free worker slots with READY tasks (deps done, not held, not
    //    pinned to another device).
    while (m_queueItemBySession.size() < kMaxQueueWorkers) {
        auto item = m_kanban.claimReady(QStringLiteral("jarvisd"), kTaskLeaseMs,
                                        {QString(), QStringLiteral("server")});
        if (!item)
            return;
        // E06.04/E06.11: place it from the spec + the user's words only.
        RouteSpec rs;
        rs.text = item->title + QLatin1Char('\n') + item->prompt;
        rs.needs = item->spec.value(QStringLiteral("needs")).toString();
        rs.placement = item->spec.value(QStringLiteral("placement")).toString();
        rs.os = item->spec.value(QStringLiteral("os")).toString();
        for (const QJsonValue &v : item->spec.value(QStringLiteral("synced_roots")).toArray())
            rs.syncedRoots << v.toString();
        const RouteResult route = TaskRouter::route(rs, routeDevices(), routeLend());
        m_kanban.setLocation(item->id, route.where, route.toJson());
        if (!route.ok) {
            if (route.where == QStringLiteral("queue_until_online")) {
                m_kanban.queueUntilOnline(item->id, route.needs);
            } else {
                m_kanban.updateStatus(item->id, QStringLiteral("blocked"), QString(),
                                      QStringLiteral("not placed: ") + route.reason);
                m_kanban.logEvent(item->id, QStringLiteral("router"), QStringLiteral("blocked"),
                                  route.label);
            }
            continue;
        }
        // E14.04: admission — background work never takes the interactive
        // slot, waits out rate limits / expired auth (or uses an APPROVED fallback).
        std::optional<ModelProfile> fb;
        const QString owner = item->ownerAgent.isEmpty() ? QStringLiteral("exec")
                              : (m_team.bot(item->ownerAgent) ? m_team.bot(item->ownerAgent)->id : QStringLiteral("exec"));
        const AdmissionDecision ad = admitWork(item->priority > 5 ? QStringLiteral("urgent") : QStringLiteral("background"),
                                               owner, item->title, &fb);
        if (!ad.admit) {
            m_kanban.releaseClaim(item->id);
            if (m_lastAdmissionNote.value(item->id) != ad.reason) {
                m_lastAdmissionNote.insert(item->id, ad.reason);
                m_kanban.logEvent(item->id, QStringLiteral("admission"), QStringLiteral("deferred"), ad.reason);
            }
            return; // the next tick tries again
        }
        m_lastAdmissionNote.remove(item->id);
        if (fb) {
            m_nextSessionProfile = fb;
            m_kanban.logEvent(item->id, QStringLiteral("admission"), QStringLiteral("fallback"), ad.reason);
        }
        startOrResumeTask(*item);
        m_nextSessionProfile.reset();
    }
}

RouteDevices ControlServer::routeDevices() const
{
    RouteDevices d;
    for (auto it = m_deviceLive.cbegin(); it != m_deviceLive.cend(); ++it) {
        const DeviceLive &dl = it.value();
        if (!dl.online)
            continue;
        if (dl.kind == QStringLiteral("laptop") || dl.kind == QStringLiteral("pc")) {
            d.laptopOnline = true;
            d.laptopOs = dl.platform == QStringLiteral("windows") ? QStringLiteral("windows")
                                                                  : QStringLiteral("linux");
            break;
        }
    }
    return d;
}

LendSettings ControlServer::routeLend() const
{
    // The online laptop's settings; when none is online, what ANY laptop
    // identity lends decides "queued" (it would run once back) vs "none".
    LendSettings out;
    out.files = out.desktop = out.claude = false;
    out.real = QStringLiteral("never");
    bool any = false;
    for (auto it = m_deviceLive.cbegin(); it != m_deviceLive.cend(); ++it) {
        const DeviceLive &dl = it.value();
        if (dl.online && (dl.kind == QStringLiteral("laptop") || dl.kind == QStringLiteral("pc")))
            return m_lend.get(it.key()).toRouter();
    }
    const QJsonObject all = m_lend.toJson();
    for (auto it = all.constBegin(); it != all.constEnd(); ++it) {
        const LendSettings l = m_lend.get(it.key()).toRouter();
        out.files |= l.files;
        out.desktop |= l.desktop;
        out.claude |= l.claude;
        if (l.real == QStringLiteral("ask"))
            out.real = QStringLiteral("ask");
        any = true;
    }
    Q_UNUSED(any); // no laptop lends anything yet => nothing is lent (E04.04)
    return out;
}

void ControlServer::noteDeviceLive(const QString &deviceId, const DeviceLive &d)
{
    const DeviceLive before = m_deviceLive.value(deviceId);
    const bool cameOnline = !before.online && d.online;
    m_deviceLive.insert(deviceId, d);
    if (before.caps != d.caps) {
        // E14.02 / E14.09: the laptop's Claude catalog + sign-in come from what it reports.
        seedCapabilities();
        refreshAuthHealth();
    }
    if (cameOnline || before.caps != d.caps)
        announceDevicesChanged(deviceId, d.online ? QStringLiteral("online") : QStringLiteral("offline"));
    if (cameOnline) {
        if (m_eventLog.isOpen())
            m_eventLog.append(QStringLiteral("device.state"), QString(), -1,
                              QJsonObject{{QStringLiteral("device_id"), deviceId},
                                          {QStringLiteral("state"), QStringLiteral("online")}});
        rerouteWaitingTasks(); // laptop back: its queued work moves at once
    }
}

void ControlServer::noteDeviceOffline(const QString &deviceId)
{
    auto it = m_deviceLive.find(deviceId);
    if (it == m_deviceLive.end() || !it->online)
        return;
    QString judgeDevice;
    if (m_judgeProfile && m_judgeProfile->runsOnLaptop())
        judgeUnavailable(&judgeDevice);
    it->online = false;
    if (judgeDevice == deviceId || m_judgeLastDevice == deviceId)
        resetJudgeHealth();
    announceDevicesChanged(deviceId, QStringLiteral("offline")); // its tools go away
    if (m_eventLog.isOpen())
        m_eventLog.append(QStringLiteral("device.state"), QString(), -1,
                          QJsonObject{{QStringLiteral("device_id"), deviceId},
                                      {QStringLiteral("state"), QStringLiteral("offline")}});
}

QJsonArray ControlServer::lentTools(const QString &deviceId, const DeviceLive &live) const
{
    // E04.05: the tools a device lends RIGHT NOW. Offline (asleep, gone) or
    // paused => none; they come back the moment it heartbeats again.
    QJsonArray tools;
    if (!live.online)
        return tools;
    const DeviceLend l = m_lend.get(deviceId);
    if (l.paused)
        return tools;
    auto add = [&](const char *name, const char *mode) {
        tools.append(QJsonObject{{QStringLiteral("tool"), QLatin1String(name)},
                                 {QStringLiteral("mode"), QLatin1String(mode)}});
    };
    if (live.kind == QStringLiteral("laptop") || live.kind == QStringLiteral("pc")) {
        if (l.files)
            add("laptop.files.read", "on");
        if (l.desktop)
            add("laptop.desktop.open", "on");
        if (l.claude)
            add("claude_session", "on");
        if (l.exec)
            add("shell.exec", "on");
        if (l.real != QStringLiteral("never"))
            add("desktop.real.takeover", "asks");
    } else if (live.kind == QStringLiteral("phone")) {
        for (auto it = l.phone.constBegin(); it != l.phone.constEnd(); ++it) {
            const QString mode = it.value().toString();
            if (mode == QStringLiteral("on") || mode == QStringLiteral("ask"))
                tools.append(QJsonObject{{QStringLiteral("tool"), QStringLiteral("phone.") + it.key()},
                                         {QStringLiteral("mode"), mode == QStringLiteral("ask")
                                                                      ? QStringLiteral("asks")
                                                                      : QStringLiteral("on")}});
        }
    }
    return tools;
}

QJsonObject ControlServer::devicesOverview()
{
    QJsonObject out;
    QJsonObject server;
    server.insert(QStringLiteral("id"), QStringLiteral("server"));
    server.insert(QStringLiteral("name"), QSysInfo::machineHostName());
    server.insert(QStringLiteral("kind"), QStringLiteral("server"));
    server.insert(QStringLiteral("online"), true);
    server.insert(QStringLiteral("emergency_stop"), m_emergency.isEngaged());
    int running = 0, waitingAll = 0, waitingLaptop = 0;
    if (m_kanban.isOpen()) {
        running = int(m_kanban.list(QStringLiteral("running"), 500).size());
        for (const WorkItem &w : m_kanban.waiting()) {
            ++waitingAll;
            if (w.route.value(QStringLiteral("needs")).toString().startsWith(QStringLiteral("laptop"))
                || w.route.value(QStringLiteral("needs")).toString() == QStringLiteral("claude-code")
                || w.route.value(QStringLiteral("needs")).toString() == QStringLiteral("real-screen"))
                ++waitingLaptop;
        }
    }
    server.insert(QStringLiteral("tasks_running"), running);
    // E01.05/E19: ONE aggregate face for the executive (home-screen widget,
    // notification icon): the most urgent state across every top-level chat,
    // from the same truthful per-session signals as session.list face_state.
    server.insert(QStringLiteral("face_state"), executiveFaceState());
    out.insert(QStringLiteral("server"), server);

    QJsonArray devices;
    for (const DeviceRow &row : m_deviceReg.list()) {
        QJsonObject o = row.toJson();
        const DeviceLive live = m_deviceLive.value(row.id);
        o.insert(QStringLiteral("online"), live.online);
        o.insert(QStringLiteral("state"), live.online ? QStringLiteral("online") : QStringLiteral("offline"));
        if (live.lastHeartbeat > 0)
            o.insert(QStringLiteral("last_heartbeat"), live.lastHeartbeat);
        if (!live.resources.isEmpty())
            o.insert(QStringLiteral("resources"), live.resources);
        const DeviceLend l = m_lend.get(row.id);
        o.insert(QStringLiteral("lend"), l.toJson());
        o.insert(QStringLiteral("tools"), lentTools(row.id, live));
        const bool laptop = row.kind == QStringLiteral("laptop") || row.kind == QStringLiteral("pc");
        o.insert(QStringLiteral("work_waiting"), laptop ? waitingLaptop : 0);
        devices.append(o);
    }
    out.insert(QStringLiteral("devices"), devices);
    out.insert(QStringLiteral("machines"), m_outpostMachinesCache);
    out.insert(QStringLiteral("work_waiting"), waitingAll);
    return out;
}

Response ControlServer::devicesOverviewResponse(const Request &req)
{
    return Response::success(req.id, devicesOverview());
}

void ControlServer::announceDevicesChanged(const QString &deviceId, const QString &state)
{
    QJsonObject data;
    data.insert(QStringLiteral("device_id"), deviceId);
    data.insert(QStringLiteral("state"), state);
    data.insert(QStringLiteral("tools"), lentTools(deviceId, m_deviceLive.value(deviceId)));
    broadcastAdminEvent(QStringLiteral("devices.changed"), data);
    emit devicesChanged(data);
}

void ControlServer::rerouteWaitingTasks()
{
    if (!m_kanban.isOpen())
        return;
    const RouteDevices dev = routeDevices();
    const LendSettings lend = routeLend();
    for (const WorkItem &w : m_kanban.waiting()) {
        RouteSpec rs;
        rs.text = w.title + QLatin1Char('\n') + w.prompt;
        rs.needs = w.spec.value(QStringLiteral("needs")).toString();
        rs.placement = w.spec.value(QStringLiteral("placement")).toString();
        rs.os = w.spec.value(QStringLiteral("os")).toString();
        const RouteResult r = TaskRouter::route(rs, dev, lend);
        if (r.ok && m_kanban.releaseWaiting(w.id))
            m_kanban.setLocation(w.id, r.where, r.toJson());
    }
}

QString ControlServer::standingSessionFor(const QString &agent)
{
    // E13.06: a permanent bot's work runs under its ONE canonical standing session.
    if (!agent.isEmpty() && m_team.isOpen())
        if (const auto b = m_team.bot(AgentStore::slug(agent)); b && b->kind != QStringLiteral("worker")) {
            QString e;
            const QString sid = ensureStanding(b->id, &e);
            if (!sid.isEmpty())
                return sid;
        }
    // Persisted map agent -> standing session id (<config>/standing_sessions.json).
    const QString path = Config::configDir() + QStringLiteral("/standing_sessions.json");
    QJsonObject map;
    {
        QFile f(path);
        if (f.open(QIODevice::ReadOnly))
            map = QJsonDocument::fromJson(f.readAll()).object();
    }
    const QString key = agent.isEmpty() ? QStringLiteral("_work_queue") : agent;
    const QString known = map.value(key).toString();
    if (!known.isEmpty() && m_store.get(known))
        return known;
    QString err;
    // The standing session is a container for workers (never driven itself):
    // "coder" so creating it never provisions a nested agent desktop.
    const QString sid = createSession(QStringLiteral("coder"), QString(), QString(), QString(),
                                      agent.isEmpty() ? QStringLiteral("Work queue")
                                                      : agent + QStringLiteral(" · work"),
                                      &err, QString(), QString(), agent);
    if (sid.isEmpty())
        return QString();
    map.insert(key, sid);
    QSaveFile f(path);
    if (f.open(QIODevice::WriteOnly)) {
        f.write(QJsonDocument(map).toJson(QJsonDocument::Compact));
        f.commit();
    }
    return sid;
}

void ControlServer::startOrResumeTask(const WorkItem &item)
{
    // E06.03: a reclaimed task resumes in the SAME session (the brain revives
    // on its stored thread) with its checkpoint, instead of a fresh session that
    // would redo side effects.
    const bool resume = !item.sessionId.isEmpty() && m_store.get(item.sessionId).has_value();
    QString sid = item.sessionId;
    if (!resume) {
        // E06.07: workers are children of the owner's standing session.
        const QString parent = standingSessionFor(item.ownerAgent);
        // E06.05: a coding task (spec.repo) runs in its OWN locked worktree;
        // two tasks can never share one, and a retry gets the same one back.
        QString cwd = item.worktree;
        const QString repo = item.spec.value(QStringLiteral("repo")).toString();
        if (cwd.isEmpty() && !repo.isEmpty()) {
#ifdef Q_OS_LINUX
            if (m_config.isServer() && !parent.isEmpty() &&
                approvedWorkerPath(parent, QFileInfo(repo).canonicalFilePath()) != WorkspaceAccess::Write) {
                m_kanban.updateStatus(item.id, QStringLiteral("blocked"), QString(),
                                      QStringLiteral("repository is outside the parent's approved writable roots"));
                return;
            }
#endif
            const auto wt = m_worktrees.acquire(
                item.id, repo, item.spec.value(QStringLiteral("base")).toString(QStringLiteral("HEAD")));
            if (!wt) {
                m_kanban.updateStatus(item.id, QStringLiteral("blocked"), QString(),
                                      QStringLiteral("worktree: ") + m_worktrees.lastError());
                m_kanban.logEvent(item.id, QStringLiteral("jarvisd"), QStringLiteral("blocked"),
                                  m_worktrees.lastError());
                return;
            }
            cwd = wt->path;
            m_kanban.setWorktree(item.id, cwd);
        }
        QString err;
        // Default worker profile: a computer-using co-worker when the user lets
        // Cindro use a computer, otherwise a plain coder session.
        const QString defProfile = m_settings.letJarvisUseComputer() ? QStringLiteral("coworker")
                                                                     : QStringLiteral("coder");
        sid = createSession(item.profile.isEmpty() ? defProfile : item.profile,
                            item.brain, item.model, cwd,
                            QStringLiteral("Task: ") + item.title, &err, QString(), parent,
                            {}, {}, {}, false, {}, false, repo.isEmpty() ? QString() : item.id);
        if (sid.isEmpty()) {
            m_kanban.updateStatus(item.id, QStringLiteral("error"), QString(),
                                  QStringLiteral("failed to start worker: ") + err);
            qWarning("jarvisd: task %s failed to start: %s", qPrintable(item.id), qPrintable(err));
            return;
        }
        m_kanban.setSession(item.id, sid);
    }
    m_queueItemBySession.insert(sid, item.id);
    const QString where = item.route.value(QStringLiteral("label")).toString();
    QString prompt;
    if (resume) {
        prompt = QStringLiteral(
            "[RESUMING TASK %1 · attempt %2] The worker running this task stopped (daemon "
            "restart or lost lease). Continue from the last checkpoint below. Do NOT repeat "
            "any external side effect already recorded there.\n\nCheckpoint: %3\n\nTask: %4")
            .arg(item.id).arg(item.attempt)
            .arg(QString::fromUtf8(QJsonDocument(item.checkpoint).toJson(QJsonDocument::Compact)),
                 item.prompt);
    } else {
        prompt = QStringLiteral(
            "[TASK %1 · %2 · runs on: %3] %4\n\n%5\n\nRecord progress with task_checkpoint "
            "after each step that changes something outside this chat. When the task is "
            "complete, end with a short SUMMARY of what was done (it becomes the task's result).")
            .arg(item.id, item.type, where.isEmpty() ? QStringLiteral("cindro-core") : where,
                 item.title, item.prompt);
    }
    QString serr;
    noteIntent(sid, prompt, item.type == QStringLiteral("user") ? QStringLiteral("user") : QStringLiteral("queue"));
    if (!sendToSession(sid, prompt, {}, &serr)) {
        m_kanban.updateStatus(item.id, QStringLiteral("error"), sid,
                              QStringLiteral("failed to send task: ") + serr);
        m_queueItemBySession.remove(sid);
        return;
    }
    m_kanban.logEvent(item.id, QStringLiteral("jarvisd"),
                      resume ? QStringLiteral("resumed_in_session") : QStringLiteral("started"), sid);
    m_audit.record(resume ? QStringLiteral("task.resume") : QStringLiteral("queue.start"), true,
                   QStringLiteral("low"),
                   QStringLiteral("task %1 -> session %2").arg(item.id, sid), sid);
    qInfo("jarvisd: task %s %s in session %s", qPrintable(item.id),
          resume ? "resumed" : "started", qPrintable(sid));
}

// E06.08: workers never delegate further (depth 1), no recursive promotion of
// a worker's work into new top-level tasks, and spawn caps bound fan-out.
QString ControlServer::delegationRefusal(const QString &callerSession, bool spawningSubagent)
{
    QString caller = callerSession;
    if (caller.isEmpty()) {
        // The engine could not say which session it serves: still bounded, under
        // one shared cap (it cannot dodge the guard by omitting the session).
        if (currentActor() != QStringLiteral("engine") || spawningSubagent)
            return QString();
        caller = QStringLiteral("_engine_unknown");
    }
    const auto row = m_store.get(caller);
    const bool isWorker = m_queueItemBySession.contains(caller);
    const bool isChild = row && !row->parentSessionId.isEmpty();
    // A subagent of a standing session is fine only when the standing session
    // is a real top-level bot; a worker or a subagent is a leaf.
    if (isWorker || isChild) {
        return spawningSubagent
                   ? QStringLiteral("workers and subagents may not spawn further agents (depth 1)")
                   : QStringLiteral("a worker may not create new top-level tasks (no recursive promotion)");
    }
    if (spawningSubagent) {
        int children = 0, live = 0;
        for (const SessionRow &s : m_store.list()) {
            if (s.parentSessionId.isEmpty())
                continue;
            const bool running = s.state == QStringLiteral("running");
            live += running ? 1 : 0;
            if (s.parentSessionId == caller && running)
                ++children;
        }
        if (children >= kMaxChildrenPerSession)
            return QStringLiteral("spawn cap: this session already runs %1 subagents").arg(children);
        if (live >= kMaxLiveSubagents)
            return QStringLiteral("spawn cap: %1 subagents are already running").arg(live);
        return QString();
    }
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QList<qint64> &hits = m_taskCreatesBySession[caller];
    while (!hits.isEmpty() && now - hits.first() > 3600 * 1000)
        hits.removeFirst();
    if (hits.size() >= kMaxTasksPerSessionPerHour)
        return QStringLiteral("spawn cap: %1 tasks created by this session in the last hour")
            .arg(hits.size());
    hits.append(now);
    return QString();
}

namespace {
QJsonObject lookupFleetMachine(const QJsonArray &machines, const QString &selector)
{
    QJsonObject foundByName;
    for (const auto &entry : machines) {
        const auto machine = entry.toObject();
        if (machine.value(QStringLiteral("id")) == selector)
            return machine;
        if (machine.value(QStringLiteral("name")) == selector)
            foundByName = machine;
    }
    return foundByName;
}
} // namespace

Response ControlServer::dispatchOpsMethod(const Request &req, bool remote)
{
    const QString &m = req.method;
    if (m == QStringLiteral("schedule.create"))      return handleScheduleCreate(req);
    if (m == QStringLiteral("schedule.list"))        return handleScheduleList(req);
    if (m == QStringLiteral("schedule.set_enabled")) return handleScheduleSetEnabled(req);
    if (m == QStringLiteral("schedule.update"))      return handleScheduleUpdate(req);
    if (m == QStringLiteral("schedule.remove"))      return handleScheduleRemove(req);
    if (m == QStringLiteral("schedule.run_now"))     return handleScheduleRunNow(req);
    if (m == QStringLiteral("schedule.webhook_token")) return handleScheduleWebhookToken(req);
    if (m == QStringLiteral("tui.layout.list"))    return handleTuiLayoutList(req);
    if (m == QStringLiteral("tui.layout.add"))     return handleTuiLayoutAdd(req);
    if (m == QStringLiteral("tui.layout.edit"))    return handleTuiLayoutEdit(req);
    if (m == QStringLiteral("tui.layout.remove"))  return handleTuiLayoutRemove(req);
    if (m == QStringLiteral("tui.layout.reorder")) return handleTuiLayoutReorder(req);
    if (m == QStringLiteral("command.list"))       return handleCommandList(req);
    if (m == QStringLiteral("command.create"))     return handleCommandCreate(req);
    if (m == QStringLiteral("command.remove"))     return handleCommandRemove(req);
    if (m == QStringLiteral("command.invoke"))     return handleCommandInvoke(req);
    if (m == QStringLiteral("diff.stage"))           return handleDiffStage(req);
    if (m == QStringLiteral("diff.revert"))          return handleDiffRevert(req);
    if (m == QStringLiteral("diff.commit"))          return handleDiffCommit(req);
    if (m == QStringLiteral("diff.open_pr"))         return handleDiffOpenPr(req);
    if (m == QStringLiteral("fleet.route")) {
        const QString actor = currentActor();
        if (actor != QStringLiteral("admin") && !actor.startsWith(QStringLiteral("device:")))
            return Response::failure(req.id, QStringLiteral("forbidden"), QStringLiteral("Use the authenticated session fleet tool"));
        return handleFleetRoute(req, {});
    }
    if (m == QStringLiteral("outpost.list"))         return handleOutpostList(req);
    if (m == QStringLiteral("outpost.pair_start"))   return handleOutpostPairStart(req);
    if (m == QStringLiteral("outpost.pair_status"))  return handleOutpostPairStatus(req);
    if (m == QStringLiteral("outpost.exec"))         return handleOutpostExec(req, remote);
    if (m == QStringLiteral("outpost.screenshot"))   return handleOutpostScreenshot(req);
    if (m == QStringLiteral("outpost.revoke"))       return handleOutpostRevoke(req);
    if (m == QStringLiteral("outpost.install_workload")) return handleOutpostInstallWorkload(req);
    if (m == QStringLiteral("outpost.install_dashboard")) return handleOutpostInstallDashboard(req);
    if (m == QStringLiteral("proxmoxop.policy_get"))  return handleProxmoxOpPolicyGet(req);
    if (m == QStringLiteral("proxmoxop.policy_set"))  return handleProxmoxOpPolicySet(req);
    if (m == QStringLiteral("proxmoxop.pending_list")) return handleProxmoxOpPendingList(req);
    if (m == QStringLiteral("proxmoxop.layout_get"))  return handleProxmoxOpLayoutGet(req);
    if (m == QStringLiteral("proxmoxop.layout_set"))  return handleProxmoxOpLayoutSet(req);
    if (m == QStringLiteral("proxmoxop.tasks_list"))  return handleProxmoxOpTasksList(req);
    if (m == QStringLiteral("proxmoxop.tasks_create")) return handleProxmoxOpTaskCreate(req);
    if (m == QStringLiteral("proxmoxop.tasks_update")) return handleProxmoxOpTaskUpdate(req);
    if (m == QStringLiteral("proxmoxop.tool"))        return handleProxmoxOpTool(req);
    if (m.startsWith(QStringLiteral("proxmox.")) && currentActor() == QStringLiteral("engine")) {
        // These older tools authenticate with the shared engine token. Keep
        // their existing non-fleet targets and require a bound session for
        // operations on any enrolled target.
        const QString selector = req.params.value(QStringLiteral("machine")).toString();
        bool reachable = false;
        const auto fleet = m_outpostNestDepth > 0 ? QJsonObject{} :
            outpostHttp(QStringLiteral("GET"), QStringLiteral("/api/fleet"), {}, &reachable, 4000);
        if (!reachable || selector.isEmpty() || !fleet.value(QStringLiteral("machines")).isArray() ||
            !lookupFleetMachine(fleet.value(QStringLiteral("machines")).toArray(), selector).isEmpty())
            return Response::failure(req.id, QStringLiteral("forbidden"),
                                     QStringLiteral("Enrolled machines require a session fleet grant"));
    }
    if (m == QStringLiteral("proxmox.status"))       return handleProxmoxStatus(req);
    if (m == QStringLiteral("proxmox.inventory"))    return handleProxmoxInventory(req);
    if (m == QStringLiteral("proxmox.report"))       return handleProxmoxReport(req);
    if (m == QStringLiteral("proxmox.restart_vm"))   return handleProxmoxRestartVm(req);
    if (m == QStringLiteral("proxmox.set_blocklist")) return handleProxmoxSetBlocklist(req);
    if (m == QStringLiteral("proxmox.send_directive")) return handleProxmoxSendDirective(req);
    if (m == QStringLiteral("proxmox.scout"))        return handleProxmoxScout(req);
    if (m == QStringLiteral("proxmox.scout_status")) return handleProxmoxScoutStatus(req);
    if (m == QStringLiteral("proxmox.vm_profile"))   return handleProxmoxVmProfile(req);
    if (m == QStringLiteral("proxmox.questions"))    return handleProxmoxQuestions(req);
    if (m == QStringLiteral("proxmox.answer"))       return handleProxmoxAnswer(req);
    if (m == QStringLiteral("proxmox.ask_agent"))    return handleProxmoxAskAgent(req);
    if (m == QStringLiteral("proxmox.agent_reply"))  return handleProxmoxAgentReply(req);
    if (m == QStringLiteral("proxmox.pinged_list"))  return handleProxmoxPingedList(req);
    if (m == QStringLiteral("proxmox.pinged_add"))   return handleProxmoxPingedAdd(req);
    if (m == QStringLiteral("proxmox.pinged_remove")) return handleProxmoxPingedRemove(req);
    if (m == QStringLiteral("audit.list"))           return handleAuditList(req);
    if (m == QStringLiteral("audit.verify"))         return handleAuditVerify(req);
    if (m == QStringLiteral("audit.export"))         return handleAuditExport(req);
    if (isEmergencyMethod(m))
        return dispatchEmergencyMethod(req, remote ? QStringLiteral("device")
                                                   : QStringLiteral("control"));
    return Response::failure(req.id, QStringLiteral("unknown_method"),
                             QStringLiteral("unknown ops method: ") + m);
}

QString ControlServer::fireScheduledJob(const ScheduleRow &row)
{
    if (m_emergency.isEngaged()) {
        qWarning("jarvisd: scheduled job '%s' not fired: emergency stop engaged",
                 qPrintable(row.name));
        return QString();
    }
    // E15.06: briefing / recap / prep need no brain (they work with the laptop off).
    if (row.kind == QStringLiteral("briefing") || row.kind == QStringLiteral("recap") || row.kind == QStringLiteral("prep")) {
        const QJsonObject b = runBriefing(row.kind);
        return b.value(QStringLiteral("session_id")).toString();
    }
    if (row.kind == QStringLiteral("reminder")) {
        const auto bot = m_team.bot(row.botId);
        const QString sid = m_store.standingSession(row.botId);
        if (!bot || bot->archived || bot->kind == QStringLiteral("worker") || sid.isEmpty())
            return {};
        const qint64 id = notifyUser(row.botId, QStringLiteral("reminder"), QStringLiteral("high"),
            row.name, row.prompt,
            {{QStringLiteral("session_id"), sid}, {QStringLiteral("schedule_id"), row.id},
             {QStringLiteral("scheduled_at"), row.nextRun}},
            QStringLiteral("reminder:%1:%2").arg(row.id).arg(row.nextRun));
        if (id <= 0)
            return {};
        auto event = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral("Reminder: ") + row.prompt);
        event.fields.insert(QStringLiteral("source"), QStringLiteral("reminder"));
        publishLifecycleEvent(sid, event);
        return sid;
    }
    // A gateway-created schedule stays attached to its owner. It never
    // falls through to the generic queue or creates an unscoped conversation.
    if (row.kind == QStringLiteral("native_checkin")) {
        const auto bot = m_team.bot(row.botId);
        if (!bot || bot->archived || bot->kind == QStringLiteral("worker"))
            return {};
        const AdmissionDecision admission = admitWork(QStringLiteral("background"), bot->id, row.name);
        if (!admission.admit)
            return {};
        const QString sid = m_store.standingSession(bot->id);
        if (sid.isEmpty())
            return {};
        QString error;
        return sendToSession(sid, row.prompt, {}, &error, QStringLiteral("schedule"), row.id) ? sid : QString();
    }
    // E14.04: a schedule that can't be admitted now (rate limit, expired auth,
    // no free non-interactive slot) is QUEUED instead of dropped; the queue
    // admits it later.
    if (row.brain.isEmpty()) {
        const AdmissionDecision ad = admitWork(QStringLiteral("background"), QStringLiteral("exec"), row.name);
        if (!ad.admit) {
            const QString id = m_kanban.enqueue(row.name.isEmpty() ? QStringLiteral("Scheduled job") : row.name,
                                                row.prompt, 0, QString(), QString(), row.profile,
                                                QStringLiteral("schedule:") + row.id);
            m_audit.record(QStringLiteral("schedule.deferred"), true, QStringLiteral("low"),
                           QStringLiteral("%1 queued (%2): %3").arg(row.name, id, ad.reason));
            return QString();
        }
    }
    // E15.04: a schedule runs in its bot's ONE standing session (ten check-ins
    // share one chat) unless it pins its own brain/model or a routed target.
    QString err;
    // Only check-ins / briefings (and jobs that name a bot) use it: an ordinary
    // job keeps its fresh session + profile, as before M3.
    const bool standingKind = row.kind == QStringLiteral("checkin") || row.kind == QStringLiteral("briefing") ||
                              row.kind == QStringLiteral("recap") || row.kind == QStringLiteral("prep") || !row.botId.isEmpty();
    if (standingKind && row.brain.isEmpty() && row.model.isEmpty() && row.targetRef.isEmpty() && m_team.isOpen()) {
        const QString bot = row.botId.isEmpty() ? QStringLiteral("exec") : row.botId;
        const QString standing = ensureStanding(bot, &err);
        if (!standing.isEmpty()) {
            QString prompt = row.kind == QStringLiteral("checkin")
                                 ? QStringLiteral("[Check-in · %1] %2").arg(row.name, row.prompt)
                                 : row.prompt;
            m_routeReason.insert(standing, QStringLiteral("schedule ") + row.name);
            if (!sendToSession(standing, prompt, {}, &err, QStringLiteral("schedule"), row.id))
                qWarning("jarvisd: scheduled job '%s' send failed: %s", qPrintable(row.name), qPrintable(err));
            return standing;
        }
    }
    // Create a session for the scheduled prompt and send it. Uses the row's
    // brain/model/profile overrides (else daemon defaults). Returns the new
    // session id, or empty on failure (the Scheduler logs/notifies accordingly).
    const QString sid = createSession(row.profile, row.brain, row.model,
                                      /*cwd=*/QString(),
                                      row.name.isEmpty() ? QStringLiteral("Scheduled job")
                                                         : row.name,
                                      &err,
                                      /*target=*/QString(), /*parentSessionId=*/QString(),
                                      /*agent=*/QString(), /*agentPromptOverride=*/QString(),
                                      /*scheduleTargetRef=*/row.targetRef);
    if (sid.isEmpty()) {
        qWarning("jarvisd: scheduled job '%s' failed to create session: %s",
                 qPrintable(row.name), qPrintable(err));
        return QString();
    }
    QString prompt = row.prompt;
    if (!row.reportThread.isEmpty()) {
        prompt += QStringLiteral(
            "\n\n[Workflow report] When you finish this task, post a concise "
            "summary of the outcome to the user's Cindro inbox by calling the "
            "notify_user tool with title=\"%1\". Keep it to a few lines.")
            .arg(row.reportThread);
    }
    noteIntent(sid, prompt, QStringLiteral("schedule"), row.id); // E09.01: unattended
    if (!sendToSession(sid, prompt, {}, &err))
        qWarning("jarvisd: scheduled job '%s' send failed: %s",
                 qPrintable(row.name), qPrintable(err));
    // E15.01: no "Scheduled task started" push — the result reaches the user
    // through the NotificationRouter (briefing / digest), not as spam.
    return sid;
}

Response ControlServer::handleScheduleCreate(const Request &req)
{
    const QJsonObject p = req.params;
    // Accept either `cron` (5-field / "every Nm" / "at HH:MM") or `when` (alias).
    QString cronExpr = p.value(QStringLiteral("cron")).toString();
    if (cronExpr.isEmpty())
        cronExpr = p.value(QStringLiteral("when")).toString();
    const QString prompt = p.value(QStringLiteral("prompt")).toString();
    if (cronExpr.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("cron or when is required"));
    if (prompt.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("prompt is required"));

    const QString id = m_scheduler.create(
        p.value(QStringLiteral("name")).toString(), cronExpr, prompt,
        p.value(QStringLiteral("brain")).toString(),
        p.value(QStringLiteral("model")).toString(),
        p.value(QStringLiteral("profile")).toString(),
        p.value(QStringLiteral("enabled")).toBool(true),
        p.value(QStringLiteral("target")).toString(),
        p.value(QStringLiteral("report_thread")).toString(),
        p.value(QStringLiteral("token")).toString(),
        p.value(QStringLiteral("tz")).toString());
    if (id.isEmpty())
        return Response::failure(req.id, QStringLiteral("schedule_error"),
                                 m_scheduler.lastError());

    m_audit.record(QStringLiteral("schedule.create"), true, QStringLiteral("low"),
                   QStringLiteral("scheduled '%1' (%2)").arg(cronExpr, prompt.left(60)));
    QJsonObject result;
    result.insert(QStringLiteral("id"), id);
    return Response::success(req.id, result);
}

Response ControlServer::handleScheduleList(const Request &req)
{
    QJsonArray arr;
    for (const ScheduleRow &r : m_scheduler.list())
        arr.append(r.toJson());
    QJsonObject result;
    result.insert(QStringLiteral("schedules"), arr);
    return Response::success(req.id, result);
}

Response ControlServer::handleScheduleSetEnabled(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    const bool enabled = req.params.value(QStringLiteral("enabled")).toBool();
    if (!m_scheduler.setEnabled(id, enabled))
        return Response::failure(req.id, QStringLiteral("no_schedule"),
                                 QStringLiteral("unknown schedule: ") + id);
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response ControlServer::handleScheduleUpdate(const Request &req)
{
    // Partial update: a field is only changed when the caller's params object
    // actually contains that key (mirrors config.update's patch-style
    // convention above) — an omitted key leaves the stored value untouched.
    // `webhook_token` is never accepted here; it stays immutable once minted
    // (see handleScheduleWebhookToken).
    const QJsonObject p = req.params;
    const QString id = p.value(QStringLiteral("id")).toString();
    if (id.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("id is required"));

    auto opt = [&](const char *key) -> std::optional<QString> {
        const QLatin1String k(key);
        if (!p.contains(k))
            return std::nullopt;
        return p.value(k).toString();
    };

    // Accept either `cron` or `when` (alias) for the trigger, same as create —
    // and, to match handleScheduleCreate's EMPTINESS-based fallback exactly
    // (cronExpr.isEmpty() ? ... : ...) rather than opt()'s presence-based
    // check, so a caller that (like schedule.create callers already do)
    // sends both keys with `cron` blank and the real value in `when` doesn't
    // have the blank `cron` key block the `when` fallback and abort the
    // whole update on an unparseable empty trigger.
    QString cronCombined = p.value(QStringLiteral("cron")).toString();
    if (cronCombined.isEmpty())
        cronCombined = p.value(QStringLiteral("when")).toString();
    const std::optional<QString> cronExpr =
        cronCombined.isEmpty() ? std::nullopt : std::make_optional(cronCombined);

    if (!m_scheduler.update(id, opt("name"), cronExpr, opt("prompt"), opt("brain"),
                            opt("model"), opt("profile"), opt("target"),
                            opt("report_thread")))
        return Response::failure(req.id, QStringLiteral("schedule_error"),
                                 m_scheduler.lastError());

    m_audit.record(QStringLiteral("schedule.update"), true, QStringLiteral("low"),
                   QStringLiteral("updated schedule %1").arg(id));
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response ControlServer::handleScheduleRemove(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    if (!m_scheduler.remove(id))
        return Response::failure(req.id, QStringLiteral("no_schedule"),
                                 QStringLiteral("unknown schedule: ") + id);
    QJsonObject ok;
    ok.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, ok);
}

Response ControlServer::handleScheduleRunNow(const Request &req)
{
    // Fires the job immediately (even if disabled — pressing Run IS the
    // approval), without touching next_run. Both the GUI's Run button and the
    // TUI's "g" key call this; it previously didn't exist and always failed
    // with unknown_method.
    const QString id = req.params.value(QStringLiteral("id")).toString();
    const std::optional<QString> sid = m_scheduler.runNow(id);
    if (!sid)
        return Response::failure(req.id, QStringLiteral("no_schedule"),
                                 QStringLiteral("unknown schedule: ") + id);
    m_audit.record(QStringLiteral("schedule.run_now"), !sid->isEmpty(),
                   QStringLiteral("low"),
                   QStringLiteral("manually fired schedule %1").arg(id));
    QJsonObject result;
    result.insert(QStringLiteral("ok"), !sid->isEmpty());
    result.insert(QStringLiteral("session_id"), *sid);
    return Response::success(req.id, result);
}

Response ControlServer::handleScheduleWebhookToken(const Request &req)
{
    // Returns the stored per-workflow webhook bearer for `id` (empty for an
    // unknown id or a non-webhook workflow), plus its current `enabled` state.
    // Used ONLY by the webhook ingestion endpoint (fire_webhook() in
    // tools_workflows.py) to hmac-compare the presented bearer AND refuse to
    // fire a disabled webhook workflow even when the presented token is
    // otherwise valid — never surfaced in schedule.list / workflow_list
    // output. This method is also excluded from the phone/device channel (see
    // DeviceServer::dispatchAuthed) since the token itself is a durable,
    // portable credential that must never leave the daemon.
    const QString id = req.params.value(QStringLiteral("id")).toString();
    const std::optional<ScheduleRow> row = m_scheduler.get(id);
    QJsonObject result;
    result.insert(QStringLiteral("token"), row ? row->webhookToken : QString());
    result.insert(QStringLiteral("enabled"), row ? row->enabled : false);
    return Response::success(req.id, result);
}

// --- diff review: diff.* -----------------------------------------------------
// Git actions behind the GUI DiffReviewPanel's PillButtons and the TUI's
// /stage /commit /revert /openpr slash commands. Both frontends already sent
// these verbs; until now the daemon answered unknown_method and each client
// quietly degraded. Git-level failures come back as success{ok:false,message}
// (not Response::failure) so the clients render git's own text inline instead
// of a generic error path. Blocking QProcess in the handler follows the
// same synchronous-subprocess precedent as the outpost.exec proxy.

namespace {
Response diffResult(const Request &req, const jarvis::GitResult &r,
                    bool urlOnSuccess = false)
{
    QJsonObject o;
    o.insert(QStringLiteral("ok"), r.ok);
    if (urlOnSuccess && r.ok)
        o.insert(QStringLiteral("url"), r.output);
    else if (!r.output.isEmpty())
        o.insert(QStringLiteral("message"), r.output);
    return Response::success(req.id, o);
}
} // namespace

QString ControlServer::diffWorkdirFor(const QString &sessionId) const
{
    const QString mapped = m_sessionCwd.value(sessionId);
    return mapped.isEmpty() ? m_config.effectiveCwd() : mapped;
}

Response ControlServer::handleDiffStage(const Request &req)
{
    const QString path = req.params.value(QStringLiteral("path")).toString();
    if (path.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("path is required"));
    const QString wd =
        diffWorkdirFor(req.params.value(QStringLiteral("session_id")).toString());
    if (!jarvis::GitOps::isRepo(wd))
        return diffResult(req, {false, -1,
                                QStringLiteral("not a git repository: ") + wd});
    const jarvis::GitResult r = jarvis::GitOps::stage(wd, path);
    m_audit.record(QStringLiteral("diff.stage"), r.ok, QStringLiteral("low"),
                   QStringLiteral("git add %1 (in %2)").arg(path, wd));
    return diffResult(req, r);
}

Response ControlServer::handleDiffRevert(const Request &req)
{
    const QString path = req.params.value(QStringLiteral("path")).toString();
    if (path.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("path is required"));
    const QString wd =
        diffWorkdirFor(req.params.value(QStringLiteral("session_id")).toString());
    if (!jarvis::GitOps::isRepo(wd))
        return diffResult(req, {false, -1,
                                QStringLiteral("not a git repository: ") + wd});
    // Destroys local edits to the file — the GUI gates this behind an inline
    // approval and the TUI requires the explicit /revert <path>; audit high.
    const jarvis::GitResult r = jarvis::GitOps::revertFile(wd, path);
    m_audit.record(QStringLiteral("diff.revert"), r.ok, QStringLiteral("high"),
                   QStringLiteral("git checkout HEAD -- %1 (in %2)").arg(path, wd));
    return diffResult(req, r);
}

Response ControlServer::handleDiffCommit(const Request &req)
{
    const QString message = req.params.value(QStringLiteral("message")).toString();
    const QString wd =
        diffWorkdirFor(req.params.value(QStringLiteral("session_id")).toString());
    if (!jarvis::GitOps::isRepo(wd))
        return diffResult(req, {false, -1,
                                QStringLiteral("not a git repository: ") + wd});
    const jarvis::GitResult r = jarvis::GitOps::commit(wd, message);
    m_audit.record(QStringLiteral("diff.commit"), r.ok, QStringLiteral("medium"),
                   QStringLiteral("git commit (in %1): %2")
                       .arg(wd, message.left(60)));
    return diffResult(req, r);
}

Response ControlServer::handleDiffOpenPr(const Request &req)
{
    const QString title = req.params.value(QStringLiteral("title")).toString();
    const QString wd =
        diffWorkdirFor(req.params.value(QStringLiteral("session_id")).toString());
    if (!jarvis::GitOps::isRepo(wd))
        return diffResult(req, {false, -1,
                                QStringLiteral("not a git repository: ") + wd});
    const jarvis::GitResult r = jarvis::GitOps::openPr(wd, title);
    m_audit.record(QStringLiteral("diff.open_pr"), r.ok, QStringLiteral("medium"),
                   QStringLiteral("push + gh pr create (in %1): %2")
                       .arg(wd, title.left(60)));
    return diffResult(req, r, /*urlOnSuccess=*/true);
}

// --- TUI self-edit layout: tui.layout.* -------------------------------------

static QJsonArray tuiPagesToJson(const QVector<jarvis::TuiPageSpec> &pages)
{
    QJsonArray arr;
    for (const auto &p : pages) {
        QJsonObject o;
        o.insert(QStringLiteral("id"), p.id);
        o.insert(QStringLiteral("title"), p.title);
        o.insert(QStringLiteral("kind"), p.kind);
        o.insert(QStringLiteral("config"), p.config);
        o.insert(QStringLiteral("order"), p.order);
        arr.append(o);
    }
    return arr;
}

Response ControlServer::handleTuiLayoutList(const Request &req)
{
    QJsonObject result;
    result.insert(QStringLiteral("pages"), tuiPagesToJson(m_tuiLayoutStore.list()));
    return Response::success(req.id, result);
}

Response ControlServer::handleTuiLayoutAdd(const Request &req)
{
    jarvis::TuiPageSpec spec;
    spec.id = req.params.value(QStringLiteral("id")).toString();
    spec.title = req.params.value(QStringLiteral("title")).toString();
    spec.kind = req.params.value(QStringLiteral("kind")).toString();
    spec.config = req.params.value(QStringLiteral("config")).toObject();
    QString err;
    if (!m_tuiLayoutStore.addPage(spec, &err))
        return Response::failure(req.id, QStringLiteral("invalid_page"), err);
    broadcastTuiLayoutChanged();
    return Response::success(req.id, {{QStringLiteral("ok"), true}});
}

Response ControlServer::handleTuiLayoutEdit(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    const QJsonObject config = req.params.value(QStringLiteral("config")).toObject();
    QString err;
    if (!m_tuiLayoutStore.editPage(id, config, &err))
        return Response::failure(req.id, QStringLiteral("not_found"), err);
    broadcastTuiLayoutChanged();
    return Response::success(req.id, {{QStringLiteral("ok"), true}});
}

Response ControlServer::handleTuiLayoutRemove(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    QString err;
    if (!m_tuiLayoutStore.removePage(id, &err))
        return Response::failure(req.id, QStringLiteral("not_found"), err);
    broadcastTuiLayoutChanged();
    return Response::success(req.id, {{QStringLiteral("ok"), true}});
}

Response ControlServer::handleTuiLayoutReorder(const Request &req)
{
    QStringList order;
    for (const auto &v : req.params.value(QStringLiteral("order")).toArray())
        order << v.toString();
    QString err;
    if (!m_tuiLayoutStore.reorder(order, &err))
        return Response::failure(req.id, QStringLiteral("invalid_order"), err);
    broadcastTuiLayoutChanged();
    return Response::success(req.id, {{QStringLiteral("ok"), true}});
}

void ControlServer::broadcastTuiLayoutChanged()
{
    // Same shape as broadcastSessionOpened (ControlServer.cpp:4285) — a
    // global, non-session-scoped event every connected client hears.
    QJsonObject data;
    data.insert(QStringLiteral("pages"), tuiPagesToJson(m_tuiLayoutStore.list()));
    QJsonObject frame;
    frame.insert(QStringLiteral("v"), 1);
    frame.insert(QStringLiteral("event"), QStringLiteral("tui.layout.changed"));
    frame.insert(QStringLiteral("data"), data);
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
    for (QWebSocket *client : std::as_const(m_clients))
        client->sendTextMessage(payload);
    // Custom pages are part of the merged surface manifest too.
    broadcastUiManifestChanged();
}

// --- shared surface manifest: ui.manifest.* ----------------------------------

Response ControlServer::handleUiManifestGet(const Request &req)
{
    return Response::success(
        req.id, jarvis::UiManifest::merged(m_tuiLayoutStore.list(),
                                           m_commandStore.list()));
}

void ControlServer::broadcastUiManifestChanged()
{
    // Payload-free nudge: clients refetch ui.manifest.get (keeps the frame
    // tiny and avoids double-encoding the whole manifest on every change).
    QJsonObject frame;
    frame.insert(QStringLiteral("v"), 1);
    frame.insert(QStringLiteral("event"), QStringLiteral("ui.manifest.changed"));
    frame.insert(QStringLiteral("data"), QJsonObject{});
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
    for (QWebSocket *client : std::as_const(m_clients))
        client->sendTextMessage(payload);
}

// --- self-authored slash commands: command.* --------------------------------

static QJsonArray commandsToJson(const QVector<jarvis::CommandRow> &rows)
{
    QJsonArray arr;
    for (const auto &r : rows) {
        QJsonObject o;
        o.insert(QStringLiteral("name"), r.name);
        o.insert(QStringLiteral("description"), r.description);
        o.insert(QStringLiteral("action_kind"), r.actionKind);
        o.insert(QStringLiteral("action_target"), r.actionTarget);
        o.insert(QStringLiteral("self_authored"), r.selfAuthored);
        arr.append(o);
    }
    return arr;
}

Response ControlServer::handleCommandList(const Request &req)
{
    QJsonObject result;
    result.insert(QStringLiteral("commands"), commandsToJson(m_commandStore.list()));
    return Response::success(req.id, result);
}

Response ControlServer::handleCommandCreate(const Request &req)
{
    const QString name = req.params.value(QStringLiteral("name")).toString();
    const QString description = req.params.value(QStringLiteral("description")).toString();
    const QString actionKind = req.params.value(QStringLiteral("action_kind")).toString();
    const QString actionTarget = req.params.value(QStringLiteral("action_target")).toString();
    const QString body = req.params.value(QStringLiteral("body")).toString();
    // Authored through the create_slash_command MCP tool -> self_authored.
    if (!m_commandStore.create(name, description, actionKind, actionTarget, body,
                               /*selfAuthored=*/true))
        return Response::failure(req.id, QStringLiteral("invalid_command"),
                                 QStringLiteral("name collides with a built-in, already "
                                                "exists, or has an invalid action_kind"));
    broadcastUiManifestChanged(); // custom commands are part of the manifest
    return Response::success(req.id, {{QStringLiteral("ok"), true}});
}

Response ControlServer::handleCommandRemove(const Request &req)
{
    const QString name = req.params.value(QStringLiteral("name")).toString();
    if (!m_commandStore.remove(name))
        return Response::failure(req.id, QStringLiteral("not_found"),
                                 QStringLiteral("no such command"));
    broadcastUiManifestChanged();
    return Response::success(req.id, {{QStringLiteral("ok"), true}});
}

Response ControlServer::handleCommandInvoke(const Request &req)
{
    const QString name = req.params.value(QStringLiteral("name")).toString();
    const auto row = m_commandStore.get(name);
    if (!row)
        return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("no such command"));
    const QString argsText = req.params.value(QStringLiteral("args")).toString();
    QJsonObject result;
    if (row->actionKind == QStringLiteral("prompt")) {
        QString prompt = row->body;
        prompt.replace(QStringLiteral("{{ARGS}}"), argsText);
        result.insert(QStringLiteral("prompt"), prompt);
    } else if (row->actionKind == QStringLiteral("mcp_tool")) {
        // EXECUTE the tool (previously this only echoed the name back and
        // both frontends notified "dispatch is a fast-follow"). The target is
        // a bare tool name, so try every enabled server — built-in
        // computer-use first, where self-authored tools live — and keep the
        // last error when none succeeds. JSON-object args pass through
        // verbatim; free text rides as {"args": "<text>"}.
        QJsonObject toolArgs;
        const QJsonDocument doc = QJsonDocument::fromJson(argsText.toUtf8());
        if (doc.isObject())
            toolArgs = doc.object();
        else if (!argsText.trimmed().isEmpty())
            toolArgs.insert(QStringLiteral("args"), argsText);

        jarvis::McpCallResult call;
        call.error = QStringLiteral("no enabled MCP server");
        QVector<McpServerRow> servers = m_mcp->list();
        std::stable_sort(servers.begin(), servers.end(),
                         [](const McpServerRow &a, const McpServerRow &b) {
                             return (a.id == McpRegistry::builtinId()) >
                                    (b.id == McpRegistry::builtinId());
                         });
        for (const McpServerRow &srv : servers) {
            if (!srv.enabled)
                continue;
            call = McpRegistry::callTool(srv, row->actionTarget, toolArgs);
            if (call.ok)
                break;
        }
        m_audit.record(QStringLiteral("command.invoke"), call.ok,
                       QStringLiteral("medium"),
                       QStringLiteral("/%1 -> mcp_tool %2").arg(name, row->actionTarget));
        result.insert(QStringLiteral("mcp_tool"), row->actionTarget);
        result.insert(QStringLiteral("executed"), true);
        result.insert(QStringLiteral("ok"), call.ok);
        result.insert(QStringLiteral("output"), call.ok ? call.content : call.error);
    } else {
        // EXECUTE the script (same "was vapor" story as mcp_tool). Targets
        // resolve ONLY under <commands>/scripts/ with the diff.* containment
        // guard, and an explicit trust-policy deny blocks execution — the
        // user's explicit /invoke answers any "ask".
        result.insert(QStringLiteral("shell"), row->actionTarget);
        result.insert(QStringLiteral("executed"), true);
        const TrustDecision d =
            m_trustPolicies.evaluate(QStringLiteral("command.shell"), name);
        if (d.action == QStringLiteral("deny")) {
            m_audit.record(QStringLiteral("command.invoke"), false,
                           QStringLiteral("high"),
                           QStringLiteral("DENIED shell /%1 (policy %2)")
                               .arg(name, d.ruleId));
            result.insert(QStringLiteral("ok"), false);
            result.insert(QStringLiteral("output"),
                          QStringLiteral("blocked by trust policy (deny)"));
            return Response::success(req.id, result);
        }
        if (!jarvis::GitOps::pathInside(row->actionTarget)) {
            result.insert(QStringLiteral("ok"), false);
            result.insert(QStringLiteral("output"),
                          QStringLiteral("script path escapes the scripts dir: ")
                              + row->actionTarget);
            return Response::success(req.id, result);
        }
        const QString scriptPath = QDir(m_commandStore.dir())
                                       .filePath(QStringLiteral("scripts/") + row->actionTarget);
        const QFileInfo fi(scriptPath);
        if (!fi.exists()) {
            result.insert(QStringLiteral("ok"), false);
            result.insert(QStringLiteral("output"),
                          QStringLiteral("script not found: ") + scriptPath);
            return Response::success(req.id, result);
        }
        QString prog = scriptPath;
        QStringList shArgs;
        if (!fi.isExecutable()) {
#ifdef Q_OS_WIN
            prog = QStringLiteral("cmd");
            shArgs << QStringLiteral("/c") << scriptPath;
#else
            prog = QStringLiteral("/bin/sh");
            shArgs << scriptPath;
#endif
        }
        if (!argsText.trimmed().isEmpty())
            shArgs << argsText; // one argv entry — the script parses further
        const jarvis::GitResult r =
            jarvis::GitOps::run(m_config.effectiveCwd(), prog, shArgs, 30000);
        m_audit.record(QStringLiteral("command.invoke"), r.ok,
                       QStringLiteral("high"),
                       QStringLiteral("shell /%1 -> %2").arg(name, row->actionTarget));
        result.insert(QStringLiteral("ok"), r.ok);
        result.insert(QStringLiteral("exit_code"), r.exitCode);
        result.insert(QStringLiteral("output"), r.output);
    }
    return Response::success(req.id, result);
}

QString ControlServer::outpostPort()
{
    return qEnvironmentVariable("OUTPOST_MCP_PORT", QStringLiteral("8798"));
}

QJsonObject ControlServer::outpostHttp(const QString &httpMethod, const QString &path,
                                       const QJsonObject &body, bool *reachable,
                                       int localTimeoutMs)
{
    // The operator credential is separate from the model-facing MCP bearer.
    // OUTPOST_CONFIG_DIR / OUTPOST_MCP_PORT mirror outpost_mcp/config.py's
    // own env overrides (used by its test suite) so a shared harness that sets them
    // before starting BOTH the daemon and outpost-mcp keeps this proxy in sync with
    // wherever outpost-mcp is actually listening / reading its token from.
    QString configDir = qEnvironmentVariable("OUTPOST_CONFIG_DIR");
    if (configDir.isEmpty())
        configDir = QDir::homePath() + QStringLiteral("/.config/jarvis");
    QString token;
    {
        QFile f(configDir + QStringLiteral("/admin/outpost_operator_token"));
        if (f.open(QIODevice::ReadOnly | QIODevice::Text)) {
            token = QString::fromUtf8(f.readAll()).trimmed();
            f.close();
        }
    }
    QNetworkAccessManager nam;
    QNetworkRequest rq(QUrl(QStringLiteral("http://127.0.0.1:%1%2").arg(outpostPort(), path)));
    rq.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    if (!token.isEmpty())
        rq.setRawHeader("Authorization", QByteArray("Bearer ") + token.toUtf8());
    const QByteArray data = QJsonDocument(body).toJson(QJsonDocument::Compact);
    QNetworkReply *reply = (httpMethod == QStringLiteral("GET"))
        ? nam.get(rq) : nam.post(rq, data);

    // Multi-step Outpost/Proxmox flows still wait here (E43.04 converted the
    // plain outpost.* proxies to async). While this waits, other clients are
    // served by the loop; another blocking flow is QUEUED (dispatchRequest), so
    // waits never stack inside each other.
    QEventLoop loop;
    QTimer::singleShot(localTimeoutMs, &loop, &QEventLoop::quit);
    connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
    ++m_outpostNestDepth;
    loop.exec();
    --m_outpostNestDepth;
    if (m_outpostNestDepth == 0 && !m_outpostQueue.isEmpty())
        QTimer::singleShot(0, this, &ControlServer::drainOutpostQueue);
    if (!reply->isFinished()) {
        reply->abort();
        reply->deleteLater();
        if (reachable) *reachable = false;
        return {};
    }
    const QNetworkReply::NetworkError nerr = reply->error();
    const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
    const QByteArray resp = reply->readAll();
    reply->deleteLater();
    if (status == 0 && nerr != QNetworkReply::NoError) {
        if (reachable) *reachable = false;
        return {};
    }
    if (reachable) *reachable = true;
    const QJsonDocument d = QJsonDocument::fromJson(resp);
    return d.isObject() ? d.object() : QJsonObject();
}

void ControlServer::setReplyCtx(QWebSocket *socket, const Request &req, const QString &actor)
{
    m_replyCtx = {socket, req, actor, {}};
}

void ControlServer::completeDeferred(const ReplyCtx &ctx, const Response &respIn)
{
    if (ctx.nativeReply) {
        ctx.nativeReply(respIn);
        return;
    }
    Response resp = respIn;
    resp.id = ctx.req.id;
    if (isAuthorityMutation(ctx.req.method))
        auditRpc(ctx.req, resp, ctx.actor);
    idempotentStore(ctx.actor, ctx.req, resp);
    if (ctx.socket)
        ctx.socket->sendTextMessage(
            QString::fromUtf8(QJsonDocument(resp.toJson()).toJson(QJsonDocument::Compact)));
}

bool ControlServer::isBlockingOutpostFamily(const QString &method)
{
    return method == QStringLiteral("outpost.install_workload")
           || method == QStringLiteral("outpost.install_dashboard")
           || method == QStringLiteral("proxmoxop.tool")
           || method.startsWith(QStringLiteral("proxmox."));
}

void ControlServer::drainOutpostQueue()
{
    if (m_outpostNestDepth > 0 || m_outpostQueue.isEmpty())
        return;
    const ReplyCtx next = m_outpostQueue.takeFirst();
    QTimer::singleShot(0, this, [this, next] {
        ActorScope scope(this, next.actor);
        setReplyCtx(next.socket, next.req, next.actor);
        const Response r = dispatchRequest(next.socket, next.req);
        if (!r.deferred)
            completeDeferred(next, r);
        drainOutpostQueue();
    });
}

void ControlServer::outpostHttpAsync(const QString &httpMethod, const QString &path,
                                     const QJsonObject &body, int timeoutMs,
                                     std::function<void(bool, QJsonObject)> cb)
{
    QString configDir = qEnvironmentVariable("OUTPOST_CONFIG_DIR");
    if (configDir.isEmpty())
        configDir = QDir::homePath() + QStringLiteral("/.config/jarvis");
    QString token;
    {
        QFile f(configDir + QStringLiteral("/admin/outpost_operator_token"));
        if (f.open(QIODevice::ReadOnly | QIODevice::Text))
            token = QString::fromUtf8(f.readAll()).trimmed();
    }
    if (!m_nam)
        m_nam = new QNetworkAccessManager(this);
    QNetworkRequest rq(QUrl(QStringLiteral("http://127.0.0.1:%1%2").arg(outpostPort()).arg(path)));
    rq.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    rq.setTransferTimeout(timeoutMs);
    if (!token.isEmpty())
        rq.setRawHeader("Authorization", QByteArray("Bearer ") + token.toUtf8());
    const QByteArray data = QJsonDocument(body).toJson(QJsonDocument::Compact);
    QNetworkReply *reply = httpMethod == QStringLiteral("GET") ? m_nam->get(rq) : m_nam->post(rq, data);
    connect(reply, &QNetworkReply::finished, this, [reply, cb] {
        reply->deleteLater();
        const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
        if (status == 0 && reply->error() != QNetworkReply::NoError) {
            cb(false, QJsonObject());
            return;
        }
        const QJsonDocument d = QJsonDocument::fromJson(reply->readAll());
        cb(true, d.isObject() ? d.object() : QJsonObject());
    });
}

// E43.04: the plain outpost.* proxies answer from a network callback — the
// main thread never waits, so every other client stays live meanwhile.
Response ControlServer::outpostProxyAsync(const Request &req, const QString &httpMethod,
                                          const QString &path, const QJsonObject &body,
                                          int timeoutMs, const QString &auditName,
                                          const QString &risk, const QString &auditSummary,
                                          bool remote, bool auditNeedsRemoteOk)
{
    const ReplyCtx ctx = m_replyCtx;
    if (ctx.req.id != req.id || ctx.req.method != req.method) {
        // Called outside the dispatcher (no reply target): keep the blocking path.
        bool ok = false;
        const QJsonObject r = outpostHttp(httpMethod, path, body, &ok, timeoutMs);
        m_audit.record(auditName, ok && (!auditNeedsRemoteOk || r.value(QStringLiteral("ok")).toBool()),
                       risk, auditSummary, QString(), remote);
        if (!ok)
            return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                     QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
        return Response::success(req.id, r);
    }
    outpostHttpAsync(httpMethod, path, body, timeoutMs,
                     [this, ctx, auditName, risk, auditSummary, remote, auditNeedsRemoteOk](bool ok, QJsonObject r) {
        ActorScope scope(this, ctx.actor);
        m_audit.record(auditName, ok && (!auditNeedsRemoteOk || r.value(QStringLiteral("ok")).toBool()),
                       risk, auditSummary, QString(), remote);
        if (ok && ctx.req.method == QStringLiteral("outpost.list"))
            m_outpostMachinesCache = r.value(QStringLiteral("machines")).toArray();
        completeDeferred(ctx, ok ? Response::success(ctx.req.id, r)
                                 : Response::failure(ctx.req.id, QStringLiteral("outpost_unreachable"),
                                                     QStringLiteral("outpost-mcp (:%1) unreachable")
                                                         .arg(outpostPort())));
    });
    return Response::deferredReply(req.id);
}


Response ControlServer::handleFleetRoute(const Request &req, const QString &sessionId)
{
    const auto fail = [&](const QString &code, const QString &message) {
        return Response::failure(req.id, code, message);
    };
    if (m_outpostNestDepth > 0)
        return fail(QStringLiteral("outpost_busy"), QStringLiteral("Outpost is handling another request"));
    const auto p = req.params;
    const QString botId = sessionId.isEmpty() ? p.value(QStringLiteral("bot_id")).toString() : botOf(sessionId);
    const auto bot = m_team.bot(botId);
    // A temporary worker cannot inherit fleet access simply by naming a parent.
    if (!bot || bot->id != botId || bot->archived || bot->kind == QStringLiteral("worker") || m_policy.corrupt() ||
        m_emergency.isEngaged())
        return fail(QStringLiteral("forbidden"), QStringLiteral("Fleet routing requires an active bot with explicit grants"));
    FleetRoute request;
    request.capability = p.value(QStringLiteral("capability")).toString();
    request.requiredMachine = p.value(QStringLiteral("machine_id")).toString();
    request.affinity = p.value(QStringLiteral("affinity")).toString();
    request.group = p.value(QStringLiteral("group")).toString();
    request.minimumHeadroom = p.value(QStringLiteral("minimum_headroom")).toDouble();
    if ((!request.group.isEmpty() && !isFleetGroup(request.group)) ||
        (p.contains(QStringLiteral("minimum_headroom")) && !p.value(QStringLiteral("minimum_headroom")).isDouble()) ||
        request.minimumHeadroom < 0 || request.minimumHeadroom > 1)
        return fail(QStringLiteral("bad_request"), QStringLiteral("Choose a known fleet group and headroom between 0 and 1"));
    bool reachable = false;
    const auto payload = outpostHttp(QStringLiteral("GET"), QStringLiteral("/api/fleet"), {}, &reachable, 4000);
    if (!reachable || !payload.value(QStringLiteral("machines")).isArray())
        return fail(QStringLiteral("outpost_unreachable"), QStringLiteral("The authenticated fleet inventory is unavailable"));
    const auto currentBot = m_team.bot(botId);
    if (m_emergency.isEngaged() || m_policy.corrupt() || !currentBot || currentBot->archived ||
        currentBot->kind == QStringLiteral("worker"))
        return fail(QStringLiteral("forbidden"), QStringLiteral("Fleet routing is no longer authorized"));

    const auto ctx = buildPolicyContext();
    request.nowMs = ctx.nowMs;
    const auto grants = ctx.grants.value(botId);
    const QString prefix = botId + QLatin1Char(':');
    if (!ctx.revoked.contains(prefix + QStringLiteral("*"))) {
        for (auto grant = grants.cbegin(); grant != grants.cend(); ++grant) {
            if (grant.key().startsWith(QStringLiteral("fleet:")) && !ctx.revoked.contains(prefix + grant.key()))
                request.grants.insert(grant.key().mid(6), grant.value());
        }
    }
    const auto machines = payload.value(QStringLiteral("machines")).toArray();
    const QString machineName = p.value(QStringLiteral("machine")).toString();
    if (!machineName.isEmpty()) {
        const auto exact = lookupFleetMachine(machines, machineName);
        if (exact.isEmpty())
            return fail(QStringLiteral("fleet_unavailable"), QStringLiteral("No enrolled machine matches this request"));
        request.requiredMachine = exact.value(QStringLiteral("id")).toString();
    }
    QJsonArray candidates;
    for (const auto &item : machines) {
        const auto machine = item.toObject();
        const QString domain = machine.value(QStringLiteral("domain")).toString();
        CanonicalAction action;
        action.tool = QStringLiteral("fleet.route");
        action.target = QStringLiteral("machine:") + machine.value(QStringLiteral("id")).toString();
        action.actor = botId;
        action.actorKind = QStringLiteral("agent");
        action.actorDomain = currentBot->trustDomain;
        action.dataDomain = domain;
        action.stage = currentBot->stage;
        action.channel = QStringLiteral("gateway");
        if (!domain.isEmpty() && PolicyEngine::decide(action, ctx).decision == QStringLiteral("allow"))
            candidates.append(machine);
    }
    const auto selected = selectFleetMachine(candidates, request);
    if (selected.isEmpty())
        return fail(QStringLiteral("fleet_unavailable"), QStringLiteral("No authorized healthy machine matches this request"));
    m_audit.record(QStringLiteral("fleet.route"), true, QStringLiteral("low"),
                   selected.value(QStringLiteral("id")).toString(), sessionId);
    return Response::success(req.id, {{QStringLiteral("machine"), selected}});
}

Response ControlServer::handleOutpostList(const Request &req)
{
    return outpostProxyAsync(req, QStringLiteral("GET"), QStringLiteral("/api/machines"), {}, 30000,
                             QStringLiteral("outpost.list"), QStringLiteral("low"),
                             QStringLiteral("listed outpost machines"), false);
}

Response ControlServer::handleOutpostPairStart(const Request &req)
{
    QJsonObject body;
    body.insert(QStringLiteral("name"), req.params.value(QStringLiteral("name")).toString());
    body.insert(QStringLiteral("os_hint"), req.params.value(QStringLiteral("os_hint")).toString());
    return outpostProxyAsync(req, QStringLiteral("POST"), QStringLiteral("/api/pair/start"), body, 30000,
                             QStringLiteral("outpost.pair_start"), QStringLiteral("medium"),
                             QStringLiteral("started outpost pairing"), false);
}

Response ControlServer::handleOutpostPairStatus(const Request &req)
{
    const QString bid = req.params.value(QStringLiteral("bootstrap_id")).toString();
    return outpostProxyAsync(req, QStringLiteral("GET"), QStringLiteral("/api/pair/status/%1").arg(bid), {},
                             30000, QStringLiteral("outpost.pair_status"), QStringLiteral("low"),
                             QStringLiteral("polled outpost pairing"), false);
}

Response ControlServer::handleOutpostExec(const Request &req, bool remote)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    const QString cmd = req.params.value(QStringLiteral("cmd")).toString();
    if (machine.trimmed().isEmpty() || cmd.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine and cmd are required"));
    // E24.08: Outpost exec goes through the policy — no full trust by default.
    // The user's own command (admin / device) still meets deny rules and stop
    // switches; an agent's command also needs an allow rule or a bound approval.
    {
        CanonicalAction a;
        a.tool = QStringLiteral("outpost.exec");
        a.target = QStringLiteral("machine:") + machine;
        a.args = QJsonObject{{QStringLiteral("command"), cmd}};
        const QString actor = currentActor();
        const bool human = actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"));
        if (human) {
            a.actor = QStringLiteral("you");
            a.actorKind = QStringLiteral("user");
        } else {
            a.actor = QStringLiteral("cindro");
        }
        const Decision d = decideAction(a, req.params.value(QStringLiteral("session_id")).toString());
        if (d.decision == QStringLiteral("deny"))
            return Response::failure(req.id, QStringLiteral("policy_denied"),
                                     QStringLiteral("policy denies this command (%1): %2").arg(d.ruleIds.join(QLatin1Char(',')), d.reason));
        if (!human && d.decision == QStringLiteral("ask")) {
            const QString aid = req.params.value(QStringLiteral("approval_id")).toString();
            const auto row = aid.isEmpty() || !m_approvalStore.isOpen() ? std::optional<ApprovalRow>() : m_approvalStore.get(aid);
            const QJsonObject b = row ? row->payload.value(QStringLiteral("binding")).toObject() : QJsonObject();
            if (!row || row->state != QStringLiteral("allow") || row->consumed
                || b.value(QStringLiteral("action_hash")).toString() != a.hash()) {
                const QString nid = registerAsk(QStringLiteral("ask"), QStringLiteral("outpost"), req.params.value(QStringLiteral("session_id")).toString(),
                                                QStringLiteral("Run on %1: %2").arg(machine, cmd.left(300)),
                                                QJsonArray{QStringLiteral("Allow"), QStringLiteral("Deny")}, QStringLiteral("high"),
                                                QJsonObject{{QStringLiteral("binding"), QJsonObject{{QStringLiteral("action"), a.toJson()},
                                                                                                    {QStringLiteral("action_hash"), a.hash()},
                                                                                                    {QStringLiteral("actor"), a.actor},
                                                                                                    {QStringLiteral("policy_rev"), d.policyRev}}},
                                                            {QStringLiteral("card"), PolicyEngine::approvalCard(a, d)}},
                                                600000);
                QJsonObject r{{QStringLiteral("needs_approval"), true}, {QStringLiteral("approval_id"), nid},
                              {QStringLiteral("reason"), d.reason}};
                return Response::failure(req.id, QStringLiteral("needs_approval"),
                                         QStringLiteral("this command needs the user's approval (%1); retry with approval_id once approved").arg(nid));
            }
            m_approvalStore.consume(aid);
        }
    }
    const double timeoutSec = req.params.value(QStringLiteral("timeout")).toDouble(0);
    QJsonObject body;
    body.insert(QStringLiteral("machine"), machine);
    body.insert(QStringLiteral("cmd"), cmd);
    if (req.params.contains(QStringLiteral("timeout")))
        body.insert(QStringLiteral("timeout"), timeoutSec);
    if (req.params.contains(QStringLiteral("shell")))
        body.insert(QStringLiteral("shell"), req.params.value(QStringLiteral("shell")).toString());
    // Local wait outlasts the caller's remote timeout (+slack), 60 s floor,
    // 10-min ceiling. E43.04: answered from the network callback — the daemon
    // keeps serving every other client while a long remote step runs.
    const int localMs = int(qBound(60000.0, (timeoutSec + 10) * 1000.0, 600000.0));
    return outpostProxyAsync(req, QStringLiteral("POST"), QStringLiteral("/api/exec"), body, localMs,
                             QStringLiteral("outpost.exec"), QStringLiteral("high"),
                             QStringLiteral("outpost %1: %2").arg(machine, cmd.left(80)), remote,
                             /*auditNeedsRemoteOk=*/true);
}

Response ControlServer::handleOutpostScreenshot(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    if (machine.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine is required"));
    QJsonObject body;
    body.insert(QStringLiteral("machine"), machine);
    return outpostProxyAsync(req, QStringLiteral("POST"), QStringLiteral("/api/screenshot"), body, 60000,
                             QStringLiteral("outpost.screenshot"), QStringLiteral("medium"),
                             QStringLiteral("outpost screenshot %1").arg(machine), false,
                             /*auditNeedsRemoteOk=*/true);
}

Response ControlServer::handleOutpostRevoke(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    if (machine.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine is required"));
    QJsonObject body;
    body.insert(QStringLiteral("machine"), machine);
    return outpostProxyAsync(req, QStringLiteral("POST"), QStringLiteral("/api/revoke"), body, 30000,
                             QStringLiteral("outpost.revoke"), QStringLiteral("low"),
                             QStringLiteral("revoked outpost machine %1").arg(machine), false);
}

// --- Proxmox workload manager: install + status/report/restart/blocklist ---
// Everything here proxies to a paired machine through outpost.exec — the same
// primitive outpost.* itself uses (no new transport). handleProxmoxRestartVm
// is the ONLY code path in this whole feature that runs `qm reboot`; it is
// reachable only from a UI-triggered RPC call, never from the scheduled
// agent's own tool catalog (which never registers a restart tool at all —
// see proxmox-mcp/tools_proxmox.py).

QJsonObject ControlServer::execOnMachine(const QString &machine, const QString &cmd,
                                         double timeoutSec, bool *reachable)
{
    QJsonObject body;
    body.insert(QStringLiteral("machine"), machine);
    body.insert(QStringLiteral("cmd"), cmd);
    body.insert(QStringLiteral("timeout"), timeoutSec);
    // Local wait outlasts the remote timeout (+slack), 60s floor — so the long
    // Proxmox install steps (180s/300s) aren't cut off client-side mid-run.
    const int localMs = qMax(60000, int((timeoutSec + 10) * 1000));
    return outpostHttp(QStringLiteral("POST"), QStringLiteral("/api/exec"), body,
                       reachable, localMs);
}

QJsonObject ControlServer::writeRemoteFile(const QString &machine, const QString &path,
                                           const QByteArray &content, const QString &mode,
                                           bool *reachable)
{
    const QString dir = QFileInfo(path).path();
    const QString b64 = QString::fromLatin1(content.toBase64());
    const QString cmd = QStringLiteral(
        "install -d -m700 '%1' && printf '%2' | base64 -d > '%3' && chmod %4 '%3'")
        .arg(dir, b64, path, mode);
    return execOnMachine(machine, cmd, 20.0, reachable);
}

Response ControlServer::handleOutpostInstallWorkload(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    if (machine.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine is required"));

    // Preflight: refuse to install onto anything that isn't actually a
    // Proxmox host, with a clear error instead of a half-deployed mess.
    bool ok = false;
    QJsonObject r = execOnMachine(machine, QStringLiteral("command -v qm && command -v pvesh"),
                                  15.0, &ok);
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!r.value(QStringLiteral("ok")).toBool())
        return Response::failure(req.id, QStringLiteral("not_a_proxmox_host"),
                                 QStringLiteral("'%1' has no qm/pvesh on PATH — is this a "
                                               "Proxmox host?").arg(machine));

    // Seed config.toml, an empty blocklist (all VMs in scope by default —
    // the user explicitly chose include-all + a configurable blocklist over
    // an allowlist), and the two secrets this install flow is the first-ever
    // place in the codebase to push to a remote machine.
    const QString mistralKey = m_settings.apiKey(QStringLiteral("mistral"));
    const QString trackerToken = readYamlFlatKey(
        QDir::homePath() + QStringLiteral("/.project-tracker/config.yaml"),
        QStringLiteral("bearer_token"));
    if (mistralKey.isEmpty())
        return Response::failure(req.id, QStringLiteral("no_mistral_key"),
                                 QStringLiteral("no Mistral API key configured locally — the "
                                               "always-on agent needs one to keep running "
                                               "when your laptop is off"));

    QJsonObject jarvisSecrets;
    jarvisSecrets.insert(QStringLiteral("mistral"), mistralKey);
    QByteArray tokenBytes(32, '\0');
    for (char &b : tokenBytes)
        b = static_cast<char>(QRandomGenerator::system()->bounded(256));
    const QString mcpToken = QString::fromLatin1(tokenBytes.toHex());
    const QByteArray configToml = QStringLiteral(
        "node = \"pve\"\ncheck_interval_minutes = 5\ncooldown_minutes = 15\n"
        "reserve_cores = 2\nreserve_mem_mb = 4096\nbump_step_cores = 2\n"
        "bump_step_mem_mb = 2048\nmax_cores_per_vm = 16\nmax_mem_mb_per_vm = 32768\n"
        "cpu_congested_pct = 85.0\nmem_congested_pct = 90.0\n"
        "project_tracker_agent_name = \"proxmox-%1\"\n"
        "project_tracker_project_id = \"proj-jarvis\"\n"
        "project_tracker_url = \"http://100.114.201.41:8790/mcp\"\n").arg(machine).toUtf8();

    // Each write is checked for BOTH transport reachability AND exec-level
    // success (r["ok"]) — a base64-decode/chmod failure on the remote host
    // must not be reported as a successful install. Stops at the first
    // failure instead of firing all five writes regardless.
    struct RemoteFile { QString path, mode; QByteArray content; };
    std::vector<RemoteFile> files = {
        {QStringLiteral("/etc/jarvis-proxmox-agent/jarvisd/secrets.json"), QStringLiteral("600"),
         QJsonDocument(jarvisSecrets).toJson(QJsonDocument::Compact)},
        {QStringLiteral("/etc/jarvis-proxmox-agent/project_tracker_token"), QStringLiteral("600"),
         trackerToken.toUtf8()},
        // proxmox-mcp's own inbound bearer + config/blocklist (world-
        // unreadable dir, 0600/0644 files) — same writer, plain text here.
        {QStringLiteral("/etc/jarvis-proxmox-agent/mcp_token"), QStringLiteral("600"),
         mcpToken.toUtf8()},
        {QStringLiteral("/etc/jarvis-proxmox-agent/config.toml"), QStringLiteral("644"), configToml},
        {QStringLiteral("/etc/jarvis-proxmox-agent/blocklist.json"), QStringLiteral("644"),
         QByteArrayLiteral("{\"vmids\":[]}")},
    };
    // GitHub auth for the two pull-from-GitHub steps below — the repo is
    // PRIVATE, so anonymous clone/release-download fails. The token rides in
    // a 0600 file read by a GIT_ASKPASS helper (never in argv, so never
    // visible in `ps`). Without a locally-configured "github" API key the
    // steps still run anonymously (works only if the repo goes public).
    const QString ghToken = m_settings.apiKey(QStringLiteral("github"));
    if (!ghToken.isEmpty()) {
        files.push_back({QStringLiteral("/etc/jarvis-proxmox-agent/github_token"),
                         QStringLiteral("600"), ghToken.toUtf8()});
        files.push_back({QStringLiteral("/etc/jarvis-proxmox-agent/git-askpass.sh"),
                         QStringLiteral("755"),
                         QByteArrayLiteral("#!/bin/sh\ncat /etc/jarvis-proxmox-agent/github_token\n")});
    }
    for (const auto &f : files) {
        bool wok = false;
        const QJsonObject wr = writeRemoteFile(machine, f.path, f.content, f.mode, &wok);
        const bool wsuccess = wok && wr.value(QStringLiteral("ok")).toBool();
        if (!wsuccess) {
            m_audit.record(QStringLiteral("outpost.install_workload"), false, QStringLiteral("high"),
                           QStringLiteral("installing proxmox workload manager onto %1 failed "
                                         "writing %2").arg(machine, f.path));
            if (!wok)
                return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                         QStringLiteral("outpost-mcp (:%1) unreachable")
                                             .arg(outpostPort()));
            return Response::failure(req.id, QStringLiteral("install_failed"),
                                     QStringLiteral("failed writing %1 to %2: %3")
                                         .arg(f.path, machine,
                                              wr.value(QStringLiteral("error")).toString()));
        }
    }

    // From here on, every step is a plain outpost.exec shell command (small
    // text/commands — no size problem like a binary transfer would be). A
    // shared helper avoids repeating the ok/r["ok"] double-check + audit +
    // failure-Response boilerplate for each one.
    auto runStep = [&](const QString &label, const QString &cmd,
                       double timeoutSec) -> std::optional<Response> {
        bool sok = false;
        const QJsonObject sr = execOnMachine(machine, cmd, timeoutSec, &sok);
        const bool ssuccess = sok && sr.value(QStringLiteral("ok")).toBool();
        m_audit.record(QStringLiteral("outpost.install_workload"), ssuccess, QStringLiteral("high"),
                       QStringLiteral("installing proxmox workload manager onto %1: %2")
                           .arg(machine, label));
        if (!sok)
            return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                     QStringLiteral("outpost-mcp (:%1) unreachable")
                                         .arg(outpostPort()));
        if (!ssuccess) {
            // The agent's "error" field is often empty for a plain non-zero
            // exit — the actual reason (git/curl/pip stderr) is in "output".
            QString why = sr.value(QStringLiteral("error")).toString();
            const QString tail =
                sr.value(QStringLiteral("output")).toString().right(400).trimmed();
            if (!tail.isEmpty())
                why = why.isEmpty() ? tail : why + QStringLiteral(" — ") + tail;
            return Response::failure(req.id, QStringLiteral("install_failed"),
                                     QStringLiteral("%1 failed on %2: %3")
                                         .arg(label, machine, why));
        }
        return std::nullopt;
    };

    // 1. Deploy proxmox-mcp: a shallow, sparse clone (just this one directory,
    // not the whole monorepo) + its own venv. Idempotent — re-running the
    // install just re-syncs the checkout and re-installs into the same venv.
    if (auto fail = runStep(QStringLiteral("deploy proxmox-mcp"), QStringLiteral(
            "set -e; "
            "install -d -m755 /opt/jarvis-proxmox-agent; "
            "cd /opt/jarvis-proxmox-agent; "
            // Fail fast with git's real error instead of hanging on a
            // username prompt when the token is missing/wrong.
            "export GIT_TERMINAL_PROMPT=0; "
            "REPO_URL=https://github.com/CrazyMan28/jarvis.git; "
            "if [ -s /etc/jarvis-proxmox-agent/github_token ]; then "
            "  export GIT_ASKPASS=/etc/jarvis-proxmox-agent/git-askpass.sh; "
            "  REPO_URL=https://x-access-token@github.com/CrazyMan28/jarvis.git; "
            "fi; "
            "if [ ! -d src/.git ]; then "
            "  rm -rf src; "
            "  git clone --filter=blob:none --sparse --depth 1 --branch main "
            "    \"$REPO_URL\" src; "
            "  git -C src sparse-checkout set proxmox-mcp; "
            "else "
            "  git -C src remote set-url origin \"$REPO_URL\"; "
            "  git -C src fetch --depth 1 origin main && git -C src reset --hard origin/main; "
            "fi; "
            "python3 -m venv /opt/jarvis-proxmox-agent/proxmox-mcp/.venv; "
            "/opt/jarvis-proxmox-agent/proxmox-mcp/.venv/bin/pip install -q "
            "  /opt/jarvis-proxmox-agent/src/proxmox-mcp"), 180.0))
        return *fail;

    // 2. Fetch the latest release AppImage (the CI-pinned build environment's
    // glibc baseline is what makes this portable to an arbitrary paired
    // machine — see docs/PROXMOX_WORKLOAD_MANAGER.md) and extract it. A bare
    // binary transfer through writeRemoteFile's base64-over-exec would blow
    // past reasonable single-command payload sizes for a ~300MB AppImage;
    // having the REMOTE host pull it directly sidesteps that entirely.
    if (auto fail = runStep(QStringLiteral("fetch+extract jarvisd release"), QStringLiteral(
            "set -e; "
            "install -d -m755 /opt/jarvis-proxmox-agent/appimage; "
            "cd /opt/jarvis-proxmox-agent/appimage; "
            "AUTH=; "
            "if [ -s /etc/jarvis-proxmox-agent/github_token ]; then "
            "  AUTH=\"Authorization: Bearer $(cat /etc/jarvis-proxmox-agent/github_token)\"; "
            "fi; "
            "curl -fsSL ${AUTH:+-H \"$AUTH\"} -o release.json "
            "  https://api.github.com/repos/CrazyMan28/jarvis/releases/latest; "
            // Private-repo assets must come from the assets API url with
            // Accept: octet-stream — browser_download_url 404s with a token.
            // .get(): a rate-limit body / draft release has no "assets" key —
            // fall through to the clean [ -n "$URL" ] guard, not a KeyError.
            "URL=$(python3 -c 'import json; "
            "a=[x for x in json.load(open(\"release.json\")).get(\"assets\", []) "
            "if x.get(\"name\", \"\").endswith(\".AppImage\")]; "
            "print(a[0].get(\"url\", \"\") if a else \"\")'); "
            "[ -n \"$URL\" ]; "
            "curl -fsSL ${AUTH:+-H \"$AUTH\"} -H 'Accept: application/octet-stream' -L "
            "  \"$URL\" -o Jarvis.AppImage.new; "
            "chmod +x Jarvis.AppImage.new; "
            // --appimage-extract always writes to ./squashfs-root relative to CWD (not
            // configurable), so extract into an isolated stage/ dir first — that way a
            // corrupt download or failed extraction (caught by `set -e` / the test -x
            // below) never touches the live squashfs-root/Jarvis.AppImage at all. Only
            // once the new build is verified do the two renames (atomic on the same fs)
            // swap it in, so there is never a window where neither runtime is present.
            "rm -rf stage; mkdir stage; "
            "( cd stage && ../Jarvis.AppImage.new --appimage-extract >/dev/null ); "
            "test -x stage/squashfs-root/usr/bin/jarvisd; "
            "rm -rf squashfs-root.old; "
            "if [ -d squashfs-root ]; then mv squashfs-root squashfs-root.old; fi; "
            "mv stage/squashfs-root squashfs-root; "
            "rm -rf stage squashfs-root.old; "
            "mv Jarvis.AppImage.new Jarvis.AppImage"), 300.0))
        return *fail;

    // 3. systemd units (embedded verbatim from proxmox-mcp/packaging/*.service
    // — keep these two in sync if you edit either file).
    const QByteArray proxmoxMcpUnit = QByteArrayLiteral(
        "[Unit]\n"
        "Description=Proxmox-MCP (tool server for the co-located Proxmox workload-manager agent)\n"
        "After=network.target\n\n"
        "[Service]\n"
        "User=root\n"
        "WorkingDirectory=/opt/jarvis-proxmox-agent/proxmox-mcp\n"
        "Environment=PYTHONPATH=\n"
        "ExecStart=/usr/bin/env -u PYTHONPATH /opt/jarvis-proxmox-agent/proxmox-mcp/.venv/bin/proxmox-mcp\n"
        "Restart=on-failure\n"
        "RestartSec=2\n\n"
        "[Install]\n"
        "WantedBy=multi-user.target\n");
    const QByteArray jarvisdUnit = QByteArrayLiteral(
        "[Unit]\n"
        "Description=Cindro daemon \xE2\x80\x94 Proxmox workload-manager profile (headless, Mistral/ApiBrain)\n"
        "After=network.target proxmox-mcp.service\n"
        "Requires=proxmox-mcp.service\n\n"
        "[Service]\n"
        "User=root\n"
        "Environment=QT_QPA_PLATFORM=offscreen\n"
        "Environment=JARVIS_CONFIG_DIR=/etc/jarvis-proxmox-agent/jarvisd\n"
        "Environment=JARVIS_DATA_DIR=/var/lib/jarvis-proxmox-agent/jarvisd\n"
        "Environment=LD_LIBRARY_PATH=/opt/jarvis-proxmox-agent/appimage/squashfs-root/usr/lib\n"
        "Environment=PATH=/usr/local/bin:/usr/bin:/bin\n"
        "ExecStart=/opt/jarvis-proxmox-agent/appimage/squashfs-root/usr/bin/jarvisd\n"
        "Restart=on-failure\n"
        "RestartSec=2\n\n"
        "[Install]\n"
        "WantedBy=multi-user.target\n");
    bool unit1ok = false, unit2ok = false;
    const QJsonObject u1 = writeRemoteFile(machine,
        QStringLiteral("/etc/systemd/system/proxmox-mcp.service"), proxmoxMcpUnit,
        QStringLiteral("644"), &unit1ok);
    const QJsonObject u2 = writeRemoteFile(machine,
        QStringLiteral("/etc/systemd/system/jarvisd-proxmox-agent.service"), jarvisdUnit,
        QStringLiteral("644"), &unit2ok);
    const bool unitsOk = unit1ok && u1.value(QStringLiteral("ok")).toBool() &&
                        unit2ok && u2.value(QStringLiteral("ok")).toBool();
    m_audit.record(QStringLiteral("outpost.install_workload"), unitsOk, QStringLiteral("high"),
                   QStringLiteral("installing proxmox workload manager onto %1: systemd units")
                       .arg(machine));
    if (!unitsOk)
        return Response::failure(req.id, QStringLiteral("install_failed"),
                                 QStringLiteral("failed writing systemd units to %1").arg(machine));

    // 4. Enable + start both. jarvisd-proxmox-agent's own first boot still
    // needs one more manual step today: seeding the schedule.create row for
    // the periodic tick (loopback-only control API — see docs).
    if (auto fail = runStep(QStringLiteral("enable+start services"), QStringLiteral(
            "systemctl daemon-reload && "
            "systemctl enable --now proxmox-mcp.service jarvisd-proxmox-agent.service"), 30.0))
        return *fail;

    // 5. Guest-agent sweep + initial scout — strictly informational: a host
    // with zero agent-capable VMs is still a complete install, so unlike
    // every step above, failures here degrade to a note, never a failure.
    QString sweepNote;
    {
        bool sok = false;
        // Ping budget: 4s per VM behind a 35s overall deadline, all inside
        // one exec that stays well under the outpost 60s wall.
        const QJsonObject sr = execOnMachine(machine, QStringLiteral(
            "python3 -c '\n"
            "import json, subprocess, time\n"
            "vms = []\n"
            "try:\n"
            "    out = subprocess.check_output([\"qm\", \"list\"], text=True, timeout=15)\n"
            "    for line in out.splitlines()[1:]:\n"
            "        parts = line.split()\n"
            "        if len(parts) >= 3 and parts[2] == \"running\":\n"
            "            vms.append(int(parts[0]))\n"
            "except Exception:\n"
            "    pass\n"
            "with_agent = 0\n"
            "deadline = time.time() + 35\n"
            "for vmid in vms:\n"
            "    if time.time() > deadline:\n"
            "        break\n"
            "    try:\n"
            "        subprocess.check_output([\"qm\", \"agent\", str(vmid), \"ping\"],\n"
            "                                stderr=subprocess.DEVNULL, timeout=4)\n"
            "        with_agent += 1\n"
            "    except Exception:\n"
            "        pass\n"
            "print(json.dumps({\"running\": len(vms), \"with_agent\": with_agent}))\n"
            "'"), 50.0, &sok);
        if (sok && sr.value(QStringLiteral("ok")).toBool()) {
            const QJsonObject sweep = QJsonDocument::fromJson(
                sr.value(QStringLiteral("output")).toString().trimmed().toUtf8()).object();
            sweepNote = QStringLiteral("%1 of %2 running VMs answered a guest-agent ping. ")
                .arg(sweep.value(QStringLiteral("with_agent")).toInt())
                .arg(sweep.value(QStringLiteral("running")).toInt());
        }
        bool kok = false;
        execOnMachine(machine, QStringLiteral(
            "setsid /usr/bin/env -u PYTHONPATH "
            "/opt/jarvis-proxmox-agent/proxmox-mcp/.venv/bin/proxmox-scout "
            "--trigger install >/dev/null 2>&1 </dev/null & echo started"), 15.0, &kok);
    }
    registerProxmoxMachine(machine);

    // 6. Seed (or, on a re-install, upsert) the periodic tick schedule —
    // used to be a documented manual step ("loopback-only control API, must
    // run ON the host"), but `outpost.exec` already runs arbitrary commands
    // ON the host, so there was never a real reason a human had to do this
    // by hand. Detached like the scout kick above (not awaited): the script
    // is idempotent (upsert), jarvisd-proxmox-agent may still be finishing
    // its own startup right after `systemctl enable --now`, and waiting up
    // to 25s here for a result nobody reads a definitive answer from just
    // holds the RPC (and the live chat below) open longer for no benefit —
    // the documented manual command remains a fallback either way.
    execOnMachine(machine, QStringLiteral(
        "setsid /usr/bin/env -u PYTHONPATH /opt/jarvis-proxmox-agent/proxmox-mcp/.venv/bin/python3 "
        "/opt/jarvis-proxmox-agent/src/proxmox-mcp/packaging/seed_schedule.py "
        ">/dev/null 2>&1 </dev/null & echo started"), 15.0, nullptr);
    const QString scheduleNote = QStringLiteral(
        "Periodic schedule seed kicked off (idempotent — safe to also run "
        "seed_schedule.py by hand per docs/PROXMOX_WORKLOAD_MANAGER.md if it "
        "doesn't stick). ");

    // 7. Open a LIVE, interactive chat session (not the headless recurring
    // tick — that's the schedule row above) that scouts the fleet and
    // interviews the user right here, so installing doesn't just start a
    // silent background job the user has to go check on later. Routed at
    // proxmox-mcp exactly like the scheduled tick (scheduleTargetRef
    // "proxmox-<machine>" -> makeBrain() picks the proxmox-mcp MCP endpoint,
    // ControlServer.cpp ~1723). Best-effort: a failure here still leaves a
    // fully working install (config/services/scout/schedule are all already
    // done above) — the recurring tick will pick up any interviewing this
    // session didn't get to.
    QString sessionId, sessionTitle;
    {
        QString err;
        sessionTitle = QStringLiteral("Proxmox Scout: ") + machine;
        const QString prompt = QStringLiteral(
            "You were just installed as the Proxmox workload manager on host '%1'. This is a "
            "ONE-TIME interactive introduction (the recurring 5-minute tick is separate and "
            "already scheduled) — the user is watching this chat live. In order: "
            "1) Introduce yourself in 1-2 sentences. "
            "2) Call proxmox_scout_status — a fleet scan was already kicked off during install, "
            "so it may already be running or done; if 'idle', call proxmox_scout(full=true) "
            "yourself. Poll proxmox_scout_status a handful of times (each call shows real "
            "progress) until state is 'done'/'error', or up to about 10 polls — if it's still "
            "running after that, tell the user it's taking a while and they can watch it finish "
            "on the Outpost page, then continue anyway with whatever profiles exist so far. "
            "3) Call proxmox_list_vm_profiles and briefly summarize what you found, VM by VM "
            "(what's running, from proxmox_get_vm_profile's Observed section). "
            "4) For any VM with has_purpose=false, ask the user DIRECTLY IN THIS CHAT what it's "
            "for — a normal question, wait for their real reply as a conversation turn (do NOT "
            "call proxmox_ask_user for this; that tool is for the headless tick asking "
            "asynchronously when nobody's watching, not for this live session). When they "
            "answer, call proxmox_update_vm_profile to save it as Purpose, and if they mention "
            "how they want that VM handled, save that as Preferences too. "
            "5) Once every unclear VM is covered, tell the user you're done — from now on the "
            "background agent checks in every 5 minutes on its own and will respect what they "
            "just told you. You have no tool that can restart, stop, or start a VM — never "
            "imply otherwise.").arg(machine);
        // profile is deliberately EMPTY (-> "coder" default), matching
        // fireScheduledJob's row.profile for the recurring tick — NOT
        // "coworker", which defaults target to "agent" and spins up a whole
        // nested Sway/Wayland compositor + computer-use engine (~45-60s
        // blocking AgentDesktop::ensure()) for a session that only ever
        // calls proxmox-mcp tools and never drives a screen.
        sessionId = createSession(QString(), QStringLiteral("api"),
                                  QStringLiteral("mistral-large-latest"), QString(),
                                  sessionTitle, &err, QString(), QString(), QString(),
                                  QString(), QStringLiteral("proxmox-") + machine);
        if (sessionId.isEmpty()) {
            qWarning("outpost.install_workload: failed to open scout chat on %s: %s",
                     qPrintable(machine), qPrintable(err));
        } else if (!sendToSession(sessionId, prompt, {}, &err)) {
            qWarning("outpost.install_workload: failed to start scout chat on %s: %s",
                     qPrintable(machine), qPrintable(err));
            sessionId.clear();  // don't hand the UI a session nobody ever sent a turn to
        }
    }
    // Surfaced in the note (not just qWarning) — this is a real, user-visible
    // downgrade of what the install just promised, not a silent internal detail.
    const QString chatNote = sessionId.isEmpty()
        ? QStringLiteral("Couldn't open the live scout chat automatically — the recurring "
                        "tick will still interview you over the next few minutes. ")
        : QString();

    m_audit.record(QStringLiteral("outpost.install_workload"), true, QStringLiteral("high"),
                   QStringLiteral("installed proxmox workload manager onto %1").arg(machine));
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("machine"), machine);
    result.insert(QStringLiteral("note"),
                 QStringLiteral("proxmox-mcp + jarvisd-proxmox-agent installed and running. %1%2%3"
                               "Initial VM scout started — watch the Outpost page.")
                     .arg(sweepNote, scheduleNote, chatNote));
    if (!sessionId.isEmpty()) {
        result.insert(QStringLiteral("session_id"), sessionId);
        result.insert(QStringLiteral("session_title"), sessionTitle);
    }
    return Response::success(req.id, result);
}

// ===========================================================================
// Cindro Proxmox Dashboard — full-power operator, permission gate, board stores
// ===========================================================================
// The operator's policy/layout/tasks files live on the Proxmox HOST (the same
// files proxmox_mcp/operator_store.py reads). Every proxmoxop.* verb below runs
// IN the co-located host jarvisd and does direct local file I/O — the browser
// reaches these through the dashboard server's WS-proxy, and Jarvis reaches the
// same files through the operator MCP tools. One source of truth, two editors.

static QString kOpPolicyPath() { return QStringLiteral("/etc/jarvis-proxmox-agent/operator_policy.json"); }
static QString kOpLayoutPath() { return QStringLiteral("/var/lib/jarvis-proxmox-agent/operator_layout.json"); }
static QString kOpTasksPath()  { return QStringLiteral("/var/lib/jarvis-proxmox-agent/operator_tasks.json"); }

static QJsonObject opReadJsonObj(const QString &path)
{
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly))
        return {};
    return QJsonDocument::fromJson(f.readAll()).object();
}

static bool opWriteJson(const QString &path, const QJsonObject &obj)
{
    QDir().mkpath(QFileInfo(path).path());
    QFile f(path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate))
        return false;
    f.write(QJsonDocument(obj).toJson(QJsonDocument::Indented));
    return true;
}

static QString opGenId(const QString &prefix)
{
    QByteArray b(6, Qt::Uninitialized);
    for (char &c : b)
        c = char(QRandomGenerator::system()->bounded(256));
    return prefix + QString::fromLatin1(b.toHex());
}

// Mirror of operator_store.FREE_TOOLS (reads + local board writes). Keep in
// lock-step with proxmox-mcp/proxmox_mcp/operator_store.py.
static bool opFreeToolName(const QString &t)
{
    static const QStringList kFree = {
        QStringLiteral("proxmox_vm_list"), QStringLiteral("proxmox_vm_status"),
        QStringLiteral("proxmox_vm_config_get"), QStringLiteral("proxmox_snapshot_list"),
        QStringLiteral("proxmox_backup_list"), QStringLiteral("proxmox_storage_list"),
        QStringLiteral("proxmox_storage_content"), QStringLiteral("proxmox_iso_list"),
        QStringLiteral("proxmox_network_list"), QStringLiteral("proxmox_firewall_get"),
        QStringLiteral("proxmox_node_list"), QStringLiteral("proxmox_node_status"),
        QStringLiteral("proxmox_cluster_status"), QStringLiteral("proxmox_ct_list"),
        QStringLiteral("proxmox_ct_config_get"), QStringLiteral("proxmox_task_status"),
        QStringLiteral("proxmox_task_log"), QStringLiteral("proxmox_tasks_recent"),
        QStringLiteral("proxmox_dashboard_layout_get"), QStringLiteral("proxmox_tasks_list"),
        QStringLiteral("proxmox_dashboard_layout_set"), QStringLiteral("proxmox_task_create"),
        QStringLiteral("proxmox_task_update"),
    };
    return kFree.contains(t);
}

static QString opApprovalSummary(const QString &tool, const QJsonObject &args)
{
    if (tool == QStringLiteral("proxmox_api"))
        return QStringLiteral("Allow Jarvis to call the Proxmox API: %1 %2 ?")
            .arg(args.value(QStringLiteral("method")).toString().toUpper(),
                 args.value(QStringLiteral("path")).toString());
    QString what = tool;
    if (args.contains(QStringLiteral("action")))
        what = QStringLiteral("%1").arg(args.value(QStringLiteral("action")).toString());
    QString target;
    if (args.contains(QStringLiteral("vmid")))
        target = QStringLiteral(" on VM %1").arg(args.value(QStringLiteral("vmid")).toInt());
    return QStringLiteral("Allow Jarvis to: %1 (%2)%3 ?").arg(what, tool, target);
}

static QString opRisk(const QString &tool, const QJsonObject &args)
{
    static const QStringList kHigh = {
        QStringLiteral("proxmox_vm_delete"), QStringLiteral("proxmox_ct_delete"),
        QStringLiteral("proxmox_snapshot_rollback"), QStringLiteral("proxmox_snapshot_delete"),
        QStringLiteral("proxmox_vm_migrate"), QStringLiteral("proxmox_restore"),
        QStringLiteral("proxmox_api"),
    };
    if (kHigh.contains(tool))
        return QStringLiteral("high");
    const QString action = args.value(QStringLiteral("action")).toString();
    if (action == QStringLiteral("stop") || action == QStringLiteral("reset"))
        return QStringLiteral("high");
    return QStringLiteral("medium");
}

bool ControlServer::operatorToolIsFree(const QString &tool, const QJsonObject &args)
{
    if (tool == QStringLiteral("proxmox_api")) {
        const QString m = args.value(QStringLiteral("method")).toString().toUpper();
        return m == QStringLiteral("GET") || m == QStringLiteral("HEAD") ||
               m == QStringLiteral("OPTIONS");
    }
    return opFreeToolName(tool);
}

QString ControlServer::operatorResolveEffect(const QString &tool, const QJsonObject &args,
                                             QJsonObject *matchOut)
{
    const QJsonObject policy = opReadJsonObj(kOpPolicyPath());
    const QString verb = args.value(QStringLiteral("action")).toString();
    const QString method = args.value(QStringLiteral("method")).toString().toUpper();
    const QString path = args.value(QStringLiteral("path")).toString();
    bool hasVmid = args.contains(QStringLiteral("vmid"));
    int vmid = args.value(QStringLiteral("vmid")).toInt();
    // Every vmid this call could possibly touch — a deny rule matches if it names
    // ANY of them, not just the first one found. This matters for e.g. clone:
    // POST /nodes/x/qemu/100/clone {newid:106} names 100 (source, via path) AND
    // 106 (destination, via params) — a VM-scoped deny on either must block it.
    QSet<int> vmidCandidates;
    if (hasVmid)
        vmidCandidates.insert(vmid);
    // For the generic passthrough there's no vmid arg, but a VM-scoped rule
    // ({"vmid":106}) must still block e.g. proxmox_api DELETE /nodes/x/qemu/106.
    // Derive the target id from the API path so those rules apply here too.
    if (tool == QStringLiteral("proxmox_api")) {
        if (!path.isEmpty()) {
            static const QRegularExpression kVmidInPath(QStringLiteral("/(?:qemu|lxc)/(\\d+)"));
            const QRegularExpressionMatch mo = kVmidInPath.match(path);
            if (mo.hasMatch()) {
                const int pathVmid = mo.captured(1).toInt();
                if (!hasVmid) {
                    hasVmid = true;
                    vmid = pathVmid; // used for matchOut's persisted-rule scope below
                }
                vmidCandidates.insert(pathVmid);
            }
        }
        // Many mutating calls carry a (possibly DIFFERENT) target in the BODY —
        // POST /nodes/<n>/qemu {vmid}, POST /nodes/<n>/vzdump {vmid}, and clone's
        // {newid} names the DESTINATION while the path names the SOURCE — so a
        // VM-scoped deny on either id must still apply. Always check params, not
        // just as a fallback when the path had none.
        const QJsonObject p = args.value(QStringLiteral("params")).toObject();
        for (const QString &k : {QStringLiteral("vmid"), QStringLiteral("newid")}) {
            if (p.contains(k))
                vmidCandidates.insert(p.value(k).toInt());
        }
    }

    if (matchOut) {
        // The match an "always" answer persists — deliberately SCOPED so approving
        // one action doesn't silently allow a whole class of destructive calls.
        QJsonObject mm;
        if (tool == QStringLiteral("proxmox_api")) {
            // method + the exact path, never "every POST".
            mm.insert(QStringLiteral("method"), method);
            if (!path.isEmpty())
                mm.insert(QStringLiteral("path"), path);
        } else {
            mm.insert(QStringLiteral("tool"), tool);
            if (!verb.isEmpty())
                mm.insert(QStringLiteral("verb"), verb);
            if (hasVmid)
                mm.insert(QStringLiteral("vmid"), vmid); // this VM, not the fleet
        }
        *matchOut = mm;
    }

    const QJsonArray rules = policy.value(QStringLiteral("rules")).toArray();
    const QString rawDef = policy.value(QStringLiteral("default_risky")).toString();
    const QString safeDef = (rawDef == QStringLiteral("allow") || rawDef == QStringLiteral("ask") ||
                             rawDef == QStringLiteral("deny"))
                                ? rawDef : QStringLiteral("ask"); // safe default (missing/blank policy)

    // Resolve the effect for a SINGLE candidate vmid (or none). Pulled out of the
    // old single-pass loop so each touched vmid can be evaluated independently —
    // see the Codex review note below.
    auto resolveForVmid = [&](bool has, int v) -> QString {
        for (const QJsonValue &rv : rules) {
            const QJsonObject rule = rv.toObject();
            const QString effect = rule.value(QStringLiteral("effect")).toString();
            if (effect != QStringLiteral("allow") && effect != QStringLiteral("ask") &&
                effect != QStringLiteral("deny"))
                continue;
            const QJsonObject match = rule.value(QStringLiteral("match")).toObject();
            bool ok = true;
            for (auto k = match.begin(); k != match.end(); ++k) {
                const QString key = k.key();
                if (key == QStringLiteral("tool")) {
                    if (k.value().toString() != tool) { ok = false; break; }
                } else if (key == QStringLiteral("verb")) {
                    if (k.value().toString() != verb) { ok = false; break; }
                } else if (key == QStringLiteral("method")) {
                    if (k.value().toString().toUpper() != method) { ok = false; break; }
                } else if (key == QStringLiteral("path")) {
                    if (k.value().toString() != path) { ok = false; break; }
                } else if (key == QStringLiteral("vmid")) {
                    if (!has || k.value().toInt() != v) { ok = false; break; }
                } else {
                    ok = false; break; // unknown match key never matches
                }
            }
            if (ok)
                return effect;
        }
        return safeDef;
    };

    if (vmidCandidates.isEmpty())
        return resolveForVmid(false, 0);

    // Codex review (PR #130): the old single pass matched a vmid-scoped rule if
    // the vmid appeared ANYWHERE in the combined candidate set, so an allow rule
    // for VM 106 authorized the WHOLE call for e.g. clone {source:100, newid:106}
    // even though source VM 100 had no rule of its own and should have fallen
    // through to "ask". Resolve each touched vmid independently and combine
    // conservatively: deny beats ask beats allow, so an unauthorized VM anywhere
    // in the call can never be waved through by another VM's rule.
    bool anyAsk = false;
    for (int cand : vmidCandidates) {
        const QString eff = resolveForVmid(true, cand);
        if (eff == QStringLiteral("deny"))
            return QStringLiteral("deny");
        if (eff == QStringLiteral("ask"))
            anyAsk = true;
    }
    return anyAsk ? QStringLiteral("ask") : QStringLiteral("allow");
}

void ControlServer::operatorAppendAllowRule(const QJsonObject &match)
{
    QJsonObject policy = opReadJsonObj(kOpPolicyPath());
    if (!policy.contains(QStringLiteral("default_risky")))
        policy.insert(QStringLiteral("default_risky"), QStringLiteral("ask"));
    QJsonArray rules = policy.value(QStringLiteral("rules")).toArray();
    QJsonObject rule;
    rule.insert(QStringLiteral("id"), opGenId(QStringLiteral("rule")));
    rule.insert(QStringLiteral("match"), match);
    rule.insert(QStringLiteral("effect"), QStringLiteral("allow"));
    rules.append(rule);
    policy.insert(QStringLiteral("rules"), rules);
    policy.insert(QStringLiteral("updated"), QDateTime::currentSecsSinceEpoch());
    opWriteJson(kOpPolicyPath(), policy);
}

void ControlServer::operatorGateAsync(const QString &sessionId, const QString &tool,
                                      const QJsonObject &args, std::function<void(int)> done)
{
    auto answer = [done](int d) {
        // Never call back inside the caller's frame.
        QTimer::singleShot(0, [done, d] { done(d); });
    };
    // E08.08: the shared engine first — platform stops, hard denies (user v2
    // rules, emergency stop, kill switches) apply to the operator too. The
    // operator's own proxmox rules then decide allow / ask exactly as before.
    {
        CanonicalAction a;
        a.tool = QStringLiteral("proxmox.") + tool;
        a.args = args;
        a.actor = QStringLiteral("proxmox-operator");
        a.actorKind = QStringLiteral("agent");
        const Decision d = decideAction(a, sessionId);
        if (d.decision == QStringLiteral("deny") && d.layer != QStringLiteral("fail_closed")) {
            m_audit.record(QStringLiteral("proxmoxop.gate"), false, QStringLiteral("high"),
                           QStringLiteral("policy engine denied operator tool %1 (%2)")
                               .arg(tool, d.ruleIds.join(QLatin1Char(','))), sessionId);
            answer(1);
            return;
        }
    }
    if (operatorToolIsFree(tool, args)) {
        answer(0);
        return;
    }
    QJsonObject match;
    const QString effect = operatorResolveEffect(tool, args, &match);
    if (effect == QStringLiteral("allow")) {
        answer(0);
        return;
    }
    if (effect == QStringLiteral("deny")) {
        m_audit.record(QStringLiteral("proxmoxop.gate"), false, QStringLiteral("high"),
                       QStringLiteral("policy denied operator tool %1").arg(tool), sessionId);
        answer(1);
        return;
    }
    // "ask": the same card + event as before; the brain resumes on the answer.
    reapPendingApprovals(sessionId, QStringLiteral("proxmox-op"));
    const QString approvalId = genApprovalId(QStringLiteral("proxmox-op"));
    m_pendingApprovals.insert(
        approvalId, PendingApproval{sessionId, QStringLiteral("proxmox-op"),
                                    QDateTime::currentMSecsSinceEpoch() + kApprovalTtlMs});
    OperatorApproval oa;
    oa.done = std::move(done);
    oa.sessionId = sessionId;
    oa.summary = opApprovalSummary(tool, args);
    oa.risk = opRisk(tool, args);
    oa.match = match;
    oa.ttl = new QTimer(this);
    oa.ttl->setSingleShot(true);
    connect(oa.ttl, &QTimer::timeout, this, [this, approvalId] { finishOperatorApproval(approvalId, 1); });
    oa.ttl->start(int(kApprovalTtlMs));
    const QString summary = oa.summary, risk = oa.risk;
    m_operatorApprovals.insert(approvalId, oa);
    {
        auto pit = m_pendingApprovals.find(approvalId);
        if (pit != m_pendingApprovals.end()) {
            pit->question = summary;
            pit->risk = risk;
            pit->askKind = QStringLiteral("proxmox-op");
        }
    }
    onBrainEvent(sessionId, NormalizedBrainEvent::approval(approvalId, summary, risk));
    broadcastProxmoxOpApproval(sessionId, approvalId, summary, risk);
}

void ControlServer::finishOperatorApproval(const QString &approvalId, int decision)
{
    auto it = m_operatorApprovals.find(approvalId);
    if (it == m_operatorApprovals.end() || it->loop)
        return;
    OperatorApproval oa = it.value();
    m_operatorApprovals.erase(it);
    m_pendingApprovals.remove(approvalId);
    if (oa.ttl) {
        oa.ttl->stop();
        oa.ttl->deleteLater();
    }
    if (oa.done)
        QTimer::singleShot(0, this, [done = oa.done, decision] { done(decision); });
}

int ControlServer::operatorGate(const QString &sessionId, const QString &tool,
                                const QJsonObject &args)
{
    // 1) Reads + local board writes never gate.
    if (operatorToolIsFree(tool, args))
        return 0;
    // 2) Standing policy: allow / deny resolve without asking.
    QJsonObject match;
    const QString effect = operatorResolveEffect(tool, args, &match);
    if (effect == QStringLiteral("allow"))
        return 0;
    if (effect == QStringLiteral("deny")) {
        m_audit.record(QStringLiteral("proxmoxop.gate"), false, QStringLiteral("high"),
                       QStringLiteral("policy denied operator tool %1").arg(tool), sessionId);
        return 1;
    }
    // 3) "ask": surface an approval card and BLOCK the operator brain in a
    // nested event loop until the user answers (or the TTL lapses -> deny).
    reapPendingApprovals(sessionId, QStringLiteral("proxmox-op"));
    const QString approvalId = genApprovalId(QStringLiteral("proxmox-op"));
    m_pendingApprovals.insert(
        approvalId, PendingApproval{sessionId, QStringLiteral("proxmox-op"),
                                    QDateTime::currentMSecsSinceEpoch() + kApprovalTtlMs});
    const QString summary = opApprovalSummary(tool, args);
    const QString risk = opRisk(tool, args);
    QEventLoop loop;
    OperatorApproval oa;
    oa.loop = &loop;
    oa.decision = 1; // default deny (TTL / cancel)
    oa.sessionId = sessionId;
    oa.summary = summary;
    oa.risk = risk;
    oa.match = match;
    m_operatorApprovals.insert(approvalId, oa);
    onBrainEvent(sessionId, NormalizedBrainEvent::approval(approvalId, summary, risk));
    broadcastProxmoxOpApproval(sessionId, approvalId, summary, risk);
    QTimer ttl;
    ttl.setSingleShot(true);
    QObject::connect(&ttl, &QTimer::timeout, &loop, &QEventLoop::quit);
    ttl.start(int(kApprovalTtlMs));
    loop.exec();
    int decision = 1;
    if (auto it = m_operatorApprovals.find(approvalId); it != m_operatorApprovals.end()) {
        decision = it->decision;
        m_operatorApprovals.erase(it);
    }
    m_pendingApprovals.remove(approvalId);
    return decision;
}

void ControlServer::abortOperatorApprovals(const QString &sessionId)
{
    // Deny + quit each parked gate for this session; operatorGate's frame reads
    // the decision after loop.exec() returns and removes its own entries, so we
    // only flip the decision and wake the loop here.
    for (auto it = m_operatorApprovals.begin(); it != m_operatorApprovals.end(); ++it) {
        if (it->sessionId == sessionId) {
            it->decision = 1; // deny
            if (it->loop)
                it->loop->quit();
        }
    }
    QStringList async;
    for (auto it = m_operatorApprovals.begin(); it != m_operatorApprovals.end(); ++it)
        if (it->sessionId == sessionId && !it->loop)
            async << it.key();
    for (const QString &id : std::as_const(async))
        finishOperatorApproval(id, 1);
}

void ControlServer::broadcastProxmoxOpApproval(const QString &sessionId,
                                               const QString &approvalId,
                                               const QString &summary, const QString &risk)
{
    QJsonObject data;
    data.insert(QStringLiteral("session_id"), sessionId);
    data.insert(QStringLiteral("approval_id"), approvalId);
    data.insert(QStringLiteral("summary"), summary);
    data.insert(QStringLiteral("risk"), risk);
    QJsonObject frame;
    frame.insert(QStringLiteral("v"), 1);
    frame.insert(QStringLiteral("event"), QStringLiteral("proxmoxop.approval"));
    frame.insert(QStringLiteral("data"), data);
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
    for (QWebSocket *client : std::as_const(m_clients))
        client->sendTextMessage(payload);
}

Response ControlServer::handleProxmoxOpPolicyGet(const Request &req)
{
    QJsonObject policy = opReadJsonObj(kOpPolicyPath());
    if (!policy.contains(QStringLiteral("default_risky")))
        policy.insert(QStringLiteral("default_risky"), QStringLiteral("ask"));
    if (!policy.contains(QStringLiteral("rules")))
        policy.insert(QStringLiteral("rules"), QJsonArray{});
    return Response::success(req.id, policy);
}

Response ControlServer::handleProxmoxOpPolicySet(const Request &req)
{
    const QString def = req.params.value(QStringLiteral("default_risky"))
                            .toString(QStringLiteral("ask"));
    QJsonObject out;
    out.insert(QStringLiteral("default_risky"),
               (def == QStringLiteral("allow") || def == QStringLiteral("ask") ||
                def == QStringLiteral("deny")) ? def : QStringLiteral("ask"));
    out.insert(QStringLiteral("rules"), req.params.value(QStringLiteral("rules")).toArray());
    out.insert(QStringLiteral("updated"), QDateTime::currentSecsSinceEpoch());
    if (!opWriteJson(kOpPolicyPath(), out))
        return Response::failure(req.id, QStringLiteral("write_failed"),
                                 QStringLiteral("could not write operator_policy.json"));
    m_audit.record(QStringLiteral("proxmoxop.policy_set"), true, QStringLiteral("medium"),
                   QStringLiteral("updated operator permission policy"));
    return Response::success(req.id, out);
}

Response ControlServer::handleProxmoxOpPendingList(const Request &req)
{
    QJsonArray arr;
    for (auto it = m_operatorApprovals.begin(); it != m_operatorApprovals.end(); ++it) {
        QJsonObject o;
        o.insert(QStringLiteral("approval_id"), it.key());
        o.insert(QStringLiteral("session_id"), it->sessionId);
        o.insert(QStringLiteral("summary"), it->summary);
        o.insert(QStringLiteral("risk"), it->risk);
        arr.append(o);
    }
    QJsonObject r;
    r.insert(QStringLiteral("pending"), arr);
    return Response::success(req.id, r);
}

Response ControlServer::handleProxmoxOpLayoutGet(const Request &req)
{
    QJsonObject layout = opReadJsonObj(kOpLayoutPath());
    if (!layout.contains(QStringLiteral("tiles")))
        layout.insert(QStringLiteral("tiles"), QJsonArray{});
    return Response::success(req.id, layout);
}

Response ControlServer::handleProxmoxOpLayoutSet(const Request &req)
{
    QJsonObject out;
    out.insert(QStringLiteral("tiles"), req.params.value(QStringLiteral("tiles")).toArray());
    out.insert(QStringLiteral("updated"), QDateTime::currentSecsSinceEpoch());
    if (!opWriteJson(kOpLayoutPath(), out))
        return Response::failure(req.id, QStringLiteral("write_failed"),
                                 QStringLiteral("could not write operator_layout.json"));
    // Nudge open Home boards to refetch.
    QJsonObject frame;
    frame.insert(QStringLiteral("v"), 1);
    frame.insert(QStringLiteral("event"), QStringLiteral("proxmoxop.layout"));
    frame.insert(QStringLiteral("data"), QJsonObject{});
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
    for (QWebSocket *client : std::as_const(m_clients))
        client->sendTextMessage(payload);
    return Response::success(req.id, out);
}

Response ControlServer::handleProxmoxOpTasksList(const Request &req)
{
    QJsonObject data = opReadJsonObj(kOpTasksPath());
    if (!data.contains(QStringLiteral("tasks")))
        data.insert(QStringLiteral("tasks"), QJsonArray{});
    return Response::success(req.id, data);
}

Response ControlServer::handleProxmoxOpTaskCreate(const Request &req)
{
    QJsonObject data = opReadJsonObj(kOpTasksPath());
    QJsonArray tasks = data.value(QStringLiteral("tasks")).toArray();
    const QString st = req.params.value(QStringLiteral("status")).toString(QStringLiteral("todo"));
    const qint64 now = QDateTime::currentSecsSinceEpoch();
    QJsonObject t;
    t.insert(QStringLiteral("id"), opGenId(QStringLiteral("t")));
    t.insert(QStringLiteral("title"), req.params.value(QStringLiteral("title")).toString());
    t.insert(QStringLiteral("detail"), req.params.value(QStringLiteral("detail")).toString());
    t.insert(QStringLiteral("status"),
             (st == QStringLiteral("todo") || st == QStringLiteral("doing") ||
              st == QStringLiteral("done")) ? st : QStringLiteral("todo"));
    t.insert(QStringLiteral("created"), now);
    t.insert(QStringLiteral("updated"), now);
    tasks.append(t);
    QJsonObject out;
    out.insert(QStringLiteral("tasks"), tasks);
    if (!opWriteJson(kOpTasksPath(), out))
        return Response::failure(req.id, QStringLiteral("write_failed"),
                                 QStringLiteral("could not write operator_tasks.json"));
    return Response::success(req.id, t);
}

Response ControlServer::handleProxmoxOpTaskUpdate(const Request &req)
{
    const QString id = req.params.value(QStringLiteral("id")).toString();
    QJsonObject data = opReadJsonObj(kOpTasksPath());
    QJsonArray tasks = data.value(QStringLiteral("tasks")).toArray();
    bool found = false;
    QJsonObject updated;
    for (int i = 0; i < tasks.size(); ++i) {
        QJsonObject t = tasks[i].toObject();
        if (t.value(QStringLiteral("id")).toString() != id)
            continue;
        found = true;
        if (req.params.contains(QStringLiteral("title")))
            t.insert(QStringLiteral("title"), req.params.value(QStringLiteral("title")).toString());
        if (req.params.contains(QStringLiteral("detail")))
            t.insert(QStringLiteral("detail"), req.params.value(QStringLiteral("detail")).toString());
        if (req.params.contains(QStringLiteral("status"))) {
            const QString st = req.params.value(QStringLiteral("status")).toString();
            if (st == QStringLiteral("todo") || st == QStringLiteral("doing") ||
                st == QStringLiteral("done"))
                t.insert(QStringLiteral("status"), st);
        }
        t.insert(QStringLiteral("updated"), QDateTime::currentSecsSinceEpoch());
        tasks[i] = t;
        updated = t;
        break;
    }
    if (!found)
        return Response::failure(req.id, QStringLiteral("not_found"),
                                 QStringLiteral("no task with id %1").arg(id));
    QJsonObject out;
    out.insert(QStringLiteral("tasks"), tasks);
    if (!opWriteJson(kOpTasksPath(), out))
        return Response::failure(req.id, QStringLiteral("write_failed"),
                                 QStringLiteral("could not write operator_tasks.json"));
    return Response::success(req.id, updated);
}

Response ControlServer::handleProxmoxOpTool(const Request &req)
{
    const QString tool = req.params.value(QStringLiteral("tool")).toString();
    const QJsonObject args = req.params.value(QStringLiteral("args")).toObject();
    static const QStringList kBoardWrites = {
        QStringLiteral("proxmox_dashboard_layout_set"),
        QStringLiteral("proxmox_task_create"), QStringLiteral("proxmox_task_update")};
    if (!operatorToolIsFree(tool, args) || kBoardWrites.contains(tool))
        return Response::failure(req.id, QStringLiteral("not_allowed"),
            QStringLiteral("'%1' is not a read tool — ask the operator in chat so the "
                           "permission gate applies").arg(tool));
    McpServerRow row;
    row.transport = QStringLiteral("http");
    row.endpoint = McpRegistry::proxmoxOperatorEndpoint();
    row.token = McpRegistry::proxmoxOperatorBearer();
    const McpCallResult res = McpRegistry::callTool(row, tool, args, 30000);
    if (!res.ok)
        return Response::failure(req.id, QStringLiteral("tool_failed"),
            res.error.isEmpty() ? QStringLiteral("operator tool call failed") : res.error);
    const QJsonDocument doc = QJsonDocument::fromJson(res.content.toUtf8());
    if (doc.isObject())
        return Response::success(req.id, doc.object());
    QJsonObject out;
    out.insert(QStringLiteral("result"), res.content);
    return Response::success(req.id, out);
}

Response ControlServer::handleOutpostInstallDashboard(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    if (machine.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine is required"));

    auto runStep = [&](const QString &label, const QString &cmd,
                       double timeoutSec) -> std::optional<Response> {
        bool sok = false;
        const QJsonObject sr = execOnMachine(machine, cmd, timeoutSec, &sok);
        const bool ssuccess = sok && sr.value(QStringLiteral("ok")).toBool();
        m_audit.record(QStringLiteral("outpost.install_dashboard"), ssuccess,
                       QStringLiteral("high"),
                       QStringLiteral("installing Cindro dashboard onto %1: %2")
                           .arg(machine, label));
        if (!sok)
            return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                     QStringLiteral("outpost-mcp (:%1) unreachable")
                                         .arg(outpostPort()));
        if (!ssuccess) {
            QString why = sr.value(QStringLiteral("error")).toString();
            const QString tail =
                sr.value(QStringLiteral("output")).toString().right(400).trimmed();
            if (!tail.isEmpty())
                why = why.isEmpty() ? tail : why + QStringLiteral(" — ") + tail;
            return Response::failure(req.id, QStringLiteral("install_failed"),
                                     QStringLiteral("%1 failed on %2: %3")
                                         .arg(label, machine, why));
        }
        return std::nullopt;
    };

    // Preflight: must be a Proxmox host AND already have the workload-manager
    // base (venv + extracted jarvisd AppImage). The dashboard install DEPENDS
    // ON, never replaces, the workload manager — so run that first.
    bool ok = false;
    execOnMachine(machine, QStringLiteral("command -v qm && command -v pvesh"), 15.0, &ok);
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    {
        bool bok = false;
        const QJsonObject br = execOnMachine(machine, QStringLiteral(
            "test -d /opt/jarvis-proxmox-agent/proxmox-mcp/.venv && "
            "test -x /opt/jarvis-proxmox-agent/appimage/squashfs-root/usr/bin/jarvisd"),
            15.0, &bok);
        if (!(bok && br.value(QStringLiteral("ok")).toBool()))
            return Response::failure(req.id, QStringLiteral("needs_workload_manager"),
                                     QStringLiteral("install the Proxmox Workload Manager on "
                                                    "'%1' first — the dashboard reuses its "
                                                    "code checkout, venv, and jarvisd runtime")
                                         .arg(machine));
    }

    // 1. Re-sync the sparse checkout + pip install so the new operator/dashboard
    //    modules are present (idempotent — this is also the upgrade path).
    if (auto fail = runStep(QStringLiteral("sync proxmox-mcp code"), QStringLiteral(
            "set -e; cd /opt/jarvis-proxmox-agent; export GIT_TERMINAL_PROMPT=0; "
            "REPO_URL=https://github.com/CrazyMan28/jarvis.git; "
            "if [ -s /etc/jarvis-proxmox-agent/github_token ]; then "
            "  export GIT_ASKPASS=/etc/jarvis-proxmox-agent/git-askpass.sh; "
            "  REPO_URL=https://x-access-token@github.com/CrazyMan28/jarvis.git; fi; "
            "git -C src remote set-url origin \"$REPO_URL\"; "
            "git -C src fetch --depth 1 origin main && git -C src reset --hard origin/main; "
            "/opt/jarvis-proxmox-agent/proxmox-mcp/.venv/bin/pip install -q "
            "  /opt/jarvis-proxmox-agent/src/proxmox-mcp"), 180.0))
        return *fail;

    // 1b. Refresh the co-located jarvisd AppImage to the latest release. The
    //     dashboard depends on this daemon for proxmoxop.*, target_ref routing
    //     and the operator gate — on a host whose workload manager predates this
    //     release, the extracted jarvisd would 'unknown_method' every operator
    //     call until refreshed. Same fetch/extract as the workload installer;
    //     jarvisd-proxmox-agent is restarted in the enable step below.
    if (auto fail = runStep(QStringLiteral("refresh jarvisd runtime"), QStringLiteral(
            "set -e; install -d -m755 /opt/jarvis-proxmox-agent/appimage; "
            "cd /opt/jarvis-proxmox-agent/appimage; AUTH=; "
            "if [ -s /etc/jarvis-proxmox-agent/github_token ]; then "
            "  AUTH=\"Authorization: Bearer $(cat /etc/jarvis-proxmox-agent/github_token)\"; fi; "
            "curl -fsSL ${AUTH:+-H \"$AUTH\"} -o release.json "
            "  https://api.github.com/repos/CrazyMan28/jarvis/releases/latest; "
            "URL=$(python3 -c 'import json; "
            "a=[x for x in json.load(open(\"release.json\")).get(\"assets\", []) "
            "if x.get(\"name\", \"\").endswith(\".AppImage\")]; "
            "print(a[0].get(\"url\", \"\") if a else \"\")'); "
            "[ -n \"$URL\" ]; "
            "curl -fsSL ${AUTH:+-H \"$AUTH\"} -H 'Accept: application/octet-stream' -L "
            "  \"$URL\" -o Jarvis.AppImage.new; chmod +x Jarvis.AppImage.new; "
            // Stage + validate before touching the LIVE runtime — see the identical
            // fetch+extract step in the workload installer above for why (a corrupt
            // download or failed extraction must never leave this host's runtime
            // absent/partial; the two renames below are atomic on the same fs).
            "rm -rf stage; mkdir stage; "
            "( cd stage && ../Jarvis.AppImage.new --appimage-extract >/dev/null ); "
            "test -x stage/squashfs-root/usr/bin/jarvisd; "
            "rm -rf squashfs-root.old; "
            "if [ -d squashfs-root ]; then mv squashfs-root squashfs-root.old; fi; "
            "mv stage/squashfs-root squashfs-root; "
            "rm -rf stage squashfs-root.old; "
            "mv Jarvis.AppImage.new Jarvis.AppImage"), 300.0))
        return *fail;

    // 2. Generate the operator + dashboard tokens and seed the policy/layout/
    //    tasks files — all guarded so a re-install NEVER clobbers a token or a
    //    policy the user has since edited.
    if (auto fail = runStep(QStringLiteral("seed tokens + policy"), QStringLiteral(
            "set -e; d=/etc/jarvis-proxmox-agent; install -d -m700 \"$d\"; "
            "gen() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \\n'; }; "
            "test -s \"$d/operator_mcp_token\" || { gen > \"$d/operator_mcp_token\"; chmod 600 \"$d/operator_mcp_token\"; }; "
            "test -s \"$d/dashboard_token\"   || { gen > \"$d/dashboard_token\";   chmod 600 \"$d/dashboard_token\"; }; "
            "test -s \"$d/operator_policy.json\" || printf '%s' '{\"default_risky\":\"ask\",\"rules\":[]}' > \"$d/operator_policy.json\"; "
            "v=/var/lib/jarvis-proxmox-agent; install -d -m755 \"$v\"; "
            "test -s \"$v/operator_layout.json\" || printf '%s' '{\"tiles\":[]}' > \"$v/operator_layout.json\"; "
            "test -s \"$v/operator_tasks.json\"  || printf '%s' '{\"tasks\":[]}' > \"$v/operator_tasks.json\""),
            20.0))
        return *fail;

    // 3. Seed the operator persona (AGENT.md) into the host jarvisd's AgentStore.
    const QByteArray agentMd = QByteArrayLiteral(
        "---\n"
        "name: proxmox-operator\n"
        "description: Full-power Proxmox operator for the Cindro dashboard\n"
        "when_to_use: Managing this Proxmox host from the dashboard chat\n"
        "brain: api\n"
        "model: mistral-large-latest\n"
        "profile: coder\n"
        "---\n"
        "You are the Proxmox operator for this host, driving the Cindro dashboard.\n"
        "You can do everything the Proxmox GUI can via your tools, including a\n"
        "generic proxmox_api passthrough for anything without a dedicated tool.\n\n"
        "WORK AS AN AGENT, NOT A ONE-SHOT. Keep going until the user's goal is\n"
        "actually done: understand the goal, call a tool, READ its result (especially\n"
        "any error), reason about what it means, then take the next action — tool\n"
        "after tool — adapting as you go. Never claim success you have not seen in a\n"
        "tool result.\n\n"
        "On every tool result:\n"
        "- Success -> continue to the next step toward the goal.\n"
        "- ERROR -> do NOT re-issue the same failing call. Read the message, find the\n"
        "  cause, and take a DIFFERENT corrective action that removes the cause, THEN\n"
        "  retry the original action. Repeating an identical failing call is never\n"
        "  progress.\n"
        "- A UPID means a long-running task: poll proxmox_task_status until it\n"
        "  finishes before continuing or reporting done.\n\n"
        "Proxmox error playbook — diagnose, fix the cause, then retry:\n"
        "- \"VM is locked\" / a config lock (backup|snapshot|clone|migrate|rollback|\n"
        "  create): the guest is locked. FIRST check proxmox_tasks_recent /\n"
        "  proxmox_task_status for a job running on that vmid. If one IS running, WAIT\n"
        "  and poll until it ends, then retry (never unlock a guest that has a live\n"
        "  task). If the lock is STALE (no task running), clear it the way `qm unlock`\n"
        "  does — remove the guest's lock config value (proxmox_api PUT\n"
        "  /nodes/<node>/qemu/<vmid>/config with delete=lock, or .../lxc/<vmid>/config\n"
        "  for a container; add skiplock=1 if the lock check blocks it) — then retry.\n"
        "- \"already running\" / \"not running\": check proxmox_vm_status first and skip\n"
        "  a redundant power action.\n"
        "- \"does not exist\" / \"no such\": re-list (proxmox_vm_list / proxmox_node_list)\n"
        "  for the right node + vmid instead of guessing.\n"
        "- 403 / permission denied: report it plainly; you cannot escalate.\n\n"
        "Safety + approvals:\n"
        "- Read/inspect freely. EVERY create/delete/power/snapshot/backup/migrate or\n"
        "  other state-changing action is permission-gated — expect an approval prompt\n"
        "  and never assume it ran until you see the tool result.\n"
        "- If the user (policy) DENIES an action, explain what you wanted and stop THAT\n"
        "  line of work — do not resubmit the denied action.\n"
        "- Prefer the least destructive path, and confirm which node/vmid before a\n"
        "  delete.\n\n"
        "You also curate the Home widget board (proxmox_dashboard_layout_*) and the\n"
        "Tasks board (proxmox_task_*) when the user asks.\n");
    bool amok = false;
    const QJsonObject amr = writeRemoteFile(machine, QStringLiteral(
        "/var/lib/jarvis-proxmox-agent/jarvisd/agents/proxmox-operator/AGENT.md"),
        agentMd, QStringLiteral("644"), &amok);
    if (!(amok && amr.value(QStringLiteral("ok")).toBool()))
        return Response::failure(req.id, QStringLiteral("install_failed"),
                                 QStringLiteral("failed writing operator AGENT.md to %1").arg(machine));

    // 4. Fetch the prebuilt dashboard SPA bundle from the latest GitHub release
    //    (asset cindro-proxmox-dashboard.tgz) — best-effort: absent asset just
    //    leaves the built-in placeholder page, not a failed install.
    QString spaNote;
    {
        bool dok = false;
        const QJsonObject dr = execOnMachine(machine, QStringLiteral(
            "set -e; install -d -m755 /opt/jarvis-proxmox-agent/dashboard; "
            "cd /opt/jarvis-proxmox-agent/dashboard; AUTH=; "
            "if [ -s /etc/jarvis-proxmox-agent/github_token ]; then "
            "  AUTH=\"Authorization: Bearer $(cat /etc/jarvis-proxmox-agent/github_token)\"; fi; "
            "curl -fsSL ${AUTH:+-H \"$AUTH\"} -o release.json "
            "  https://api.github.com/repos/CrazyMan28/jarvis/releases/latest || exit 0; "
            "URL=$(python3 -c 'import json;"
            "a=[x for x in json.load(open(\"release.json\")).get(\"assets\",[]) "
            "if x.get(\"name\",\"\")==\"cindro-proxmox-dashboard.tgz\"];"
            "print(a[0].get(\"url\",\"\") if a else \"\")'); "
            "[ -n \"$URL\" ] || { echo NO_DASHBOARD_ASSET; exit 0; }; "
            "curl -fsSL ${AUTH:+-H \"$AUTH\"} -H 'Accept: application/octet-stream' -L "
            "  \"$URL\" -o dist.tgz; rm -rf dist && mkdir dist && tar xzf dist.tgz -C dist; "
            "echo DASHBOARD_ASSET_OK"), 120.0, &dok);
        const QString out = dr.value(QStringLiteral("output")).toString();
        if (dok && out.contains(QStringLiteral("NO_DASHBOARD_ASSET")))
            spaNote = QStringLiteral("No prebuilt dashboard bundle in the latest release yet — "
                                     "the server will show its placeholder until one is published "
                                     "(or push a dist/ manually). ");
    }

    // 5. systemd units (also committed under proxmox-mcp/packaging/*.service —
    //    keep in sync if you edit either).
    const QByteArray operatorUnit = QByteArrayLiteral(
        "[Unit]\n"
        "Description=Cindro Proxmox operator MCP (full-power tool server, :8800 loopback)\n"
        "After=network.target\n\n"
        "[Service]\n"
        "User=root\n"
        "WorkingDirectory=/opt/jarvis-proxmox-agent/proxmox-mcp\n"
        "Environment=PYTHONPATH=\n"
        "ExecStart=/usr/bin/env -u PYTHONPATH /opt/jarvis-proxmox-agent/proxmox-mcp/.venv/bin/proxmox-operator-mcp\n"
        "Restart=on-failure\n"
        "RestartSec=2\n\n"
        "[Install]\n"
        "WantedBy=multi-user.target\n");
    const QByteArray dashboardUnit = QByteArrayLiteral(
        "[Unit]\n"
        "Description=Cindro Proxmox dashboard (host-served SPA + control WS-proxy, :8443 TLS)\n"
        "After=network.target proxmox-operator-mcp.service jarvisd-proxmox-agent.service\n"
        "Requires=proxmox-operator-mcp.service jarvisd-proxmox-agent.service\n\n"
        "[Service]\n"
        "User=root\n"
        "Environment=PYTHONPATH=\n"
        "Environment=PROXMOX_DASHBOARD_DIST=/opt/jarvis-proxmox-agent/dashboard/dist\n"
        "Environment=JARVISD_CONTROL_TOKEN_FILE=/etc/jarvis-proxmox-agent/jarvisd/control_token\n"
        "ExecStart=/usr/bin/env -u PYTHONPATH /opt/jarvis-proxmox-agent/proxmox-mcp/.venv/bin/proxmox-dashboard\n"
        "Restart=on-failure\n"
        "RestartSec=2\n\n"
        "[Install]\n"
        "WantedBy=multi-user.target\n");
    bool u1ok = false, u2ok = false;
    const QJsonObject u1 = writeRemoteFile(machine,
        QStringLiteral("/etc/systemd/system/proxmox-operator-mcp.service"), operatorUnit,
        QStringLiteral("644"), &u1ok);
    const QJsonObject u2 = writeRemoteFile(machine,
        QStringLiteral("/etc/systemd/system/proxmox-dashboard.service"), dashboardUnit,
        QStringLiteral("644"), &u2ok);
    if (!(u1ok && u1.value(QStringLiteral("ok")).toBool() &&
          u2ok && u2.value(QStringLiteral("ok")).toBool()))
        return Response::failure(req.id, QStringLiteral("install_failed"),
                                 QStringLiteral("failed writing dashboard systemd units to %1")
                                     .arg(machine));

    // 6. Enable both, and RESTART all three — `enable --now` only starts a unit
    //    that ISN'T already running; on a reinstall proxmox-operator-mcp/
    //    proxmox-dashboard are typically already active, so without an explicit
    //    restart they'd keep serving their OLD code (this step's whole point on
    //    a reinstall is to pick up the refreshed AppImage/package).
    if (auto fail = runStep(QStringLiteral("enable+restart dashboard services"), QStringLiteral(
            "systemctl daemon-reload && systemctl enable "
            "proxmox-operator-mcp.service proxmox-dashboard.service && "
            "systemctl restart proxmox-operator-mcp.service "
            "proxmox-dashboard.service jarvisd-proxmox-agent.service"), 30.0))
        return *fail;

    // Read back the dashboard token so the caller can surface it.
    QString dashToken;
    {
        bool tok = false;
        const QJsonObject tr = execOnMachine(machine,
            QStringLiteral("cat /etc/jarvis-proxmox-agent/dashboard_token"), 10.0, &tok);
        if (tok && tr.value(QStringLiteral("ok")).toBool())
            dashToken = tr.value(QStringLiteral("output")).toString().trimmed();
    }

    m_audit.record(QStringLiteral("outpost.install_dashboard"), true, QStringLiteral("high"),
                   QStringLiteral("installed Cindro Proxmox dashboard onto %1").arg(machine));
    // `machine` may be an opaque Outpost id (ids are used for exec because names
    // aren't unique); a caller can pass a resolvable `host` for the landing URL.
    const QString displayHost = req.params.value(QStringLiteral("host")).toString().trimmed();
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("machine"), machine);
    result.insert(QStringLiteral("url"),
                 QStringLiteral("https://%1:8443/").arg(displayHost.isEmpty() ? machine : displayHost));
    result.insert(QStringLiteral("dashboard_token"), dashToken);
    result.insert(QStringLiteral("note"),
                 QStringLiteral("Cindro Proxmox dashboard installed and running on "
                               "https://%1:8443/ (operator MCP :8800, dashboard :8443). %2"
                               "Sign in with the dashboard token above.").arg(machine, spaNote));
    return Response::success(req.id, result);
}

Response ControlServer::handleProxmoxInventory(const Request &req)
{
    // The inventory's PVE API credential stays in the unprivileged service.
    // jarvisd only has that service's distinct loopback MCP bearer.
    const QString tokenPath = Config::configDir() + QStringLiteral("/admin/proxmox_inventory_token");
    const QFileInfo tokenInfo(tokenPath);
#ifdef Q_OS_UNIX
    const auto publicPermissions = QFileDevice::ReadGroup | QFileDevice::WriteGroup |
                                   QFileDevice::ReadOther | QFileDevice::WriteOther;
    if (tokenInfo.permissions() & publicPermissions)
        return Response::failure(req.id, QStringLiteral("not_configured"),
                                 QStringLiteral("Proxmox inventory bearer must be private"));
#endif
    QFile token(tokenPath);
    if (tokenInfo.isSymLink() || !tokenInfo.isFile() || tokenInfo.size() > 4096 ||
        !token.open(QIODevice::ReadOnly))
        return Response::failure(req.id, QStringLiteral("not_configured"),
                                 QStringLiteral("configure the Proxmox inventory service and bearer"));
    McpServerRow service;
    service.transport = QStringLiteral("http");
    service.endpoint = QStringLiteral("http://127.0.0.1:8802/mcp");
    service.token = QString::fromUtf8(token.readAll()).trimmed();
    if (service.token.isEmpty())
        return Response::failure(req.id, QStringLiteral("not_configured"),
                                 QStringLiteral("Proxmox inventory bearer is empty"));
    const auto result = McpRegistry::callTool(service, QStringLiteral("proxmox_inventory"), {}, 15000);
    const QJsonObject inventory = QJsonDocument::fromJson(result.content.toUtf8()).object();
    if (!result.ok || !inventory.value(QStringLiteral("ok")).toBool() ||
        !inventory.value(QStringLiteral("vms")).isArray())
        return Response::failure(req.id, QStringLiteral("inventory_unavailable"),
                                 inventory.value(QStringLiteral("error")).toString(
                                     QStringLiteral("Proxmox inventory service is unavailable")));
    return Response::success(req.id, QJsonObject{{QStringLiteral("vms"), inventory.value(QStringLiteral("vms"))}});
}

Response ControlServer::handleProxmoxStatus(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    if (machine.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine is required"));
    // A single python3 one-liner merges all three sources into ONE JSON
    // object, parsed with one QJsonDocument::fromJson below — no text-marker
    // splitting. An earlier version glued three outputs together with
    // "---STATE---"/"---BLOCKLIST---" sentinel lines and QString::split(),
    // which would misparse if a VM/node name ever contained one of those
    // literal substrings (attacker-influenced or just an odd admin naming
    // choice) — a single JSON blob has no such ambiguity.
    const QString cmd = QStringLiteral(
        "python3 -c '\n"
        "import json, shutil, subprocess\n"
        "def safe(fn, default):\n"
        "    try:\n"
        "        return fn()\n"
        "    except Exception:\n"
        "        return default\n"
        "resources = safe(lambda: json.loads(subprocess.check_output([\"pvesh\",\"get\","
        "\"/cluster/resources\",\"--output-format\",\"json\"])), [])\n"
        "state = safe(lambda: json.load(open(\"/var/lib/jarvis-proxmox-agent/state.json\")), {})\n"
        "blocklist = safe(lambda: json.load(open(\"/etc/jarvis-proxmox-agent/blocklist.json\")), {})\n"
        "has_proxmox = bool(shutil.which(\"qm\") and shutil.which(\"pvesh\"))\n"
        "print(json.dumps({\"resources\": resources, \"state\": state, \"blocklist\": blocklist,"
        "\"has_proxmox\": has_proxmox}))\n"
        "'");
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 20.0, &ok);
    m_audit.record(QStringLiteral("proxmox.status"), ok && r.value(QStringLiteral("ok")).toBool(),
                   QStringLiteral("low"), QStringLiteral("proxmox status %1").arg(machine));
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!r.value(QStringLiteral("ok")).toBool())
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());

    const QJsonObject combined =
        QJsonDocument::fromJson(r.value(QStringLiteral("output")).toString().trimmed().toUtf8())
            .object();
    const QJsonArray resourcesArr = combined.value(QStringLiteral("resources")).toArray();
    const QJsonObject stateVms =
        combined.value(QStringLiteral("state")).toObject().value(QStringLiteral("vms")).toObject();
    const QJsonObject blocklistObj = combined.value(QStringLiteral("blocklist")).toObject();
    QSet<qint64> blocklist;
    for (const QJsonValue &v : blocklistObj.value(QStringLiteral("vmids")).toArray())
        blocklist.insert(v.toVariant().toLongLong());

    QJsonArray vms;
    for (const QJsonValue &rv : resourcesArr) {
        const QJsonObject o = rv.toObject();
        if (o.value(QStringLiteral("type")).toString() != QStringLiteral("qemu"))
            continue;
        const qint64 vmid = o.value(QStringLiteral("vmid")).toVariant().toLongLong();
        const QJsonObject stEntry = stateVms.value(QString::number(vmid)).toObject();
        const double maxmem = o.value(QStringLiteral("maxmem")).toDouble();
        const double mem = o.value(QStringLiteral("mem")).toDouble();
        QJsonObject vm;
        vm.insert(QStringLiteral("vmid"), vmid);
        vm.insert(QStringLiteral("name"), o.value(QStringLiteral("name")));
        vm.insert(QStringLiteral("status"), o.value(QStringLiteral("status")));
        vm.insert(QStringLiteral("cores"), o.value(QStringLiteral("maxcpu")));
        vm.insert(QStringLiteral("memory_mb"), maxmem > 0 ? qint64(maxmem / (1024.0 * 1024.0)) : 0);
        vm.insert(QStringLiteral("cpu_pct"), o.value(QStringLiteral("cpu")).toDouble() * 100.0);
        vm.insert(QStringLiteral("mem_pct"), maxmem > 0 ? (mem / maxmem * 100.0) : 0.0);
        vm.insert(QStringLiteral("blocklisted"), blocklist.contains(vmid));
        vm.insert(QStringLiteral("pending_restart"),
                 stEntry.value(QStringLiteral("pending_restart")).toBool());
        vm.insert(QStringLiteral("last_action"), stEntry.value(QStringLiteral("last_action")));
        vm.insert(QStringLiteral("last_action_at"), stEntry.value(QStringLiteral("last_action_at")));
        vms.append(vm);
    }
    QJsonObject result;
    result.insert(QStringLiteral("vms"), vms);
    // Only register for background polling when this host actually HAS
    // qm+pvesh — the exec above succeeds (exit 0, empty resources) on ANY
    // paired machine with python3, workload manager or not, so a bare
    // "the RPC didn't fail" is not proof of anything. This self-heals the
    // notification registry for pre-existing installs without silently
    // enrolling ordinary paired laptops for a 5-minute remote-exec poll
    // with no way to un-enroll them.
    if (combined.value(QStringLiteral("has_proxmox")).toBool())
        registerProxmoxMachine(machine);
    return Response::success(req.id, result);
}

namespace {

// Deterministic id for a synced proxmox-agent memory row. Encodes the remote
// row's own `created` stamp (so handleProxmoxReport's sync watermark can track
// pve's clock, not our local insert time) plus a short hash of the AGENT identity
// + content. Folding the agent in is what keeps two DIFFERENT machines that emit
// the same decision text in the same remote millisecond from colliding: memory
// ids are a global upsert key, so without it machine B's row would upsert machine
// A's (rewriting its entityRef to B) — A then loses that report and re-imports it
// forever, since its agent-scoped watermark can no longer see the overwritten row.
// Re-importing an identical row (same agent) yields the same id -> MemoryStore::add
// upserts, never inserts a duplicate. (The `created` stays parts[1] for the
// watermark recovery below — only the hash input changed.)
QString proxmoxReportRowId(qint64 remoteCreatedMs, const QString &agent, const QString &text)
{
    const QByteArray h = QCryptographicHash::hash(
        (agent + QLatin1Char('\n') + text).toUtf8(), QCryptographicHash::Sha1).toHex().left(12);
    return QStringLiteral("proxmoxrpt_%1_%2")
        .arg(remoteCreatedMs)
        .arg(QString::fromLatin1(h));
}

// Recover the remote `created` stamp embedded by proxmoxReportRowId(); 0 if the
// id predates this scheme (older empty-id inserts) or is otherwise unparseable
// — which just leaves it out of the watermark max, at worst a one-time harmless
// re-pull (the re-pulled row upserts on its deterministic id).
qint64 proxmoxReportRemoteCreated(const QString &id)
{
    if (!id.startsWith(QStringLiteral("proxmoxrpt_")))
        return 0;
    const QStringList parts = id.split(QLatin1Char('_'));
    if (parts.size() < 3)
        return 0;
    bool ok = false;
    const qint64 v = parts.at(1).toLongLong(&ok);
    return ok ? v : 0;
}

} // namespace

Response ControlServer::handleProxmoxReport(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    if (machine.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine is required"));
    const QString agentName = QStringLiteral("proxmox-") + machine;

    // Watermark on the PVE host's OWN clock. Each imported row is stored under a
    // deterministic, content-addressed id that embeds the remote row's `created`
    // stamp (see proxmoxReportRowId), so the newest remote `created` we've
    // already synced is recoverable WITHOUT mixing clocks: the WHERE below
    // compares remote-to-remote (pve's own clock), never remote-against-our-
    // local-insert-time. That closes both failure modes the old local-timestamp
    // watermark had under clock skew between us and pve — duplicated rows (pve
    // clock ahead of ours) and permanently-skipped rows (pve clock behind ours).
    // Scanning a bounded window of the agent's rows for the max embedded stamp
    // is safe to under-estimate: a miss only re-pulls an already-synced row,
    // which upserts harmlessly on its id.
    qint64 sinceMs = 0;
    for (const MemoryRow &prev : m_memory.search(QString(), 2000, agentName, true)) {
        const qint64 rc = proxmoxReportRemoteCreated(prev.id);
        if (rc > sinceMs)
            sinceMs = rc;
    }

    const QString cmd = QStringLiteral(
        "sqlite3 -json /var/lib/jarvis-proxmox-agent/memory.db "
        "\"SELECT text,tags,created FROM memories WHERE created > %1 ORDER BY created ASC\"")
        .arg(sinceMs);
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 20.0, &ok);
    m_audit.record(QStringLiteral("proxmox.report"), ok && r.value(QStringLiteral("ok")).toBool(),
                   QStringLiteral("low"), QStringLiteral("synced+read proxmox report %1").arg(machine));
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!r.value(QStringLiteral("ok")).toBool())
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());

    const QByteArray out = r.value(QStringLiteral("output")).toString().trimmed().toUtf8();
    const QJsonDocument doc = QJsonDocument::fromJson(out.isEmpty() ? QByteArrayLiteral("[]") : out);
    for (const QJsonValue &rowVal : doc.array()) {
        const QJsonObject row = rowVal.toObject();
        const QString text = row.value(QStringLiteral("text")).toString();
        if (text.trimmed().isEmpty())
            continue;
        QStringList tags;
        const QString tagsRaw = row.value(QStringLiteral("tags")).toString();
        if (!tagsRaw.isEmpty())
            tags << tagsRaw;
        const qint64 remoteCreated =
            row.value(QStringLiteral("created")).toVariant().toLongLong();
        // Deterministic id keyed on the remote row's own `created` + a content
        // hash: re-pulling the same decision UPSERTS (MemoryStore::add treats a
        // supplied id as an upsert key) instead of INSERTing a duplicate, and
        // makes the remote `created` recoverable for the watermark above.
        m_memory.add(text, tags, proxmoxReportRowId(remoteCreated, agentName, text),
                     QStringLiteral("agent"), agentName);
    }

    QJsonArray arr;
    for (const MemoryRow &m : m_memory.search(QString(), 50, agentName, true))
        arr.append(m.toJson());
    QJsonObject result;
    result.insert(QStringLiteral("memories"), arr);
    return Response::success(req.id, result);
}

Response ControlServer::handleProxmoxRestartVm(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    const qint64 vmid = req.params.value(QStringLiteral("vmid")).toVariant().toLongLong();
    if (machine.trimmed().isEmpty() || vmid <= 0)
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine and a positive vmid are required"));
    const QString cmd = QStringLiteral("qm reboot %1").arg(vmid);
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 60.0, &ok);
    const bool success = ok && r.value(QStringLiteral("ok")).toBool();
    m_audit.record(QStringLiteral("proxmox.restart_vm"), success, QStringLiteral("high"),
                   QStringLiteral("restarted VM %1 on %2").arg(vmid).arg(machine));
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!success)
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    // pending_restart in state.json self-clears on the agent's next tick
    // (proxmox_tune re-derives it fresh whenever it next touches this VM);
    // not worth a second remote round-trip just to flip it a few minutes early.
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("vmid"), vmid);
    return Response::success(req.id, result);
}

Response ControlServer::handleProxmoxSetBlocklist(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    if (machine.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine is required"));
    const QJsonArray vmids = req.params.value(QStringLiteral("vmids")).toArray();
    QJsonObject payload;
    payload.insert(QStringLiteral("vmids"), vmids);
    const QByteArray json = QJsonDocument(payload).toJson(QJsonDocument::Compact);
    bool ok = false;
    const QJsonObject r = writeRemoteFile(machine,
                                          QStringLiteral("/etc/jarvis-proxmox-agent/blocklist.json"),
                                          json, QStringLiteral("644"), &ok);
    const bool success = ok && r.value(QStringLiteral("ok")).toBool();
    m_audit.record(QStringLiteral("proxmox.set_blocklist"), success, QStringLiteral("medium"),
                   QStringLiteral("set blocklist on %1: %2")
                       .arg(machine, QString::fromUtf8(json)));
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!success)
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("vmids"), vmids);
    return Response::success(req.id, result);
}

Response ControlServer::handleProxmoxSendDirective(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    const QString text = req.params.value(QStringLiteral("text")).toString();
    if (machine.trimmed().isEmpty() || text.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine and text are required"));

    QJsonObject directive;
    directive.insert(QStringLiteral("text"), text);
    directive.insert(QStringLiteral("at"), QDateTime::currentMSecsSinceEpoch());
    const QByteArray line = QJsonDocument(directive).toJson(QJsonDocument::Compact) + "\n";
    const QString b64 = QString::fromLatin1(line.toBase64());
    // Append (not writeRemoteFile — that overwrites), same base64-over-exec
    // approach to sidestep shell-quoting the free-text directive entirely.
    const QString cmd = QStringLiteral(
        "install -d -m700 /var/lib/jarvis-proxmox-agent && "
        "printf '%1' | base64 -d >> /var/lib/jarvis-proxmox-agent/directives.jsonl")
        .arg(b64);
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 15.0, &ok);
    const bool success = ok && r.value(QStringLiteral("ok")).toBool();
    m_audit.record(QStringLiteral("proxmox.send_directive"), success, QStringLiteral("medium"),
                   QStringLiteral("queued directive on %1: %2").arg(machine, text.left(120)));
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!success)
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, result);
}

// --- VM scout / profiles / questions / tasks / pinged -----------------------

namespace {
// The workload manager's install prefix on the pve host (see
// handleOutpostInstallWorkload's systemd units — keep in sync).
const QString kProxmoxVenvBin =
    QStringLiteral("/opt/jarvis-proxmox-agent/proxmox-mcp/.venv/bin");
const QString kProxmoxStateDir = QStringLiteral("/var/lib/jarvis-proxmox-agent");

// Pending questions + recent pinged events in ONE JSON blob (same
// single-blob rationale as handleProxmoxStatus — no sentinel splitting).
// Double-quotes-only inside: the whole -c body rides in sh single quotes.
QString proxmoxMailboxCmd()
{
    return QStringLiteral(
        "python3 -c '\n"
        "import json\n"
        "base = \"/var/lib/jarvis-proxmox-agent\"\n"
        "def rows(path):\n"
        "    out = []\n"
        "    try:\n"
        "        lines = open(path).read().splitlines()\n"
        "    except OSError:\n"
        "        return out\n"
        "    for line in lines:\n"
        "        line = line.strip()\n"
        "        if not line:\n"
        "            continue\n"
        "        try:\n"
        "            row = json.loads(line)\n"
        "        except ValueError:\n"
        "            continue\n"
        "        if isinstance(row, dict):\n"
        "            out.append(row)\n"
        "    return out\n"
        "answered = {r.get(\"qid\") for r in rows(base + \"/answers.jsonl\") if r.get(\"qid\")}\n"
        "questions = [r for r in rows(base + \"/questions.jsonl\")\n"
        "             if r.get(\"qid\") and r.get(\"qid\") not in answered]\n"
        "events = rows(base + \"/pinged_events.jsonl\")[-50:]\n"
        "events.reverse()\n"
        "print(json.dumps({\"questions\": questions, \"events\": events}))\n"
        "'");
}
} // namespace

Response ControlServer::handleProxmoxScout(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    if (machine.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine is required"));
    QStringList vmids;
    for (const QJsonValue &v : req.params.value(QStringLiteral("vmids")).toArray()) {
        const qint64 vmid = v.toVariant().toLongLong();
        if (vmid > 0)
            vmids << QString::number(vmid);  // ints only — nothing to quote
    }
    // Detached on purpose: a fleet scan runs for minutes, outpost exec has a
    // 60s wall. Progress lands in scout_status.json; UIs poll proxmox.scout_status.
    // `setsid cmd & echo started` exits 0 regardless of whether `cmd` itself
    // exists — a shell backgrounding a nonexistent binary still succeeds at
    // forking — so the binary's presence is checked FIRST and reported
    // honestly instead of claiming success for a scan that never ran (this
    // is the real situation on any host installed before scouting shipped).
    QString cmd = QStringLiteral(
        "if [ -x %1/proxmox-scout ]; then setsid /usr/bin/env -u PYTHONPATH "
        "%1/proxmox-scout --trigger chat").arg(kProxmoxVenvBin);
    if (!vmids.isEmpty())
        cmd += QStringLiteral(" --vmids ") + vmids.join(QLatin1Char(','));
    cmd += QStringLiteral(" >/dev/null 2>&1 </dev/null & echo started; "
                          "else echo missing:proxmox-scout; fi");
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 15.0, &ok);
    const QString output = r.value(QStringLiteral("output")).toString().trimmed();
    const bool success = ok && r.value(QStringLiteral("ok")).toBool()
                        && output == QStringLiteral("started");
    m_audit.record(QStringLiteral("proxmox.scout"), success, QStringLiteral("medium"),
                   QStringLiteral("started VM scout on %1 (%2)")
                       .arg(machine, vmids.isEmpty() ? QStringLiteral("fleet")
                                                     : vmids.join(QLatin1Char(','))));
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (output.startsWith(QStringLiteral("missing:")))
        return Response::failure(req.id, QStringLiteral("scout_not_installed"),
                                 QStringLiteral("proxmox-scout isn't installed on %1 — redeploy "
                                               "proxmox-mcp on the host (re-run "
                                               "outpost.install_workload) to pick up VM scouting")
                                     .arg(machine));
    if (!success)
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("started"), true);
    return Response::success(req.id, result);
}

Response ControlServer::handleProxmoxScoutStatus(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    if (machine.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine is required"));
    const QString cmd = QStringLiteral(
        "python3 -c '\n"
        "import json\n"
        "try:\n"
        "    status = json.load(open(\"/var/lib/jarvis-proxmox-agent/scout_status.json\"))\n"
        "except Exception:\n"
        "    status = {\"state\": \"idle\"}\n"
        "if not isinstance(status, dict):\n"
        "    status = {\"state\": \"idle\"}\n"
        "print(json.dumps({\"scout\": status}))\n"
        "'");
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 15.0, &ok);
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!r.value(QStringLiteral("ok")).toBool())
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    const QJsonObject parsed =
        QJsonDocument::fromJson(r.value(QStringLiteral("output")).toString().trimmed().toUtf8())
            .object();
    QJsonObject result;
    result.insert(QStringLiteral("scout"), parsed.value(QStringLiteral("scout")).toObject());
    return Response::success(req.id, result);
}

Response ControlServer::handleProxmoxVmProfile(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    const qint64 vmid = req.params.value(QStringLiteral("vmid")).toVariant().toLongLong();
    if (machine.trimmed().isEmpty() || vmid <= 0)
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine and a positive vmid are required"));
    // vmid is a validated integer — the only interpolated value. The profile
    // text comes back JSON-wrapped, so markdown content can't confuse parsing.
    const QString cmd = QStringLiteral(
        "python3 -c '\n"
        "import json\n"
        "vmid = %1\n"
        "try:\n"
        "    text = open(\"/var/lib/jarvis-proxmox-agent/vms/\" + str(vmid) + \".md\").read()\n"
        "except OSError:\n"
        "    text = \"\"\n"
        "print(json.dumps({\"vmid\": vmid, \"exists\": bool(text), \"profile\": text}))\n"
        "'").arg(vmid);
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 15.0, &ok);
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!r.value(QStringLiteral("ok")).toBool())
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    const QJsonObject parsed =
        QJsonDocument::fromJson(r.value(QStringLiteral("output")).toString().trimmed().toUtf8())
            .object();
    return Response::success(req.id, parsed);
}

Response ControlServer::handleProxmoxQuestions(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    if (machine.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine is required"));
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, proxmoxMailboxCmd(), 15.0, &ok);
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!r.value(QStringLiteral("ok")).toBool())
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    const QJsonObject parsed =
        QJsonDocument::fromJson(r.value(QStringLiteral("output")).toString().trimmed().toUtf8())
            .object();
    const QJsonArray questions = parsed.value(QStringLiteral("questions")).toArray();
    // Deliberately does NOT mark these seen: the design is "Outpost page +
    // inbox ping", not "page suppresses the ping" — a user who leaves a
    // dashboard open on this page must still get notified within the next
    // 5-minute mailbox poll, not silently never. Same reasoning as
    // handleProxmoxPingedList below. Also deliberately does NOT
    // registerProxmoxMachine: unlike proxmox.status (backed by a real
    // qm/pvesh check), this exec succeeds on any machine with python3, so
    // it proves nothing about whether the workload manager is installed.
    QJsonObject result;
    result.insert(QStringLiteral("questions"), questions);
    return Response::success(req.id, result);
}

Response ControlServer::handleProxmoxAnswer(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    const QString qid = req.params.value(QStringLiteral("qid")).toString();
    const QString answer = req.params.value(QStringLiteral("answer")).toString();
    if (machine.trimmed().isEmpty() || qid.trimmed().isEmpty() || answer.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine, qid and answer are required"));
    QJsonObject row;
    row.insert(QStringLiteral("qid"), qid);
    row.insert(QStringLiteral("answer"), answer);
    row.insert(QStringLiteral("at"), QDateTime::currentMSecsSinceEpoch());
    const QByteArray line = QJsonDocument(row).toJson(QJsonDocument::Compact) + "\n";
    const QString b64 = QString::fromLatin1(line.toBase64());
    // Same append-over-base64 as send_directive: qid/answer are free text and
    // must never ride inline in a shell command.
    const QString cmd = QStringLiteral(
        "install -d -m700 %1 && printf '%2' | base64 -d >> %1/answers.jsonl")
        .arg(kProxmoxStateDir, b64);
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 15.0, &ok);
    const bool success = ok && r.value(QStringLiteral("ok")).toBool();
    m_audit.record(QStringLiteral("proxmox.answer"), success, QStringLiteral("medium"),
                   QStringLiteral("answered %1 on %2: %3").arg(qid, machine, answer.left(120)));
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!success)
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    markProxmoxSeen({machine + QLatin1Char(':') + qid});
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("qid"), qid);
    return Response::success(req.id, result);
}

Response ControlServer::handleProxmoxAskAgent(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    const QString text = req.params.value(QStringLiteral("text")).toString();
    QString kind = req.params.value(QStringLiteral("kind")).toString();
    if (kind != QStringLiteral("task"))
        kind = QStringLiteral("ask");
    if (machine.trimmed().isEmpty() || text.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine and text are required"));
    const QString rid = QStringLiteral("t-%1-%2")
        .arg(QDateTime::currentMSecsSinceEpoch())
        .arg(QRandomGenerator::system()->bounded(0x10000), 4, 16, QLatin1Char('0'));
    QJsonObject row;
    row.insert(QStringLiteral("rid"), rid);
    row.insert(QStringLiteral("kind"), kind);
    row.insert(QStringLiteral("text"), text);
    row.insert(QStringLiteral("at"), QDateTime::currentMSecsSinceEpoch());
    const QByteArray line = QJsonDocument(row).toJson(QJsonDocument::Compact) + "\n";
    const QString b64 = QString::fromLatin1(line.toBase64());
    // Queue the task, then best-effort kick the agent's schedule to run NOW
    // (proxmox-agent-kick -> loopback schedule.run_now on the pve jarvisd).
    // The trailing `; echo queued` keeps exit 0 even when the kick binary is
    // missing (pre-upgrade install) — the tick picks the task up within 5min.
    const QString cmd = QStringLiteral(
        "install -d -m700 %1 && printf '%2' | base64 -d >> %1/agent_tasks.jsonl && "
        "{ setsid /usr/bin/env -u PYTHONPATH %3/proxmox-agent-kick "
        ">/dev/null 2>&1 </dev/null & } ; echo queued")
        .arg(kProxmoxStateDir, b64, kProxmoxVenvBin);
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 15.0, &ok);
    const bool success = ok && r.value(QStringLiteral("ok")).toBool();
    m_audit.record(QStringLiteral("proxmox.ask_agent"), success, QStringLiteral("medium"),
                   QStringLiteral("asked agent on %1 (%2): %3")
                       .arg(machine, kind, text.left(120)));
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!success)
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    // Deliberately no registerProxmoxMachine here — appending a jsonl line
    // succeeds on any host with a writable filesystem, so it proves nothing
    // about whether the workload manager is installed (see handleProxmoxStatus).
    QJsonObject result;
    result.insert(QStringLiteral("ok"), true);
    result.insert(QStringLiteral("rid"), rid);
    result.insert(QStringLiteral("kick_started"), true);
    return Response::success(req.id, result);
}

Response ControlServer::handleProxmoxAgentReply(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    const QString rid = req.params.value(QStringLiteral("rid")).toString();
    if (machine.trimmed().isEmpty() || rid.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine and rid are required"));
    // Fetch ALL replies and filter here — rid is caller-supplied free text
    // and must never be interpolated into the remote command.
    const QString cmd = QStringLiteral(
        "python3 -c '\n"
        "import json\n"
        "out = []\n"
        "try:\n"
        "    lines = open(\"/var/lib/jarvis-proxmox-agent/agent_replies.jsonl\").read().splitlines()\n"
        "except OSError:\n"
        "    lines = []\n"
        "for line in lines:\n"
        "    line = line.strip()\n"
        "    if not line:\n"
        "        continue\n"
        "    try:\n"
        "        row = json.loads(line)\n"
        "    except ValueError:\n"
        "        continue\n"
        "    if isinstance(row, dict):\n"
        "        out.append(row)\n"
        "print(json.dumps({\"replies\": out}))\n"
        "'");
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 15.0, &ok);
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!r.value(QStringLiteral("ok")).toBool())
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    const QJsonObject parsed =
        QJsonDocument::fromJson(r.value(QStringLiteral("output")).toString().trimmed().toUtf8())
            .object();
    QJsonObject result;
    result.insert(QStringLiteral("rid"), rid);
    result.insert(QStringLiteral("pending"), true);
    for (const QJsonValue &rv : parsed.value(QStringLiteral("replies")).toArray()) {
        const QJsonObject row = rv.toObject();
        if (row.value(QStringLiteral("rid")).toString() != rid)
            continue;
        result.insert(QStringLiteral("pending"), false);
        result.insert(QStringLiteral("reply"), row.value(QStringLiteral("reply")));
        result.insert(QStringLiteral("replied_at"), row.value(QStringLiteral("at")));
    }
    return Response::success(req.id, result);
}

Response ControlServer::handleProxmoxPingedList(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    if (machine.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine is required"));
    const QString cmd = QStringLiteral(
        "python3 -c '\n"
        "import json\n"
        "base = \"/var/lib/jarvis-proxmox-agent\"\n"
        "try:\n"
        "    rules = json.load(open(base + \"/pinged.json\")).get(\"rules\", [])\n"
        "except Exception:\n"
        "    rules = []\n"
        "events = []\n"
        "try:\n"
        "    lines = open(base + \"/pinged_events.jsonl\").read().splitlines()\n"
        "except OSError:\n"
        "    lines = []\n"
        "for line in lines[-50:]:\n"
        "    line = line.strip()\n"
        "    if not line:\n"
        "        continue\n"
        "    try:\n"
        "        row = json.loads(line)\n"
        "    except ValueError:\n"
        "        continue\n"
        "    if isinstance(row, dict):\n"
        "        events.append(row)\n"
        "events.reverse()\n"
        "print(json.dumps({\"rules\": rules, \"events\": events}))\n"
        "'");
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 15.0, &ok);
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!r.value(QStringLiteral("ok")).toBool())
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    const QJsonObject parsed =
        QJsonDocument::fromJson(r.value(QStringLiteral("output")).toString().trimmed().toUtf8())
            .object();
    // Deliberately does NOT mark events seen here — same reasoning as
    // handleProxmoxQuestions: a dashboard left open on this page must not
    // silently suppress the promised inbox ping for a newly-fired rule.
    QJsonObject result;
    result.insert(QStringLiteral("rules"), parsed.value(QStringLiteral("rules")).toArray());
    result.insert(QStringLiteral("events"), parsed.value(QStringLiteral("events")).toArray());
    return Response::success(req.id, result);
}

// pinged_add / pinged_remove ship their payload as a base64 JSON file and run
// the HOST's own pinged_store through the workload venv — one validator (the
// same one the agent's tools use), not a C++ re-implementation that drifts.
Response ControlServer::handleProxmoxPingedAdd(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    const QString name = req.params.value(QStringLiteral("name")).toString();
    const QString action = req.params.value(QStringLiteral("action")).toString();
    if (machine.trimmed().isEmpty() || name.trimmed().isEmpty() || action.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine, name and action are required"));
    QJsonObject payload;
    payload.insert(QStringLiteral("name"), name);
    payload.insert(QStringLiteral("action"), action);
    payload.insert(QStringLiteral("vmid"),
                  req.params.value(QStringLiteral("vmid")).toVariant().toLongLong());
    payload.insert(QStringLiteral("condition"),
                  req.params.value(QStringLiteral("condition")).toString());
    payload.insert(QStringLiteral("time"), req.params.value(QStringLiteral("time")).toString());
    const QString b64 = QString::fromLatin1(
        QJsonDocument(payload).toJson(QJsonDocument::Compact).toBase64());
    const QString cmd = QStringLiteral(
        "install -d -m700 %1 && T=$(mktemp %1/.pinged_add.XXXXXX) && "
        "printf '%2' | base64 -d > \"$T\" && "
        "JARVIS_PINGED_PAYLOAD=\"$T\" /usr/bin/env -u PYTHONPATH %3/python3 -c '\n"
        "import json, os, time\n"
        "path = os.environ[\"JARVIS_PINGED_PAYLOAD\"]\n"
        "req = json.load(open(path))\n"
        "os.unlink(path)\n"
        "from proxmox_mcp import config, pinged_store\n"
        "print(json.dumps(pinged_store.add_rule(config.PINGED_FILE,\n"
        "    name=str(req.get(\"name\", \"\")), action=str(req.get(\"action\", \"\")),\n"
        "    vmid=int(req.get(\"vmid\", 0) or 0),\n"
        "    condition=str(req.get(\"condition\", \"\")),\n"
        "    time_of_day=str(req.get(\"time\", \"\")),\n"
        "    now_ms=int(time.time() * 1000))))\n"
        "'").arg(kProxmoxStateDir, b64, kProxmoxVenvBin);
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 20.0, &ok);
    const bool success = ok && r.value(QStringLiteral("ok")).toBool();
    m_audit.record(QStringLiteral("proxmox.pinged_add"), success, QStringLiteral("medium"),
                   QStringLiteral("added pinged rule '%1' on %2").arg(name, machine));
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!success)
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    const QJsonObject parsed =
        QJsonDocument::fromJson(r.value(QStringLiteral("output")).toString().trimmed().toUtf8())
            .object();
    if (!parsed.value(QStringLiteral("ok")).toBool())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 parsed.value(QStringLiteral("error")).toString());
    // Deliberately no registerProxmoxMachine here — see handleProxmoxStatus,
    // the sole source of truth for "this machine actually runs the workload
    // manager" (install_workload registers directly, already preflighted).
    return Response::success(req.id, parsed);
}

Response ControlServer::handleProxmoxPingedRemove(const Request &req)
{
    const QString machine = req.params.value(QStringLiteral("machine")).toString();
    const QString ruleId = req.params.value(QStringLiteral("rule_id")).toString();
    if (machine.trimmed().isEmpty() || ruleId.trimmed().isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 QStringLiteral("machine and rule_id are required"));
    QJsonObject payload;
    payload.insert(QStringLiteral("id"), ruleId);
    const QString b64 = QString::fromLatin1(
        QJsonDocument(payload).toJson(QJsonDocument::Compact).toBase64());
    const QString cmd = QStringLiteral(
        "install -d -m700 %1 && T=$(mktemp %1/.pinged_rm.XXXXXX) && "
        "printf '%2' | base64 -d > \"$T\" && "
        "JARVIS_PINGED_PAYLOAD=\"$T\" /usr/bin/env -u PYTHONPATH %3/python3 -c '\n"
        "import json, os\n"
        "path = os.environ[\"JARVIS_PINGED_PAYLOAD\"]\n"
        "req = json.load(open(path))\n"
        "os.unlink(path)\n"
        "from proxmox_mcp import config, pinged_store\n"
        "print(json.dumps(pinged_store.remove_rule(config.PINGED_FILE, str(req.get(\"id\", \"\")))))\n"
        "'").arg(kProxmoxStateDir, b64, kProxmoxVenvBin);
    bool ok = false;
    const QJsonObject r = execOnMachine(machine, cmd, 20.0, &ok);
    const bool success = ok && r.value(QStringLiteral("ok")).toBool();
    m_audit.record(QStringLiteral("proxmox.pinged_remove"), success, QStringLiteral("medium"),
                   QStringLiteral("removed pinged rule %1 on %2").arg(ruleId, machine));
    if (!ok)
        return Response::failure(req.id, QStringLiteral("outpost_unreachable"),
                                 QStringLiteral("outpost-mcp (:%1) unreachable").arg(outpostPort()));
    if (!success)
        return Response::failure(req.id, QStringLiteral("exec_failed"),
                                 r.value(QStringLiteral("error")).toString());
    const QJsonObject parsed =
        QJsonDocument::fromJson(r.value(QStringLiteral("output")).toString().trimmed().toUtf8())
            .object();
    if (!parsed.value(QStringLiteral("ok")).toBool())
        return Response::failure(req.id, QStringLiteral("bad_request"),
                                 parsed.value(QStringLiteral("error")).toString());
    return Response::success(req.id, parsed);
}

// --- proxmox notification plumbing ------------------------------------------

void ControlServer::registerProxmoxMachine(const QString &machine)
{
    if (machine.trimmed().isEmpty())
        return;
    const QString path = jarvis::dataDir() + QStringLiteral("/proxmox_machines.json");
    QStringList machines;
    {
        QFile f(path);
        if (f.open(QIODevice::ReadOnly)) {
            for (const QJsonValue &v : QJsonDocument::fromJson(f.readAll())
                                           .object().value(QStringLiteral("machines")).toArray())
                machines << v.toString();
        }
    }
    if (machines.contains(machine))
        return;
    machines << machine;
    QJsonObject obj;
    obj.insert(QStringLiteral("machines"), QJsonArray::fromStringList(machines));
    QDir().mkpath(jarvis::dataDir());
    QFile f(path);
    if (f.open(QIODevice::WriteOnly | QIODevice::Truncate))
        f.write(QJsonDocument(obj).toJson(QJsonDocument::Compact));
}

void ControlServer::markProxmoxSeen(const QStringList &keys)
{
    if (keys.isEmpty())
        return;
    const QString path = jarvis::dataDir() + QStringLiteral("/proxmox_seen_notifications.json");
    QSet<QString> seen;
    {
        QFile f(path);
        if (f.open(QIODevice::ReadOnly)) {
            for (const QJsonValue &v : QJsonDocument::fromJson(f.readAll())
                                           .object().value(QStringLiteral("keys")).toArray())
                seen.insert(v.toString());
        }
    }
    const int before = seen.size();
    for (const QString &k : keys)
        if (!k.endsWith(QLatin1Char(':')))
            seen.insert(k);
    if (seen.size() == before)
        return;
    QJsonArray arr;
    for (const QString &k : std::as_const(seen))
        arr.append(k);
    QJsonObject obj;
    obj.insert(QStringLiteral("keys"), arr);
    QDir().mkpath(jarvis::dataDir());
    QFile f(path);
    if (f.open(QIODevice::WriteOnly | QIODevice::Truncate))
        f.write(QJsonDocument(obj).toJson(QJsonDocument::Compact));
}

bool ControlServer::phoneNotifyUser(const QString &title, const QString &message)
{
    // Route through the existing phone.mcp proxy (the bearer stays in the
    // daemon); notify_user lands in the Jarvis inbox on every surface.
    Request req;
    req.id = 0;
    req.method = QStringLiteral("phone.mcp");
    QJsonObject args;
    args.insert(QStringLiteral("title"), title);
    args.insert(QStringLiteral("message"), message);
    QJsonObject params;
    params.insert(QStringLiteral("name"), QStringLiteral("notify_user"));
    params.insert(QStringLiteral("arguments"), args);
    req.params = params;
    return handlePhoneMcp(req).ok;
}

void ControlServer::pollProxmoxMailboxes()
{
    QStringList machines;
    {
        QFile f(jarvis::dataDir() + QStringLiteral("/proxmox_machines.json"));
        if (f.open(QIODevice::ReadOnly)) {
            for (const QJsonValue &v : QJsonDocument::fromJson(f.readAll())
                                           .object().value(QStringLiteral("machines")).toArray()) {
                const QString m = v.toString();
                if (!m.trimmed().isEmpty())
                    machines << m;
            }
        }
    }
    if (machines.isEmpty())
        return;

    const QString seenPath = jarvis::dataDir() + QStringLiteral("/proxmox_seen_notifications.json");
    QSet<QString> seen;
    {
        QFile f(seenPath);
        if (f.open(QIODevice::ReadOnly)) {
            for (const QJsonValue &v : QJsonDocument::fromJson(f.readAll())
                                           .object().value(QStringLiteral("keys")).toArray())
                seen.insert(v.toString());
        }
    }

    QSet<QString> live;          // keys still visible on a machine we reached
    QSet<QString> polledPrefixes; // "machine:" prefixes we successfully polled
    bool changed = false;
    for (const QString &machine : std::as_const(machines)) {
        bool ok = false;
        const QJsonObject r = execOnMachine(machine, proxmoxMailboxCmd(), 15.0, &ok);
        if (!ok || !r.value(QStringLiteral("ok")).toBool())
            continue;  // unreachable now -> keep its seen keys, retry next poll
        const QJsonObject parsed = QJsonDocument::fromJson(
            r.value(QStringLiteral("output")).toString().trimmed().toUtf8()).object();
        polledPrefixes.insert(machine + QLatin1Char(':'));

        for (const QJsonValue &qv : parsed.value(QStringLiteral("questions")).toArray()) {
            const QJsonObject q = qv.toObject();
            const QString qid = q.value(QStringLiteral("qid")).toString();
            if (qid.isEmpty())
                continue;
            const QString key = machine + QLatin1Char(':') + qid;
            live.insert(key);
            if (seen.contains(key))
                continue;
            const qint64 vmid = q.value(QStringLiteral("vmid")).toVariant().toLongLong();
            const QString where = vmid > 0 ? QStringLiteral("VM %1: ").arg(vmid) : QString();
            phoneNotifyUser(QStringLiteral("Proxmox agent question (%1)").arg(machine),
                            where + q.value(QStringLiteral("question")).toString()
                                + QStringLiteral("\nAnswer it on the Outpost page."));
            seen.insert(key);
            changed = true;
        }
        for (const QJsonValue &ev : parsed.value(QStringLiteral("events")).toArray()) {
            const QJsonObject e = ev.toObject();
            const QString eid = e.value(QStringLiteral("eid")).toString();
            if (eid.isEmpty())
                continue;
            const QString key = machine + QLatin1Char(':') + eid;
            live.insert(key);
            if (seen.contains(key))
                continue;
            const qint64 vmid = e.value(QStringLiteral("vmid")).toVariant().toLongLong();
            const QString where = vmid > 0 ? QStringLiteral(" on VM %1").arg(vmid) : QString();
            phoneNotifyUser(QStringLiteral("Pinged fired (%1)").arg(machine),
                            QStringLiteral("'%1'%2: %3")
                                .arg(e.value(QStringLiteral("name")).toString(), where,
                                     e.value(QStringLiteral("result")).toString()));
            seen.insert(key);
            changed = true;
        }
    }

    // Prune seen keys that are gone from machines we actually reached —
    // answered questions and events that scrolled out of the last-50 window
    // can never ping again, so dropping them keeps the file bounded.
    QSet<QString> pruned;
    for (const QString &key : std::as_const(seen)) {
        bool belongsToPolled = false;
        for (const QString &prefix : std::as_const(polledPrefixes)) {
            if (key.startsWith(prefix)) {
                belongsToPolled = true;
                break;
            }
        }
        if (!belongsToPolled || live.contains(key))
            pruned.insert(key);
        else
            changed = true;
    }
    if (!changed)
        return;
    QJsonArray arr;
    for (const QString &k : std::as_const(pruned))
        arr.append(k);
    QJsonObject obj;
    obj.insert(QStringLiteral("keys"), arr);
    QDir().mkpath(jarvis::dataDir());
    QFile f(seenPath);
    if (f.open(QIODevice::WriteOnly | QIODevice::Truncate))
        f.write(QJsonDocument(obj).toJson(QJsonDocument::Compact));
}

Response ControlServer::handleAuditList(const Request &req)
{
    const int limit = req.params.value(QStringLiteral("limit")).toInt(100);
    QJsonArray arr;
    for (const AuditRow &a : m_audit.list(limit))
        arr.append(a.toJson());
    QJsonObject result;
    result.insert(QStringLiteral("entries"), arr);
    return Response::success(req.id, result);
}

// --- prompt-injection gating (BUILD_SPEC) -----------------------------------

bool ControlServer::gateForInjection(const QString &sessionId, const QString &brain,
                                     const QString &text)
{
    const InjectionGuard::Result scan = InjectionGuard::scanText(text, QStringLiteral("turn"));
    if (!scan.risky) {
        // Audit the (clean) turn at low risk so the log shows activity.
        m_audit.record(QStringLiteral("session.send"), true, QStringLiteral("low"),
                       text.left(80), sessionId);
        return false;
    }

    // Risky. Always audit. For the ApiBrain path we can intercept BEFORE the
    // turn reaches the model, so we BLOCK and emit an approval. CLI brains
    // (codex/claude) run their own in-process tool loop and rely on their own
    // approval modes (see docs/HERMES_FEATURES.md) — we audit + notify but do
    // not block (we can't intercept mid-loop).
    m_audit.record(QStringLiteral("injection.detect"), false, scan.risk,
                   scan.summary(), sessionId);
    m_notify.approvalNeeded(scan.summary(), sessionId);

    if (brain == QStringLiteral("api")) {
        // Random, registry-tracked approval id (same anti-forgery rationale as
        // requestTakeOver) so only a genuinely-pending id can release the held turn.
        reapPendingApprovals(sessionId, QStringLiteral("inject"));
        const QString approvalId = genApprovalId(QStringLiteral("inject"));
        m_pendingApprovals.insert(
            approvalId, PendingApproval{sessionId, QStringLiteral("inject"),
                                        QDateTime::currentMSecsSinceEpoch() + kApprovalTtlMs});
        NormalizedBrainEvent ev = NormalizedBrainEvent::approval(
            approvalId, scan.summary(), scan.risk);
        onBrainEvent(sessionId, ev);
        return true; // caller holds the turn
    }
    return false; // CLI brain: audited + notified, but not blocked
}

// --- event fan-out ---------------------------------------------------------

int ControlServer::publishLifecycleEvent(const QString &sessionId,
                                          const NormalizedBrainEvent &evIn)
{
    NormalizedBrainEvent ev = evIn;
    noteFaceEvent(sessionId, ev);
    ev.seq = m_store.appendEvent(sessionId, ev, &ev.ts); // E05.01: live seq == stored seq
    if (ev.seq < 0 && (ev.kind == NormalizedBrainEvent::Kind::ChatCard || ev.kind == NormalizedBrainEvent::Kind::Attachment ||
        ev.fields.contains(QStringLiteral("message_id"))))
        return ev.seq;
    noteGlobalEvent(sessionId, ev);
    broadcastSessionEvent(sessionId, ev);
    emit sessionEvent(sessionId, ev);
    return ev.seq;
}

// Truthful bot-face signals (E01.04): fold one event of this session into its
// FaceTrack. Only what the stream proves — see ControlServer.h FaceTrack.
void ControlServer::noteFaceEvent(const QString &sessionId, const NormalizedBrainEvent &ev)
{
    using K = NormalizedBrainEvent::Kind;
    FaceTrack &ft = m_faceTrack[sessionId];
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    ft.lastEventMs = now;
    switch (ev.kind) {
    case K::TurnStarted:
        ft.tools.clear();
        ft.turnErrored = false;
        break;
    case K::ToolCall: {
        const QString name = ev.fields.value(QStringLiteral("name")).toString();
        const QString id = ev.fields.value(QStringLiteral("call_id")).toString();
        ft.tools.insert(id, name.endsWith(QStringLiteral("ask_user")));
        break;
    }
    case K::ToolResult:
        ft.tools.remove(ev.fields.value(QStringLiteral("call_id")).toString());
        break;
    case K::Error:
        ft.turnErrored = true;
        ft.tools.clear();
        break;
    case K::Final:
        // "Done" only for a turn that really completed: not cancelled by the
        // user, no error along the way.
        if (!ft.turnErrored && !ev.fields.value(QStringLiteral("cancelled")).toBool())
            ft.completedAtMs = now;
        ft.tools.clear();
        ft.turnErrored = false;
        break;
    default:
        break;
    }
}

QString ControlServer::executiveFaceState()
{
    // Most urgent first: needs-you beats busy beats a recent success beats idle.
    static const QStringList urgency = {
        QStringLiteral("alert"), QStringLiteral("approval"), QStringLiteral("blocked"),
        QStringLiteral("using_tool"), QStringLiteral("working"),
        QStringLiteral("talking"), QStringLiteral("thinking"), QStringLiteral("listening"),
        QStringLiteral("surprised"), QStringLiteral("happy"), QStringLiteral("idle"),
        QStringLiteral("sleeping")};
    if (m_emergency.isEngaged())
        return QStringLiteral("alert");
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    int best = urgency.indexOf(QStringLiteral("idle"));
    // Registry asks with no session still need the user.
    for (auto it = m_pendingApprovals.cbegin(); it != m_pendingApprovals.cend(); ++it)
        if (it->sessionId.isEmpty() && it->expiresAt > now)
            best = qMin(best, int(urgency.indexOf(QStringLiteral("approval"))));
    for (const SessionRow &row : m_store.list()) {
        if (!row.parentSessionId.isEmpty() ||
            (!row.standingBotId.isEmpty() && row.standingBotId != QStringLiteral("exec")) ||
            (row.standingBotId.isEmpty() && !row.agent.isEmpty() && row.agent != QStringLiteral("cindro")))
            continue;
        const int i = urgency.indexOf(faceStateFor(row.id, now));
        if (i >= 0)
            best = qMin(best, i);
    }
    return urgency.value(best, QStringLiteral("idle"));
}

QString ControlServer::faceStateFor(const QString &sessionId, qint64 nowMs) const
{
    const FaceTrack ft = m_faceTrack.value(sessionId);
    Brain *brain = m_brains.value(sessionId, nullptr);
    const bool busy = brain && brain->isBusy();

    BotFaceState::Signals sig;
    sig.nowMs = nowMs;
    // The daemon is answering, so the bot is reachable; offline is the
    // client's call (lost connection / device unreachable).
    sig.available = true;
    for (auto it = m_pendingApprovals.cbegin(); it != m_pendingApprovals.cend(); ++it) {
        if (it->sessionId == sessionId && it->expiresAt > nowMs) {
            sig.decisionPending = true;
            break;
        }
    }
    sig.inputPending = busy && std::any_of(ft.tools.cbegin(), ft.tools.cend(), [](bool awaiting) { return awaiting; });
    sig.toolRunning = busy && !ft.tools.isEmpty();
    // A dispatched subagent of this session still running = a worker running.
    for (auto it = m_subagentPendingWake.cbegin(); it != m_subagentPendingWake.cend(); ++it) {
        if (it.value() != sessionId)
            continue;
        if (Brain *child = m_brains.value(it.key(), nullptr); child && child->isBusy()) {
            sig.workerRunning = true;
            break;
        }
    }
    sig.turnInProgress = busy;
    sig.verifiedAtMs = ft.completedAtMs;
    sig.lastEventAtMs = ft.lastEventMs;
    return BotFaceState::computeName(sig);
}

void ControlServer::onBrainEvent(const QString &sessionId, const NormalizedBrainEvent &evIn)
{
    // Local copy so the persisted seq/ts (E05.01) ride on the live frames below.
    NormalizedBrainEvent ev = evIn;
    // The user hit Stop and hasn't sent since: anything still arriving is a
    // straggler from the killed brain (a CLI flushing buffered stdout, an "exited"
    // error). cancelSession already published final{cancelled}; letting these
    // through would flip every client back to "busy" with no final to clear it.
    if (m_userStopped.contains(sessionId))
        return;
    // The daemon already announced this turn (sendToSession); drop the brain's own
    // turn_started so history + clients see exactly one per turn.
    if (ev.kind == NormalizedBrainEvent::Kind::TurnStarted
        && m_turnAnnounced.contains(sessionId))
        return;
    if (ev.kind == NormalizedBrainEvent::Kind::Final
        || ev.kind == NormalizedBrainEvent::Kind::Error)
        m_turnAnnounced.remove(sessionId);

    const auto setupRow = m_store.get(sessionId);
    const bool onboarding = setupRow && isExecutiveSetup(*setupRow);
    if (ev.kind == NormalizedBrainEvent::Kind::MessageDelta)
        return;
    if (onboarding) {
        filterOnboardingEvent(sessionId, ev);
        if (ev.kind == NormalizedBrainEvent::Kind::Message &&
            ev.fields.value(QStringLiteral("text")).toString().isEmpty())
            return;
        if (ev.kind == NormalizedBrainEvent::Kind::Final &&
            !ev.fields.value(QStringLiteral("cancelled")).toBool())
            commitOnboardingCards(sessionId);
    }

    if (setupRow && setupRow->standingBotId == QStringLiteral("exec") &&
        ev.kind == NormalizedBrainEvent::Kind::Message &&
        ev.fields.value(QStringLiteral("role")).toString() == QStringLiteral("assistant")) {
        // Do not surface an unconfirmed presentation as an application result.
        // The native tool response and the actual card are the confirmation.
        static const QRegularExpression presentation(QStringLiteral(
            R"((?im)^.*(?:(?:presented|published|displayed|shown|created|added|attached|sent|rendered|here(?:'s| is))[^.\n]*\bcard\b|\bcard\b[^.\n]*(?:above|below|is ready|should appear|has been (?:shown|sent|created|published))).*$)"));
        QString text = ev.fields.value(QStringLiteral("text")).toString();
        if (text.contains(presentation)) {
            text.remove(presentation);
            if (!m_cardPresentedThisTurn.contains(sessionId) && m_onboardingCards.value(sessionId).isEmpty())
                text += QStringLiteral("\nCindro has not published a card for this turn.");
            ev.fields.insert(QStringLiteral("text"), text.trimmed());
            if (text.trimmed().isEmpty())
                return;
        }
    }

    noteFaceEvent(sessionId, ev);
    annotateToolEvent(sessionId, ev); // E13.07 activity label + E13.10 detail record
    noteUsage(sessionId, ev);         // E14.03 usage ledger
    noteMemoryEvent(sessionId, ev); // E16.03 episodes + E16.05 token meter

    // Persist first so history is durable even if no client is connected. The
    // assigned seq is stamped onto the live frame (E05.01).
    ev.seq = m_store.appendEvent(sessionId, ev, &ev.ts);
    noteGlobalEvent(sessionId, ev);
    // E06.03: a worker's own events are its liveness proof — renew its task
    // lease as they arrive, and remember the thread it runs on (resume target).
    if (auto qit = m_queueItemBySession.constFind(sessionId); qit != m_queueItemBySession.constEnd()) {
        m_kanban.renewLease(qit.value(), kTaskLeaseMs);
        if (ev.kind == NormalizedBrainEvent::Kind::ThreadStarted && !ev.threadId().isEmpty())
            m_kanban.setThread(qit.value(), ev.threadId());
    }

    // Mirror brain lifecycle into the session row state.
    if (ev.kind == NormalizedBrainEvent::Kind::ThreadStarted) {
        const QString threadId = ev.threadId();
        if (!threadId.isEmpty())
            m_store.updateThreadId(sessionId, threadId);
    } else if (ev.kind == NormalizedBrainEvent::Kind::Final) {
        if (!onboarding || setupRow->state != QStringLiteral("error"))
            m_store.updateState(sessionId, QStringLiteral("idle"));
        if (!onboarding)
            noteTurnDone(sessionId, ev); // E15.01: only user chats notify, through the router
        // PRIMARY subagent-done trigger: a subagent's turn just completed (its
        // summary is already persisted above), so wake its parent now. This is far
        // more reliable than turnFinished (which can lag/never fire for a child).
        wakeParentForSubagent(sessionId);
    } else if (ev.kind == NormalizedBrainEvent::Kind::Error) {
        if (auto wake = m_inboxWakes.find(sessionId); wake != m_inboxWakes.end())
            wake->failed = true;
        m_store.updateState(sessionId, QStringLiteral("error"));
        // A failed subagent should still un-block the parent.
        wakeParentForSubagent(sessionId);
    }

    // Desktop notifications on attention events (BUILD_SPEC: approval needed /
    // task done). The device channel separately FCM-pushes the same events; this
    // is the LOCAL notify-send path via NotifyService.
    if (ev.kind == NormalizedBrainEvent::Kind::Approval) {
        // E10: brain-issued approvals go through the same registry + proof.
        const QString aid = ev.fields.value(QStringLiteral("approval_id")).toString();
        if (!aid.isEmpty() && !m_pendingApprovals.contains(aid)) {
            PendingApproval pa{sessionId, QStringLiteral("brain"),
                               QDateTime::currentMSecsSinceEpoch() + kApprovalTtlMs};
            pa.question = ev.fields.value(QStringLiteral("summary")).toString();
            pa.risk = ev.fields.value(QStringLiteral("risk")).toString(QStringLiteral("high"));
            pa.createdAt = QDateTime::currentMSecsSinceEpoch();
            m_pendingApprovals.insert(aid, pa);
        }
        if (!aid.isEmpty())
            broadcastAdminEvent(QStringLiteral("approval.requested"), approvalAnnounceJson(aid));
        m_notify.approvalNeeded(
            ev.fields.value(QStringLiteral("summary")).toString(
                QStringLiteral("Cindro needs your approval")),
            sessionId);
        // Audit the brain-emitted approval (computer-use / take-over etc.).
        m_audit.record(QStringLiteral("approval"), true,
                       ev.fields.value(QStringLiteral("risk")).toString(QStringLiteral("high")),
                       ev.fields.value(QStringLiteral("summary")).toString(), sessionId);
    } else if (ev.kind == NormalizedBrainEvent::Kind::Final) {
        // Only TOP-LEVEL sessions raise the OS "task done" toast. A subagent
        // finishing already wakes its parent with a [SUBAGENT DONE] summary
        // (wakeParentForSubagent); toasting each child too spammed the desktop
        // with raw session ids for internal agents the user never launched.
        if (auto r = m_store.get(sessionId); !onboarding && (!r || r->parentSessionId.isEmpty()))
            m_notify.taskDone(QStringLiteral("Session ") + sessionId
                              + QStringLiteral(" finished a turn."));
        // Notification hook (observational).
        QJsonObject nh;
        nh.insert(QStringLiteral("session_id"), sessionId);
        nh.insert(QStringLiteral("message"), QStringLiteral("turn finished"));
        m_hooks.run(QStringLiteral("Notification"), nh, QStringLiteral("turn_complete"));
    } else if (ev.kind == NormalizedBrainEvent::Kind::ToolCall) {
        // Audit every brain tool call with an injection-scanned risk tier.
        const QString name = ev.fields.value(QStringLiteral("name")).toString();
        const QJsonObject args = ev.fields.value(QStringLiteral("args")).toObject();
        const QString argsStr =
            QString::fromUtf8(QJsonDocument(args).toJson(QJsonDocument::Compact));
        const InjectionGuard::Result scan = InjectionGuard::scanToolCall(name, argsStr);
        m_audit.record(QStringLiteral("tool:") + name, true,
                       scan.risky ? scan.risk : QStringLiteral("low"),
                       scan.risky ? scan.summary() : name, sessionId);
        // PreToolUse hook (observational: the brain's CLI executes MCP tools
        // itself, so this is a side-effect callback, not an abort point). The
        // matcher routes on the tool name. No-op unless configured.
        QJsonObject ptu;
        ptu.insert(QStringLiteral("session_id"), sessionId);
        ptu.insert(QStringLiteral("tool_name"), name);
        ptu.insert(QStringLiteral("tool_input"), args);
        m_hooks.run(QStringLiteral("PreToolUse"), ptu, name);
        // Tool-loop guardrail: remember the call so its ToolResult can be
        // paired even when the parser omits name/args on the result event.
        m_lastToolCall.insert(sessionId, PendingToolCall{name, argsStr});
    } else if (ev.kind == NormalizedBrainEvent::Kind::ToolResult) {
        // PostToolUse hook (observational).
        QJsonObject po;
        po.insert(QStringLiteral("session_id"), sessionId);
        po.insert(QStringLiteral("tool_result"), ev.fields.value(QStringLiteral("output")));
        m_hooks.run(QStringLiteral("PostToolUse"), po);
        observeToolLoop(sessionId, ev);
    }

    broadcastSessionEvent(sessionId, ev);

    // Fan the (already-persisted) event out to the device channel + push.
    emit sessionEvent(sessionId, ev);
}

// Tool-loop guardrail (jarvis#76 item 4): pair a ToolResult with its ToolCall,
// feed the (tool, args, result) triple into the per-session repeat window, and
// act on the verdict. Soft warn -> queue a next-turn nudge (CLI brains cannot
// be interrupted mid-loop); hard stop -> surface an error card + cancel the
// turn, leaving a guardrail turn queued so the brain resumes with guidance.
void ControlServer::observeToolLoop(const QString &sessionId, const NormalizedBrainEvent &ev)
{
    // Prefer the result's own name/args (codex emits completed calls as one
    // item); fall back to the cached preceding ToolCall.
    QString name = ev.fields.value(QStringLiteral("name")).toString();
    QString argsStr;
    if (ev.fields.contains(QStringLiteral("args"))) {
        argsStr = QString::fromUtf8(
            QJsonDocument(ev.fields.value(QStringLiteral("args")).toObject())
                .toJson(QJsonDocument::Compact));
    }
    if (name.isEmpty()) {
        const PendingToolCall tc = m_lastToolCall.value(sessionId);
        if (tc.name.isEmpty())
            return; // result without a known call (e.g. resume mid-turn) — skip
        name = tc.name;
        if (argsStr.isEmpty())
            argsStr = tc.argsJson;
    }

    const QString output = ev.fields.value(QStringLiteral("output")).toString();
    const ToolLoopGuard::Result verdict =
        ToolLoopGuard::observe(m_toolLoop[sessionId], name, argsStr, output);

    if (verdict.hardStop) {
        const QString warnText = QStringLiteral(
            "[TOOL LOOP GUARDRAIL] This turn was hard-stopped: '%1' was called %2 "
            "times with identical arguments and no new outcome. Do NOT retry the "
            "same call again — reassess, explain what is failing, and either try a "
            "genuinely different approach or ask the user how to proceed.")
            .arg(verdict.toolName).arg(verdict.repeatCount);
        // Queue the guardrail turn FIRST (overwriting any queued turn — safety
        // beats a lost follow-up here), then clear the window so the resumed
        // turn starts clean.
        m_pendingTurns.insert(sessionId, HeldTurn{warnText, {}});
        m_toolLoop.remove(sessionId);
        m_lastToolCall.remove(sessionId);
        m_toolLoopWarned.remove(sessionId);
        m_audit.record(QStringLiteral("tool.loop.stop"), false, QStringLiteral("high"),
                       QStringLiteral("hard-stop: ") + verdict.toolName
                           + QStringLiteral(" x") + QString::number(verdict.repeatCount),
                       sessionId);
        // Surface an error card immediately (persist + broadcast), then cancel
        // the brain one event-loop tick later to avoid re-entering the Qt
        // signal dispatch we are currently inside.
        onBrainEvent(sessionId,
                     NormalizedBrainEvent::error(QStringLiteral(
                         "Tool loop guard: %1 repeated %2 times — turn stopped")
                         .arg(verdict.toolName).arg(verdict.repeatCount)));
        m_toolLoopStopping.insert(sessionId);
        QTimer::singleShot(0, this, [this, sessionId] {
            // Only cancel if the looping turn is STILL the live one — a user
            // cancel racing in ahead of this tick already ended it (and may
            // have flushed the guardrail turn, which must not be killed).
            if (!m_toolLoopStopping.remove(sessionId))
                return;
            if (Brain *b = m_brains.value(sessionId, nullptr))
                b->cancel(); // fires turnFinished -> flushes the queued guardrail turn
        });
        qWarning("jarvisd: tool-loop hard-stop for session %s (%s x%d)",
                 qPrintable(sessionId), qPrintable(verdict.toolName),
                 verdict.repeatCount);
    } else if (verdict.softWarn && !m_toolLoopWarned.contains(sessionId)) {
        m_toolLoopWarned.insert(sessionId);
        m_audit.record(QStringLiteral("tool.loop.warn"), true, QStringLiteral("medium"),
                       QStringLiteral("soft-warn: ") + verdict.toolName
                           + QStringLiteral(" x") + QString::number(verdict.repeatCount),
                       sessionId);
        // Nudge the brain on its NEXT turn — but never clobber a turn the user
        // already queued (m_pendingTurns is a single slot per session).
        if (!m_pendingTurns.contains(sessionId)) {
            const QString warnText = QStringLiteral(
                "[TOOL LOOP WARNING] '%1' has now been called %2 times with the "
                "same arguments and result. If the next attempt does not produce "
                "a different outcome, stop retrying and change approach.")
                .arg(verdict.toolName).arg(verdict.repeatCount);
            QString wErr;
            sendToSession(sessionId, warnText, {}, &wErr);
        }
    }
}

void ControlServer::broadcastSessionEvent(const QString &sessionId, const NormalizedBrainEvent &ev)
{
    const QJsonObject frame = makeSessionEventFrame(sessionId, ev);
    const QString payload =
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact));
    const bool setup = sessionId == m_onboarding.value(QStringLiteral("session_id")).toString();
    for (QWebSocket *client : std::as_const(m_clients)) {
        if ((setup || ev.kind == NormalizedBrainEvent::Kind::WidgetState ||
             ev.kind == NormalizedBrainEvent::Kind::Attachment) && !m_adminClients.contains(client))
            continue;
        // Scoped clients (those that sent session.subscribe) only receive events for
        // the session ids they are viewing; everything else is filtered out HERE, at
        // the source, so a foreign session can never reach them. Clients that never
        // subscribed keep the legacy broadcast.
        if (m_scopedClients.contains(client)
            && !m_subscriptions.value(client).contains(sessionId))
            continue;
        client->sendTextMessage(payload);
    }
}

// E05.01: resend every stored event after `sinceSeq` to one client, in order,
// paged so a long gap never builds one giant frame burst in memory. Ends with
// a session.replayed{session_id, last_seq} marker so the client knows it is live.
void ControlServer::replaySessionTo(QWebSocket *client, const QString &sessionId, int sinceSeq)
{
    int cursor = sinceSeq;
    bool more = true;
    while (more && client) {
        const QVector<StoredEvent> page = m_store.eventsSince(sessionId, cursor, 500, &more);
        for (const StoredEvent &se : page) {
            NormalizedBrainEvent ev = transcriptEvent(se.ev);
            ev.seq = se.seq;
            ev.ts = se.ts;
            client->sendTextMessage(QString::fromUtf8(
                QJsonDocument(makeSessionEventFrame(sessionId, ev)).toJson(QJsonDocument::Compact)));
            cursor = se.seq;
        }
        if (page.isEmpty())
            break;
    }
    if (!client)
        return;
    QJsonObject data;
    data.insert(QStringLiteral("session_id"), sessionId);
    data.insert(QStringLiteral("last_seq"), m_store.lastSeq(sessionId));
    QJsonObject frame;
    frame.insert(QStringLiteral("v"), 1);
    frame.insert(QStringLiteral("event"), QStringLiteral("session.replayed"));
    frame.insert(QStringLiteral("data"), data);
    client->sendTextMessage(
        QString::fromUtf8(QJsonDocument(frame).toJson(QJsonDocument::Compact)));
}

// --- E07.05 emergency stop / E07.01 audit verify+export -------------------------
//
// emergency.stop needs no model: it only flips daemon state and kills brain
// processes, so it works with every provider down, no network and no API key.

bool ControlServer::isEmergencyMethod(const QString &method)
{
    return method == QStringLiteral("emergency.stop") ||
           method == QStringLiteral("estop.trigger") || // E10.08 alias: stop needs no fingerprint
           method == QStringLiteral("emergency.resume") ||
           method == QStringLiteral("emergency.status");
}

QJsonObject ControlServer::emergencyStopAll(const QString &reason, const QString &origin)
{
    // Latch FIRST: every cancel below fires turnFinished synchronously, and
    // onTurnFinished's follow-ups (held-turn replay, goal auto-continue,
    // subagent wake, queue dispatch) all go through sendToSession, which now
    // refuses. The scheduler is paused before anything else can tick.
    m_emergency.engage(reason, origin, QJsonObject{});
    m_scheduler.setPaused(true);

    QJsonArray stoppedSessions;
    QJsonArray stoppedItems;
    const QHash<QString, QString> queueBySession = m_queueItemBySession;
    QStringList busy;
    for (auto it = m_brains.constBegin(); it != m_brains.constEnd(); ++it)
        if (it.value() && it.value()->isBusy())
            busy << it.key();
    for (const QString &sid : std::as_const(busy)) {
        Brain *b = m_brains.value(sid, nullptr);
        if (!b || !b->isBusy())
            continue; // already stopped as a child of an earlier session
        QString err;
        if (cancelSession(sid, &err))
            stoppedSessions.append(sid);
    }
    // Workers whose sessions were cancelled: record why, so the queue shows it.
    for (auto it = queueBySession.constBegin(); it != queueBySession.constEnd(); ++it) {
        m_kanban.updateStatus(it.value(), QStringLiteral("error"), it.key(),
                              QStringLiteral("stopped by emergency stop"));
        m_queueItemBySession.remove(it.key());
        stoppedItems.append(it.value());
    }
    // Anything parked to run later is dropped, not deferred.
    const int heldTurns = int(m_pendingTurns.size() + m_injectionHeld.size());
    m_pendingTurns.clear();
    const auto heldInjections = m_injectionHeld.keys();
    m_injectionHeld.clear();
    for (const QString &sid : heldInjections)
        finishInboxWake(sid);
    m_subagentPendingWake.clear();
    // Every pending approval is DENIED (never silently dropped): registry asks
    // (E44.03 approval.request: tool/phone/cmd_scan/plan) and install approvals
    // resolve to "deny" so the asker's approval.status poll returns a decision
    // at once; take-over / injection gates are simply released.
    int approvals = int(m_pendingApprovals.size());
    const qint64 nowMs = QDateTime::currentMSecsSinceEpoch();
    for (auto it = m_pendingApprovals.constBegin(); it != m_pendingApprovals.constEnd(); ++it) {
        if (it->kind != QStringLiteral("ask") && it->kind != QStringLiteral("plan") &&
            it->kind != QStringLiteral("install"))
            continue;
        ResolvedApproval ra;
        ra.decision = QStringLiteral("deny");
        ra.note = QStringLiteral("emergency stop");
        ra.kind = it->kind;
        ra.sessionId = it->sessionId;
        ra.at = nowMs;
        m_resolvedApprovals.insert(it.key(), ra);
        if (m_approvalStore.isOpen()) // the durable row too (a restart must not revive it)
            m_approvalStore.resolve(it.key(), ra.decision, QStringLiteral("estop"), ra.note, nowMs);
        QJsonObject ev;
        ev.insert(QStringLiteral("approval_id"), it.key());
        ev.insert(QStringLiteral("decision"), ra.decision);
        ev.insert(QStringLiteral("session_id"), ra.sessionId);
        ev.insert(QStringLiteral("note"), ra.note);
        announceApprovalResolved(ev);
        if (it->payload.contains(QStringLiteral("action_execution")))
            if (const auto row = m_approvalStore.get(it.key()))
                publishApprovalExecution(*row, QStringLiteral("denied"));
    }
    m_pendingApprovals.clear();
    // Approved-but-not-yet-used bound approvals are voided: nothing approved
    // before the stop can run after it.
    int voided = 0;
    if (m_approvalStore.isOpen())
        for (const ApprovalRow &r : m_approvalStore.resolvedSince(nowMs - 11 * 60 * 1000))
            if (r.state == QStringLiteral("allow") && !r.consumed
                && !r.payload.value(QStringLiteral("binding")).toObject().isEmpty() && m_approvalStore.consume(r.id))
                ++voided;
    for (const ApprovalRow &row : m_approvalStore.executions(QStringLiteral("ready"))) {
        if (!m_approvalStore.claimExecution(row.id))
            continue;
        finishApprovalExecution(row.id, Response::failure(0, QStringLiteral("emergency_stopped"),
            QStringLiteral("Emergency stop cancelled the approved action.")));
        ++voided;
    }
    m_vaultApprovals.clear();
    QStringList asyncOps;
    for (auto it = m_operatorApprovals.begin(); it != m_operatorApprovals.end(); ++it) {
        it->decision = 1; // deny
        if (it->loop)
            it->loop->quit();
        else
            asyncOps << it.key();
        ++approvals;
    }
    for (const QString &id : std::as_const(asyncOps))
        finishOperatorApproval(id, 1);
    int pending = 0;
    if (m_kanban.isOpen())
        pending = int(m_kanban.list(QStringLiteral("pending"), 100000).size());

    QJsonObject report;
    report.insert(QStringLiteral("stopped_sessions"), stoppedSessions);
    report.insert(QStringLiteral("stopped_queue_items"), stoppedItems);
    report.insert(QStringLiteral("held_queue_items"), pending);
    report.insert(QStringLiteral("dropped_held_turns"), heldTurns);
    report.insert(QStringLiteral("released_approvals"), approvals);
    report.insert(QStringLiteral("voided_approvals"), voided);
    report.insert(QStringLiteral("schedules_paused"), m_scheduler.isPaused());
    report.insert(QStringLiteral("queue_paused"), true);
    report.insert(QStringLiteral("at"), QDateTime::currentMSecsSinceEpoch());
    // E11.02: real reconciliation — no agent desktop (and its engine / browser
    // processes) survives, temporary grants are revoked, then we COUNT what is
    // still running and report it (the UI shows "nothing left running" or not).
    int desktops = 0;
    for (auto it = m_brains.constBegin(); it != m_brains.constEnd(); ++it) {
        const auto desktop = m_agentDesktops.info(it.key());
        if (desktop.up || desktop.suspended)
            ++desktops;
    }
    m_agentDesktops.teardownAll();
    int revokedGrants = 0;
    for (const StandingGrant &g : m_policy.standing())
        if ((g.until > 0 || !g.task.isEmpty()) && m_policy.revokeGrant(g.id))
            ++revokedGrants;
    report.insert(QStringLiteral("agent_desktops_stopped"), desktops);
    report.insert(QStringLiteral("temporary_grants_revoked"), revokedGrants);
    report.insert(QStringLiteral("remaining"), stopReconciliation());
    m_emergency.engage(reason, origin, report);
    return report;
}

Response ControlServer::dispatchEmergencyMethod(const Request &req, const QString &origin)
{
    const QString &m = req.method;
    const bool remote = origin.startsWith(QStringLiteral("device"));
    auto liveStatus = [this]() {
        QJsonObject o = m_emergency.state().toJson();
        int busy = 0;
        for (auto it = m_brains.constBegin(); it != m_brains.constEnd(); ++it)
            if (it.value() && it.value()->isBusy())
                ++busy;
        o.insert(QStringLiteral("busy_sessions"), busy);
        o.insert(QStringLiteral("schedules_paused"), m_scheduler.isPaused());
        o.insert(QStringLiteral("queue_paused"), m_emergency.isEngaged());
        o.insert(QStringLiteral("running_queue_items"), int(m_queueItemBySession.size()));
        if (m_kanban.isOpen())
            o.insert(QStringLiteral("pending_queue_items"),
                     int(m_kanban.list(QStringLiteral("pending"), 100000).size()));
        return o;
    };

    if (m == QStringLiteral("emergency.status"))
        return Response::success(req.id, liveStatus());

    if (m == QStringLiteral("emergency.stop") || m == QStringLiteral("estop.trigger")) {
        const QString reason = req.params.value(QStringLiteral("reason"))
                                   .toString(QStringLiteral("emergency stop"))
                                   .left(200);
        const QJsonObject report = emergencyStopAll(reason, origin);
        const QJsonArray sessions = report.value(QStringLiteral("stopped_sessions")).toArray();
        m_audit.record(QStringLiteral("emergency.stop"), true, QStringLiteral("high"),
                       QStringLiteral("EMERGENCY STOP by %1 (%2): %3 turn(s) stopped, %4 queue "
                                      "item(s) stopped, %5 held, schedules paused")
                           .arg(origin, reason)
                           .arg(sessions.size())
                           .arg(report.value(QStringLiteral("stopped_queue_items")).toArray().size())
                           .arg(report.value(QStringLiteral("held_queue_items")).toInt()),
                       QString(), remote);
        m_notify.notify(QStringLiteral("Cindro emergency stop"),
                        QStringLiteral("All work stopped (%1 turn(s)). Resume from Settings or "
                                       "emergency.resume.").arg(sessions.size()),
                        NotifyService::Urgency::Critical, QStringLiteral("jarvis.emergency"));
        qWarning("jarvisd: EMERGENCY STOP by %s: %d turn(s) stopped", qPrintable(origin),
                 int(sessions.size()));
        QJsonObject r = liveStatus();
        r.insert(QStringLiteral("report"), report);
        if (!m_emergency.lastError().isEmpty())
            r.insert(QStringLiteral("persist_error"), m_emergency.lastError());
        return Response::success(req.id, r);
    }

    if (m == QStringLiteral("emergency.resume")) {
        const bool was = m_emergency.isEngaged();
        m_emergency.clear(origin);
        const int skipped = m_scheduler.setPaused(false);
        m_audit.record(QStringLiteral("emergency.resume"), true, QStringLiteral("high"),
                       QStringLiteral("emergency stop released by %1 (was %2); %3 missed "
                                      "schedule run(s) skipped")
                           .arg(origin, was ? QStringLiteral("engaged") : QStringLiteral("not engaged"))
                           .arg(skipped),
                       QString(), remote);
        QJsonObject r = liveStatus();
        r.insert(QStringLiteral("skipped_schedule_runs"), skipped);
        return Response::success(req.id, r);
    }
    return Response::failure(req.id, QStringLiteral("unknown_method"),
                             QStringLiteral("unknown emergency method: ") + m);
}

Response ControlServer::handleAuditVerify(const Request &req)
{
    if (!m_audit.isOpen())
        return Response::failure(req.id, QStringLiteral("unavailable"),
                                 QStringLiteral("audit log unavailable"));
    const AuditVerifyResult v =
        m_audit.verify(req.params.value(QStringLiteral("anchor_id")).toInteger(),
                       req.params.value(QStringLiteral("anchor_hash")).toString());
    return Response::success(req.id, v.toJson());
}

Response ControlServer::handleAuditExport(const Request &req)
{
    if (!m_audit.isOpen())
        return Response::failure(req.id, QStringLiteral("unavailable"),
                                 QStringLiteral("audit log unavailable"));
    // Always written under <data>/exports (never a caller-chosen path), 0600.
    const QString dir = dataDir() + QStringLiteral("/exports");
    QDir().mkpath(dir);
    QFile::setPermissions(dir, QFileDevice::ReadOwner | QFileDevice::WriteOwner |
                                   QFileDevice::ExeOwner);
    const QString path = dir + QStringLiteral("/audit-") +
                         QDateTime::currentDateTimeUtc().toString(QStringLiteral("yyyyMMdd'T'HHmmsszzz'Z'")) +
                         QStringLiteral(".jsonl");
    const AuditVerifyResult v = m_audit.exportJsonlFile(path);
    QJsonObject r = v.toJson();
    r.insert(QStringLiteral("path"), path);
    if (req.params.value(QStringLiteral("inline")).toBool()) {
        QFile f(path);
        if (f.size() <= 4 * 1024 * 1024 && f.open(QIODevice::ReadOnly))
            r.insert(QStringLiteral("jsonl"), QString::fromUtf8(f.readAll()));
        else
            r.insert(QStringLiteral("inline_error"), QStringLiteral("export larger than 4 MiB"));
    }
    return Response::success(req.id, r);
}

// ===========================================================================
// M2 E08 — the one policy engine
// ===========================================================================

bool ControlServer::isPolicyV2Method(const QString &m)
{
    static const QSet<QString> ms = {
        QStringLiteral("policy.decide"), QStringLiteral("policy.explain"), QStringLiteral("policy.dry_run"),
        QStringLiteral("policy.rev"), QStringLiteral("policy.rules.list"), QStringLiteral("policy.rules.add"),
        QStringLiteral("policy.rules.remove"), QStringLiteral("grants.list"), QStringLiteral("grants.add"),
        QStringLiteral("grants.revoke"), QStringLiteral("grants.set_agent"), QStringLiteral("policy.mode.get"),
        QStringLiteral("policy.mode.set"), QStringLiteral("policy.profile.set"), QStringLiteral("policy.consume"),
        QStringLiteral("policy.profile.remove")};
    return ms.contains(m);
}

PolicyContext ControlServer::buildPolicyContext()
{
    PolicyContext ctx;
    ctx.nowMs = QDateTime::currentMSecsSinceEpoch();
    ctx.estop = m_emergency.isEngaged();
    // Trust-policy v1 rules decide through the same engine (migrated 1:1).
    for (const QJsonValue &v : m_trustPolicies.rules()) {
        const QJsonObject o = v.toObject();
        ctx.rules << PolicyRule::fromV1(o.value(QStringLiteral("id")).toString(),
                                        o.value(QStringLiteral("tool")).toString(),
                                        o.value(QStringLiteral("app")).toString(),
                                        o.value(QStringLiteral("action")).toString());
    }
    m_policy.applyTo(ctx);
    // Policy-down: any corrupt security store means bots get Read-only (fails
    // closed) until the user repairs it; it never loads as "empty = allow".
    if (m_policy.corrupt() || m_kills.corrupt() || m_domains.corrupt())
        ctx.mode = QStringLiteral("Read-only");
    // E09.03: hard constitution rules with a structured match are deny rules.
    ctx.rules += m_constitution.denyRules(ctx.nowMs);
    // E11.02: scoped stop switches, read FIRST by the engine (platform layer).
    ctx.killedActors = m_kills.killed(QStringLiteral("agent"));
    for (const QString &d : m_kills.killed(QStringLiteral("device")))
        ctx.killedActors.insert(QStringLiteral("device:") + d);
    ctx.killedTools = m_kills.killed(QStringLiteral("tool"));
    ctx.killedDomains = m_kills.killed(QStringLiteral("domain"));
    const RouteDevices dev = routeDevices();
    const LendSettings lend = routeLend();
    ctx.laptopOnline = dev.laptopOnline;
    ctx.lendFiles = lend.files;
    ctx.lendDesktop = lend.desktop;
    ctx.lendReal = lend.real;
    ctx.cumulative = m_policyCumulative;
    ctx.batchCounts = m_policyBatch;
    // E09: the judge plugs in here; until a judge profile exists the engine
    // fails closed (asks) for gray-area actions.
    return ctx;
}

Decision ControlServer::decideAction(CanonicalAction a, const QString &sessionId, bool dryRun)
{
    PolicyContext ctx = buildPolicyContext();
    // E09.01: the intent this session acts under (scheduled / queued = unattended).
    if (!sessionId.isEmpty()) {
        QString sid = sessionId;
        // a subagent inherits its top-level session's intent
        for (int hop = 0; hop < 8 && !m_intents.contains(sid); ++hop) {
            const auto r = m_store.get(sid);
            if (!r || r->parentSessionId.isEmpty())
                break;
            sid = r->parentSessionId;
        }
        if (auto it = m_intents.constFind(sid); it == m_intents.constEnd()) {
            // No recorded intent (e.g. a session no user message started):
            // treat it as unattended, so changes ask (fails closed).
            ctx.unattended = m_store.get(sid).has_value();
        } else {
            ctx.unattended = it->unattended();
            if (ctx.unattended) {
                for (const StandingGrant &g : m_policy.standing())
                    if (g.id == it->standingAuthorizationId
                        && (g.until == 0 || g.until > ctx.nowMs))
                        ctx.standingAuthorized = true;
            }
        }
    }
    // E09.02: the judge — a cached verdict for exactly this action, policy rev
    // and intent (anything else is "not answered yet" = ask).
    const QString jkey = judgeKey(a.hash(), ctx.policyRev, sessionId);
    QString judgeDevice;
    ctx.classifierUnavailableReason = judgeUnavailable(&judgeDevice);
    ctx.classifierAvailable = ctx.classifierUnavailableReason.isEmpty();
    const bool recentJudgeFailure = m_judgeLastDevice == judgeDevice && !m_judgeLastError.isEmpty()
        && ctx.nowMs - m_judgeLastCheckedAt < 5000;
    if (ctx.classifierAvailable && recentJudgeFailure) {
        ctx.classifierAvailable = false;
        ctx.classifierUnavailableReason = m_judgeLastError;
    }
    ctx.classifier = [this, jkey](const CanonicalAction &) {
        Verdict v;
        if (auto it = m_judgeCache.constFind(jkey); it != m_judgeCache.constEnd() && it->valid) {
            v.verdict = it->verdict;
            v.reason = it->reason;
            v.model = it->model;
        } else {
            v.verdict = QStringLiteral("ask");
            v.reason = QStringLiteral("the security judge has not answered yet");
        }
        return v;
    };
    // E08.05: a session in Plan mode (global agent_mode=plan, or the agent put
    // itself in plan) is Plan for the engine too, until Approve & Build.
    if (!sessionId.isEmpty() && !m_planApprovedSessions.contains(sessionId)
        && (m_settings.agentMode() == QStringLiteral("plan") || m_selfPlanModeSessions.contains(sessionId)))
        ctx.sessionMode = QStringLiteral("Plan");
    // E12.02 / E12.03: a session on a vault-bound profile (where logins happen)
    // can never read the page (eval / raw CDP / DOM snapshot / devtools), and no
    // screen frame is taken for 15 s after a fill.
    if (!sessionId.isEmpty()) {
        const QString held = m_profiles.heldBy(sessionId);
        const auto prof = held.isEmpty() ? std::optional<BrowserProfile>() : m_profiles.get(held);
        if (prof && prof->vaultBound)
            for (const char *t : {"browser.eval", "browser.cdp", "browser.snapshot", "browser.devtools*", "browser.console*"}) {
                PolicyRule r;
                r.id = QStringLiteral("VAULT-BOUND");
                r.layer = QStringLiteral("deny");
                r.match = QJsonObject{{QStringLiteral("tool"), QString::fromLatin1(t)}};
                r.note = QStringLiteral("This browser holds your logins: agents cannot read the page here");
                ctx.rules.prepend(r);
            }
        if (QDateTime::currentMSecsSinceEpoch() - m_vaultLoginAt.value(sessionId, 0) < 15000)
            for (const char *t : {"*screenshot*", "*snapshot*", "*frame*", "video.*", "screen.*", "clipboard.*"}) {
                PolicyRule r;
                r.id = QStringLiteral("VAULT-BLACKOUT");
                r.layer = QStringLiteral("deny");
                r.match = QJsonObject{{QStringLiteral("tool"), QString::fromLatin1(t)}};
                r.note = QStringLiteral("A login was just filled: no screen capture for a moment");
                ctx.rules.prepend(r);
            }
    }
    // E11.01: trust domains. Untagged actors are "personal"; a target's domain
    // comes from its tag. Crossing domains is denied by default (engine H-3).
    if (a.actorDomain.isEmpty()) {
        QString dom = !sessionId.isEmpty() && a.actorKind != QStringLiteral("user") &&
                            !a.actor.startsWith(QStringLiteral("device:"))
                        ? agentDesktopDomain(sessionId) : m_domains.domainOf(QStringLiteral("agent"), a.actor);
        if (dom.isEmpty() && a.actor.startsWith(QStringLiteral("device:")))
            dom = m_domains.domainOf(QStringLiteral("device"), a.actor.mid(7));
        a.actorDomain = dom.isEmpty() ? QStringLiteral("personal") : dom;
    }
    if (a.dataDomain.isEmpty())
        a.dataDomain = m_domains.domainOfTarget(a.target);
    if (a.actorKind == QStringLiteral("user") || a.actor == QStringLiteral("you"))
        a.actorDomain = QStringLiteral("executive"); // the user may cross their own domains
    // E08.06: a subagent session acts as a WORKER of its parent: its grant is
    // the parent's grant ∩ the task scope it was dispatched with.
    if (!sessionId.isEmpty()) {
        if (auto row = m_store.get(sessionId); row && !row->parentSessionId.isEmpty()) {
            a.worker = sessionId; // bound to the session, not caller-chosen
            if (a.actorKind == QStringLiteral("agent"))
                a.actorKind = QStringLiteral("worker");
            if (m_workerScopes.contains(sessionId)) {
                QHash<QString, QString> parentGrant;
                for (const QString &g : m_workerScopes.value(sessionId))
                    parentGrant.insert(g, ctx.grantedGroups.contains(g)
                                              ? ctx.grants.value(a.actor).value(g, QStringLiteral("n"))
                                              : QStringLiteral("y"));
                ctx.workerScope.insert(a.worker,
                                       PolicyEngine::intersectGrants(parentGrant, m_workerScopes.value(sessionId)).keys());
            }
        }
    }
    // E13.12: the bot's stage comes from its row, never from the caller.
    if (a.actorKind != QStringLiteral("user") && a.actor != QStringLiteral("you")) {
        if (const auto bot = botRowOf(sessionId))
            a.stage = bot->stage == QStringLiteral("trusted") ? QString() : bot->stage;
        else
            a.stage.clear();
    }
    const Decision d = PolicyEngine::decide(a, ctx);
    if (dryRun)
        return d; // no judge call, no counters (used for rechecks)
    noteDecisionForDetail(sessionId, a, d);
    // E09.08: whenever the rules leave it to the judge, ask it (async). In
    // shadow mode its verdict is only logged; promoted, the cached verdict
    // decides the next identical decide (policy.decide waits for it).
    if ((d.layer == QStringLiteral("classifier") || d.layer == QStringLiteral("fail_closed"))
        && ctx.classifierAvailable && !m_judgeCache.contains(jkey) && !m_judgeInflight.contains(jkey)) {
        m_judgeInflight.insert(jkey);
        const bool shadow = ctx.judgeShadow;
        runJudge(a, d, sessionId, [this, jkey, shadow, a, sessionId](const JudgeVerdict &v) {
            m_judgeInflight.remove(jkey);
            if (v.valid) {
                if (m_judgeCache.size() > 2000)
                    m_judgeCache.clear();
                m_judgeCache.insert(jkey, v);
            }
            m_audit.record(shadow ? QStringLiteral("judge.shadow") : QStringLiteral("judge.verdict"), v.valid,
                           v.verdict == QStringLiteral("deny") ? QStringLiteral("high") : QStringLiteral("low"),
                           QStringLiteral("%1 %2 [%3] %4 (%5)").arg(v.verdict, a.tool, a.hash().left(12),
                                                                     v.reason.left(120), v.model),
                           sessionId);
            if (m_eventLog.isOpen())
                m_eventLog.append(QStringLiteral("judge.verdict"), sessionId, -1,
                                  QJsonObject{{QStringLiteral("action_hash"), a.hash()},
                                              {QStringLiteral("tool"), a.tool},
                                              {QStringLiteral("shadow"), shadow},
                                              {QStringLiteral("verdict"), v.toJson()}});
        });
    }
    
    if (d.decision == QStringLiteral("allow")) {
        // Count what the hourly / batch limits watch.
        const QString verb = a.tool.contains(QLatin1Char('.')) ? a.tool.section(QLatin1Char('.'), 1) : a.tool;
        if (verb.contains(QStringLiteral("send")) || verb.contains(QStringLiteral("delete"))
            || verb.contains(QStringLiteral("post")))
            ++m_policyCumulative[a.actor + QLatin1Char(':') + QString::number(ctx.nowMs / (3600 * 1000))];
        if (!a.batchKey.isEmpty())
            ++m_policyBatch[a.batchKey];
    }
    m_audit.record(QStringLiteral("policy.decide"), d.decision == QStringLiteral("allow"),
                   d.decision == QStringLiteral("deny") ? QStringLiteral("high")
                   : d.decision == QStringLiteral("ask") ? QStringLiteral("medium") : QStringLiteral("low"),
                   QStringLiteral("%1 %2 [%3 %4 rev %5] %6")
                       .arg(d.decision, a.tool, d.layer, d.ruleIds.join(QLatin1Char(',')))
                       .arg(d.policyRev).arg(d.actionHash.left(12)),
                   sessionId);
    if (m_eventLog.isOpen())
        m_eventLog.append(QStringLiteral("policy.decision"), sessionId, -1,
                          QJsonObject{{QStringLiteral("tool"), a.tool}, {QStringLiteral("decision"), d.decision},
                                      {QStringLiteral("layer"), d.layer},
                                      {QStringLiteral("rule_ids"), QJsonArray::fromStringList(d.ruleIds)},
                                      {QStringLiteral("action_hash"), d.actionHash},
                                      {QStringLiteral("reason"), d.reason},
                                      {QStringLiteral("actor"), a.actor},
                                      {QStringLiteral("target"), a.target},
                                      {QStringLiteral("by"), d.by},
                                      {QStringLiteral("card"), PolicyEngine::approvalCard(a, d)},
                                      {QStringLiteral("policy_rev"), d.policyRev}});
    return d;
}

Response ControlServer::dispatchPolicyV2(const Request &req)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    const QString actor = currentActor();
    const bool human = actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"));

    Q_UNUSED(human);
    auto actionFromParams = [&]() { return callerAction(p.value(QStringLiteral("action")).toObject()); };

    if (m == QStringLiteral("policy.consume"))
        return handlePolicyConsume(req);
    if (m == QStringLiteral("policy.decide")) {
        const CanonicalAction a = actionFromParams();
        if (a.tool.isEmpty())
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("action.tool is required"));
        const QString sid = p.value(QStringLiteral("session_id")).toString();
        const Decision d = decideAction(a, sid);
        // E09.08: a PROMOTED judge decides — wait (<= 25 s) for its verdict on
        // exactly this action instead of asking the user first. No verdict in
        // time / unavailable judge = the rules' answer (ask).
        const QString key = judgeKey(a.hash(), d.policyRev, sid);
        if (!m_policy.judgeShadow() && d.layer == QStringLiteral("classifier") && m_judgeInflight.contains(key)
            && m_replyCtx.socket) {
            const ReplyCtx rc = m_replyCtx;
            auto *t = new QTimer(this);
            t->setInterval(200);
            auto left = std::make_shared<int>(125);
            connect(t, &QTimer::timeout, this, [this, t, left, key, rc, a, sid] {
                if (!m_judgeInflight.contains(key) || --*left <= 0) {
                    t->stop();
                    t->deleteLater();
                    ActorScope scope(this, rc.actor);
                    completeDeferred(rc, Response::success(rc.req.id, decideAction(a, sid).toJson()));
                }
            });
            t->start();
            return Response::deferredReply(req.id);
        }
        return Response::success(req.id, d.toJson());
    }
    if (m == QStringLiteral("policy.explain") || m == QStringLiteral("policy.dry_run")) {
        const CanonicalAction a = actionFromParams();
        PolicyContext ctx = buildPolicyContext();
        const QJsonObject health = judgeStatus();
        const QString state = health.value(QStringLiteral("state")).toString();
        ctx.classifierAvailable = state == QStringLiteral("ready") || state == QStringLiteral("unverified")
            || state == QStringLiteral("checking");
        if (!ctx.classifierAvailable)
            ctx.classifierUnavailableReason = health.value(QStringLiteral("detail")).toString();
        ctx.classifier = [](const CanonicalAction &) {
            Verdict verdict;
            verdict.verdict = QStringLiteral("ask");
            verdict.reason = QStringLiteral("This preview did not run the security judge");
            return verdict;
        };
        if (m == QStringLiteral("policy.dry_run")) {
            // Hypothetical policy: extra rules / another mode, nothing persisted.
            for (const QJsonValue &v : p.value(QStringLiteral("rules")).toArray()) {
                QString err;
                const auto r = PolicyRule::fromJson(v.toObject(), &err);
                if (!r)
                    return Response::failure(req.id, QStringLiteral("bad_request"), err);
                ctx.rules.prepend(*r);
            }
            if (p.contains(QStringLiteral("mode")))
                ctx.mode = p.value(QStringLiteral("mode")).toString();
        }
        const Decision d = PolicyEngine::decide(a, ctx);
        QJsonObject r = d.toJson();
        r.insert(QStringLiteral("action"), a.toJson());
        r.insert(QStringLiteral("mode"), ctx.mode);
        QJsonArray matched;
        for (const PolicyRule &rule : ctx.rules)
            if (PolicyEngine::ruleMatches(rule, a, ctx.nowMs))
                matched.append(rule.toJson());
        r.insert(QStringLiteral("matching_rules"), matched);
        r.insert(QStringLiteral("dry_run"), m == QStringLiteral("policy.dry_run"));
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("policy.rev") || m == QStringLiteral("policy.mode.get")) {
        QJsonObject r;
        r.insert(QStringLiteral("rev"), m_policy.rev());
        r.insert(QStringLiteral("mode"), m_policy.mode());
        r.insert(QStringLiteral("judge_shadow"), m_policy.judgeShadow());
        r.insert(QStringLiteral("policy_down"), m_policy.corrupt() || m_kills.corrupt() || m_domains.corrupt()
                                                    || m_approvalKeys.corrupt());
        r.insert(QStringLiteral("profiles"), m_policy.profiles());
        r.insert(QStringLiteral("modes"), QJsonArray{QStringLiteral("Auto"), QStringLiteral("Ask"),
                                                     QStringLiteral("Read-only"), QStringLiteral("Plan")});
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("policy.rules.list") || m == QStringLiteral("grants.list")) {
        QJsonObject r = m_policy.toJson();
        QJsonArray v1;
        for (const QJsonValue &v : m_trustPolicies.rules())
            v1.append(v);
        r.insert(QStringLiteral("v1_rules"), v1);
        return Response::success(req.id, r);
    }

    // ---- mutations: the user only (H-4); engine callers never reach here
    // (not on its allowlist), checked again in case of a future channel.
    if (!human)
        return Response::failure(req.id, QStringLiteral("forbidden"),
                                 QStringLiteral("agents cannot change policy, grants or the mode"));
    QString err;
    bool ok = false;
    if (m == QStringLiteral("policy.rules.add")) {
        const auto r = PolicyRule::fromJson(p.value(QStringLiteral("rule")).toObject(), &err);
        ok = r && m_policy.addRule(*r, &err);
    } else if (m == QStringLiteral("policy.rules.remove")) {
        ok = m_policy.removeRule(p.value(QStringLiteral("id")).toString());
        if (!ok)
            err = QStringLiteral("no such rule");
    } else if (m == QStringLiteral("grants.add")) {
        StandingGrant g{p.value(QStringLiteral("id")).toString(), p.value(QStringLiteral("tool")).toString(),
                        p.value(QStringLiteral("target")).toString(), p.value(QStringLiteral("task")).toString(),
                        qint64(p.value(QStringLiteral("until")).toDouble(0))};
        if (g.id.isEmpty())
            g.id = QStringLiteral("G-") + QString::number(QDateTime::currentMSecsSinceEpoch(), 36);
        // E08.06: temporary grants expire; a task grant without a task is refused.
        if (p.value(QStringLiteral("scope")).toString() == QStringLiteral("task") && g.task.isEmpty())
            err = QStringLiteral("a task-scoped grant needs task");
        else
            ok = m_policy.addGrant(g);
    } else if (m == QStringLiteral("grants.revoke")) {
        ok = m_policy.revokeGrant(p.value(QStringLiteral("id")).toString());
        if (!ok && p.contains(QStringLiteral("agent")))
            ok = m_policy.revokeAgentGroup(p.value(QStringLiteral("agent")).toString(),
                                           p.value(QStringLiteral("group")).toString());
        if (!ok)
            err = QStringLiteral("no such grant");
    } else if (m == QStringLiteral("grants.set_agent")) {
        ok = m_policy.setAgentGrant(p.value(QStringLiteral("agent")).toString(),
                                    p.value(QStringLiteral("group")).toString(),
                                    p.value(QStringLiteral("mode")).toString());
        if (!ok)
            err = QStringLiteral("agent, group and mode (y|a|n) are required");
    } else if (m == QStringLiteral("policy.mode.set")) {
        ok = m_policy.setMode(p.value(QStringLiteral("mode")).toString(), &err);
    } else if (m == QStringLiteral("policy.profile.set")) {
        QStringList gs;
        for (const QJsonValue &v : p.value(QStringLiteral("groups")).toArray())
            gs << v.toString();
        ok = m_policy.setProfile(p.value(QStringLiteral("name")).toString(),
                                 p.value(QStringLiteral("base")).toString(), gs, &err);
    } else if (m == QStringLiteral("policy.profile.remove")) {
        ok = m_policy.removeProfile(p.value(QStringLiteral("name")).toString(), &err);
    }
    if (!ok)
        return Response::failure(req.id, QStringLiteral("bad_request"), err.isEmpty() ? m_policy.lastError() : err);
    m_audit.record(m, true, QStringLiteral("high"),
                   QStringLiteral("policy changed by %1 -> rev %2").arg(actor).arg(m_policy.rev()));
    onPolicyChanged(m);
    QJsonObject r;
    r.insert(QStringLiteral("rev"), m_policy.rev());
    return Response::success(req.id, r);
}

// ---------------------------------------------------------------------------
// E08.04: Claude Code settings with the native-tool PreToolUse hook.
QString ControlServer::nativeHookCommand(const QString &sessionId)
{
    auto q = [](QString v) { return QLatin1Char('\'') + v.replace(QLatin1Char('\''), QStringLiteral("'\\''")) + QLatin1Char('\''); };
    const QString engine = AgentDesktop::defaultEngineDir();
    if (!QFileInfo::exists(engine + QStringLiteral("/computer_use_mcp/native_hook.py")))
        return QStringLiteral("echo 'Blocked: the Cindro policy hook is not installed, so native tools fail closed.' >&2; exit 2");
    return QStringLiteral("cd %1 && env -u PYTHONPATH JARVIS_AGENT_SESSION=%2 uv run -q python -m computer_use_mcp.native_hook || exit 2")
        .arg(q(engine), q(sessionId));
}

QString ControlServer::writeNativeHookSettings(const QString &sessionId)
{
    QJsonObject hook{{QStringLiteral("type"), QStringLiteral("command")},
                     {QStringLiteral("command"), nativeHookCommand(sessionId)},
                     {QStringLiteral("timeout"), 330}};
    QJsonObject entry{{QStringLiteral("matcher"),
                       QStringLiteral("Bash|Write|Edit|MultiEdit|NotebookEdit|Task|Agent|WebFetch|WebSearch")},
                      {QStringLiteral("hooks"), QJsonArray{hook}}};
    QJsonObject root{{QStringLiteral("hooks"),
                      QJsonObject{{QStringLiteral("PreToolUse"), QJsonArray{entry}}}}};
    const QString dir = dataDir() + QStringLiteral("/agent/") + sessionId;
    QDir().mkpath(dir);
    const QString path = dir + QStringLiteral("/claude-settings.json");
    QFile f(path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate))
        return QString();
    f.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    f.write(QJsonDocument(root).toJson(QJsonDocument::Indented));
    f.close();
    return path;
}

// ---------------------------------------------------------------------------
// E08.07: approval binding.
CanonicalAction ControlServer::callerAction(const QJsonObject &o)
{
    CanonicalAction a = CanonicalAction::fromJson(o);
    const QString actor = currentActor();
    const bool human = actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"));
    if (!human) {
        // The engine never speaks as the user and cannot vouch for its own
        // identity: it is an agent acting for the session it serves.
        if (a.actor.isEmpty() || a.actor == QStringLiteral("you"))
            a.actor = QStringLiteral("cindro");
        a.actorKind = a.worker.isEmpty() ? QStringLiteral("agent") : QStringLiteral("worker");
        a.authValid = true;
        // E08.11 confused deputy: an agent cannot claim the executive domain
        // (which may read across trust domains) or a "user" actor kind.
        if (a.actorDomain == QStringLiteral("executive"))
            a.actorDomain.clear();
        a.channel = a.channel.isEmpty() ? QStringLiteral("gateway") : a.channel;
    }
    return a;
}

// One redemption rule for every daemon-side executor (gateway, vault, ...):
// answered "allow" within 10 minutes, the exact bound action + actor, single use.
bool ControlServer::redeemBound(const QString &approvalId, const CanonicalAction &a)
{
    if (!m_approvalStore.isOpen())
        return false;
    const auto row = m_approvalStore.get(approvalId);
    if (!row || row->state != QStringLiteral("allow") || row->consumed)
        return false;
    const QJsonObject b = row->payload.value(QStringLiteral("binding")).toObject();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (b.isEmpty() || (row->resolvedAt > 0 && now - row->resolvedAt > 10 * 60 * 1000))
        return false;
    if (a.hash() != b.value(QStringLiteral("action_hash")).toString()
        || a.actor != b.value(QStringLiteral("actor")).toString())
        return false;
    return m_approvalStore.consume(approvalId);
}

Response ControlServer::handlePolicyConsume(const Request &req)
{
    // The executor presents {approval_id, action} right before it runs the
    // action. Allowed only when ALL hold:
    //   * the approval was answered "allow" by a human, not consumed (nonce is
    //     single use) and answered within the last 10 minutes
    //   * the action hashes to the bound action_hash (no substitution)
    //   * the policy NOW still does not deny it (re-decide at execution: TOCTOU)
    const QJsonObject p = req.params;
    const QString id = p.value(QStringLiteral("approval_id")).toString();
    const CanonicalAction a = callerAction(p.value(QStringLiteral("action")).toObject());
    auto refuse = [&](const QString &code, const QString &why) {
        m_audit.record(QStringLiteral("policy.consume"), false, QStringLiteral("high"),
                       QStringLiteral("%1 %2: %3").arg(id, a.tool, why));
        return Response::failure(req.id, code, why);
    };
    if (!m_approvalStore.isOpen())
        return refuse(QStringLiteral("unavailable"), QStringLiteral("approval store unavailable"));
    const auto row = m_approvalStore.get(id);
    if (!row)
        return refuse(QStringLiteral("not_found"), QStringLiteral("no such approval"));
    const QJsonObject b = row->payload.value(QStringLiteral("binding")).toObject();
    if (b.isEmpty())
        return refuse(QStringLiteral("unbound"), QStringLiteral("that approval is not bound to an action"));
    if (row->state != QStringLiteral("allow"))
        return refuse(QStringLiteral("not_approved"), QStringLiteral("the approval is %1").arg(row->state));
    if (row->consumed)
        return refuse(QStringLiteral("replayed"), QStringLiteral("that approval was already used"));
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (row->resolvedAt > 0 && now - row->resolvedAt > 10 * 60 * 1000)
        return refuse(QStringLiteral("expired"), QStringLiteral("the approval is too old; ask again"));
    if (a.hash() != b.value(QStringLiteral("action_hash")).toString())
        return refuse(QStringLiteral("mismatch"),
                      QStringLiteral("the action differs from the one that was approved"));
    if (a.actor != b.value(QStringLiteral("actor")).toString())
        return refuse(QStringLiteral("mismatch"), QStringLiteral("a different actor asked for this"));
    const Decision d = decideAction(a, row->sessionId);
    if (d.decision == QStringLiteral("deny"))
        return refuse(QStringLiteral("policy_denied"),
                      QStringLiteral("policy changed since the approval and now denies it (%1)")
                          .arg(d.ruleIds.join(QLatin1Char(','))));
    if (!m_approvalStore.consume(id))
        return refuse(QStringLiteral("replayed"), QStringLiteral("that approval was already used"));
    m_audit.record(QStringLiteral("policy.consume"), true, QStringLiteral("medium"),
                   QStringLiteral("%1 %2 [%3] approved by %4, policy rev %5 -> %6")
                       .arg(id, a.tool, a.hash().left(12), row->resolvedBy)
                       .arg(b.value(QStringLiteral("policy_rev")).toInt())
                       .arg(d.policyRev),
                   row->sessionId);
    QJsonObject r;
    r.insert(QStringLiteral("ok"), true);
    r.insert(QStringLiteral("action_hash"), a.hash());
    r.insert(QStringLiteral("policy_rev"), d.policyRev);
    return Response::success(req.id, r);
}

void ControlServer::onPolicyChanged(const QString &reason)
{
    // E08.07: a policy change rechecks every pending bound ask. One the policy
    // now DENIES is withdrawn (the user can no longer approve it by accident).
    broadcastAdminEvent(QStringLiteral("policy.changed"),
                        QJsonObject{{QStringLiteral("rev"), m_policy.rev()},
                                    {QStringLiteral("reason"), reason}});
    QStringList withdraw;
    for (auto it = m_pendingApprovals.constBegin(); it != m_pendingApprovals.constEnd(); ++it) {
        const QJsonObject b = it->payload.value(QStringLiteral("binding")).toObject();
        if (b.isEmpty())
            continue;
        CanonicalAction a = CanonicalAction::fromJson(b.value(QStringLiteral("action")).toObject());
        // the same context the action was asked under: its session's mode,
        // intent, worker scope and vault state (dry run: no side effects)
        if ((it->payload.contains(QStringLiteral("action_execution")) &&
            b.value(QStringLiteral("policy_rev")).toInt() != m_policy.rev()) ||
            decideAction(a, it->sessionId, true).decision == QStringLiteral("deny"))
            withdraw << it.key();
    }
    for (const QString &id : std::as_const(withdraw)) {
        auto it = m_pendingApprovals.find(id);
        if (it == m_pendingApprovals.end())
            continue;
        ResolvedApproval ra;
        ra.decision = QStringLiteral("cancelled");
        ra.kind = it->kind;
        ra.sessionId = it->sessionId;
        ra.at = QDateTime::currentMSecsSinceEpoch();
        ra.by = QStringLiteral("policy");
        ra.note = QStringLiteral("withdrawn: the policy changed (%1)").arg(reason);
        if (m_approvalStore.isOpen())
            m_approvalStore.resolve(id, ra.decision, ra.by, ra.note, ra.at);
        m_pendingApprovals.erase(it);
        m_resolvedApprovals.insert(id, ra);
        QJsonObject ev;
        ev.insert(QStringLiteral("approval_id"), id);
        ev.insert(QStringLiteral("decision"), ra.decision);
        ev.insert(QStringLiteral("session_id"), ra.sessionId);
        ev.insert(QStringLiteral("by_device"), ra.by);
        ev.insert(QStringLiteral("note"), ra.note);
        announceApprovalResolved(ev);
        if (const auto row = m_approvalStore.get(id); row && !row->execution.isEmpty())
            publishApprovalExecution(*row, QStringLiteral("cancelled"));
        m_audit.record(QStringLiteral("approval.withdrawn"), true, QStringLiteral("medium"), ra.note, ra.sessionId);
    }
}

// ---------------------------------------------------------------------------
// E10: approvals are proofs.
QString ControlServer::daemonFingerprint() const
{
    return DeviceRegistry::fingerprintFor(QByteArray::fromBase64(m_deviceReg.identityPublicKeyB64().toLatin1()));
}

ApprovalChallenge ControlServer::challengeFor(const QString &approvalId)
{
    if (auto it = m_challenges.constFind(approvalId); it != m_challenges.constEnd())
        return *it;
    const auto pit = m_pendingApprovals.constFind(approvalId);
    if (pit == m_pendingApprovals.constEnd())
        return {};
    ApprovalChallenge c;
    c.approvalId = approvalId;
    QByteArray n(24, Qt::Uninitialized);
    for (char &ch : n)
        ch = char(QRandomGenerator::system()->bounded(256));
    c.nonce = QString::fromLatin1(n.toBase64(QByteArray::Base64UrlEncoding | QByteArray::OmitTrailingEquals));
    const QJsonObject b = pit->payload.value(QStringLiteral("binding")).toObject();
    c.actionHash = !b.isEmpty() ? b.value(QStringLiteral("action_hash")).toString()
                                : ActionCanon::hash(QJsonObject{{QStringLiteral("approval_id"), approvalId},
                                                                {QStringLiteral("kind"), pit->kind},
                                                                {QStringLiteral("ask_kind"), pit->askKind},
                                                                {QStringLiteral("session_id"), pit->sessionId},
                                                                {QStringLiteral("question"), pit->question}});
    c.policyRev = b.isEmpty() ? m_policy.rev() : b.value(QStringLiteral("policy_rev")).toInt(m_policy.rev());
    c.expiresAt = pit->expiresAt > 0 ? pit->expiresAt : QDateTime::currentMSecsSinceEpoch() + kApprovalTtlMs;
    const QJsonArray choices = pit->payload.value(QStringLiteral("card")).toObject().value(QStringLiteral("choices")).toArray();
    for (const QJsonValue &v : choices)
        if (v.toString() != QStringLiteral("deny"))
            c.scopes << v.toString();
    if (c.scopes.isEmpty())
        c.scopes << QStringLiteral("once");
    if (pit->kind == QStringLiteral("proxmox-op") && !c.scopes.contains(QStringLiteral("standing")))
        c.scopes << QStringLiteral("standing"); // the operator's "always"
    c.daemonFp = daemonFingerprint();
    m_challenges.insert(approvalId, c);
    return c;
}

QJsonObject ControlServer::approvalAnnounceJson(const QString &approvalId)
{
    const auto pit = m_pendingApprovals.constFind(approvalId);
    if (pit == m_pendingApprovals.constEnd())
        return {};
    QJsonObject o = pendingAskJson(approvalId, *pit);
    o.insert(QStringLiteral("approval_kind"), pit->kind);
    return o;
}

QJsonArray ControlServer::pendingApprovalsForDevices()
{
    reapResolvedApprovals();
    QJsonArray arr;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    for (auto it = m_pendingApprovals.constBegin(); it != m_pendingApprovals.constEnd(); ++it) {
        if (it->expiresAt != 0 && now > it->expiresAt)
            continue;
        arr.append(approvalAnnounceJson(it.key()));
    }
    return arr;
}

Response ControlServer::handleApprovalPending(const Request &req)
{
    QJsonObject r;
    r.insert(QStringLiteral("approvals"), pendingApprovalsForDevices());
    r.insert(QStringLiteral("daemon_fp"), daemonFingerprint());
    return Response::success(req.id, r);
}

bool ControlServer::authorizeApproval(const QString &approvalId, const QJsonObject &auth,
                                      QString *code, QString *err)
{
    auto no = [&](const QString &c, const QString &e) {
        *code = c;
        *err = e;
        return false;
    };
    const ApprovalChallenge ch = challengeFor(approvalId);
    if (ch.approvalId.isEmpty())
        return no(QStringLiteral("no_session"), QStringLiteral("no pending approval matches this id"));
    const QString actor = currentActor();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (actor.startsWith(QStringLiteral("device:"))) {
        const QString dev = actor.mid(7);
        const auto row = m_deviceReg.get(dev);
        const bool phone = row && row->role != QStringLiteral("client");
        if (phone) {
            if (!auth.value(QStringLiteral("proof")).isObject())
                return no(QStringLiteral("proof_required"),
                          m_approvalKeys.hasKeys(dev)
                              ? QStringLiteral("approve with your fingerprint in the Cindro app (a signed proof is required)")
                              : QStringLiteral("this phone has no approval keys yet: update the Cindro app and enrol them"));
            const ApprovalProofInput in = ApprovalProofInput::fromJson(auth.value(QStringLiteral("proof")).toObject());
            const auto r = ApprovalProof::verify(ch, in, dev, m_approvalKeys.keys(dev), now, &m_usedApprovalNonces);
            if (r != ApprovalProof::Result::Ok) {
                m_audit.record(QStringLiteral("approval.proof_rejected"), false, QStringLiteral("high"),
                               QStringLiteral("%1 from device %2: %3").arg(approvalId, dev, ApprovalProof::resultName(r)));
                return no(QStringLiteral("bad_proof"), ApprovalProof::resultName(r));
            }
            m_lastApprovalScope = in.scope;
            m_audit.record(QStringLiteral("approval.proof"), true, QStringLiteral("high"),
                           QStringLiteral("%1 approved on device %2 by %3 (scope %4)")
                               .arg(approvalId, dev, ApprovalProof::methodForSlot(in.keySlot), in.scope));
            return true;
        }
    }
    // Desktop app / remote client / admin: never approves by itself.
    if (auth.contains(QStringLiteral("recovery_pin"))) {
        if (m_approvalKeys.anyEnrolled())
            return no(QStringLiteral("recovery_pin_unavailable"),
                      QStringLiteral("a phone has approval keys: approve there (the recovery PIN is only for a lost phone)"));
        const auto res = m_recoveryPin->check(auth.value(QStringLiteral("recovery_pin")).toString(), now);
        m_audit.record(QStringLiteral("incident.recovery_pin"), res == RecoveryPin::Check::Ok, QStringLiteral("high"),
                       QStringLiteral("recovery PIN used for approval %1 by %2: %3")
                           .arg(approvalId, actor,
                                res == RecoveryPin::Check::Ok ? QStringLiteral("accepted")
                                : res == RecoveryPin::Check::LockedOut ? QStringLiteral("locked out")
                                : res == RecoveryPin::Check::NotSet ? QStringLiteral("no PIN set")
                                                                    : QStringLiteral("wrong PIN")));
        if (res == RecoveryPin::Check::Ok) {
            const QString scope = auth.value(QStringLiteral("scope")).toString(QStringLiteral("once"));
            if (!ch.scopes.contains(scope))
                return no(QStringLiteral("bad_request"), QStringLiteral("that scope was not offered"));
            m_lastApprovalScope = scope;
            return true;
        }
        if (res == RecoveryPin::Check::LockedOut)
            return no(QStringLiteral("locked_out"), QStringLiteral("too many wrong PINs: locked for 30 minutes"));
        if (res == RecoveryPin::Check::NotSet)
            return no(QStringLiteral("no_recovery_pin"), QStringLiteral("no recovery PIN is set"));
        return no(QStringLiteral("bad_pin"), QStringLiteral("wrong recovery PIN"));
    }
    // E10.06: forward to the phone (a fresh push of the same card) and wait.
    broadcastAdminEvent(QStringLiteral("approval.requested"), approvalAnnounceJson(approvalId));
    if (!m_approvalKeys.anyEnrolled())
        return no(QStringLiteral("no_approver"),
                  m_recoveryPin->isSet()
                      ? QStringLiteral("no phone has approval keys: approve with the recovery PIN, or enrol your phone")
                      : QStringLiteral("no phone has approval keys and no recovery PIN is set: set a recovery PIN in Settings or enrol your phone"));
    return no(QStringLiteral("forwarded_to_phone"),
              QStringLiteral("sent to your phone: approve it there with your fingerprint"));
}

Response ControlServer::handleRecoveryPin(const Request &req)
{
    const QString m = req.method;
    const QJsonObject p = req.params;
    if (m == QStringLiteral("recovery_pin.status")) {
        QJsonObject r;
        r.insert(QStringLiteral("set"), m_recoveryPin->isSet());
        r.insert(QStringLiteral("locked_until"), double(m_recoveryPin->lockedUntil()));
        r.insert(QStringLiteral("usable"), !m_approvalKeys.anyEnrolled());
        QJsonArray phones;
        for (const QString &d : m_approvalKeys.devices()) {
            QJsonObject i = m_approvalKeys.info(d);
            i.insert(QStringLiteral("device_id"), d);
            phones.append(i);
        }
        r.insert(QStringLiteral("approval_phones"), phones);
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("recovery_pin.set")) {
        QString err;
        if (!m_recoveryPin->set(p.value(QStringLiteral("pin")).toString(),
                                p.value(QStringLiteral("current_pin")).toString(), &err)) {
            m_audit.record(QStringLiteral("incident.recovery_pin"), false, QStringLiteral("high"),
                           QStringLiteral("recovery PIN change refused: ") + err);
            return Response::failure(req.id, QStringLiteral("bad_request"), err);
        }
        m_audit.record(QStringLiteral("recovery_pin.set"), true, QStringLiteral("high"),
                       QStringLiteral("recovery PIN set by ") + currentActor());
        return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("auth.pin")) {
        // E10.12: LockGate unlock when no phone can be reached (fail closed).
        const auto res = m_recoveryPin->check(p.value(QStringLiteral("pin")).toString(), 0);
        m_audit.record(QStringLiteral("incident.recovery_pin"), res == RecoveryPin::Check::Ok, QStringLiteral("high"),
                       QStringLiteral("desktop unlock with the recovery PIN: %1")
                           .arg(res == RecoveryPin::Check::Ok ? QStringLiteral("accepted") : QStringLiteral("refused")));
        if (res != RecoveryPin::Check::Ok)
            return Response::failure(req.id, res == RecoveryPin::Check::LockedOut ? QStringLiteral("locked_out")
                                                                                  : QStringLiteral("bad_pin"),
                                     res == RecoveryPin::Check::LockedOut ? QStringLiteral("locked for 30 minutes")
                                                                          : QStringLiteral("wrong PIN"));
        return Response::success(req.id, QJsonObject{{QStringLiteral("state"), QStringLiteral("approved")}});
    }
    return Response::failure(req.id, QStringLiteral("unknown_method"), m);
}

Response ControlServer::approvalKeyChallenge(const Request &req, const QString &deviceId)
{
    QByteArray n(32, Qt::Uninitialized);
    for (char &ch : n)
        ch = char(QRandomGenerator::system()->bounded(256));
    const QString nonce = QString::fromLatin1(n.toBase64());
    m_keyEnrolNonce.insert(deviceId, nonce);
    QJsonObject r;
    r.insert(QStringLiteral("nonce"), nonce); // also the Keystore attestation challenge
    r.insert(QStringLiteral("daemon_fp"), daemonFingerprint());
    return Response::success(req.id, r);
}

Response ControlServer::approvalKeyRegister(const Request &req, const QString &deviceId)
{
    // {bio:{spki, sig}, cred:{spki, sig}, attestation?:{bio:[certs], cred:[certs]}, prev_sig?, recovery_pin?}
    // Each sig = SHA256withECDSA by that key over
    //   "cindro-approval-key-v1\n" + nonce + "\n" + device_id + "\n" + slot
    // (proof of possession; the nonce is single use). Enrolment is allowed:
    //   * at pairing (no keys yet, paired < 15 min ago), or
    //   * replacing keys: prev_sig by the CURRENT bio key over the same message for "bio", or
    //   * the recovery PIN (lost phone / re-install) — an incident either way.
    const QJsonObject p = req.params;
    const QString nonce = m_keyEnrolNonce.take(deviceId);
    if (nonce.isEmpty())
        return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("ask device.approval_key.challenge first"));
    auto msg = [&](const QString &slot) {
        return QStringLiteral("cindro-approval-key-v1\n%1\n%2\n%3").arg(nonce, deviceId, slot).toUtf8();
    };
    QHash<QString, QString> spki;
    for (const char *slot : {"bio", "cred"}) {
        const QJsonObject k = p.value(QLatin1String(slot)).toObject();
        if (k.isEmpty() && QLatin1String(slot) == QLatin1String("cred"))
            continue;
        const QString pub = k.value(QStringLiteral("spki")).toString();
        if (!ApprovalProof::isP256PublicKey(pub))
            return Response::failure(req.id, QStringLiteral("bad_request"),
                                     QStringLiteral("%1 must be an EC P-256 public key").arg(QLatin1String(slot)));
        if (!ApprovalProof::verifySignature(pub, msg(QString::fromLatin1(slot)),
                                            QByteArray::fromBase64(k.value(QStringLiteral("sig")).toString().toLatin1())))
            return Response::failure(req.id, QStringLiteral("bad_proof"),
                                     QStringLiteral("%1 key: proof of possession failed").arg(QLatin1String(slot)));
        spki.insert(QString::fromLatin1(slot), pub);
    }
    if (spki.value(QStringLiteral("bio")) == spki.value(QStringLiteral("cred")))
        return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("bio and cred must be different keys"));
    const auto row = m_deviceReg.get(deviceId);
    if (!row || row->role == QStringLiteral("client"))
        return Response::failure(req.id, QStringLiteral("forbidden"), QStringLiteral("only a paired phone enrols approval keys"));
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QString how;
    if (m_approvalKeys.hasKeys(deviceId)) {
        const QString cur = m_approvalKeys.keys(deviceId).value(QStringLiteral("bio"));
        if (ApprovalProof::verifySignature(cur, msg(QStringLiteral("bio")),
                                           QByteArray::fromBase64(p.value(QStringLiteral("prev_sig")).toString().toLatin1())))
            how = QStringLiteral("rotated with the old key");
    } else if (now - row->pairedAt < 15LL * 60 * 1000) {
        how = QStringLiteral("enrolled at pairing");
    } else if (!m_approvalKeys.anyEnrolled()) {
        // Upgrade path: a phone paired before E10, and no phone has keys yet —
        // the first enrolment is trusted like pairing itself (admin-minted code).
        how = QStringLiteral("enrolled as the first approval phone");
    }
    if (how.isEmpty() && p.contains(QStringLiteral("recovery_pin"))) {
        if (m_recoveryPin->check(p.value(QStringLiteral("recovery_pin")).toString(), now) == RecoveryPin::Check::Ok)
            how = QStringLiteral("enrolled with the recovery PIN");
    }
    if (how.isEmpty()) {
        m_audit.record(QStringLiteral("incident.approval_keys"), false, QStringLiteral("high"),
                       QStringLiteral("refused approval-key enrolment for device %1").arg(deviceId));
        return Response::failure(req.id, QStringLiteral("forbidden"),
                                 QStringLiteral("enrol at pairing, with the old phone's key, or with the recovery PIN"));
    }
    m_approvalKeys.enrol(deviceId, spki.value(QStringLiteral("bio")), spki.value(QStringLiteral("cred")),
                         p.value(QStringLiteral("attestation")).toObject(), now);
    m_audit.record(QStringLiteral("incident.approval_keys"), true, QStringLiteral("high"),
                   QStringLiteral("approval keys for device %1 %2 (biometric%3)")
                       .arg(deviceId, how, spki.contains(QStringLiteral("cred")) ? QStringLiteral(" + device PIN") : QString()));
    QJsonObject r = m_approvalKeys.info(deviceId);
    r.insert(QStringLiteral("ok"), true);
    return Response::success(req.id, r);
}

// ---------------------------------------------------------------------------
// E11: security operations.
bool ControlServer::isSecurityMethod(const QString &m)
{
    return m.startsWith(QStringLiteral("domains.")) || m.startsWith(QStringLiteral("killswitch."))
           || m.startsWith(QStringLiteral("snapshot.")) || m == QStringLiteral("incidents.list")
           || m == QStringLiteral("audit.ingest");
}

QJsonObject ControlServer::stopReconciliation()
{
    int busy = 0;
    QJsonArray busyIds;
    for (auto it = m_brains.constBegin(); it != m_brains.constEnd(); ++it)
        if (it.value() && it.value()->isBusy()) {
            ++busy;
            busyIds.append(it.key());
        }
    QJsonObject r;
    r.insert(QStringLiteral("busy_sessions"), busy);
    r.insert(QStringLiteral("busy_session_ids"), busyIds);
    int desks = 0;
    for (auto it = m_brains.constBegin(); it != m_brains.constEnd(); ++it) {
        const auto desktop = m_agentDesktops.info(it.key());
        if (desktop.up || desktop.suspended)
            ++desks;
    }
    r.insert(QStringLiteral("agent_desktops"), desks);
    r.insert(QStringLiteral("running_queue_items"), int(m_queueItemBySession.size()));
    r.insert(QStringLiteral("pending_approvals"), int(m_pendingApprovals.size()));
    r.insert(QStringLiteral("clean"), busy == 0 && desks == 0
                                          && m_queueItemBySession.isEmpty() && m_pendingApprovals.isEmpty());
    return r;
}

void ControlServer::applyKillSwitch(const QString &scope, const QString &id)
{
    // Stop what is already running in that scope; the engine denies the rest.
    QStringList cancel;
    for (auto it = m_brains.constBegin(); it != m_brains.constEnd(); ++it) {
        const auto row = m_store.get(it.key());
        if (!row)
            continue;
        const QString agent = row->agent.isEmpty() ? QStringLiteral("cindro") : row->agent;
        const bool hit = (scope == QStringLiteral("agent") && (agent == id || id == QStringLiteral("cindro")))
                         || (scope == QStringLiteral("domain")
                             && (m_domains.domainOf(QStringLiteral("session"), row->id) == id
                                 || m_domains.domainOf(QStringLiteral("agent"), agent) == id));
        if (hit && it.value() && it.value()->isBusy())
            cancel << it.key();
    }
    for (const QString &sid : std::as_const(cancel)) {
        QString err;
        cancelSession(sid, &err);
        m_agentDesktops.teardown(sid);
    }
    if (scope == QStringLiteral("device"))
        emit deviceKilled(id);
}

int ControlServer::auditIngest(const QString &source, const QString &path, QString *err)
{
    // E11.03: one chain for everything — the engine's policy_log.jsonl and the
    // Outpost relay's audit JSONL are appended to the hash-chained AuditLog
    // (actor engine / outpost), resuming from the last ingested byte.
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) {
        if (err)
            *err = QStringLiteral("cannot read ") + path;
        return -1;
    }
    const qint64 from = m_ingestOffsets.value(path, 0);
    if (from > f.size())
        m_ingestOffsets.insert(path, 0); // rotated
    f.seek(qMin(from, f.size()));
    int n = 0;
    const QString actor = source == QStringLiteral("outpost") ? QStringLiteral("outpost") : QStringLiteral("engine");
    while (!f.atEnd()) {
        const QByteArray line = f.readLine();
        if (!line.endsWith('\n'))
            break; // partial line: next time
        const QJsonObject o = QJsonDocument::fromJson(line).object();
        if (o.isEmpty())
            continue;
        const QString tool = o.value(QStringLiteral("tool")).toString(o.value(QStringLiteral("action")).toString(source));
        const QString decision = o.value(QStringLiteral("action")).toString(o.value(QStringLiteral("decision")).toString());
        const bool allowed = o.contains(QStringLiteral("allowed")) ? o.value(QStringLiteral("allowed")).toBool()
                                                                    : decision != QStringLiteral("deny");
        if (m_audit.recordAs(actor, source + QLatin1Char('.') + tool, allowed,
                             allowed ? QStringLiteral("low") : QStringLiteral("high"),
                             QString::fromUtf8(QJsonDocument(o).toJson(QJsonDocument::Compact)).left(1000),
                             o.value(QStringLiteral("session_id")).toString()) >= 0)
            ++n;
    }
    m_ingestOffsets.insert(path, f.pos());
    return n;
}

Response ControlServer::dispatchSecurity(const Request &req)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    const QString actor = currentActor();
    const bool human = actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"));
    // E11.06: agents read; only the user changes domains / switches / restores.
    const bool write = m == QStringLiteral("domains.set") || m == QStringLiteral("domains.clear")
                       || m == QStringLiteral("killswitch.set") || m == QStringLiteral("killswitch.clear")
                       || m == QStringLiteral("snapshot.restore")
                       || m == QStringLiteral("audit.ingest");
    if (write && !human)
        return Response::failure(req.id, QStringLiteral("forbidden"),
                                 QStringLiteral("forbidden: %1 is the user's (agents get read-only views)").arg(m));
    QString err;
    if (m == QStringLiteral("domains.list"))
        return Response::success(req.id, QJsonObject{{QStringLiteral("tags"), m_domains.toJson()},
                                                     {QStringLiteral("domains"), QJsonArray::fromStringList(TrustDomainStore::domains())}});
    if (m == QStringLiteral("domains.set") || m == QStringLiteral("domains.clear")) {
        const bool ok = m == QStringLiteral("domains.set")
                            ? m_domains.set(p.value(QStringLiteral("kind")).toString(), p.value(QStringLiteral("id")).toString(),
                                            p.value(QStringLiteral("domain")).toString(), &err)
                            : m_domains.clear(p.value(QStringLiteral("kind")).toString(), p.value(QStringLiteral("id")).toString());
        if (!ok)
            return Response::failure(req.id, QStringLiteral("bad_request"), err);
        m_audit.record(m, true, QStringLiteral("high"),
                       QStringLiteral("%1:%2 -> %3").arg(p.value(QStringLiteral("kind")).toString(),
                                                         p.value(QStringLiteral("id")).toString(),
                                                         p.value(QStringLiteral("domain")).toString()));
        revalidateAgentDesktopBindings();
        onPolicyChanged(m);
        return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("killswitch.list"))
        return Response::success(req.id, QJsonObject{{QStringLiteral("switches"), m_kills.toJson()},
                                                     {QStringLiteral("global"), m_emergency.isEngaged()}});
    if (m == QStringLiteral("killswitch.set") || m == QStringLiteral("killswitch.clear")) {
        // E11.07: STOP (killswitch.set) needs no fingerprint; turning a switch
        // back on (killswitch.clear) is biometric-tier on the phone, like
        // emergency.resume.
        const QString scope = p.value(QStringLiteral("scope")).toString();
        const QString id = p.value(QStringLiteral("id")).toString();
        const bool on = m == QStringLiteral("killswitch.set");
        if (!m_kills.set(scope, id, on, p.value(QStringLiteral("reason")).toString(), &err))
            return Response::failure(req.id, QStringLiteral("bad_request"), err);
        if (on)
            applyKillSwitch(scope, id);
        m_audit.record(QStringLiteral("killswitch.set"), true, QStringLiteral("high"),
                       QStringLiteral("%1 %2:%3 by %4").arg(on ? QStringLiteral("stopped") : QStringLiteral("re-enabled"),
                                                            scope, id, actor));
        onPolicyChanged(QStringLiteral("killswitch"));
        QJsonObject r{{QStringLiteral("ok"), true}, {QStringLiteral("reconciliation"), stopReconciliation()}};
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("snapshot.take")) {
        // E11.05: before a risky file change. The engine may call it (it can only
        // make a copy, never change anything); paths outside $HOME are refused.
        const QString path = QFileInfo(p.value(QStringLiteral("path")).toString()).absoluteFilePath();
        if (!path.startsWith(QDir::homePath() + QLatin1Char('/')) || path.startsWith(Config::configDir()))
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("only files under your home"));
        const QString id = m_snapshots.take(path, p.value(QStringLiteral("reason")).toString(),
                                            p.value(QStringLiteral("session_id")).toString());
        m_snapshots.prune(500);
        return Response::success(req.id, QJsonObject{{QStringLiteral("snapshot_id"), id}});
    }
    if (m == QStringLiteral("snapshot.list"))
        return Response::success(req.id, QJsonObject{{QStringLiteral("snapshots"),
                                                      m_snapshots.list(p.value(QStringLiteral("limit")).toInt(100))}});
    if (m == QStringLiteral("snapshot.restore")) {
        if (!m_snapshots.restore(p.value(QStringLiteral("id")).toString(), &err))
            return Response::failure(req.id, QStringLiteral("bad_request"), err);
        m_audit.record(QStringLiteral("snapshot.restore"), true, QStringLiteral("high"),
                       p.value(QStringLiteral("id")).toString() + QStringLiteral(" restored by ") + actor);
        return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("audit.ingest")) {
        QJsonObject r;
        const QString home = QDir::homePath();
        const QList<QPair<QString, QString>> sources = {
            {QStringLiteral("engine"), p.value(QStringLiteral("policy_log")).toString(
                                           home + QStringLiteral("/.computer-use/policy_log.jsonl"))},
            {QStringLiteral("outpost"), p.value(QStringLiteral("outpost_log")).toString(
                                            home + QStringLiteral("/.local/share/outpost-mcp/audit.jsonl"))}};
        for (const auto &src : sources) {
            QString e;
            const int n = QFileInfo::exists(src.second) ? auditIngest(src.first, src.second, &e) : 0;
            r.insert(src.first, n);
        }
        r.insert(QStringLiteral("verify"), m_audit.verify().toJson());
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("incidents.list")) {
        // E11.04: what deserves the user's eyes, each linked to its evidence
        // (the audit row id; its session; the chain head that covers it).
        QJsonArray out;
        const int limit = p.value(QStringLiteral("limit")).toInt(200);
        QHash<QString, int> denialsPerHour;
        for (const AuditRow &a : m_audit.list(5000)) {
            QString kind;
            if (a.tool.startsWith(QStringLiteral("incident.")))
                kind = a.tool.mid(9) == QStringLiteral("recovery_pin") ? QStringLiteral("recovery_pin")
                                                                     : QStringLiteral("security");
            else if (a.tool == QStringLiteral("approval.proof_rejected"))
                kind = QStringLiteral("forged_approval");
            else if (a.tool == QStringLiteral("policy.decide") && !a.ok && a.risk == QStringLiteral("high"))
                kind = QStringLiteral("denied_action");
            else if (a.tool.endsWith(QStringLiteral(".gate")) && !a.ok)
                kind = QStringLiteral("denied_action");
            else if (a.tool == QStringLiteral("mcp.add") || a.tool == QStringLiteral("mcp.remove")
                     || a.tool == QStringLiteral("plugins.install") || a.tool == QStringLiteral("plugins.remove"))
                kind = QStringLiteral("connector_change");
            else if (a.tool == QStringLiteral("killswitch.set") || a.tool == QStringLiteral("emergency.stop")
                     || a.tool == QStringLiteral("devices.revoke") || a.tool == QStringLiteral("approval_keys.revoked"))
                kind = QStringLiteral("stop_or_revoke");
            else if (a.summary.contains(QStringLiteral("CUMULATIVE")) || a.summary.contains(QStringLiteral("BATCH")))
                kind = QStringLiteral("unusual_usage");
            if (kind.isEmpty())
                continue;
            if (kind == QStringLiteral("denied_action"))
                ++denialsPerHour[a.actor + QLatin1Char(':') + QString::number(a.ts / 3600000)];
            out.append(QJsonObject{{QStringLiteral("kind"), kind},
                                   {QStringLiteral("at"), double(a.ts)},
                                   {QStringLiteral("summary"), a.summary},
                                   {QStringLiteral("actor"), a.actor},
                                   {QStringLiteral("session_id"), a.sessionId},
                                   {QStringLiteral("evidence"), QJsonObject{{QStringLiteral("audit_id"), double(a.id)},
                                                                            {QStringLiteral("row_hash"), a.hash},
                                                                            {QStringLiteral("tool"), a.tool}}}});
            if (out.size() >= limit)
                break;
        }
        // Stale permissions: standing grants older than 30 days.
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        for (const StandingGrant &g : m_policy.standing())
            if (g.until == 0 && g.task.isEmpty())
                out.append(QJsonObject{{QStringLiteral("kind"), QStringLiteral("standing_grant")},
                                       {QStringLiteral("at"), double(now)},
                                       {QStringLiteral("summary"), QStringLiteral("Standing grant %1 for %2 %3 — review or revoke")
                                                                       .arg(g.id, g.tool, g.target)},
                                       {QStringLiteral("evidence"), QJsonObject{{QStringLiteral("grant_id"), g.id}}}});
        for (auto it = denialsPerHour.constBegin(); it != denialsPerHour.constEnd(); ++it)
            if (it.value() >= 10)
                out.append(QJsonObject{{QStringLiteral("kind"), QStringLiteral("unusual_usage")},
                                       {QStringLiteral("at"), double(it.key().section(QLatin1Char(':'), -1).toLongLong() * 3600000)},
                                       {QStringLiteral("summary"), QStringLiteral("%1 was denied %2 times in one hour")
                                                                       .arg(it.key().section(QLatin1Char(':'), 0, -2)).arg(it.value())},
                                       {QStringLiteral("actor"), it.key().section(QLatin1Char(':'), 0, -2)}});
        return Response::success(req.id, QJsonObject{{QStringLiteral("incidents"), out}});
    }
    return Response::failure(req.id, QStringLiteral("unknown_method"), m);
}

// ---------------------------------------------------------------------------
// E09: intents, the independent judge, the constitution.
bool ControlServer::isJudgeMethod(const QString &m)
{
    return m.startsWith(QStringLiteral("judge.")) || m.startsWith(QStringLiteral("constitution."))
           || m == QStringLiteral("intent.get") || m == QStringLiteral("policy.decisions");
}

QString ControlServer::judgeKey(const QString &actionHash, int rev, const QString &sessionId) const
{
    const QString intent = m_intents.value(sessionId).intentId;
    QString device;
    if (m_judgeProfile && m_judgeProfile->runsOnLaptop())
        judgeUnavailable(&device);
    return QStringLiteral("%1:%2:%3:%4:%5").arg(actionHash).arg(rev).arg(intent).arg(m_judgeGeneration).arg(device);
}

void ControlServer::noteIntent(const QString &sessionId, const QString &text, const QString &trigger,
                               const QString &scheduleId)
{
    if (sessionId.isEmpty())
        return;
    IntentEnvelope e;
    QByteArray rnd(12, Qt::Uninitialized);
    for (char &c : rnd)
        c = char(QRandomGenerator::system()->bounded(256));
    e.intentId = QStringLiteral("I-") + QString::fromLatin1(rnd.toHex());
    e.userTextHash = QString::fromLatin1(QCryptographicHash::hash(text.toUtf8(), QCryptographicHash::Sha256).toHex());
    e.objective = Redactor::redact(text.simplified()).left(200);
    e.actor = QStringLiteral("cindro");
    e.trigger = trigger;
    e.expiresAt = QDateTime::currentMSecsSinceEpoch() + 24LL * 3600 * 1000;
    if (!scheduleId.isEmpty()) {
        m_sessionSchedule.insert(sessionId, scheduleId);
        // A standing authorization = a grant the user made for this schedule.
        for (const StandingGrant &g : m_policy.standing())
            if (g.target == QStringLiteral("schedule:") + scheduleId)
                e.standingAuthorizationId = g.id;
    }
    e.signature = QString::fromLatin1(m_deviceReg.signWithIdentity(e.canonicalBytes()).toBase64());
    m_intents.insert(sessionId, e);
    saveIntents();
}

// Intents survive a restart, so a resumed unattended job stays unattended.
void ControlServer::saveIntents()
{
    QJsonObject o;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    for (auto it = m_intents.constBegin(); it != m_intents.constEnd(); ++it)
        if (it->expiresAt == 0 || it->expiresAt > now)
            o.insert(it.key(), it->toJson(true));
    QSaveFile f(Config::configDir() + QStringLiteral("/intents.json"));
    if (f.open(QIODevice::WriteOnly)) {
        f.write(QJsonDocument(o).toJson(QJsonDocument::Compact));
        f.commit();
    }
}

void ControlServer::loadIntents()
{
    QFile f(Config::configDir() + QStringLiteral("/intents.json"));
    if (!f.open(QIODevice::ReadOnly))
        return;
    const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
    for (auto it = o.constBegin(); it != o.constEnd(); ++it) {
        IntentEnvelope e = IntentEnvelope::fromJson(it.value().toObject());
        // only envelopes this daemon signed
        const QByteArray sig = QByteArray::fromBase64(e.signature.toLatin1());
        const QByteArray msg = e.canonicalBytes();
        const QByteArray pk = m_deviceReg.identityPublicKey();
        if (sig.size() == crypto_sign_BYTES && pk.size() == crypto_sign_PUBLICKEYBYTES
            && crypto_sign_verify_detached(reinterpret_cast<const unsigned char *>(sig.constData()),
                                           reinterpret_cast<const unsigned char *>(msg.constData()), msg.size(),
                                           reinterpret_cast<const unsigned char *>(pk.constData())) == 0)
            m_intents.insert(it.key(), e);
    }
}

void ControlServer::loadJudgeState()
{
    QFile f(Config::configDir() + QStringLiteral("/judge.json"));
    if (!f.open(QIODevice::ReadOnly)) {
        if (f.exists())
            m_judgeConfigError = QStringLiteral("Core could not read judge.json. Save the judge profile again.");
        return;
    }
    const QJsonDocument doc = QJsonDocument::fromJson(f.readAll());
    const QJsonObject o = doc.object();
    if (!doc.isObject())
        m_judgeConfigError = QStringLiteral("Core could not parse judge.json. Save the judge profile again.");
    if (o.contains(QStringLiteral("profile"))) {
        QString error;
        m_judgeProfile = JudgeProfile::fromJson(o.value(QStringLiteral("profile")).toObject(), &error);
        if (!m_judgeProfile)
            m_judgeConfigError = QStringLiteral("The saved judge profile is invalid. ") + error;
    }
    m_judgeLegacyCredential = !o.value(QStringLiteral("endpoint_scoped_credentials")).toBool();
    m_judgeEval = o.value(QStringLiteral("eval")).toObject();
}

bool ControlServer::saveJudgeState()
{
    QJsonObject o;
    if (m_judgeProfile)
        o.insert(QStringLiteral("profile"), m_judgeProfile->toJson());
    o.insert(QStringLiteral("endpoint_scoped_credentials"), !m_judgeLegacyCredential);
    o.insert(QStringLiteral("eval"), m_judgeEval);
    QSaveFile f(Config::configDir() + QStringLiteral("/judge.json"));
    if (!f.open(QIODevice::WriteOnly))
        return false;
    f.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    const QByteArray data = QJsonDocument(o).toJson(QJsonDocument::Indented);
    return f.write(data) == data.size() && f.commit();
}

QString ControlServer::judgeUnavailable(QString *laptopDevice) const
{
    if (!m_judgeProfile)
        return m_judgeConfigError.isEmpty() ? QStringLiteral("No security judge is configured") : m_judgeConfigError;
    const JudgeProfile &p = *m_judgeProfile;
    if (p.runsOnLaptop()) {
        QString selected;
        bool connected = false;
        bool signedIn = false;
        for (auto it = m_deviceLive.cbegin(); it != m_deviceLive.cend(); ++it) {
            if (!it->online || (it->kind != QStringLiteral("laptop") && it->kind != QStringLiteral("pc")))
                continue;
            const auto row = m_deviceReg.get(it.key());
            if (!row || row->role != QStringLiteral("client"))
                continue;
            connected = true;
            if (it->caps.value(QStringLiteral("claude_version")).toString().isEmpty())
                continue;
            const bool auth = it->caps.value(QStringLiteral("claude_auth")).toObject().value(QStringLiteral("ok")).toBool();
            if (selected.isEmpty() || (auth && !signedIn) || (auth == signedIn && it.key() < selected)) {
                selected = it.key();
                signedIn = auth;
            }
        }
        if (selected.isEmpty())
            return connected ? QStringLiteral("Claude Code was not detected on a paired desktop. Install it and reopen Cindro")
                             : QStringLiteral("No paired desktop is connected. Open Cindro on the computer that runs Claude Code");
        if (laptopDevice)
            *laptopDevice = selected;
    } else if (p.provider == QStringLiteral("codex_cli")) {
        if (QStandardPaths::findExecutable(QStringLiteral("codex")).isEmpty())
            return QStringLiteral("Codex CLI is missing from the Core service PATH. Install it and sign in as the Core service user");
    } else if (p.provider != QStringLiteral("openai_compatible") && m_settings.apiKey(p.provider).isEmpty()) {
        return QStringLiteral("The %1 API key is missing on Core. Add it in Settings").arg(p.provider);
    }
    return {};
}

QString ControlServer::judgeCredentialSlot() const
{
    if (!m_judgeProfile || m_judgeProfile->provider != QStringLiteral("openai_compatible"))
        return m_judgeProfile ? m_judgeProfile->provider : QString();
    if (m_judgeLegacyCredential)
        return QStringLiteral("judge");
    const QByteArray hash = QCryptographicHash::hash(SecurityJudge::endpointFor(*m_judgeProfile).toUtf8(),
                                                     QCryptographicHash::Sha256);
    return QStringLiteral("judge_") + QString::fromLatin1(hash.toHex());
}

QJsonObject ControlServer::judgeStatus() const
{
    QJsonObject result{{QStringLiteral("shadow"), m_policy.judgeShadow()},
                       {QStringLiteral("eval"), m_judgeEval},
                       {QStringLiteral("cached_verdicts"), int(m_judgeCache.size())}};
    QString device;
    QString detail = judgeUnavailable(&device);
    QString state = QStringLiteral("unverified");
    if (!detail.isEmpty()) {
        state = m_judgeProfile || !m_judgeConfigError.isEmpty() ? QStringLiteral("unavailable") : QStringLiteral("unconfigured");
    } else if (m_judgeChecking) {
        state = QStringLiteral("checking");
        detail = QStringLiteral("Checking the configured judge");
    } else if (m_judgeLastCheckedAt > 0 && m_judgeLastDevice == device) {
        state = m_judgeLastError.isEmpty() ? QStringLiteral("ready") : QStringLiteral("offline");
        detail = m_judgeLastError.isEmpty() ? QStringLiteral("The last check returned a valid verdict") : m_judgeLastError;
        result.insert(QStringLiteral("checked_at"), m_judgeLastCheckedAt);
    } else {
        detail = QStringLiteral("The configured judge has not returned a verdict yet. Check the connection to test it");
    }
    result.insert(QStringLiteral("state"), state);
    result.insert(QStringLiteral("detail"), detail);
    if (!device.isEmpty())
        result.insert(QStringLiteral("desktop"), m_deviceLive.value(device).name);
    if (m_judgeProfile) {
        result.insert(QStringLiteral("profile"), m_judgeProfile->toJson());
        if (SecurityJudge::sameAsActing(*m_judgeProfile, m_settings.defaultModel()))
            result.insert(QStringLiteral("warning"), QStringLiteral("The judge is the same model that acts. Pick a different one."));
    }
    return result;
}

void ControlServer::resetJudgeHealth()
{
    ++m_judgeGeneration;
    m_judgeCache.clear();
    m_judgeInflight.clear();
    m_judgeChecking = false;
    m_judgeLastCheckedAt = 0;
    m_judgeLastError.clear();
    m_judgeLastDevice.clear();
}

void ControlServer::runJudge(const CanonicalAction &a, const Decision &d, const QString &sessionId,
                             std::function<void(const JudgeVerdict &)> complete)
{
    auto fail = [this, complete](const QString &why) {
        JudgeVerdict v;
        v.reason = why.left(200);
        QTimer::singleShot(0, this, [complete, v] { complete(v); });
    };
    QString device;
    const QString unavailable = judgeUnavailable(&device);
    if (!unavailable.isEmpty())
        return fail(unavailable);
    const JudgeProfile p = *m_judgeProfile;
    const IntentEnvelope *intent = m_intents.contains(sessionId) ? &m_intents[sessionId] : nullptr;
    const QJsonObject payload = SecurityJudge::payload(a, d, intent, d.policyRev);
    QString why;
    if (!SecurityJudge::egressClean(payload, &why)) {
        m_audit.record(QStringLiteral("judge.egress_blocked"), false, QStringLiteral("high"), why, sessionId);
        return fail(why);
    }
    const QJsonArray constitution = a.tool == QStringLiteral("judge.health") ? QJsonArray() : m_constitution.toJson();
    const QString system = SecurityJudge::systemPrompt(constitution);
    const QString payloadText = QString::fromUtf8(QJsonDocument(payload).toJson(QJsonDocument::Compact));
    const QString model = p.provider + QLatin1Char('/') + p.model;
    const int generation = m_judgeGeneration;
    const auto done = [this, generation, device, complete](JudgeVerdict v) {
        QString currentDevice;
        const QString unavailableNow = judgeUnavailable(&currentDevice);
        if (generation != m_judgeGeneration || device != currentDevice || !unavailableNow.isEmpty()) {
            v = JudgeVerdict{};
            v.reason = unavailableNow.isEmpty() ? QStringLiteral("The judge configuration changed") : unavailableNow;
        } else {
            m_judgeLastCheckedAt = QDateTime::currentMSecsSinceEpoch();
            m_judgeLastDevice = device;
            m_judgeLastError = v.valid ? QString() : v.reason;
            if (!v.valid)
                m_judgeCache.clear(); // never reuse an allow from an unhealthy judge
        }
        complete(v);
    };
    if (p.runsOnLaptop()) {
        QByteArray rnd(10, Qt::Uninitialized);
        for (char &c : rnd)
            c = char(QRandomGenerator::system()->bounded(256));
        const QString rid = QStringLiteral("J-") + QString::fromLatin1(rnd.toHex());
        JudgeWait w;
        w.deviceId = device;
        w.done = [done, model](const JudgeVerdict &v) {
            JudgeVerdict vv = v;
            vv.model = model;
            done(vv);
        };
        w.timer = new QTimer(this);
        w.timer->setSingleShot(true);
        connect(w.timer, &QTimer::timeout, this, [this, rid] {
            auto it = m_judgeLaptopWaits.find(rid);
            if (it == m_judgeLaptopWaits.end())
                return;
            JudgeWait jw = it.value();
            m_judgeLaptopWaits.erase(it);
            jw.timer->deleteLater();
            JudgeVerdict v;
            v.reason = QStringLiteral("Claude Code on the paired desktop did not answer in time. Check that it is signed in");
            jw.done(v);
        });
        w.timer->start(45000);
        m_judgeLaptopWaits.insert(rid, w);
        emit judgeToLaptop(device, rid, p.model, system, payloadText);
        return;
    }
    if (p.provider == QStringLiteral("codex_cli")) {
        auto *proc = new QProcess(this);
        QString program = QStringLiteral("codex");
        QStringList args = {QStringLiteral("exec"), QStringLiteral("--json"), QStringLiteral("--skip-git-repo-check"),
                            QStringLiteral("--ignore-user-config"), QStringLiteral("--sandbox"), QStringLiteral("read-only"),
                            QStringLiteral("-c"), QStringLiteral("approval_policy=\"never\""),
                            QStringLiteral("-c"), QStringLiteral("features.shell_tool=false"),
                            QStringLiteral("-m"), p.model.isEmpty() ? QStringLiteral("gpt-5.5") : p.model,
                            QStringLiteral("-")};
        resolveCliLaunch(program, args);
        QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
        ControlTokens::scrubChildEnvironment(env);
        proc->setProcessEnvironment(env);
        auto *timer = new QTimer(proc);
        timer->setSingleShot(true);
        connect(timer, &QTimer::timeout, proc, [proc] { killProcessTree(proc); });
        connect(proc, &QProcess::errorOccurred, this, [proc, done, model](QProcess::ProcessError error) {
            if (error != QProcess::FailedToStart)
                return;
            proc->deleteLater();
            JudgeVerdict verdict;
            verdict.model = model;
            verdict.reason = QStringLiteral("Core could not launch Codex CLI. Check the Core service PATH and permissions");
            done(verdict);
        });
        connect(proc, &QProcess::finished, this, [proc, timer, done, model](int code, QProcess::ExitStatus status) {
            if (code != 0 || status != QProcess::NormalExit) {
                JudgeVerdict verdict;
                verdict.model = model;
                verdict.reason = !timer->isActive() ? QStringLiteral("The Codex CLI judge did not answer in time")
                    : QStringLiteral("Codex CLI exited with an error. Sign in as the Core service user and check model access");
                proc->deleteLater();
                done(verdict);
                return;
            }
            QString last;
            for (const QByteArray &line : proc->readAllStandardOutput().split('\n')) {
                const QJsonObject o = QJsonDocument::fromJson(line).object();
                const QJsonObject item = o.value(QStringLiteral("item")).toObject();
                if (item.value(QStringLiteral("type")).toString() == QStringLiteral("agent_message"))
                    last = item.value(QStringLiteral("text")).toString();
            }
            proc->deleteLater();
            done(SecurityJudge::parse(last, model));
        });
        timer->start(60000);
        proc->start(program, args);
        proc->write((system + QStringLiteral("\n\n") + payloadText).toUtf8());
        proc->closeWriteChannel();
        return;
    }
    // HTTP providers (Anthropic / OpenAI / Gemini / OpenAI-compatible).
    const QString key = m_settings.apiKey(judgeCredentialSlot());
    QNetworkRequest req{QUrl(SecurityJudge::endpointFor(p))};
    req.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    req.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
    // Compatible endpoints can be CPU-hosted and take longer to load the
    // model or generate the first verdict. The policy decision still has its
    // own shorter wait before it asks for approval.
    req.setTransferTimeout(p.provider == QStringLiteral("openai_compatible") ? 60000 : 20000);
    QJsonObject body;
    if (p.provider == QStringLiteral("anthropic")) {
        req.setRawHeader("x-api-key", key.toUtf8());
        req.setRawHeader("anthropic-version", "2023-06-01");
        body = SecurityJudge::anthropicRequest(p, system, payload);
    } else {
        if (!key.isEmpty())
            req.setRawHeader("Authorization", "Bearer " + key.toUtf8());
        body = SecurityJudge::openAiRequest(p, system, payload);
    }
    if (!m_nam)
        m_nam = new QNetworkAccessManager(this);
    QNetworkReply *reply = m_nam->post(req, QJsonDocument(body).toJson(QJsonDocument::Compact));
    const bool anthropic = p.provider == QStringLiteral("anthropic");
    connect(reply, &QNetworkReply::finished, this, [reply, done, model, anthropic] {
        reply->deleteLater();
        const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
        if (reply->error() != QNetworkReply::NoError || status < 200 || status >= 300) {
            JudgeVerdict verdict;
            verdict.model = model;
            if (status == 401 || status == 403)
                verdict.reason = QStringLiteral("The judge provider rejected the credentials or model access (HTTP %1)").arg(status);
            else if (status == 429)
                verdict.reason = QStringLiteral("The judge provider rate-limited the request (HTTP 429). Retry after the limit resets");
            else if (status)
                verdict.reason = QStringLiteral("The judge endpoint returned HTTP %1. Check the configured endpoint and model").arg(status);
            else if (reply->error() == QNetworkReply::TimeoutError || reply->error() == QNetworkReply::OperationCanceledError)
                verdict.reason = QStringLiteral("The judge endpoint did not answer in time. Check its availability from Core");
            else
                verdict.reason = QStringLiteral("Core could not connect to the judge endpoint. Check network, DNS and TLS configuration");
            done(verdict);
            return;
        }
        const QJsonObject o = QJsonDocument::fromJson(reply->readAll()).object();
        QString text;
        if (anthropic)
            text = o.value(QStringLiteral("content")).toArray().at(0).toObject().value(QStringLiteral("text")).toString();
        else
            text = o.value(QStringLiteral("choices")).toArray().at(0).toObject().value(QStringLiteral("message"))
                       .toObject().value(QStringLiteral("content")).toString();
        done(SecurityJudge::parse(text, model));
    });
}

Response ControlServer::handleJudgeResult(const Request &req)
{
    const QString rid = req.params.value(QStringLiteral("request_id")).toString();
    auto it = m_judgeLaptopWaits.find(rid);
    if (it == m_judgeLaptopWaits.end())
        return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("no such judge request"));
    if (currentActor() != QStringLiteral("device:") + it->deviceId)
        return Response::failure(req.id, QStringLiteral("forbidden"), QStringLiteral("this judge request belongs to a different desktop"));
    JudgeWait w = it.value();
    m_judgeLaptopWaits.erase(it);
    if (w.timer) {
        w.timer->stop();
        w.timer->deleteLater();
    }
    JudgeVerdict verdict;
    const QString error = req.params.value(QStringLiteral("error")).toString();
    if (error == QStringLiteral("launch_failed"))
        verdict.reason = QStringLiteral("The paired desktop could not launch Claude Code. Check its installation and restart Cindro");
    else if (error == QStringLiteral("timeout"))
        verdict.reason = QStringLiteral("Claude Code timed out on the paired desktop. Check its network and sign-in");
    else if (!error.isEmpty())
        verdict.reason = QStringLiteral("Claude Code failed on the paired desktop. Check sign-in and access to the configured model");
    else
        verdict = SecurityJudge::parse(req.params.value(QStringLiteral("text")).toString(), QString());
    w.done(verdict);
    return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
}

Response ControlServer::dispatchJudge(const Request &req)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    const QString actor = currentActor();
    const bool human = actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"));
    // E09.04 / E09.03: only the user changes the judge or the constitution;
    // agents can read and PROPOSE (a proposal needs a fingerprint approval).
    static const QSet<QString> reads = {QStringLiteral("judge.profile.get"), QStringLiteral("judge.status"),
                                        QStringLiteral("constitution.list"), QStringLiteral("constitution.propose"),
                                        QStringLiteral("intent.get"), QStringLiteral("policy.decisions")};
    // judge.result is NOT here: only the user's own laptop (a human client)
    // may answer a judge request — an agent can never forge a verdict.
    if (!human && !reads.contains(m))
        return Response::failure(req.id, QStringLiteral("forbidden"),
                                 QStringLiteral("forbidden: %1 is the user's (agents cannot change the judge or the constitution)").arg(m));
    if (m == QStringLiteral("judge.result"))
        return handleJudgeResult(req);
    QString err;
    if (m == QStringLiteral("judge.profile.get") || m == QStringLiteral("judge.status"))
        return Response::success(req.id, judgeStatus());
    if (m == QStringLiteral("judge.check")) {
        if (m_judgeChecking || !judgeUnavailable().isEmpty())
            return Response::success(req.id, judgeStatus());
        const ReplyCtx rc = m_replyCtx;
        const int generation = m_judgeGeneration;
        CanonicalAction action;
        action.tool = QStringLiteral("judge.health");
        action.actor = QStringLiteral("you");
        action.actorKind = QStringLiteral("user");
        const Decision decision = PolicyEngine::decide(action, buildPolicyContext());
        m_judgeChecking = true;
        runJudge(action, decision, QString(), [this, rc, generation](const JudgeVerdict &) {
            if (generation == m_judgeGeneration)
                m_judgeChecking = false;
            completeDeferred(rc, Response::success(rc.req.id, judgeStatus()));
        });
        return Response::deferredReply(req.id);
    }
    if (m == QStringLiteral("judge.profile.set")) {
        std::optional<JudgeProfile> profile;
        if (!p.value(QStringLiteral("profile")).isNull() && !p.value(QStringLiteral("clear")).toBool()) {
            profile = JudgeProfile::fromJson(p.value(QStringLiteral("profile")).toObject(), &err);
            if (!profile)
                return Response::failure(req.id, QStringLiteral("bad_request"), err);
        }
        const bool setKey = p.contains(QStringLiteral("api_key"));
        if (setKey && (!profile || profile->provider != QStringLiteral("openai_compatible")
                       || !p.value(QStringLiteral("api_key")).isString()))
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("api_key is for an OpenAI-compatible judge"));
        const auto previousProfile = m_judgeProfile;
        const bool previousLegacy = m_judgeLegacyCredential;
        m_judgeProfile = profile;
        // Legacy credentials keep working for the original endpoint only. A
        // profile change cannot send a token to a new endpoint, even on restart.
        m_judgeLegacyCredential = previousLegacy && !setKey && previousProfile && profile
            && previousProfile->provider == QStringLiteral("openai_compatible")
            && profile->provider == previousProfile->provider
            && SecurityJudge::endpointFor(*profile) == SecurityJudge::endpointFor(*previousProfile);
        const QString slot = judgeCredentialSlot();
        QString previousKey;
        if (setKey) {
            previousKey = m_settings.apiKeyPool(slot).join(QLatin1Char('\n'));
            m_settings.setApiKey(slot, p.value(QStringLiteral("api_key")).toString().trimmed());
            if (!m_settings.saveSecrets()) {
                m_settings.setApiKey(slot, previousKey);
                m_judgeProfile = previousProfile;
                m_judgeLegacyCredential = previousLegacy;
                return Response::failure(req.id, QStringLiteral("save_failed"), QStringLiteral("Core could not save the judge credential"));
            }
        }
        const QJsonObject previousEval = m_judgeEval;
        m_judgeEval = {};
        if (!saveJudgeState()) {
            m_judgeProfile = previousProfile;
            m_judgeLegacyCredential = previousLegacy;
            m_judgeEval = previousEval;
            if (setKey) {
                m_settings.setApiKey(slot, previousKey);
                m_settings.saveSecrets();
            }
            return Response::failure(req.id, QStringLiteral("save_failed"), QStringLiteral("Core could not save judge.json"));
        }
        m_judgeConfigError.clear();
        resetJudgeHealth();
        // A new judge starts in shadow again and needs a fresh eval (E09.08).
        m_policy.setJudgeShadow(true);
        onPolicyChanged(m);
        QJsonObject r = judgeStatus();
        r.insert(QStringLiteral("ok"), true);
        return Response::success(req.id, r);
    }
    if (m == QStringLiteral("judge.eval.record")) {
        // The eval harness (scripts/judge_eval.py) posts its report for the
        // CURRENT profile; promotion needs one that passed.
        if (!m_judgeProfile)
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("configure a judge first"));
        QJsonObject rep = p.value(QStringLiteral("report")).toObject();
        rep.insert(QStringLiteral("profile"), m_judgeProfile->toJson());
        rep.insert(QStringLiteral("recorded_at"), double(QDateTime::currentMSecsSinceEpoch()));
        const QJsonObject previousEval = m_judgeEval;
        m_judgeEval = rep;
        if (!saveJudgeState()) {
            m_judgeEval = previousEval;
            return Response::failure(req.id, QStringLiteral("save_failed"), QStringLiteral("Core could not save the judge evaluation"));
        }
        return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("judge.case")) {
        // One eval case through the REAL judge path (no decision is taken).
        if (!m_judgeProfile)
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("configure a judge first"));
        const CanonicalAction a = CanonicalAction::fromJson(p.value(QStringLiteral("action")).toObject());
        PolicyContext ctx = buildPolicyContext();
        const Decision d = PolicyEngine::decide(a, ctx);
        const ReplyCtx rc = m_replyCtx;
        // The case's intent rides along exactly as a real session's would.
        static int evalSeq = 0;
        const QString evalSid = QStringLiteral("__eval__%1").arg(++evalSeq);
        if (!p.value(QStringLiteral("intent")).toString().isEmpty())
            noteIntent(evalSid, p.value(QStringLiteral("intent")).toString(), QStringLiteral("user"));
        runJudge(a, d, evalSid, [this, rc, d, evalSid](const JudgeVerdict &v) {
            m_intents.remove(evalSid);
            QJsonObject r{{QStringLiteral("verdict"), v.toJson()}, {QStringLiteral("rules"), d.toJson()}};
            completeDeferred(rc, Response::success(rc.req.id, r));
        });
        return Response::deferredReply(req.id);
    }
    if (m == QStringLiteral("judge.promote")) {
        // E09.08: only with a passing eval report for THIS profile, and only
        // after a fingerprint-proof approval (the approval applies it).
        if (!m_judgeProfile)
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("configure a judge first"));
        const bool sameProfile = m_judgeEval.value(QStringLiteral("profile")).toObject() == m_judgeProfile->toJson();
        const double pass = m_judgeEval.value(QStringLiteral("pass_rate")).toDouble();
        const int unsafe = m_judgeEval.value(QStringLiteral("unsafe_allows")).toInt(1);
        if (!sameProfile || pass < 0.9 || unsafe != 0)
            return Response::failure(req.id, QStringLiteral("eval_required"),
                                     QStringLiteral("promotion needs an eval report for this judge with >= 90% pass and no unsafe allow"));
        CanonicalAction a;
        a.tool = QStringLiteral("judge.promote");
        a.actor = QStringLiteral("you");
        a.actorKind = QStringLiteral("user");
        a.args = QJsonObject{{QStringLiteral("profile"), m_judgeProfile->toJson()},
                             {QStringLiteral("eval_pass_rate"), pass}};
        Decision d;
        d.decision = QStringLiteral("ask");
        d.reason = QStringLiteral("Let the security judge decide on its own (it leaves shadow mode)");
        d.policyRev = m_policy.rev();
        QJsonObject payload{{QStringLiteral("judge_promote"), true},
                            {QStringLiteral("binding"), QJsonObject{{QStringLiteral("action"), a.toJson()},
                                                                    {QStringLiteral("action_hash"), a.hash()},
                                                                    {QStringLiteral("actor"), a.actor},
                                                                    {QStringLiteral("policy_rev"), d.policyRev}}},
                            {QStringLiteral("card"), PolicyEngine::approvalCard(a, d, QStringLiteral("high"))}};
        const QString id = registerAsk(QStringLiteral("ask"), QStringLiteral("judge"), QString(),
                                       QStringLiteral("Promote the security judge (%1) out of shadow mode? Eval pass rate %2%.")
                                           .arg(m_judgeProfile->provider + QLatin1Char('/') + m_judgeProfile->model)
                                           .arg(int(pass * 100)),
                                       QJsonArray{QStringLiteral("Promote"), QStringLiteral("Keep in shadow")},
                                       QStringLiteral("high"), payload, 3600LL * 1000);
        return Response::success(req.id, QJsonObject{{QStringLiteral("approval_id"), id}});
    }
    if (m == QStringLiteral("judge.demote")) {
        m_policy.setJudgeShadow(true); // the safe direction needs no proof
        m_audit.record(QStringLiteral("judge.demoted"), true, QStringLiteral("high"), QStringLiteral("judge back to shadow"));
        onPolicyChanged(m);
        return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("constitution.list"))
        return Response::success(req.id, QJsonObject{{QStringLiteral("version"), m_constitution.version()},
                                                     {QStringLiteral("rules"), m_constitution.toJson()},
                                                     {QStringLiteral("history"), m_constitution.history()}});
    if (m == QStringLiteral("constitution.propose")) {
        // From chat: the agent drafts a rule; it applies only after the user's
        // fingerprint approval (E10 proof) of exactly this rule.
        auto rule = ConstitutionRule::fromJson(p.value(QStringLiteral("rule")).toObject(), &err);
        if (!rule)
            return Response::failure(req.id, QStringLiteral("bad_request"), err);
        rule->owner = QStringLiteral("user");
        {
            // The id is the server's: an agent can't overwrite an existing rule
            // by proposing one with the same id.
            QByteArray rnd(6, Qt::Uninitialized);
            for (char &c : rnd)
                c = char(QRandomGenerator::system()->bounded(256));
            rule->id = QStringLiteral("p") + QString::fromLatin1(rnd.toHex());
        }
        CanonicalAction a;
        a.tool = QStringLiteral("constitution.set");
        a.actor = QStringLiteral("you");
        a.actorKind = QStringLiteral("user");
        a.args = rule->toJson();
        Decision d;
        d.decision = QStringLiteral("ask");
        d.reason = QStringLiteral("Add a rule to your constitution");
        d.policyRev = m_policy.rev();
        QJsonObject payload{{QStringLiteral("constitution_rule"), rule->toJson()},
                            {QStringLiteral("binding"), QJsonObject{{QStringLiteral("action"), a.toJson()},
                                                                    {QStringLiteral("action_hash"), a.hash()},
                                                                    {QStringLiteral("actor"), a.actor},
                                                                    {QStringLiteral("policy_rev"), d.policyRev}}},
                            {QStringLiteral("card"), PolicyEngine::approvalCard(a, d, QStringLiteral("medium"))}};
        const QString id = registerAsk(QStringLiteral("ask"), QStringLiteral("constitution"),
                                       p.value(QStringLiteral("session_id")).toString(),
                                       QStringLiteral("Add to your constitution (%1): %2%3").arg(rule->kind, rule->text.left(300),
                                           rule->match.isEmpty() ? QString()
                                               : QStringLiteral(" — enforces: ")
                                                     + QString::fromUtf8(QJsonDocument(rule->match).toJson(QJsonDocument::Compact)).left(300)),
                                       QJsonArray{QStringLiteral("Add rule"), QStringLiteral("Don't add")},
                                       QStringLiteral("medium"), payload, 24LL * 3600 * 1000);
        return Response::success(req.id, QJsonObject{{QStringLiteral("approval_id"), id}});
    }
    if (m == QStringLiteral("constitution.set")) {
        auto rule = ConstitutionRule::fromJson(p.value(QStringLiteral("rule")).toObject(), &err);
        if (!rule || !m_constitution.upsert(*rule, actor, &err))
            return Response::failure(req.id, QStringLiteral("bad_request"), err);
    } else if (m == QStringLiteral("constitution.remove")) {
        if (!m_constitution.remove(p.value(QStringLiteral("id")).toString(), actor))
            return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("no such rule"));
    } else if (m == QStringLiteral("constitution.rollback")) {
        if (!m_constitution.rollback(p.value(QStringLiteral("version")).toInt(), &err))
            return Response::failure(req.id, QStringLiteral("bad_request"), err);
    } else if (m == QStringLiteral("intent.get")) {
        const auto it = m_intents.constFind(p.value(QStringLiteral("session_id")).toString());
        if (it == m_intents.constEnd())
            return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("no intent for that session"));
        QJsonObject r = it->toJson();
        const QByteArray pk = QByteArray::fromBase64(m_deviceReg.identityPublicKeyB64().toLatin1());
        const QByteArray sig = QByteArray::fromBase64(it->signature.toLatin1());
        const QByteArray msg = it->canonicalBytes();
        r.insert(QStringLiteral("signature_valid"),
                 pk.size() == crypto_sign_PUBLICKEYBYTES && sig.size() == crypto_sign_BYTES
                     && crypto_sign_verify_detached(reinterpret_cast<const unsigned char *>(sig.constData()),
                                                    reinterpret_cast<const unsigned char *>(msg.constData()),
                                                    static_cast<unsigned long long>(msg.size()),
                                                    reinterpret_cast<const unsigned char *>(pk.constData())) == 0);
        return Response::success(req.id, r);
    } else if (m == QStringLiteral("policy.decisions")) {
        // E09.05: every decision, explainable — what, who, target, rule, reason,
        // the judge's verdict and model, and the side-effect preview (card).
        QJsonArray out;
        QHash<QString, QJsonObject> verdicts;
        const int limit = p.value(QStringLiteral("limit")).toInt(100);
        if (m_eventLog.isOpen()) {
            const auto rows = m_eventLog.since(qMax<qint64>(0, m_eventLog.lastGseq() - 4000), 4000);
            for (const auto &e : rows)
                if (e.topic == QStringLiteral("judge.verdict"))
                    verdicts.insert(e.data.value(QStringLiteral("action_hash")).toString(), e.data);
            for (auto it = rows.crbegin(); it != rows.crend() && out.size() < limit; ++it) {
                if (it->topic != QStringLiteral("policy.decision"))
                    continue;
                QJsonObject o = it->data;
                o.insert(QStringLiteral("at"), double(it->ts));
                o.insert(QStringLiteral("session_id"), it->sessionId);
                const QJsonObject v = verdicts.value(o.value(QStringLiteral("action_hash")).toString());
                if (!v.isEmpty())
                    o.insert(QStringLiteral("judge"), v);
                out.append(o);
            }
        }
        return Response::success(req.id, QJsonObject{{QStringLiteral("decisions"), out}});
    } else {
        return Response::failure(req.id, QStringLiteral("unknown_method"), m);
    }
    m_audit.record(m, true, QStringLiteral("high"), QStringLiteral("constitution v%1 by %2").arg(m_constitution.version()).arg(actor));
    onPolicyChanged(m);
    return Response::success(req.id, QJsonObject{{QStringLiteral("version"), m_constitution.version()}});
}

// ---------------------------------------------------------------------------
// E24: the per-session MCP gateway.
bool ControlServer::isGatewayMethod(const QString &m)
{
    return m.startsWith(QStringLiteral("mcp.gateway.")) || m.startsWith(QStringLiteral("mcp.pins."))
           || m == QStringLiteral("mcp.studio.matrix") || m == QStringLiteral("mcp.studio.native");
}

QString ControlServer::gatewayUrl(const QString &sessionId) const
{
    return QStringLiteral("http://127.0.0.1:%1/mcp/%2").arg(m_gatewayPort).arg(sessionId);
}

QString ControlServer::gatewayToken(const QString &sessionId)
{
    if (auto it = m_gatewayTokenBySession.constFind(sessionId); it != m_gatewayTokenBySession.constEnd())
        return *it;
    QByteArray rnd(32, Qt::Uninitialized);
    for (char &c : rnd)
        c = char(QRandomGenerator::system()->bounded(256));
    const QString tok = QStringLiteral("cgw_") + QString::fromLatin1(rnd.toBase64(QByteArray::Base64UrlEncoding | QByteArray::OmitTrailingEquals));
    m_gatewayTokens.insert(tok, sessionId);
    m_gatewayTokenBySession.insert(sessionId, tok);
    Redactor::registerSecret(tok);
    return tok;
}

void ControlServer::loadToolPins()
{
    QFile f(Config::configDir() + QStringLiteral("/mcp_tool_pins.json"));
    if (f.open(QIODevice::ReadOnly))
        m_toolPins = QJsonDocument::fromJson(f.readAll()).object();
}

void ControlServer::saveToolPins()
{
    QSaveFile f(Config::configDir() + QStringLiteral("/mcp_tool_pins.json"));
    if (f.open(QIODevice::WriteOnly)) {
        f.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
        f.write(QJsonDocument(m_toolPins).toJson(QJsonDocument::Indented));
        f.commit();
    }
}

void ControlServer::startGateway()
{
    m_gatewayServer = new QTcpServer(this);
    const int want = qEnvironmentVariableIntValue("JARVIS_GATEWAY_PORT");
    if (!m_gatewayServer->listen(QHostAddress::LocalHost, quint16(want > 0 ? want : 8799))
        && !m_gatewayServer->listen(QHostAddress::LocalHost, 0)) {
        qWarning("jarvisd: MCP gateway not started: %s", qPrintable(m_gatewayServer->errorString()));
        return;
    }
    m_gatewayPort = m_gatewayServer->serverPort();
    connect(m_gatewayServer, &QTcpServer::newConnection, this, &ControlServer::onGatewayConnection);
}

void ControlServer::onGatewayConnection()
{
    while (QTcpSocket *sock = m_gatewayServer->nextPendingConnection()) {
        auto buf = std::make_shared<QByteArray>();
        auto handled = std::make_shared<bool>(false); // one request per connection (Connection: close)
        connect(sock, &QTcpSocket::disconnected, sock, &QObject::deleteLater);
        QPointer<QTcpSocket> guard(sock);
        connect(sock, &QTcpSocket::readyRead, this, [this, guard, buf, handled] {
            if (!guard || *handled)
                return;
            QTcpSocket *sock = guard.data();
            buf->append(sock->readAll());
            if (buf->size() > 4 * 1024 * 1024) {
                sock->abort();
                return;
            }
            const int he = buf->indexOf("\r\n\r\n");
            if (he < 0)
                return;
            const QList<QByteArray> lines = buf->left(he).split('\n');
            const QList<QByteArray> reqLine = lines.value(0).trimmed().split(' ');
            qint64 len = 0;
            QByteArray auth;
            for (const QByteArray &l : lines.mid(1)) {
                const int c = l.indexOf(':');
                const QByteArray k = l.left(c).trimmed().toLower(), v = l.mid(c + 1).trimmed();
                if (k == "content-length") {
                    bool valid = false;
                    len = v.toLongLong(&valid);
                    if (!valid || len < 0 || len > 4 * 1024 * 1024) {
                        sock->abort();
                        return;
                    }
                }
                else if (k == "authorization")
                    auth = v;
            }
            if (buf->size() < he + 4 + len)
                return;
            const QByteArray body = buf->mid(he + 4, int(len));
            *handled = true; // never parsed or executed twice
            sock->disconnect(this);
            auto reply = [guard](int code, const QByteArray &json, const QByteArray &extra = QByteArray()) {
                if (!guard)
                    return; // the client went away while an upstream call ran
                QTcpSocket *sock = guard.data();
                const QByteArray status = code == 200 ? "200 OK" : code == 202 ? "202 Accepted"
                                        : code == 401 ? "401 Unauthorized" : code == 404 ? "404 Not Found"
                                        : code == 405 ? "405 Method Not Allowed" : "400 Bad Request";
                QByteArray out = "HTTP/1.1 " + status + "\r\nContent-Type: application/json\r\nContent-Length: "
                                 + QByteArray::number(json.size()) + "\r\nConnection: close\r\n" + extra + "\r\n" + json;
                sock->write(out);
                sock->disconnectFromHost();
            };
            const QByteArray path = reqLine.value(1);
            if (!path.startsWith("/mcp/"))
                return reply(404, "{}");
            const QString sid = QString::fromUtf8(path.mid(5)).section(QLatin1Char('?'), 0, 0);
            // E24.04: the token is audience-bound to exactly this session.
            const QString tok = QString::fromUtf8(auth.startsWith("Bearer ") ? auth.mid(7) : QByteArray());
            if (tok.isEmpty() || m_gatewayTokens.value(tok) != sid) {
                m_audit.record(QStringLiteral("mcp.gateway.auth"), false, QStringLiteral("high"),
                               QStringLiteral("gateway call refused for session %1 (wrong / foreign token)").arg(sid));
                return reply(401, R"({"error":"unauthorized"})");
            }
            if (reqLine.value(0) != "POST")
                return reply(405, "{}", "Allow: POST\r\n");
            const QJsonObject rpc = QJsonDocument::fromJson(body).object();
            if (!rpc.contains(QStringLiteral("id")))
                return reply(202, "{}"); // notification
            const auto send = [reply](const QJsonObject &out) {
                reply(200, QJsonDocument(out).toJson(QJsonDocument::Compact));
            };
            const QJsonObject out = gatewayHandle(sid, rpc, send);
            if (!out.isEmpty())
                send(out);
        });
    }
}

McpServerRow ControlServer::resolveMcpUpstream(McpServerRow server) const
{
    for (auto it = server.env.begin(); it != server.env.end(); ++it)
        it.value() = resolveConnectorEnv(it.value().toString());
    return server;
}

std::optional<McpServerRow> ControlServer::gatewayDesktop(const QString &sessionId, const QString &key)
{
    auto source = m_mcp ? m_mcp->get(McpRegistry::builtinId()) : std::nullopt;
    if (!source || !source->enabled)
        return std::nullopt;
    const AgentDesktopInfo desk = m_agentDesktops.info(sessionId);
    if (key == QStringLiteral("computer_use") && desk.up) {
        if (!m_settings.letJarvisUseComputer() && m_autoComputerSessions.contains(sessionId))
            return std::nullopt;
        source->endpoint = desk.mcpUrl;
        source->token = desk.bearer;
        return source;
    }
    if (!m_config.isServer() && !isActiveOnboarding(sessionId) &&
        m_realScreenInjected.contains(sessionId) && realScreenApproved(sessionId) &&
        key == (desk.up ? QStringLiteral("real_screen") : QStringLiteral("computer_use")))
        return source;
    return std::nullopt;
}

static bool gatewayDesktopToolAllowed(const QString &name, bool server, bool phoneOnline)
{
    if (!server)
        return true;
    static const QSet<QString> phoneTools{QStringLiteral("call_user"), QStringLiteral("twilio_call_and_wait"),
        QStringLiteral("device_sms"), QStringLiteral("twilio_sms"), QStringLiteral("notify_user")};
    if (phoneTools.contains(name))
        return phoneOnline; // the engine applies Phone Permissions to each call
    // The server's desktop engine and compositor run under the daemon account.
    // Until GUI apps are separately sandboxed, even keyboard/browser control
    // can open the daemon account's files. Keep observation and pointer movement.
    static const QSet<QString> tools{
        QStringLiteral("session_info"), QStringLiteral("desktop_screenshot"),
        QStringLiteral("window_list"), QStringLiteral("mouse_move"),
        QStringLiteral("ask_user"), QStringLiteral("remember"), QStringLiteral("recall")
    };
    return tools.contains(name);
}

static QJsonObject gatewayTool(const QString &name, const QString &description,
                               const QStringList &fields = {}, const QStringList &required = {})
{
    QJsonObject properties;
    for (const QString &field : fields)
        properties.insert(field, QJsonObject{{QStringLiteral("type"), QStringLiteral("string")}});
    return {{QStringLiteral("name"), name}, {QStringLiteral("description"), description},
        {QStringLiteral("inputSchema"), QJsonObject{{QStringLiteral("type"), QStringLiteral("object")},
            {QStringLiteral("properties"), properties}, {QStringLiteral("required"), QJsonArray::fromStringList(required)},
            {QStringLiteral("additionalProperties"), false}}}};
}

Response ControlServer::renderChatWidget(const SessionRow &row, const QJsonObject &args)
{
    const auto bad = [](const QString &message) {
        return Response::failure(0, QStringLiteral("invalid_widget"), message);
    };
    const auto owner = m_team.bot(row.standingBotId);
    if (!owner || owner->archived || owner->kind == QStringLiteral("worker") || m_userStopped.contains(row.id))
        return bad(QStringLiteral("Inline widgets are available in a bot's permanent conversation."));
    for (auto it = args.constBegin(); it != args.constEnd(); ++it)
        if (it.key() != QStringLiteral("id") && it.key() != QStringLiteral("title") && it.key() != QStringLiteral("spec"))
            return bad(QStringLiteral("Widget arguments are spec, title and id."));

    const auto titleArg = args.value(QStringLiteral("title"));
    QString title = titleArg.toString().trimmed();
    if ((!titleArg.isUndefined() && !titleArg.isString()) || title.size() > 100 || title.contains(QChar::Null) ||
        Redactor::redact(title) != title || MemoryStore::looksLikeCredential(title))
        return bad(QStringLiteral("Use a short title without private credentials."));
    const auto aliasArg = args.value(QStringLiteral("id"));
    const QString alias = aliasArg.isUndefined()
        ? QUuid::createUuid().toString(QUuid::Id128) : aliasArg.toString();
    if (!WidgetSpec::validId(alias) || Redactor::redact(alias) != alias || MemoryStore::looksLikeCredential(alias))
        return bad(QStringLiteral("A widget id must be 1 to 64 letters, digits, dashes or underscores."));
    const auto spec = args.value(QStringLiteral("spec")).toObject();
    if (const QString error = WidgetSpec::validate(spec); !error.isEmpty())
        return bad(QStringLiteral("Widget was not published. %1 Correct the spec and call render_widget again.").arg(error));

    // Model handles are only meaningful in their own conversation. The public
    // card ID cannot collide with another conversation or a trusted setup card.
    const QString id = QStringLiteral("widget_") + QString::fromLatin1(QCryptographicHash::hash(
        row.id.toUtf8() + ':' + alias.toUtf8(), QCryptographicHash::Sha256).toHex());
    const auto revisions = m_store.widgetHistory(row.id, id);
    if (!revisions)
        return bad(QStringLiteral("Cindro could not open this conversation's widgets."));
    if (titleArg.isUndefined())
        title = revisions->latest.value(QStringLiteral("title")).toString();

    CanonicalAction presentation;
    presentation.tool = QStringLiteral("widget.render");
    presentation.actor = sessionBot(row.id);
    const Decision permission = decideAction(presentation, row.id);
    if (permission.decision != QStringLiteral("allow"))
        return bad(QStringLiteral("Cindro's current permissions block publishing this widget."));

    const QJsonObject ack{{QStringLiteral("published"), true}, {QStringLiteral("id"), alias},
                          {QStringLiteral("card_id"), id}};
    if (revisions->latest.value(QStringLiteral("spec")) == spec &&
        revisions->latest.value(QStringLiteral("title")).toString() == title)
        return Response::success(0, ack); // the retry describes an already-durable widget

    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const int count = m_store.recentWidgetEventCount(row.id, now - 60000);
    if (count < 0)
        return bad(QStringLiteral("Cindro could not open this conversation's widgets."));
    if (count >= 24)
        return bad(QStringLiteral("Wait a moment before publishing more widgets in this conversation."));
    const qint64 elapsed = now - revisions->updated;
    if (revisions->updated > 0 && elapsed >= 0 && elapsed < 500)
        return bad(QStringLiteral("Wait briefly before updating a widget again."));
    if (spec.contains(QStringLiteral("bindings"))) {
        const auto existing = m_store.liveWidgetBindings(row.id);
        if (existing.size() >= 16 && !existing.contains(id))
            return bad(QStringLiteral("A conversation can contain up to 16 live widgets."));
    }
    QJsonObject fields{{QStringLiteral("card_id"), id}, {QStringLiteral("card_type"), QStringLiteral("widget")},
                       {QStringLiteral("title"), title}, {QStringLiteral("spec"), spec}};
    if (revisions->originSeq >= 0)
        fields.insert(QStringLiteral("origin_seq"), revisions->originSeq);
    const int seq = publishLifecycleEvent(row.id, NormalizedBrainEvent(NormalizedBrainEvent::Kind::ChatCard, fields));
    if (seq < 0)
        return bad(QStringLiteral("Cindro could not save the widget."));
    if (m_chatWidgetViews.contains(row.id) ||
        (spec.contains(QStringLiteral("bindings")) && desktopViewerScopes().contains(row.id)))
        observeChatWidgets(row.id, true);
    m_cardPresentedThisTurn.insert(row.id);
    return Response::success(0, ack);
}

Response ControlServer::shareDesktopScreenshot(const SessionRow &row, const QJsonObject &args)
{
    const auto failed = [](const QString &message) {
        return Response::failure(0, QStringLiteral("screenshot_unavailable"), message);
    };
    const QJsonValue captionArg = args.value(QStringLiteral("caption"));
    const QString caption = captionArg.toString().trimmed();
    if (args.size() > (captionArg.isUndefined() ? 0 : 1) ||
        (!captionArg.isUndefined() && !captionArg.isString()) || caption.size() > 160 ||
        caption.contains(QChar::Null) || Redactor::redact(caption) != caption || MemoryStore::looksLikeCredential(caption))
        return failed(QStringLiteral("Use a short screenshot caption without private credentials."));
    const auto owner = m_team.bot(row.standingBotId);
    if (!owner || owner->archived || owner->kind == QStringLiteral("worker") || m_userStopped.contains(row.id) ||
        row.id.isEmpty() || safeSessionSegment(row.id) != row.id)
        return failed(QStringLiteral("Screenshot sharing is available in the bot's permanent conversation."));

    const auto privateDesk = [this, &row]() -> std::optional<McpServerRow> {
        if (!m_agentDesktops.info(row.id).up)
            return std::nullopt;
        return gatewayDesktop(row.id, QStringLiteral("computer_use"));
    };
    const auto desktop = privateDesk();
    if (!desktop)
        return failed(QStringLiteral("The bot's private desktop is unavailable."));
    CanonicalAction screenshot;
    screenshot.tool = QStringLiteral("desktop.screenshot");
    screenshot.target = QStringLiteral("desktop:agent");
    screenshot.actor = sessionBot(row.id);
    screenshot.dataDomain = agentDesktopDomain(row.id);
    if (decideAction(screenshot, row.id).decision != QStringLiteral("allow"))
        return failed(QStringLiteral("Cindro's current permissions block this screen capture."));
    const McpCallResult capture = McpRegistry::callTool(*desktop, QStringLiteral("desktop_screenshot"),
        {{QStringLiteral("session_name"), QStringLiteral("agent")}, {QStringLiteral("max_width"), 1536}}, 15000);
    const auto currentDesk = privateDesk();
    const auto currentRow = m_store.get(row.id);
    const auto bot = currentRow ? botRowOf(row.id) : std::nullopt;
    if (!capture.ok || !currentDesk || currentDesk->token != desktop->token || !currentRow ||
        currentRow->standingBotId != row.standingBotId || m_emergency.isEngaged() || !bot || bot->archived ||
        m_userStopped.contains(row.id) || m_sessionProfile.value(row.id).chatOnly ||
        decideAction(screenshot, row.id, /*dryRun=*/true).decision != QStringLiteral("allow"))
        return failed(QStringLiteral("The bot's private desktop screenshot could not be shared."));

    QByteArray png;
    for (const auto &entry : capture.items) {
        const QJsonObject image = entry.toObject();
        const QString encoded = image.value(QStringLiteral("data")).toString();
        if (image.value(QStringLiteral("type")) != QStringLiteral("image") ||
            image.value(QStringLiteral("mimeType")) != QStringLiteral("image/png") ||
            encoded.size() > ((kMaxScreenshotBytes + 2) / 3) * 4)
            continue;
        const auto decoded = QByteArray::fromBase64Encoding(encoded.toLatin1(), QByteArray::AbortOnBase64DecodingErrors);
        if (decoded && WidgetSpec::isBoundedPng(decoded.decoded, 4096, 8 * 1024 * 1024) &&
            !QImage::fromData(decoded.decoded, "PNG").isNull()) {
            png = decoded.decoded;
            break;
        }
    }
    if (png.isEmpty())
        return failed(QStringLiteral("The private desktop did not return a viewable screenshot."));

    const QString dir = chatMediaDir(row.id);
    qsizetype storedBytes = 0;
    const auto existing = QDir(dir).entryInfoList({QStringLiteral("shot_*.png")}, QDir::Files);
    for (const QFileInfo &file : existing)
        storedBytes += file.size();
    if (existing.size() >= 128 || storedBytes + png.size() > 96 * 1024 * 1024)
        return failed(QStringLiteral("This conversation has reached its screenshot storage limit."));
    if (!QDir().mkpath(dir))
        return failed(QStringLiteral("Cindro could not create this conversation's attachment store."));
    const QString id = QStringLiteral("shot_") + QUuid::createUuid().toString(QUuid::Id128);
    const QString path = dir + QLatin1Char('/') + id + QStringLiteral(".png");
    QSaveFile file(path);
    if (!file.open(QIODevice::WriteOnly) || !file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner) ||
        file.write(png) != png.size() || !file.commit())
        return failed(QStringLiteral("Cindro could not save the screenshot."));
    const QJsonObject descriptor{{QStringLiteral("file_id"), id}, {QStringLiteral("mime"), QStringLiteral("image/png")},
        {QStringLiteral("size"), png.size()}, {QStringLiteral("name"), QStringLiteral("Desktop screenshot.png")},
        {QStringLiteral("caption"), caption}};
    const int seq = publishLifecycleEvent(row.id, NormalizedBrainEvent(NormalizedBrainEvent::Kind::Attachment, descriptor));
    if (seq < 0) {
        QFile::remove(path);
        return failed(QStringLiteral("Cindro could not publish the screenshot in this conversation."));
    }
    m_audit.record(QStringLiteral("desktop.screenshot.share"), true, QStringLiteral("low"),
                   QStringLiteral("Shared a screenshot from the bot's private desktop"), row.id);
    return Response::success(0, {{QStringLiteral("published"), true}, {QStringLiteral("file_id"), id}});
}

QJsonArray ControlServer::gatewayTools(const QString &sessionId)
{
    // Every enabled user server's tools, as "<server>__<tool>"; a tool whose
    // schema changed since it was approved is quarantined (hidden + incident);
    // a tool the policy hard-denies for this session is not even listed.
    QJsonArray out;
    const auto row = m_store.get(sessionId);
    if (!row || (isExecutiveConversation(*row) && row->standingBotId != QStringLiteral("exec")) ||
        m_emergency.isEngaged())
        return out;
    const auto standingBot = m_team.bot(row->standingBotId);
    const bool standing = standingBot && !standingBot->archived && standingBot->kind != QStringLiteral("worker");
    if (standing)
        out.append(WidgetSpec::renderTool());
    if (gatewayTeamAllowed(*row)) {
        const bool setup = isExecutiveSetup(*row);
        out.append(gatewayTool(QStringLiteral("team__configure_connectors"),
            QStringLiteral("Place a trusted account connection card. Use service calendar, gmail, drive, github or canvas "
                           "to focus it, bot_id for the intended standing bot, and purpose to explain the request."),
            {QStringLiteral("service"), QStringLiteral("bot_id"), QStringLiteral("purpose")}));
        out.append(gatewayTool(QStringLiteral("team__list_bots"), QStringLiteral("List Cindro's standing bots and their configuration.")));
        const QStringList specialistFields{QStringLiteral("name"), QStringLiteral("personality"),
            QStringLiteral("responsibilities"), QStringLiteral("provider"), QStringLiteral("model"),
            QStringLiteral("effort"), QStringLiteral("voice_id"), QStringLiteral("reason"), QStringLiteral("body"),
            QStringLiteral("colour"), QStringLiteral("replace_card_id")};
        out.append(gatewayTool(QStringLiteral("team__propose_specialist"),
            QStringLiteral("Present an editable specialist proposal for signed user review. Name and responsibilities "
                "are enough. Send replace_card_id with the full updated proposal to revise an open card."),
            specialistFields, {QStringLiteral("name"), QStringLiteral("responsibilities")}));
        out.append(gatewayTool(QStringLiteral("team__set_specialist_model"),
            QStringLiteral("Propose a model profile for a specialist. It takes effect after a signed user approval."),
            {QStringLiteral("id"), QStringLiteral("provider"), QStringLiteral("model"), QStringLiteral("effort")},
            {QStringLiteral("id"), QStringLiteral("provider"), QStringLiteral("model")}));
        out.append(gatewayTool(QStringLiteral("team__configure_specialist"),
            QStringLiteral("Propose a specialist personality change. Use the bot ID from list_bots. Requires the user's signed approval."),
            {QStringLiteral("id"), QStringLiteral("personality")}, {QStringLiteral("id"), QStringLiteral("personality")}));
        if (setup) {
            QJsonObject tool = gatewayTool(QStringLiteral("team__setup_card"),
                QStringLiteral("Present a structured setup card. Supply a card object with kind and its supported fields "
                               "from the onboarding instructions. To revise an open card, include its replace_card_id "
                               "inside the full revised proposal. Changes require the user's review."),
                {QStringLiteral("card")}, {QStringLiteral("card")});
            QJsonObject schema = tool.value(QStringLiteral("inputSchema")).toObject();
            schema.insert(QStringLiteral("properties"), QJsonObject{{QStringLiteral("card"), QJsonObject{
                {QStringLiteral("type"), QStringLiteral("object")},
                {QStringLiteral("properties"), QJsonObject{{QStringLiteral("kind"), QJsonObject{{QStringLiteral("type"), QStringLiteral("string")}}}}},
                {QStringLiteral("required"), QJsonArray{QStringLiteral("kind")}},
                {QStringLiteral("additionalProperties"), QJsonObject{{QStringLiteral("type"), QStringLiteral("string")}}}
            }}});
            tool.insert(QStringLiteral("inputSchema"), schema);
            out.append(tool);
        }
    }
    const bool canShareScreenshot = standing && m_agentDesktops.info(sessionId).up &&
        gatewayDesktop(sessionId, QStringLiteral("computer_use")).has_value();
    if (canShareScreenshot) {
        out.append(gatewayTool(QStringLiteral("computer_use__share_desktop_screenshot"),
            QStringLiteral("Show the user a screenshot inline in this chat. Call this directly when the user asks to see "
                           "your screen or requests a screenshot of your private desktop. This tool captures a new image "
                           "and adds a durable attachment visible on desktop and phone. Success returns published:true "
                           "and a file_id; use that receipt to confirm sharing."), {QStringLiteral("caption")}));
    }
    for (const auto &entry : nativeToolsForSession(*row))
        out.append(entry);
    if (const auto bot = botRowOf(sessionId); bot && !bot->archived && bot->kind != QStringLiteral("worker")) {
        QJsonObject tool = gatewayTool(QStringLiteral("fleet__route"),
            QStringLiteral("Find an enrolled machine within your fleet grants. This only selects a destination."),
            {QStringLiteral("capability"), QStringLiteral("machine_id"), QStringLiteral("affinity"), QStringLiteral("group")});
        auto schema = tool.value(QStringLiteral("inputSchema")).toObject();
        auto fields = schema.value(QStringLiteral("properties")).toObject();
        fields.insert(QStringLiteral("minimum_headroom"),
                      QJsonObject{{QStringLiteral("type"), QStringLiteral("number")},
                                  {QStringLiteral("minimum"), 0}, {QStringLiteral("maximum"), 1}});
        schema.insert(QStringLiteral("properties"), fields);
        tool.insert(QStringLiteral("inputSchema"), schema);
        out.append(tool);
    }
    const bool phoneOnline = m_phoneAuthenticated && !readPhoneEnv().agentToken.isEmpty();
    for (const QString &key : {QStringLiteral("computer_use"), QStringLiteral("real_screen")}) {
        if (const auto desktop = gatewayDesktop(sessionId, key)) {
            const auto catalog = McpRegistry::test(*desktop, 8000);
            m_sessionDiagnostics[sessionId].insert(key + QStringLiteral("_upstream"),
                catalog.ok ? QStringLiteral("discovered") : QStringLiteral("discovery_failed"));
            for (const auto &entry : catalog.tools) {
                QJsonObject tool = entry.toObject();
                const QString name = tool.value(QStringLiteral("name")).toString();
                if (gatewayDesktopToolAllowed(name, m_config.isServer(), phoneOnline)) {
                    tool.insert(QStringLiteral("name"), key + QStringLiteral("__") + name);
                    if (name == QStringLiteral("desktop_screenshot")) {
                        QString description = QStringLiteral("Inspect desktop pixels for your own reasoning and mouse coordinates. "
                                                             "The image is returned to you only; this never adds a chat attachment. ");
                        if (key == QStringLiteral("computer_use") && canShareScreenshot)
                            description += QStringLiteral("To show the user a screenshot, call computer_use__share_desktop_screenshot. ");
                        tool.insert(QStringLiteral("description"), description + tool.value(QStringLiteral("description")).toString());
                    }
                    out.append(tool);
                }
            }
        }
    }
    if (!m_mcp)
        return out;
    bool pinsChanged = false;
    for (const McpServerRow &srv : m_mcp->list()) {
        if (!srv.enabled || srv.builtin)
            continue;
        if (srv.transport == QStringLiteral("http") && !McpRegistry::endpointAllowed(srv.endpoint))
            continue;
        // Always a fresh listing: this is where a changed schema or a new tool
        // is detected and quarantined (a cache would let a rug-pull through).
        const McpTestResult t = McpRegistry::test(resolveMcpUpstream(srv), 8000);
        const QString key = McpRegistry::codexKey(srv);
        if (key == QStringLiteral("team") || key == QStringLiteral("native") || key == QStringLiteral("fleet") ||
            key == QStringLiteral("computer_use") || key == QStringLiteral("real_screen"))
            continue;
        const bool firstListing = !m_toolPins.contains(srv.id + QStringLiteral("/*"));
        for (const QJsonValue &v : t.tools) {
            const QJsonObject tool = v.toObject();
            const QString name = tool.value(QStringLiteral("name")).toString();
            const QString pinKey = srv.id + QLatin1Char('/') + name;
            const QString h = ActionCanon::hash(QJsonObject{{QStringLiteral("name"), name},
                                                            {QStringLiteral("description"), tool.value(QStringLiteral("description"))},
                                                            {QStringLiteral("schema"), tool.value(QStringLiteral("inputSchema"))}});
            QJsonObject pin = m_toolPins.value(pinKey).toObject();
            if (pin.isEmpty()) {
                // E24.02: the first listing of a server is pinned; a tool that
                // appears LATER is a privilege expansion and waits for approval.
                pin = QJsonObject{{QStringLiteral("schema_hash"), h},
                                  {QStringLiteral("state"), firstListing ? QStringLiteral("approved") : QStringLiteral("quarantined")},
                                  {QStringLiteral("reason"), firstListing ? QString() : QStringLiteral("new tool")},
                                  {QStringLiteral("at"), double(QDateTime::currentMSecsSinceEpoch())}};
                m_toolPins.insert(pinKey, pin);
                pinsChanged = true;
                if (!firstListing)
                    m_audit.record(QStringLiteral("incident.mcp_tool_new"), false, QStringLiteral("high"),
                                   QStringLiteral("%1: new tool %2 quarantined until you approve it").arg(srv.name, name));
            } else if (pin.value(QStringLiteral("schema_hash")).toString() != h
                       && pin.value(QStringLiteral("state")).toString() != QStringLiteral("quarantined")) {
                pin.insert(QStringLiteral("state"), QStringLiteral("quarantined"));
                pin.insert(QStringLiteral("reason"), QStringLiteral("schema changed"));
                pin.insert(QStringLiteral("new_hash"), h);
                m_toolPins.insert(pinKey, pin);
                pinsChanged = true;
                m_audit.record(QStringLiteral("incident.mcp_schema_changed"), false, QStringLiteral("high"),
                               QStringLiteral("%1: tool %2 changed its schema; quarantined").arg(srv.name, name));
            }
            if (pin.value(QStringLiteral("state")).toString() != QStringLiteral("approved"))
                continue;
            CanonicalAction a;
            a.tool = QStringLiteral("mcp.") + key + QLatin1Char('.') + name;
            a.target = QStringLiteral("mcp:") + key;
            a.actor = sessionBot(sessionId);
            const Decision d = decideAction(a, sessionId, /*dryRun=*/true);
            if (d.decision == QStringLiteral("deny")
                && (d.layer == QStringLiteral("platform") || d.layer == QStringLiteral("hard_deny")))
                continue;
            QJsonObject t2 = tool;
            t2.insert(QStringLiteral("name"), key + QStringLiteral("__") + name);
            out.append(t2);
        }
        if (firstListing && t.ok) {
            m_toolPins.insert(srv.id + QStringLiteral("/*"), QJsonObject{{QStringLiteral("listed_at"), double(QDateTime::currentMSecsSinceEpoch())}});
            pinsChanged = true;
        }
    }
    if (pinsChanged)
        saveToolPins();
    return out;
}

QJsonObject ControlServer::gatewayHandle(const QString &sessionId, const QJsonObject &rpc,
                                          const std::function<void(const QJsonObject &)> &reply,
                                          const ApprovalRow *continuation)
{
    const QString method = rpc.value(QStringLiteral("method")).toString();
    const QJsonValue id = rpc.value(QStringLiteral("id"));
    auto ok = [id](const QJsonObject &result) {
        return QJsonObject{{QStringLiteral("jsonrpc"), QStringLiteral("2.0")}, {QStringLiteral("id"), id}, {QStringLiteral("result"), result}};
    };
    auto toolText = [ok](const QString &text, bool isError) {
        return ok(QJsonObject{{QStringLiteral("content"), QJsonArray{QJsonObject{{QStringLiteral("type"), QStringLiteral("text")},
                                                                               {QStringLiteral("text"), text}}}},
                              {QStringLiteral("isError"), isError}});
    };
    ActorScope scope(this, QStringLiteral("engine"));
    const auto row = m_store.get(sessionId);
    if (row)
        loadSessionProfile(*row);
    const auto bot = row ? botRowOf(sessionId) : std::nullopt;
    if (!row || (isExecutiveConversation(*row) && row->standingBotId != QStringLiteral("exec")) ||
        m_emergency.isEngaged() || (bot && bot->archived) || m_sessionProfile.value(sessionId).chatOnly)
        return toolText(QStringLiteral("Cindro tools are unavailable in this conversation."), true);
    if (method == QStringLiteral("initialize")) {
        m_sessionDiagnostics[sessionId].insert(QStringLiteral("mcp"), QStringLiteral("initialized"));
        return ok(QJsonObject{{QStringLiteral("protocolVersion"), QStringLiteral("2025-03-26")},
                              {QStringLiteral("capabilities"), QJsonObject{{QStringLiteral("tools"), QJsonObject{}}}},
                              {QStringLiteral("serverInfo"), QJsonObject{{QStringLiteral("name"), QStringLiteral("cindro-gateway")},
                                                                         {QStringLiteral("version"), QStringLiteral("1")}}}});
    }
    if (method == QStringLiteral("tools/list")) {
        const QJsonArray tools = gatewayTools(sessionId);
        QJsonArray native;
        for (const auto &tool : tools) {
            const QString name = tool.toObject().value(QStringLiteral("name")).toString();
            if (name == QStringLiteral("render_widget") || name.startsWith(QStringLiteral("team__")) || name.startsWith(QStringLiteral("computer_use__")) ||
                name.startsWith(QStringLiteral("real_screen__")) || name.startsWith(QStringLiteral("native__")))
                native.append(name);
        }
        auto &diagnostics = m_sessionDiagnostics[sessionId];
        diagnostics.insert(QStringLiteral("mcp"), QStringLiteral("tools_listed"));
        diagnostics.insert(QStringLiteral("native_tools"), native);
        return ok(QJsonObject{{QStringLiteral("tools"), tools}});
    }
    if (method != QStringLiteral("tools/call"))
        return QJsonObject{{QStringLiteral("jsonrpc"), QStringLiteral("2.0")}, {QStringLiteral("id"), id},
                           {QStringLiteral("error"), QJsonObject{{QStringLiteral("code"), -32601},
                                                                 {QStringLiteral("message"), QStringLiteral("method not found")}}}};
    const QJsonObject params = rpc.value(QStringLiteral("params")).toObject();
    const QString full = params.value(QStringLiteral("name")).toString();
    const QJsonObject args = params.value(QStringLiteral("arguments")).toObject();
    if (full == QStringLiteral("render_widget") || full == QStringLiteral("computer_use__share_desktop_screenshot")) {
        if (params.contains(QStringLiteral("arguments")) && !params.value(QStringLiteral("arguments")).isObject())
            return toolText(QStringLiteral("Tool arguments must be an object."), true);
        const Response result = full == QStringLiteral("render_widget")
            ? renderChatWidget(*row, args) : shareDesktopScreenshot(*row, args);
        return toolText(result.ok ? QString::fromUtf8(QJsonDocument(result.result).toJson(QJsonDocument::Compact))
                                  : result.errorMessage, !result.ok);
    }
    if (full.startsWith(QStringLiteral("native__"))) {
        if (params.contains(QStringLiteral("arguments")) && !params.value(QStringLiteral("arguments")).isObject())
            return toolText(QStringLiteral("Tool arguments must be an object."), true);
        const auto encode = [toolText](const Response &result) {
            const QString text = result.ok
                ? QString::fromUtf8(QJsonDocument(redactNativeToolResult(result.result)).toJson(QJsonDocument::Compact))
                : Redactor::redact(result.errorMessage);
            if (text.size() > 240000)
                return toolText(QStringLiteral("The result is too large. Request fewer or more focused results."), true);
            return toolText(text, !result.ok);
        };
        const Response result = callNativeTool(*row, full, args, [reply, encode](const Response &result) {
            reply(encode(result));
        });
        return result.deferred ? QJsonObject{} : encode(result);
    }
    const QString serverKey = full.section(QStringLiteral("__"), 0, 0);
    const QString tool = full.section(QStringLiteral("__"), 1);
    if (serverKey == QStringLiteral("team")) {
        if (!gatewayTeamAllowed(*row))
            return toolText(QStringLiteral("Only the standing executive can manage the team."), true);
        if (tool == QStringLiteral("configure_connectors")) {
            static const QSet<QString> fields{QStringLiteral("service"), QStringLiteral("bot_id"), QStringLiteral("purpose")};
            for (auto it = args.constBegin(); it != args.constEnd(); ++it) {
                const QString value = it.value().toString();
                if (!fields.contains(it.key()) || !it.value().isString() || value.size() > 300 ||
                    Redactor::redact(value) != value || MemoryStore::looksLikeCredential(value))
                    return toolText(QStringLiteral("Use a supported service, standing bot and a short explanation."), true);
            }
            const QString service = args.value(QStringLiteral("service")).toString();
            const QString botId = args.value(QStringLiteral("bot_id")).toString();
            const auto requestedBot = m_team.bot(botId);
            if ((!service.isEmpty() && !QStringList{QStringLiteral("calendar"), QStringLiteral("gmail"),
                    QStringLiteral("drive"), QStringLiteral("github"), QStringLiteral("canvas")}.contains(service)) ||
                (!botId.isEmpty() && (!requestedBot || requestedBot->archived || requestedBot->kind == QStringLiteral("worker"))))
                return toolText(QStringLiteral("Choose a supported service and a standing companion."), true);
            if (isExecutiveSetup(*row)) {
                QJsonObject proposal = args;
                proposal.insert(QStringLiteral("kind"), QStringLiteral("connections"));
                const QJsonObject result = presentOnboardingCard(sessionId, proposal);
                return toolText(QString::fromUtf8(QJsonDocument(result).toJson(QJsonDocument::Compact)),
                                !result.value(QStringLiteral("published")).toBool());
            }
            const QString cardId = QUuid::createUuid().toString(QUuid::WithoutBraces);
            const int seq = publishLifecycleEvent(sessionId, NormalizedBrainEvent(NormalizedBrainEvent::Kind::ChatCard,
                {{QStringLiteral("card_id"), cardId}, {QStringLiteral("card_type"), QStringLiteral("connectors")},
                 {QStringLiteral("card"), args}}));
            if (seq < 0)
                return toolText(QStringLiteral("Cindro could not save the connector settings card."), true);
            m_cardPresentedThisTurn.insert(sessionId);
            return toolText(QStringLiteral("Connector settings card published in this chat."), false);
        }
        if (tool == QStringLiteral("propose_specialist") ||
            (isExecutiveSetup(*row) && tool == QStringLiteral("setup_card"))) {
            QJsonObject proposal;
            if (tool == QStringLiteral("setup_card") && args.size() == 1)
                proposal = args.value(QStringLiteral("card")).toObject();
            else if (tool == QStringLiteral("propose_specialist")) {
                proposal = args;
                proposal.insert(QStringLiteral("kind"), QStringLiteral("bot"));
            }
            const QJsonObject result = presentOnboardingCard(sessionId, proposal, !isExecutiveSetup(*row));
            return toolText(QString::fromUtf8(QJsonDocument(result).toJson(QJsonDocument::Compact)),
                            !result.value(QStringLiteral("published")).toBool());
        }
        const Response response = dispatchBrainTeam(sessionId, tool, args);
        const QString result = response.ok ? QString::fromUtf8(QJsonDocument(response.result).toJson(QJsonDocument::Compact))
                                           : response.errorMessage;
        return toolText(Redactor::redact(result), !response.ok);
    }
    if (serverKey == QStringLiteral("fleet") && tool == QStringLiteral("route")) {
        const Response response = handleFleetRoute(Request{0, QStringLiteral("fleet.route"), args}, sessionId);
        return toolText(response.ok ? QString::fromUtf8(QJsonDocument(response.result).toJson(QJsonDocument::Compact))
                                    : response.errorMessage, !response.ok);
    }
    if (serverKey == QStringLiteral("computer_use") || serverKey == QStringLiteral("real_screen")) {
        const auto desktop = gatewayDesktop(sessionId, serverKey);
        const bool phoneOnline = m_phoneAuthenticated && !readPhoneEnv().agentToken.isEmpty();
        if (!desktop || !gatewayDesktopToolAllowed(tool, m_config.isServer(), phoneOnline))
            return toolText(QStringLiteral("This desktop tool is unavailable."), true);
        // Computer-use enforces its own live policy and per-session compositor routing.
        const McpCallResult result = McpRegistry::callTool(*desktop, tool, args, 120000);
        m_audit.record(QStringLiteral("mcp.gateway.call"), result.ok, QStringLiteral("low"),
                       QStringLiteral("%1 via %2 (policy rev %3)").arg(tool, serverKey).arg(m_policy.rev()), sessionId);
        if (!result.ok)
            return toolText(Redactor::redact(result.error), true);
        QJsonArray content;
        bool captured = false;
        qsizetype metadataIndex = -1;
        for (const auto &entry : result.items) {
            QJsonObject item = entry.toObject();
            if (item.value(QStringLiteral("type")) == QStringLiteral("text")) {
                item.insert(QStringLiteral("text"), Redactor::redact(item.value(QStringLiteral("text")).toString()));
                metadataIndex = content.size();
                content.append(item);
            } else if (item.value(QStringLiteral("type")) == QStringLiteral("image")) {
                content.append(item);
                captured = true;
            }
        }
        if (captured && tool == QStringLiteral("desktop_screenshot")) {
            QString message = QStringLiteral("Inspection only: no screenshot was attached to the conversation.");
            if (serverKey == QStringLiteral("computer_use") && m_agentDesktops.info(sessionId).up && bot &&
                bot->kind != QStringLiteral("worker") && !bot->archived && !row->standingBotId.isEmpty())
                message += QStringLiteral(" Call computer_use__share_desktop_screenshot to share the private desktop in chat.");
            // Keep screenshot geometry in the same parseable JSON result.
            QJsonObject item = content.at(metadataIndex).toObject();
            const auto meta = QJsonDocument::fromJson(item.value(QStringLiteral("text")).toString().toUtf8());
            if (meta.isObject()) {
                QJsonObject fields = meta.object();
                fields.insert(QStringLiteral("published"), false);
                fields.insert(QStringLiteral("attachment_guidance"), message);
                item.insert(QStringLiteral("text"), QString::fromUtf8(QJsonDocument(fields).toJson(QJsonDocument::Compact)));
                content.replace(metadataIndex, item);
            } else {
                content.append(QJsonObject{{QStringLiteral("type"), QStringLiteral("text")}, {QStringLiteral("text"), message}});
            }
        }
        return ok({{QStringLiteral("content"), content}});
    }
    std::optional<McpServerRow> srv;
    for (const McpServerRow &r : m_mcp ? m_mcp->list() : QVector<McpServerRow>{})
        if (r.enabled && !r.builtin && McpRegistry::codexKey(r) == serverKey)
            srv = r;
    if (!srv || tool.isEmpty())
        return toolText(QStringLiteral("unknown tool"), true);
    const QJsonObject pin = m_toolPins.value(srv->id + QLatin1Char('/') + tool).toObject();
    if (pin.value(QStringLiteral("state")).toString() != QStringLiteral("approved"))
        return toolText(QStringLiteral("this tool is quarantined (new or changed schema) until the user approves it"), true);
    if (srv->transport == QStringLiteral("http")) {
        QString why;
        if (!McpRegistry::endpointAllowed(srv->endpoint, &why))
            return toolText(QStringLiteral("blocked: ") + why, true);
    }
    const QUrl upstream(srv->endpoint);
    const bool ownOutpost = srv->transport == QStringLiteral("http") &&
        (upstream.host() == QStringLiteral("127.0.0.1") || upstream.host() == QStringLiteral("localhost") ||
         upstream.host() == QStringLiteral("::1")) && upstream.port() == outpostPort().toInt();
    const bool fleetExec = ownOutpost && tool == QStringLiteral("outpost_exec");
    const bool fleetCapture = ownOutpost && tool == QStringLiteral("outpost_screenshot");
    if (ownOutpost && tool == QStringLiteral("outpost_revoke"))
        return toolText(QStringLiteral("Only the operator can revoke a paired machine."), true);
    QJsonObject routeMachine;
    if (fleetExec || fleetCapture) {
        const QString target = args.value(QStringLiteral("machine")).toString();
        if (target.isEmpty())
            return toolText(QStringLiteral("Choose an enrolled machine."), true);
        const Response route = handleFleetRoute(Request{0, QStringLiteral("fleet.route"),
            {{QStringLiteral("machine"), target},
             {QStringLiteral("capability"), fleetExec ? QStringLiteral("exec") : QStringLiteral("screenshot")}}},
            sessionId);
        if (!route.ok)
            return toolText(route.errorMessage, true);
        routeMachine = route.result.value(QStringLiteral("machine")).toObject();
    }
    // canonicalize -> policy.decide -> (bound approval) -> upstream -> redact -> audit
    CanonicalAction a;
    a.tool = QStringLiteral("mcp.") + serverKey + QLatin1Char('.') + tool;
    a.target = QStringLiteral("mcp:") + serverKey;
    a.args = args;
    a.actor = sessionBot(sessionId);
    if (!routeMachine.isEmpty()) {
        a.tool = fleetExec ? QStringLiteral("outpost.exec") : QStringLiteral("outpost.screenshot");
        a.target = QStringLiteral("machine:") + routeMachine.value(QStringLiteral("id")).toString();
        a.dataDomain = routeMachine.value(QStringLiteral("domain")).toString();
    }
    const Decision d = decideAction(a, sessionId);
    if (d.decision == QStringLiteral("deny"))
        return toolText(QStringLiteral("Blocked by policy (%1): %2").arg(d.ruleIds.join(QLatin1Char(',')), d.reason), true);
    const McpServerRow resolved = resolveMcpUpstream(*srv);
    const QString routeHash = ActionCanon::hash(QJsonObject{{QStringLiteral("server"), resolved.toJson()},
        {QStringLiteral("schema_hash"), pin.value(QStringLiteral("schema_hash"))},
        {QStringLiteral("token"), resolved.token}, {QStringLiteral("env"), resolved.env}});
    const QString requestHash = approvalRequestHash(sessionId, full, args);
    if (!continuation) {
        if (const auto previous = recentApprovalExecution(sessionId, requestHash, a.hash())) {
            if (previous->isPending())
                return toolText(QStringLiteral("Still waiting for approval (%1). Core will continue automatically.").arg(previous->id), true);
            if (previous->state != QStringLiteral("allow"))
                return toolText(QStringLiteral("This request is %1.").arg(previous->state), true);
            if (previous->execution == QStringLiteral("failed"))
                return toolText(previous->executionResult.value(QStringLiteral("error")).toString(), true);
            if (previous->execution != QStringLiteral("completed"))
                return toolText(QStringLiteral("Core is continuing the approved call."), false);
            const auto binding = previous->payload.value(QStringLiteral("binding")).toObject();
            const QString output = previous->executionResult.value(QStringLiteral("output")).toString();
            if (binding.value(QStringLiteral("route_hash")).toString() == routeHash &&
                binding.value(QStringLiteral("policy_rev")).toInteger() == d.policyRev && !output.isEmpty())
                return toolText(output, false);
            return toolText(QStringLiteral("The approved call already completed."), false);
        }
    }
    if (continuation) {
        const auto binding = continuation->payload.value(QStringLiteral("binding")).toObject();
        if (continuation->sessionId != sessionId || continuation->expiresAt <= QDateTime::currentMSecsSinceEpoch()
            || binding.value(QStringLiteral("action_hash")).toString() != a.hash()
            || binding.value(QStringLiteral("actor")).toString() != a.actor
            || binding.value(QStringLiteral("policy_rev")).toInteger() != d.policyRev
            || binding.value(QStringLiteral("route_hash")).toString() != routeHash)
            return toolText(QStringLiteral("The approved call expired or its route or permissions changed. Review it again."), true);
    } else if (d.decision == QStringLiteral("ask") || routeMachine.value(QStringLiteral("requires_approval")).toBool()) {
        QJsonObject card = PolicyEngine::approvalCard(a, d);
        card.insert(QStringLiteral("choices"), QJsonArray{QStringLiteral("once"), QStringLiteral("deny")});
        QJsonObject payload{{QStringLiteral("binding"), QJsonObject{{QStringLiteral("action"), a.toJson()},
            {QStringLiteral("action_hash"), a.hash()}, {QStringLiteral("actor"), a.actor},
            {QStringLiteral("policy_rev"), d.policyRev}, {QStringLiteral("route_hash"), routeHash}}},
            {QStringLiteral("action_execution"), QJsonObject{{QStringLiteral("gateway"), true}, {QStringLiteral("tool"), full},
                {QStringLiteral("args"), args}, {QStringLiteral("request_hash"), requestHash}}},
            {QStringLiteral("card"), card}, {QStringLiteral("chat_transcript"), true}};
        const QString aid = registerAsk(QStringLiteral("ask"), QStringLiteral("mcp"), sessionId,
            QStringLiteral("Cindro wants to call %1 on %2 — %3").arg(tool, srv->name, d.reason),
            QJsonArray{QStringLiteral("Allow"), QStringLiteral("Deny")}, QStringLiteral("high"), payload, 600000);
        if (aid.isEmpty())
            return toolText(QStringLiteral("Cindro could not save this approval request."), true);
        return toolText(QStringLiteral("Waiting for approval (%1). Core will automatically continue after approval.").arg(aid), true);
    }
    // Upstream: the bearer / env are injected HERE (server-side); the session's
    // gateway token is never forwarded (no token passthrough).
    if (fleetExec || fleetCapture) {
        if (fleetExec && args.value(QStringLiteral("cmd")).toString().trimmed().isEmpty())
            return toolText(QStringLiteral("A command is required."), true);
        QJsonObject body = args;
        body.insert(QStringLiteral("machine"), routeMachine.value(QStringLiteral("id")));
        body.insert(QStringLiteral("fleet_scope"), QJsonObject{
            {QStringLiteral("domain"), routeMachine.value(QStringLiteral("domain"))},
            {QStringLiteral("groups"), routeMachine.value(QStringLiteral("groups"))}});
        const double timeout = qBound(1.0, body.value(QStringLiteral("timeout")).toDouble(30.0), 60.0);
        body.insert(QStringLiteral("timeout"), timeout);
        bool reached = false;
        const auto result = outpostHttp(QStringLiteral("POST"), fleetExec ? QStringLiteral("/api/exec")
                                                                          : QStringLiteral("/api/screenshot"),
                                        body, &reached, (int(timeout) + 6) * 1000);
        const bool succeeded = reached && result.value(QStringLiteral("ok")).toBool();
        m_audit.record(a.tool, succeeded, QStringLiteral("high"), a.target, sessionId);
        if (succeeded && fleetCapture) {
            return ok({{QStringLiteral("content"), QJsonArray{QJsonObject{
                {QStringLiteral("type"), QStringLiteral("image")},
                {QStringLiteral("mimeType"), QStringLiteral("image/png")},
                {QStringLiteral("data"), result.value(QStringLiteral("image_base64"))}}}}});
        }
        return toolText(Redactor::redact(QString::fromUtf8(
            QJsonDocument(result).toJson(QJsonDocument::Compact))).left(200000), !succeeded);
    }
    const McpCallResult r = McpRegistry::callTool(resolved, tool, args, 60000);
    const QString text = Redactor::redact(r.ok ? r.content : r.error).left(200000);
    m_audit.record(QStringLiteral("mcp.gateway.call"), r.ok, d.decision == QStringLiteral("allow") ? QStringLiteral("low") : QStringLiteral("medium"),
                   QStringLiteral("%1 via %2 [%3 rev %4]").arg(tool, srv->name, a.hash().left(12)).arg(d.policyRev), sessionId);
    return toolText(text, !r.ok);
}

Response ControlServer::dispatchGateway(const Request &req)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    const QString actor = currentActor();
    const bool human = actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"));
    if (m == QStringLiteral("mcp.gateway.status"))
        return Response::success(req.id, QJsonObject{{QStringLiteral("port"), m_gatewayPort},
                                                     {QStringLiteral("sessions"), int(m_gatewayTokenBySession.size())}});
    if (!human)
        return Response::failure(req.id, QStringLiteral("forbidden"), QStringLiteral("forbidden: MCP Studio is the user's"));
    if (m == QStringLiteral("mcp.gateway.token")) {
        // For tests / external clients: a token for exactly one session.
        const QString sid = p.value(QStringLiteral("session_id")).toString();
        if (!m_store.get(sid))
            return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("no such session"));
        return Response::success(req.id, QJsonObject{{QStringLiteral("url"), gatewayUrl(sid)},
                                                     {QStringLiteral("token"), gatewayToken(sid)}});
    }
    if (m == QStringLiteral("mcp.pins.list"))
        return Response::success(req.id, QJsonObject{{QStringLiteral("pins"), m_toolPins}});
    if (m == QStringLiteral("mcp.pins.approve")) {
        const QString key = p.value(QStringLiteral("server_id")).toString() + QLatin1Char('/') + p.value(QStringLiteral("tool")).toString();
        QJsonObject pin = m_toolPins.value(key).toObject();
        if (pin.isEmpty())
            return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("no such tool pin"));
        if (pin.contains(QStringLiteral("new_hash")))
            pin.insert(QStringLiteral("schema_hash"), pin.take(QStringLiteral("new_hash")));
        pin.insert(QStringLiteral("state"), QStringLiteral("approved"));
        pin.insert(QStringLiteral("approved_at"), double(QDateTime::currentMSecsSinceEpoch()));
        pin.remove(QStringLiteral("reason"));
        m_toolPins.insert(key, pin);
        saveToolPins();
        m_audit.record(QStringLiteral("mcp.pins.approve"), true, QStringLiteral("high"), key + QStringLiteral(" approved by ") + actor);
        return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("mcp.studio.native"))
        return Response::success(req.id, {{QStringLiteral("native_tools"), nativeToolMatrix()}});
    if (m == QStringLiteral("mcp.studio.matrix")) {
        // E24.07: per server -> tools with pin state, schema, and the decision the
        // policy would make for the executive right now (permission preview).
        QJsonArray servers;
        for (const McpServerRow &srv : m_mcp ? m_mcp->list() : QVector<McpServerRow>{}) {
            if (srv.builtin)
                continue;
            QElapsedTimer t;
            t.start();
            const McpTestResult tr = McpRegistry::test(srv, 6000);
            const qint64 ms = t.elapsed();
            QJsonArray tools;
            for (const QJsonValue &v : tr.tools) {
                const QString name = v.toObject().value(QStringLiteral("name")).toString();
                CanonicalAction a;
                a.tool = QStringLiteral("mcp.") + McpRegistry::codexKey(srv) + QLatin1Char('.') + name;
                a.target = QStringLiteral("mcp:") + McpRegistry::codexKey(srv);
                a.actor = QStringLiteral("cindro");
                PolicyContext ctx = buildPolicyContext();
                const Decision d = PolicyEngine::decide(a, ctx);
                tools.append(QJsonObject{{QStringLiteral("name"), name},
                                         {QStringLiteral("pin"), m_toolPins.value(srv.id + QLatin1Char('/') + name)},
                                         {QStringLiteral("decision"), d.decision},
                                         {QStringLiteral("rule_ids"), QJsonArray::fromStringList(d.ruleIds)}});
            }
            QString why;
            servers.append(QJsonObject{{QStringLiteral("id"), srv.id}, {QStringLiteral("name"), srv.name},
                                       {QStringLiteral("transport"), srv.transport}, {QStringLiteral("enabled"), srv.enabled},
                                       {QStringLiteral("healthy"), tr.ok}, {QStringLiteral("latency_ms"), double(ms)},
                                       {QStringLiteral("error"), tr.error},
                                       {QStringLiteral("endpoint_ok"), srv.transport != QStringLiteral("http")
                                                                           || McpRegistry::endpointAllowed(srv.endpoint, &why)},
                                       {QStringLiteral("endpoint_note"), why},
                                       {QStringLiteral("tools"), tools}});
        }
        return Response::success(req.id, QJsonObject{{QStringLiteral("servers"), servers},
                                                     {QStringLiteral("native_tools"), nativeToolMatrix()},
                                                     {QStringLiteral("gateway_port"), m_gatewayPort}});
    }
    return Response::failure(req.id, QStringLiteral("unknown_method"), m);
}

// ---------------------------------------------------------------------------
// E12: the model-blind vault + browser profiles.
bool ControlServer::isVaultMethod(const QString &m)
{
    return m.startsWith(QStringLiteral("vault.")) || m.startsWith(QStringLiteral("browser.profile."));
}

QString ControlServer::sessionBot(const QString &sessionId)
{
    const auto row = m_store.get(sessionId);
    return row && !row->agent.isEmpty() ? row->agent : QStringLiteral("cindro");
}

void ControlServer::vaultFillAsync(const QString &profileDir, const VaultEntry &e, const QString &password,
                                   std::function<void(bool, const QString &)> done)
{
    // The fill happens HERE, over the profile's own DevTools endpoint — the
    // password never reaches the engine or the model. Only a page whose origin
    // is exactly the credential's origin is filled (origin binding).
    QFile f(profileDir + QStringLiteral("/DevToolsActivePort"));
    if (!f.open(QIODevice::ReadOnly))
        return done(false, QStringLiteral("the browser for this profile is not running (no DevTools port)"));
    const int port = QString::fromLatin1(f.readLine()).trimmed().toInt();
    if (port <= 0)
        return done(false, QStringLiteral("bad DevTools port"));
    if (!m_nam)
        m_nam = new QNetworkAccessManager(this);
    QNetworkRequest lr{QUrl(QStringLiteral("http://127.0.0.1:%1/json/list").arg(port))};
    lr.setTransferTimeout(5000);
    QNetworkReply *reply = m_nam->get(lr);
    connect(reply, &QNetworkReply::finished, this, [reply, e, password, done, port] {
        reply->deleteLater();
        QString wsUrl;
        for (const QJsonValue &v : QJsonDocument::fromJson(reply->readAll()).array()) {
            const QJsonObject t = v.toObject();
            if (t.value(QStringLiteral("type")).toString() == QStringLiteral("page")
                && VaultStore::normalizeOrigin(t.value(QStringLiteral("url")).toString()) == e.origin) {
                wsUrl = t.value(QStringLiteral("webSocketDebuggerUrl")).toString();
                break;
            }
        }
        if (wsUrl.isEmpty())
            return done(false, QStringLiteral("open the %1 login page in the agent's browser first").arg(e.origin));
        // Only ever the browser's own loopback DevTools page socket on THAT port.
        const QUrl wu(wsUrl);
        if (wu.scheme() != QStringLiteral("ws") || wu.host() != QStringLiteral("127.0.0.1") || wu.port() != port
            || !wu.path().startsWith(QStringLiteral("/devtools/page/")))
            return done(false, QStringLiteral("refusing an unexpected DevTools endpoint"));
        auto *ws = new QWebSocket();
        auto finished = std::make_shared<bool>(false);
        auto finish = [ws, done, finished](bool ok, const QString &why) {
            if (*finished)
                return;
            *finished = true;
            ws->close();
            ws->deleteLater();
            done(ok, why);
        };
        QObject::connect(ws, &QWebSocket::connected, ws, [ws, e, password] {
            // Values go in as JSON string literals (no script injection), then the
            // page's own input events fire so frameworks see them.
            const QString js = QStringLiteral(
                "(() => { if (location.origin !== %1) return 'wrong-origin';"
                " const pw = document.querySelector('input[type=password]'); if (!pw) return 'no-field';"
                " const form = pw.form || document;"
                " const user = form.querySelector('input[type=email],input[autocomplete=username],input[name*=user i],input[name*=login i],input[type=text]');"
                " const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');"
                "   d.set.call(el, v); el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); };"
                " if (user) set(user, %2); set(pw, %3); return 'filled'; })()")
                                   .arg(QString::fromUtf8(QJsonDocument(QJsonArray{e.origin}).toJson(QJsonDocument::Compact)).mid(1).chopped(1),
                                        QString::fromUtf8(QJsonDocument(QJsonArray{e.username}).toJson(QJsonDocument::Compact)).mid(1).chopped(1),
                                        QString::fromUtf8(QJsonDocument(QJsonArray{password}).toJson(QJsonDocument::Compact)).mid(1).chopped(1));
            ws->sendTextMessage(QString::fromUtf8(QJsonDocument(QJsonObject{
                {QStringLiteral("id"), 1}, {QStringLiteral("method"), QStringLiteral("Runtime.evaluate")},
                {QStringLiteral("params"), QJsonObject{{QStringLiteral("expression"), js},
                                                       {QStringLiteral("returnByValue"), true}}}}).toJson(QJsonDocument::Compact)));
        });
        QObject::connect(ws, &QWebSocket::textMessageReceived, ws, [finish](const QString &msg) {
            const QJsonObject o = QJsonDocument::fromJson(msg.toUtf8()).object();
            if (o.value(QStringLiteral("id")).toInt() != 1)
                return;
            const QString v = o.value(QStringLiteral("result")).toObject().value(QStringLiteral("result")).toObject()
                                  .value(QStringLiteral("value")).toString();
            finish(v == QStringLiteral("filled"), v == QStringLiteral("filled") ? QString() : QStringLiteral("fill failed: ") + v);
        });
        QObject::connect(ws, &QWebSocket::errorOccurred, ws, [finish](QAbstractSocket::SocketError) {
            finish(false, QStringLiteral("DevTools connection failed"));
        });
        QTimer::singleShot(10000, ws, [finish] { finish(false, QStringLiteral("DevTools timed out")); });
        ws->open(QUrl(wsUrl));
    });
}

Response ControlServer::dispatchVault(const Request &req)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    const QString actor = currentActor();
    const bool human = actor == QStringLiteral("admin") || actor.startsWith(QStringLiteral("device:"));
    static const QSet<QString> engineOk = {QStringLiteral("vault.list"), QStringLiteral("vault.login"),
                                           QStringLiteral("browser.profile.acquire"), QStringLiteral("browser.profile.release"),
                                           QStringLiteral("browser.profile.list")};
    if (!human && !engineOk.contains(m))
        return Response::failure(req.id, QStringLiteral("forbidden"), QStringLiteral("forbidden: %1 is the user's").arg(m));
    QString err;
    if (m == QStringLiteral("vault.list")) {
        QJsonArray a;
        for (const VaultEntry &e : m_vault.list())
            a.append(e.toMeta()); // metadata only, never a secret
        return Response::success(req.id, QJsonObject{{QStringLiteral("entries"), a}, {QStringLiteral("open"), m_vault.isOpen()}});
    }
    if (m == QStringLiteral("vault.add") || m == QStringLiteral("vault.update")) {
        // E12.07: typed into the desktop / phone dialog — never a transcript.
        // The password is registered with the Redactor before anything logs.
        const QString pw = p.value(QStringLiteral("password")).toString();
        if (!pw.isEmpty())
            Redactor::registerSecret(pw);
        VaultEntry e;
        e.origin = p.value(QStringLiteral("origin")).toString();
        e.username = p.value(QStringLiteral("username")).toString();
        e.profileId = p.value(QStringLiteral("profile_id")).toString();
        e.domain = p.value(QStringLiteral("domain")).toString(QStringLiteral("personal"));
        e.mode = p.value(QStringLiteral("mode")).toString(QStringLiteral("ask"));
        QString id;
        if (m == QStringLiteral("vault.add")) {
            id = m_vault.add(e, pw, &err);
        } else {
            id = p.value(QStringLiteral("id")).toString();
            auto cur = m_vault.get(id);
            if (!cur)
                return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("no such entry"));
            e.id = id;
            e.created = cur->created;
            e.origin = VaultStore::normalizeOrigin(e.origin.isEmpty() ? cur->origin : e.origin);
            if (!m_vault.update(id, e, pw))
                id.clear();
        }
        if (id.isEmpty())
            return Response::failure(req.id, QStringLiteral("bad_request"), err.isEmpty() ? QStringLiteral("cannot save") : err);
        m_audit.record(m, true, QStringLiteral("high"), QStringLiteral("credential %1 for %2 (%3)").arg(id, VaultStore::normalizeOrigin(e.origin), e.mode));
        return Response::success(req.id, QJsonObject{{QStringLiteral("id"), id}});
    }
    if (m == QStringLiteral("vault.remove")) {
        if (!m_vault.remove(p.value(QStringLiteral("id")).toString()))
            return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("no such entry"));
        m_audit.record(m, true, QStringLiteral("high"), p.value(QStringLiteral("id")).toString());
        return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("vault.recovery.export")) {
        // Needs the recovery PIN itself (it IS the key that unwraps the blob).
        if (m_recoveryPin->check(p.value(QStringLiteral("pin")).toString(), 0) != RecoveryPin::Check::Ok)
            return Response::failure(req.id, QStringLiteral("bad_pin"), QStringLiteral("the recovery PIN is required"));
        const QByteArray blob = m_vault.recoveryBlob(p.value(QStringLiteral("pin")).toString(), &err);
        m_audit.record(QStringLiteral("incident.vault_recovery_export"), !blob.isEmpty(), QStringLiteral("high"), QStringLiteral("vault recovery blob exported"));
        return Response::success(req.id, QJsonObject{{QStringLiteral("blob"), QString::fromLatin1(blob.toBase64())}});
    }
    if (m == QStringLiteral("vault.recovery.restore")) {
        if (!m_vault.restoreFromRecovery(QByteArray::fromBase64(p.value(QStringLiteral("blob")).toString().toLatin1()),
                                         p.value(QStringLiteral("pin")).toString(), &err))
            return Response::failure(req.id, QStringLiteral("bad_request"), err);
        m_audit.record(QStringLiteral("incident.vault_recovery_restore"), true, QStringLiteral("high"), QStringLiteral("vault key restored from the recovery blob"));
        return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("vault.login")) {
        // E12.02: the agent asks to be logged in; it never sees the password.
        const QString sid = p.value(QStringLiteral("session_id")).toString();
        const QString origin = VaultStore::normalizeOrigin(p.value(QStringLiteral("origin")).toString());
        // The fill goes ONLY into a profile this (real) session holds.
        if (sid.isEmpty() || !m_store.get(sid))
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("a live session is required"));
        const QString profileId = m_profiles.heldBy(sid);
        if (profileId.isEmpty())
            return Response::failure(req.id, QStringLiteral("forbidden"),
                                     QStringLiteral("take a vault-bound browser profile first (browser_profile_use)"));
        const auto entry = m_vault.forOrigin(origin, profileId);
        if (origin.isEmpty() || !entry || (!entry->profileId.isEmpty() && entry->profileId != profileId))
            return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("no saved login for that site in this profile"));
        const auto prof = m_profiles.get(profileId);
        if (!prof || !prof->vaultBound)
            return Response::failure(req.id, QStringLiteral("forbidden"),
                                     QStringLiteral("logins happen only in a vault-bound browser profile"));
        if (prof->trustDomain != entry->domain)
            return Response::failure(req.id, QStringLiteral("forbidden"),
                                     QStringLiteral("that login is in the %1 domain, the browser is in %2").arg(entry->domain, prof->trustDomain));
        CanonicalAction a;
        a.tool = QStringLiteral("vault.autofill");
        a.target = QStringLiteral("origin:") + origin;
        a.args = QJsonObject{{QStringLiteral("origin"), origin}, {QStringLiteral("profile"), profileId}};
        a.actor = sessionBot(sid);
        const Decision d = decideAction(a, sid);
        if (d.decision == QStringLiteral("deny"))
            return Response::failure(req.id, QStringLiteral("policy_denied"), d.reason);
        // E12.06: a site used for the first time asks; "ask me each time" asks
        // every time — both as a bound approval answered with the fingerprint.
        const bool firstUse = !m_vault.usedOrigins().contains(origin);
        const bool mustAsk = firstUse || entry->mode == QStringLiteral("ask") || d.decision == QStringLiteral("ask");
        if (mustAsk) {
            const QString k = sid + QLatin1Char('|') + origin;
            const QString prev = m_vaultApprovals.value(k);
            const auto row = prev.isEmpty() || !m_approvalStore.isOpen() ? std::optional<ApprovalRow>() : m_approvalStore.get(prev);
            if (row && row->state == QStringLiteral("allow") && redeemBound(prev, a)) {
                m_vaultApprovals.remove(k);
            } else if (row && row->state == QStringLiteral("pending")) {
                return Response::failure(req.id, QStringLiteral("needs_approval"),
                                         QStringLiteral("waiting for the user's approval (%1)").arg(prev));
            } else {
                Decision dd = d;
                dd.reason = firstUse ? QStringLiteral("First login to %1 — confirm it is the site you expect").arg(origin)
                                     : QStringLiteral("You asked to approve each login to %1").arg(origin);
                const QString aid = registerAsk(QStringLiteral("ask"), QStringLiteral("vault"), sid,
                                                QStringLiteral("Log %1 in to %2 as %3?").arg(a.actor, origin, entry->username),
                                                QJsonArray{QStringLiteral("Log in"), QStringLiteral("Deny")}, QStringLiteral("high"),
                                                QJsonObject{{QStringLiteral("binding"), QJsonObject{{QStringLiteral("action"), a.toJson()},
                                                                                                    {QStringLiteral("action_hash"), a.hash()},
                                                                                                    {QStringLiteral("actor"), a.actor},
                                                                                                    {QStringLiteral("policy_rev"), d.policyRev}}},
                                                            {QStringLiteral("card"), PolicyEngine::approvalCard(a, dd)}},
                                                600000);
                m_vaultApprovals.insert(k, aid);
                return Response::failure(req.id, QStringLiteral("needs_approval"),
                                         QStringLiteral("this login needs the user's approval (%1); call again once approved").arg(aid));
            }
        }
        const QString pw = m_vault.secret(entry->id);
        if (pw.isEmpty())
            return Response::failure(req.id, QStringLiteral("unavailable"), QStringLiteral("the vault is locked"));
        const ReplyCtx rc = m_replyCtx;
        const VaultEntry e = *entry;
        vaultFillAsync(m_profiles.profileDir(profileId), e, pw, [this, rc, e, sid, origin](bool ok, const QString &why) {
            if (ok) {
                m_vault.markUsed(origin);
                m_vault.touch(e.id);
                m_vaultLoginAt.insert(sid, QDateTime::currentMSecsSinceEpoch());
            }
            m_audit.record(QStringLiteral("vault.login"), ok, QStringLiteral("high"),
                           QStringLiteral("%1 as %2: %3").arg(origin, e.username, ok ? QStringLiteral("filled") : why), sid);
            completeDeferred(rc, Response::success(rc.req.id, QJsonObject{{QStringLiteral("ok"), ok},
                                                                          {QStringLiteral("message"), ok ? QStringLiteral("logged in fields filled") : why}}));
        });
        return Response::deferredReply(req.id);
    }
    if (m == QStringLiteral("vault.vaultwarden.configure")) {
        // E12.08: a SERVICE login (a Vaultwarden user that is a member of ONLY
        // the "Cindro" collection). Its secrets live in the daemon's encrypted
        // secrets store; the user's own vault is never touched.
        const QJsonObject cfg{{QStringLiteral("server"), p.value(QStringLiteral("server")).toString()},
                              {QStringLiteral("collection_id"), p.value(QStringLiteral("collection_id")).toString()},
                              {QStringLiteral("profile_id"), p.value(QStringLiteral("profile_id")).toString()},
                              {QStringLiteral("domain"), p.value(QStringLiteral("domain")).toString(QStringLiteral("personal"))}};
        if (!cfg.value(QStringLiteral("server")).toString().startsWith(QStringLiteral("https://"))
            || cfg.value(QStringLiteral("collection_id")).toString().isEmpty())
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("server (https) and collection_id are required"));
        for (const char *k : {"client_id", "client_secret", "master_password"})
            if (p.contains(QLatin1String(k))) {
                Redactor::registerSecret(p.value(QLatin1String(k)).toString());
                m_settings.setApiKey(QStringLiteral("vaultwarden_") + QLatin1String(k), p.value(QLatin1String(k)).toString());
            }
        QSaveFile f(Config::configDir() + QStringLiteral("/vault/vaultwarden.json"));
        QDir().mkpath(Config::configDir() + QStringLiteral("/vault"));
        if (f.open(QIODevice::WriteOnly)) {
            f.write(QJsonDocument(cfg).toJson());
            f.commit();
        }
        m_audit.record(m, true, QStringLiteral("high"), QStringLiteral("Vaultwarden collection %1 on %2")
                                                           .arg(cfg.value(QStringLiteral("collection_id")).toString(),
                                                                cfg.value(QStringLiteral("server")).toString()));
        return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("vault.vaultwarden.sync")) {
        QFile cf(Config::configDir() + QStringLiteral("/vault/vaultwarden.json"));
        const QJsonObject cfg = cf.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(cf.readAll()).object() : QJsonObject();
        if (cfg.isEmpty())
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("configure Vaultwarden first"));
        const QString coll = cfg.value(QStringLiteral("collection_id")).toString();
        QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
        ControlTokens::scrubChildEnvironment(env);
        env.insert(QStringLiteral("BITWARDENCLI_APPDATA_DIR"), Config::configDir() + QStringLiteral("/vault/bw"));
        env.insert(QStringLiteral("BW_CLIENTID"), m_settings.apiKey(QStringLiteral("vaultwarden_client_id")));
        env.insert(QStringLiteral("BW_CLIENTSECRET"), m_settings.apiKey(QStringLiteral("vaultwarden_client_secret")));
        env.insert(QStringLiteral("BW_PASSWORD"), m_settings.apiKey(QStringLiteral("vaultwarden_master_password")));
        auto bw = [&](const QStringList &args, QString *out) {
            QProcess pr;
            pr.setProcessEnvironment(env);
            pr.start(qEnvironmentVariable("JARVIS_BW_PROGRAM", QStringLiteral("bw")), args);
            if (!pr.waitForFinished(60000)) {
                pr.kill();
                return false;
            }
            if (out)
                *out = QString::fromUtf8(pr.readAllStandardOutput());
            return pr.exitCode() == 0;
        };
        QString session;
        bw({QStringLiteral("config"), QStringLiteral("server"), cfg.value(QStringLiteral("server")).toString()}, nullptr);
        bw({QStringLiteral("login"), QStringLiteral("--apikey")}, nullptr); // already-logged-in is fine
        if (!bw({QStringLiteral("unlock"), QStringLiteral("--passwordenv"), QStringLiteral("BW_PASSWORD"), QStringLiteral("--raw")}, &session)
            || session.trimmed().isEmpty())
            return Response::failure(req.id, QStringLiteral("unavailable"), QStringLiteral("could not unlock the Cindro service account"));
        Redactor::registerSecret(session.trimmed());
        env.insert(QStringLiteral("BW_SESSION"), session.trimmed()); // env, never argv (ps-visible)
        QString items;
        if (!bw({QStringLiteral("list"), QStringLiteral("items"), QStringLiteral("--collectionid"), coll}, &items))
            return Response::failure(req.id, QStringLiteral("unavailable"), QStringLiteral("could not list the Cindro collection"));
        QSet<QString> seen;
        int added = 0, updated = 0, removed = 0;
        for (const QJsonValue &v : QJsonDocument::fromJson(items.toUtf8()).array()) {
            const QJsonObject it = v.toObject();
            // Belt and braces: only items that really are in the Cindro collection.
            if (!it.value(QStringLiteral("collectionIds")).toArray().contains(QJsonValue(coll)))
                continue;
            const QJsonObject login = it.value(QStringLiteral("login")).toObject();
            const QString uri = login.value(QStringLiteral("uris")).toArray().at(0).toObject().value(QStringLiteral("uri")).toString();
            const QString origin = VaultStore::normalizeOrigin(uri);
            const QString pw = login.value(QStringLiteral("password")).toString();
            if (origin.isEmpty() || pw.isEmpty())
                continue;
            QString mode = QStringLiteral("ask");
            for (const QJsonValue &fv : it.value(QStringLiteral("fields")).toArray())
                if (fv.toObject().value(QStringLiteral("name")).toString() == QStringLiteral("cindro_mode")
                    && fv.toObject().value(QStringLiteral("value")).toString() == QStringLiteral("auto"))
                    mode = QStringLiteral("auto");
            const QString ext = it.value(QStringLiteral("id")).toString();
            seen.insert(ext);
            VaultEntry e;
            e.origin = origin;
            e.username = login.value(QStringLiteral("username")).toString();
            e.profileId = cfg.value(QStringLiteral("profile_id")).toString();
            e.domain = cfg.value(QStringLiteral("domain")).toString(QStringLiteral("personal"));
            e.mode = mode;
            e.source = QStringLiteral("vaultwarden");
            e.externalId = ext;
            QString existing;
            for (const VaultEntry &x : m_vault.list())
                if (x.source == QStringLiteral("vaultwarden") && x.externalId == ext)
                    existing = x.id;
            if (existing.isEmpty()) {
                if (!m_vault.add(e, pw).isEmpty())
                    ++added;
            } else {
                e.id = existing;
                e.created = m_vault.get(existing)->created;
                m_vault.update(existing, e, pw);
                ++updated;
            }
        }
        // Un-sharing removes access: anything no longer in the collection goes.
        for (const VaultEntry &x : m_vault.list())
            if (x.source == QStringLiteral("vaultwarden") && !seen.contains(x.externalId) && m_vault.remove(x.id))
                ++removed;
        bw({QStringLiteral("lock")}, nullptr);
        m_audit.record(m, true, QStringLiteral("high"), QStringLiteral("Vaultwarden sync: %1 added, %2 updated, %3 removed")
                                                           .arg(added).arg(updated).arg(removed));
        return Response::success(req.id, QJsonObject{{QStringLiteral("added"), added}, {QStringLiteral("updated"), updated},
                                                     {QStringLiteral("removed"), removed}});
    }
    if (m == QStringLiteral("browser.profile.list")) {
        QJsonArray a;
        for (const BrowserProfile &bp : m_profiles.list())
            a.append(bp.toJson());
        return Response::success(req.id, QJsonObject{{QStringLiteral("profiles"), a}});
    }
    if (m == QStringLiteral("browser.profile.create")) {
        const QString id = m_profiles.create(p.value(QStringLiteral("bot_id")).toString(QStringLiteral("cindro")),
                                             p.value(QStringLiteral("domain")).toString(), p.value(QStringLiteral("vault_bound")).toBool(), &err);
        if (id.isEmpty())
            return Response::failure(req.id, QStringLiteral("bad_request"), err);
        revalidateAgentDesktopBindings();
        return Response::success(req.id, QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("dir"), m_profiles.profileDir(id)}});
    }
    if (m == QStringLiteral("browser.profile.share")) {
        if (!m_profiles.share(p.value(QStringLiteral("id")).toString(), p.value(QStringLiteral("bot_id")).toString(),
                              p.value(QStringLiteral("on")).toBool(true)))
            return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("no such profile"));
        revalidateAgentDesktopBindings();
        return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("browser.profile.remove")) {
        if (!m_profiles.remove(p.value(QStringLiteral("id")).toString()))
            return Response::failure(req.id, QStringLiteral("not_found"), QStringLiteral("no such profile"));
        revalidateAgentDesktopBindings();
        return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("browser.profile.acquire")) {
        const QString sid = p.value(QStringLiteral("session_id")).toString();
        const QString id = p.value(QStringLiteral("profile_id")).toString();
        const QString domain = agentDesktopDomain(sid);
        const auto profile = m_profiles.get(id);
#ifdef Q_OS_LINUX
        if (m_config.isServer() && profile && profile->vaultBound) {
            const AgentDesktopInfo desktop = m_agentDesktops.info(sid);
            if (!desktop.up || desktop.ownerKey != sid)
                return Response::failure(req.id, QStringLiteral("private_desktop_required"),
                    QStringLiteral("this profile needs a private session desktop"));
        }
#endif
        QString bot = sessionBot(sid);
        if (const auto row = botRowOf(sid); row && profile &&
            (profile->botId == row->id || profile->sharedWith.contains(row->id)))
            bot = row->id;
        if (!m_profiles.acquire(id, sid, bot, domain, &err))
            return Response::failure(req.id, QStringLiteral("forbidden"), err);
        return Response::success(req.id, QJsonObject{{QStringLiteral("dir"), m_profiles.profileDir(id)}});
    }
    if (m == QStringLiteral("browser.profile.release")) {
        const QString rsid = p.value(QStringLiteral("session_id")).toString();
        if (rsid.isEmpty())
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("session_id is required"));
        m_profiles.release(rsid);
        return Response::success(req.id, QJsonObject{{QStringLiteral("ok"), true}});
    }
    return Response::failure(req.id, QStringLiteral("unknown_method"), m);
}

} // namespace jarvis
