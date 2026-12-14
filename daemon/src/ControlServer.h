#pragma once

// Contract A control server: a loopback-only WebSocket endpoint that the
// desktop sidebar (and later other same-user clients) use to drive sessions.
//
//   ws://127.0.0.1:<port>/control/ws?token=<control_token>
//
// The server owns the SessionStore and the live Brain instances, dispatches
// the v1 request methods, and fans NormalizedBrainEvents out to subscribed
// sockets as session.event frames.

#include "DesktopRelay.h"
#include "jarvis/AgentDesktop.h"
#include "jarvis/DesktopLease.h"
#include "jarvis/AuditLog.h"
#include "jarvis/InternalMarkers.h"
#include "jarvis/AuthChallengeStore.h"
#include "jarvis/Config.h"
#include "jarvis/DeviceRegistry.h"
#include "jarvis/EmergencyStop.h"
#include "jarvis/FcmSender.h"
#include "jarvis/McpRegistry.h"
#include "jarvis/MemoryStore.h"
#include "jarvis/ContextCompiler.h"
#include "jarvis/ApiBrain.h"
#include "jarvis/CodexAppServerBrain.h"
#include "jarvis/NotifyService.h"
#include "jarvis/PairingManager.h"
#include "jarvis/PluginRegistry.h"
#include "jarvis/PluginSandbox.h"
#include "jarvis/AgentStore.h"
#include "jarvis/Protocol.h"
#include "jarvis/KanbanStore.h"
#include "jarvis/JobStore.h"
#include "jarvis/ApprovalStore.h"
#include "jarvis/ActionStore.h"

#include <QLockFile>
#include "jarvis/ApprovalKeyStore.h"
#include "jarvis/ApprovalProof.h"
#include "jarvis/RecoveryPin.h"
#include "jarvis/SecurityStores.h"
#include "jarvis/Judge.h"
#include "jarvis/VaultStore.h"
#include "jarvis/TeamStore.h"
#include "jarvis/WorkspaceRegistry.h"
#include "jarvis/WorkspaceProcess.h"
#include "jarvis/Intelligence.h"
#include "jarvis/Proactive.h"
#include "jarvis/ProactiveLedger.h"
#include "jarvis/ConnectorBroker.h"
#include "jarvis/Modes.h"
#include <optional>
#include <functional>
#include <QPointer>
#include <QWebSocket>
#include <QTcpSocket>
#include <QNetworkAccessManager>
#include "jarvis/EventLog.h"
#include "jarvis/LendPolicyStore.h"
#include "jarvis/TaskRouter.h"
#include "jarvis/WorktreeManager.h"
#include "jarvis/PolicyStore.h"
#include "jarvis/Scheduler.h"
#include "jarvis/SessionStore.h"
#include "jarvis/SettingsStore.h"
#include "jarvis/SkillStore.h"
#include "jarvis/HookStore.h"
#include "jarvis/ToolLoopGuard.h"
#include "jarvis/TrustPolicyStore.h"
#include "jarvis/PhonePolicyStore.h"
#include "jarvis/PhoneCallGate.h"
#include "jarvis/Updater.h"
#include "jarvis/VoiceProvider.h"
#include "jarvis/VoiceService.h"
#include "jarvis/VoiceLibrary.h"
#include "jarvis/WidgetLeaseRegistry.h"
#include "jarvis/TuiLayoutStore.h"
#include "jarvis/CommandStore.h"

#include <QFileInfo>
#include <QCache>
#include <QHash>
#include <QJsonArray>
#include <QObject>
#include <QProcess>
#include <QSet>
#include <QString>
#include <functional>
#include <memory>

QT_BEGIN_NAMESPACE
class QWebSocketServer;
class QWebSocket;
class QNetworkAccessManager;
class QTcpServer;
class QEventLoop;
QT_END_NAMESPACE

class QTemporaryDir;

namespace jarvis {

class Brain;

class ControlServer : public QObject {
    Q_OBJECT
public:
    // `controlToken` is the ADMIN token (E44.01: <configDir>/admin/admin_token).
    ControlServer(Config config, QString controlToken, QObject *parent = nullptr);
    ~ControlServer() override;

    // E44.01: the restricted ENGINE token (<configDir>/control_token). A control
    // client that authenticates with it gets engine scope (engineMayCall()).
    void setEngineToken(const QString &token) { m_engineToken = token; }

    // E44.01: what an engine-token client may call. Fail-closed allowlist:
    // everything not listed (policy.* mutations, settings.set beyond video_*
    // keys, hooks.*, plan.approve, approval.respond/list, phone.policy.set/reset,
    // mcp.*, plugins.*, connectors.*, devices.*, auth.*, take_over.*, update.*,
    // outpost.*/proxmoxop.*/diff.*, ...) is forbidden. Pure; unit-testable.
    static bool engineMayCall(const QString &method, const QJsonObject &params,
                              QString *why = nullptr);
    // E44.02: methods that grant or change authority/configuration. Every call
    // of one (from any channel, allowed or refused) is audited with its actor.
    static bool isAuthorityMutation(const QString &method);
    // Record one audit row for a mutation RPC: tool=<method>, ok=<resp.ok>,
    // actor=<actor>, summary = the param KEYS (never values: they can carry
    // secrets). Shared with the DeviceServer.
    void auditRpc(const Request &req, const Response &resp, const QString &actor);

    // E44.02: who is acting for the request being handled right now
    // ("admin", "engine", "device:<id>", or "daemon" outside any request).
    QString currentActor() const
    {
        return m_currentActor.isEmpty() ? QStringLiteral("daemon") : m_currentActor;
    }
    // RAII: set the current actor for the duration of one request. Nested event
    // loops reenter LIFO, so save/restore keeps the actor right for each frame.
    class ActorScope {
    public:
        ActorScope(ControlServer *s, const QString &actor)
            : m_s(s), m_prev(s->m_currentActor)
        {
            s->m_currentActor = actor;
        }
        ~ActorScope() { m_s->m_currentActor = m_prev; }
        ActorScope(const ActorScope &) = delete;
        ActorScope &operator=(const ActorScope &) = delete;

    private:
        ControlServer *m_s;
        QString m_prev;
    };

    // Open the SQLite store and start listening on 127.0.0.1:<control_port>.
    // Returns false on failure (see lastError()).
    bool start();
    QString lastError() const { return m_lastError; }

    // --- shared machinery exposed to the device channel (Contract C) -------
    // The DeviceServer reuses the SAME store/brains/registries so a phone and
    // the desktop drive one coherent session world.
    SessionStore &store() { return m_store; }
    DeviceRegistry &devices() { return m_deviceReg; }
    bool allowsLauncherPreview(const QString &deviceId) const
    {
        return !m_kills.corrupt() && !m_kills.isKilled(QStringLiteral("device"), deviceId);
    }
    bool providerPairCode(const QString &code) {
        return m_pairing.context(code).value(QStringLiteral("role")) == QStringLiteral("provider");
    }
    bool consumeProviderPairCode(const QString &code);
    bool rotateDeviceProvider(const QString &id, const QString &code, const QByteArray &key);
    QString connectDeviceProvider(const QString &deviceId, std::function<bool(const QJsonObject &)> send,
                                  std::function<void()> close);
    void disconnectDeviceProvider(const QString &deviceId, const QString &generation);
    bool deviceProviderFrame(const QString &deviceId, const QString &generation, const QJsonObject &frame);
    PairingManager &pairing() { return m_pairing; }
    FcmSender *fcm() { return m_fcm.get(); }
    Response phoneEventSubscriptionResponse(const Request &req, bool on) const;
    // DeviceServer registers a probe so the unlock flow knows whether a phone is
    // actually CONNECTED + authed over the device WS (a reachable approver even
    // when Firebase/FCM is unavailable).
    void setAuthedDeviceProbe(std::function<bool()> probe) { m_authedDeviceProbe = std::move(probe); }
    // A deliberate phone action (the user started a chat from the authed phone app)
    // grants a short grace where opening/unlocking the desktop is auto-approved —
    // the user is demonstrably present at an unlocked phone. Mere connection does
    // NOT grant this; only an explicit device-initiated action does.
    void grantDeviceAuthGrace(int ms = 60000);
    AgentDesktop &agentDesktops() { return m_agentDesktops; }
    void beginShutdown(std::function<void()> done);
    bool shuttingDown() const { return m_shuttingDown; }
    MemoryStore &memory() { return m_memory; }
    SkillStore &skills() { return m_skills; }
    AgentStore &agents() { return m_agents; }
    Scheduler &scheduler() { return m_scheduler; }
    AuditLog &audit() { return m_audit; }
    // Live-widget viewer leases (battery gating). The DeviceServer writes phone
    // leases here too, so a live widget runs only while a desktop/phone viewer or
    // a home-screen pin is watching it.
    WidgetLeaseRegistry &widgetLeases() { return m_widgetLeases; }
    void observeChatWidgets(const QString &sessionId, bool refreshedDefinition = false);

    // Contract A v3 method dispatch shared with the device channel mirror. Each
    // returns the Response for the request; the device server forwards these so
    // the phone can use memory + skills too. (handleRequest also routes here.)
    Response dispatchMemoryOrSkill(const Request &req); // memory.*/skills.* or {} ok=false
    static bool isMemoryOrSkillMethod(const QString &method);

    // FULL Contract-C exposure: the daemon mirrors its whole config surface over
    // the device channel so the phone can configure everything. The DeviceServer
    // forwards reads/actions here; biometric-tier methods (settings.set, mcp.add,
    // take_over.request, plugins install/remove) are gated by the phone before
    // they reach this dispatcher. Returns ok=false unknown_method if `method` is
    // not part of the shared config surface. `remote` marks a call arriving over
    // the phone/device channel (DeviceServer passes true) so a few methods can
    // refuse device-unsafe variants — e.g. file.push{path} (arbitrary local-file
    // read) is rejected for a remote caller; loopback callers pass false.
    Response dispatchConfigMethod(const Request &req, bool remote = false);
    static bool isConfigMethod(const QString &method);

    // Voice (Mistral Voxtral, laptop-proxied). Shared by Contract A + Contract C.
    Response handleVoiceStt(const Request &req);
    Response handleVoiceTts(const Request &req);
    Response handleVoiceConfig(const Request &req);
    QJsonObject speechConfig() const;
    bool isConfiguredVoice(const QString &id);
    // Curated list of Mistral Voxtral voice slugs for the TTS picker, plus the
    // user's NAMED cloned voices (the library) and the current default.
    Response handleVoiceListVoices(const Request &req);

    // Named cloned-voice library CRUD (record/upload, name, set-default). The
    // library lives in ~/.config/jarvis/voices/ (clips + voices.json manifest).
    // set-default also propagates the cloned voice to the phone server (calls).
    Response handleVoiceCreateClone(const Request &req);
    Response handleVoiceDeleteClone(const Request &req);
    Response handleVoiceSetDefault(const Request &req);
    Response handleVoiceRenameClone(const Request &req);
    Response handleVoicePreviewClone(const Request &req);
    // Keep tts_voice (the real default) and the library's cached default in sync,
    // then push the cloned default to the phone server so CALLS speak in it
    // (rewrites MISTRAL_TTS_REF_AUDIO_FILE in phone.env + restarts the service).
    // No-op (desktop-only) when the phone subsystem isn't set up.
    void propagateDefaultVoiceToPhone();

    // Wave 8 co-worker ops, mirrored over the device channel (schedule.* +
    // outpost.list/pair_start/pair_status/exec/screenshot/revoke + audit.list).
    // outpost.exec and schedule.create are biometric-tier on the device side.
    Response dispatchOpsMethod(const Request &req, bool remote = false);
    static bool isOpsMethod(const QString &method);

    // Durable kanban work queue (jarvis#76 item 7), mirrored over the device
    // channel (queue.add/list/get/cancel/remove/set_priority).
    Response dispatchQueueMethod(const Request &req);
    static bool isQueueMethod(const QString &method);
    // E06.10 durable task fabric: task.create/get/list/events/hold/resume/retry/
    // reassign/cancel/deps/checkpoint/route (queue.* stay as aliases). remote =
    // device channel (the tier map in DeviceServer gates which).
    Response dispatchTaskMethod(const Request &req, bool remote);
    static bool isTaskMethod(const QString &method);

    // E07.05 emergency stop -- emergency.stop / emergency.resume /
    // emergency.status. No model, provider or network is involved. Reached from
    // the control channel (via dispatchOpsMethod, origin "control") and the
    // device channel (DeviceServer passes "device:<id>").
    static bool isEmergencyMethod(const QString &method);
    Response dispatchEmergencyMethod(const Request &req, const QString &origin);
    bool emergencyEngaged() const { return m_emergency.isEngaged(); }

    // session.search wire shape (jarvis#76 item 1) — shared with the device
    // channel so both serialize identically.
    static QJsonArray searchHitsToJson(const QVector<SessionSearchHit> &hits);

    // session.history, shared by the control AND device channels so both wire
    // shapes stay identical. Legacy call (no `compact`/`before_seq`): the whole
    // raw log (or the newest `limit` raw rows) — unchanged for Replay/web/extension.
    // Windowed call (`compact:true` and/or `before_seq`): one SessionStore::
    // historyPage of up to `limit` render-ready items (default 80, max 1000) with
    // optional `max_field_chars`, plus {has_more, oldest_seq} for "load earlier".
    static Response sessionHistoryResponse(SessionStore &store, const Request &req);

    // device->phone FILE PUSH (Contract C). Stores the bytes under the jarvis
    // inbox and returns a {file_id,name,size,mime,session_id} descriptor the
    // DeviceServer emits to phones as a 'file.offer' event. b64 OR an on-disk
    // path is accepted. Returns ok=false on bad input / write failure.
    Response handleFilePush(const Request &req);
    // Read a previously pushed file back (for the phone's download). Returns
    // {name,mime,b64} or ok=false.
    Response handleFileGet(const Request &req);
    Response handleAttachmentGet(const Request &req);

    // Build a "what I'm working on today" digest from project-tracker MCP
    // (project_list / agent_checkin), recent sessions, and recent memories.
    QString buildTodayDigest();

    // The per-session nested-agent-desktop info (up=false default if the session
    // is not a coworker+agent session). The relay keeps engine credentials local.
    AgentDesktopInfo agentDesktopFor(const QString &sessionId) const;
    AgentDesktopInfo wakeDesktopForViewer(const QString &sessionId, QString *error = nullptr);
    void setDeviceDesktopViewing(const QString &sessionId, bool active);
    Response dispatchDesktopRelay(QWebSocket *client, const Request &req);

    // Personal computers: authenticated human control, separate from physical-screen takeover.
    static bool isPersonalDesktopMethod(const QString &method);
    Response dispatchPersonalDesktop(QWebSocket *client, const Request &req);
    bool desktopUserControlled(const QString &sessionId) const;

    // Create a session row + live brain (shared with handleSessionCreate). On
    // success returns the new session id; on failure returns empty and sets
    // *err. `cwd` empty => default. `target` ∈ ""(=real for coder) | "agent" |
    // "real"; coworker+agent spins up an isolated nested desktop + per-session
    // engine and points the brain's computer-use MCP at it.
    // `scheduleTargetRef`: when this session is fired by a schedule, its
    // ScheduleRow::targetRef (e.g. "proxmox-<hostname>") — stored on the
    // session and read by makeBrain() to route the api brain at that agent's
    // own MCP endpoint. Empty for every other caller.
    // `inheritSelfPlanMode`: true when the caller (handleAgentsDispatch) already
    // knows this NEW child must be born self-plan-mode-restricted (its parent
    // is). Must be applied BEFORE makeBrain() runs inside this function (not
    // after createSession() returns, which is too late — the child's Brain
    // Options would already be baked without the PLAN-mode restriction).
    QString createSession(const QString &profile, const QString &brain,
                          const QString &model, const QString &cwd,
                          const QString &title, QString *err,
                          const QString &target = QString(),
                          const QString &parentSessionId = QString(),
                          const QString &agent = QString(),
                          const QString &agentPromptOverride = QString(),
                          const QString &scheduleTargetRef = QString(),
                          bool inheritSelfPlanMode = false,
                          const QString &standingBotId = {}, bool executiveSetup = false,
                          const QString &workerTaskId = {}, bool managedWorker = false,
                          bool workerFiles = false);

    // target="real" take-over: after a biometric approval the agent drives the
    // user's ACTIVE real session via the global :8794 engine. requestTakeOver
    // records intent + emits the agent-driving overlay state; the actual
    // approval flow rides Contract A approval.respond / Contract C biometric.
    // On success registers a fresh, random, single-use approval id in
    // m_pendingApprovals and emits the approval event carrying it; the minted id
    // is returned via *approvalIdOut (when non-null) for the RPC response.
    bool requestTakeOver(const QString &sessionId, QString *err,
                         QString *approvalIdOut = nullptr);
    bool setTakeOverActive(const QString &sessionId, bool active);
    bool takeOverActive(const QString &sessionId) const
    {
        return m_takeOverActive.contains(sessionId);
    }
    // Send a user turn into an existing live session. False if unknown/inactive.
    bool sendToSession(const QString &sessionId, const QString &text,
                       const QStringList &images, QString *err,
                       const QString &turnSource = {}, const QString &scheduleId = {},
                       bool setupRetry = false, const QString &messageId = {}, const QString &clientTimeZone = {},
                       bool replaceTaskScope = false, const QJsonObject &browserContext = {});
    bool cancelSession(const QString &sessionId, QString *err);
    // Permanently delete a session: cancel/tear down its live brain + nested
    // desktop first, then drop the row + its event stream from the store.
    // Idempotent w.r.t. a missing row; false only on a store error.
    bool deleteSession(const QString &sessionId, QString *err);
    bool respondApprovalFor(const QString &sessionId, const QString &approvalId,
                            const QString &decision, QString *err,
                            QString *errCode = nullptr, const QJsonObject &auth = {});
    // E10: what an approver needs to sign (and to show) for a pending approval.
    ApprovalChallenge challengeFor(const QString &approvalId);
    QJsonObject approvalAnnounceJson(const QString &approvalId);
    QJsonArray pendingApprovalsForDevices();
    // E10.01 device-channel enrolment (DeviceServer routes these here).
    Response approvalKeyChallenge(const Request &req, const QString &deviceId);
    Response approvalKeyRegister(const Request &req, const QString &deviceId);
    ApprovalKeyStore &approvalKeys() { return m_approvalKeys; }
    QString daemonFingerprint() const;

    // E05.02 request idempotency, shared by the control and device channels: a
    // request carrying params.request_id runs at most once per (actor, method,
    // request_id); retries get the first (successful) response back verbatim.
    std::optional<Response> idempotentReplay(const QString &actor, const Request &req);
    void idempotentStore(const QString &actor, const Request &req, const Response &resp);
    EventLog &eventLog() { return m_eventLog; }
    KanbanStore &kanban() { return m_kanban; }
    Response eventsSinceResponse(const Request &req);
    Response lendResponse(const Request &req);
    // E21.05: the phone's setup flow sets the recovery PIN (status: read tier;
    // set: biometric tier, and the current PIN is still required to change it).
    Response recoveryPinResponse(const Request &req) { return handleRecoveryPin(req); }
    // ---- M2 E08: the ONE policy engine -----------------------------------------
    // policy.decide / explain / dry_run / rev, policy.rules.*, grants.*, policy.mode.*
    static bool isPolicyV2Method(const QString &method);
    // M3 families (also routed over the device channel)
    static bool isTeamMethod(const QString &m);
    static bool isIntelMethod(const QString &m);
    static bool isProactiveMethod(const QString &m);
    static bool isConnectorMethod(const QString &m);
    static bool isModeMethod(const QString &m);
    Response dispatchPolicyV2(const Request &req);
    static bool isSecuritySettingsMethod(const QString &method);
    Response dispatchSecuritySettings(const Request &req);
    bool requiresHostSecurityProof(const Request &req) const;
    std::optional<Response> gateHostSecurityChange(const Request &req, bool remote);
    Response applyHostSecurityChange(const QString &approvalId, const QJsonObject &payload);
    QString m_hostSecurityApprovedRequest; // consumed at dispatcher entry, before nested event loops
    bool m_localHostAuthorityExposed = false;
    bool m_hostExposureLatchLoaded = false;
    struct HeldSecurityChange {
        Request request;
        QString actor;
        bool remote = false;
        int policyRev = 0;
        QString digest;
        qint64 expiresAt = 0;
    };
    QHash<QString, HeldSecurityChange> m_hostSecurityChanges;
    // Decide an action now (also used in-process by operatorGate, the gateway, ...).
    bool redeemBound(const QString &approvalId, const CanonicalAction &a);
    Decision decideAction(CanonicalAction a, const QString &sessionId = QString(), bool dryRun = false);
    PolicyContext buildPolicyContext();
    PolicyStore &policy() { return m_policy; }
    // E04.01/E04.07: server + laptop + phone + Outpost machines in one view,
    // with lent tools, state and work waiting for each.
    Response devicesOverviewResponse(const Request &req);
    QJsonObject devicesOverview();
    QString executiveFaceState();

    // 2FA + fingerprint cross-device unlock (FEATURE). Called by the DeviceServer
    // when a paired phone (already passed BiometricPrompt) sends auth.approve over
    // its authed device WS. Flips the in-memory challenge to "approved" and fans an
    // auth.event out to the desktop control clients (instant unlock; poll is the
    // fallback). Returns false (challenge_not_found / expired) when the challenge
    // can't be approved; sets *err.
    bool approveAuthChallenge(const QString &challengeId, const QString &deviceId,
                              QString *err);
    // The phone may also deny (biometric failure). Flips pending->denied + fans out.
    bool denyAuthChallenge(const QString &challengeId, QString *err);

    // The tailnet (tailscale0) IPv4 address, or 127.0.0.1 if none — the host the
    // phone dials in the pairing payload and the device WS binds.
    static QString tailnetHost();

    // E05.01: resend stored events with seq > sinceSeq to one socket (control or
    // device channel), then a session.replayed{session_id,last_seq} marker.
    void replaySessionTo(QWebSocket *client, const QString &sessionId, int sinceSeq);

signals:
    // E18.01: the interface prefs changed (every device mirrors them)
    void uiPrefsChanged(const QJsonObject &prefs);
    void onboardingChanged(const QJsonObject &state); // E21.02 -> device channel
    // E15.05: a routed notification is due -> DeviceServer sends notify.event + FCM.
    void notifyEvent(const QJsonObject &notification);
    void deviceKilled(const QString &deviceId); // E11.02: close its sockets (not a revoke)
    // E09.07: ask the laptop (a client device) to run the Claude CLI judge.
    void judgeToLaptop(const QString &deviceId, const QString &requestId, const QString &system,
                       const QString &payload, const QString &model, const QString &effort, int timeoutMs);
    // E05.03: an approval was resolved (first-valid-wins) — the device channel
    // fans {approval_id, decision, session_id, by_device} to every authed device.
    void approvalResolved(const QJsonObject &ev);
    // E04.03: a device was revoked — the device channel drops its sockets NOW.
    void deviceRevoked(const QString &deviceId);
    // E43.01: an admin-only event (approval.*, devices.changed) — forwarded to
    // client-role devices on the device channel.
    void adminEvent(const QString &event, const QJsonObject &data);
    // E04.05/E04.07: a device came online / went offline / changed what it lends
    // (lent tools appear and disappear live). data = devices.overview delta.
    void devicesChanged(const QJsonObject &data);
    // Fired after every brain event is persisted (Contract C device fan-out).
    void sessionEvent(const QString &sessionId, const jarvis::NormalizedBrainEvent &ev);
    // A phone-server event (incoming_call/call_message/...) for device mirror.
    void phoneEvent(const QJsonObject &data);

    // target="real" take-over state changed: the desktop overlay subscribes to
    // this to show / hide the "JARVIS IS DRIVING" layer-shell banner + cursor.
    void agentDrivingChanged(const QString &sessionId, bool driving);

    // A pushed file is available for the phone(s) to download (Contract C
    // 'file.offer' event). `descriptor` = {file_id,name,size,mime,session_id?}.
    void filePushed(const QJsonObject &descriptor);

    // A brand-new session was created (from ANY surface) — signals the apps to
    // OPEN/FOCUS that session's chat. DeviceServer fans this out to authed phones
    // as a 'session.opened' event (+ FCM); the control-WS leg is broadcastSessionOpened.
    void sessionOpened(const QString &sessionId, const QString &title);

    // 2FA unlock challenge changed state (created->pending->approved/denied/
    // expired). The DeviceServer/desktop fan-out matches the existing pattern so
    // the desktop lock-gate unlocks the instant a paired phone approves.
    void authEvent(const QString &challengeId, const QString &state);

    // A fresh unlock challenge was minted — DeviceServer fans this out to authed
    // phones as an 'auth.challenge' event over the device WS so the phone surfaces
    // the Approve screen WITHOUT depending on Firebase/FCM.
    void authChallengePush(const QString &challengeId, const QString &origin, qint64 expiresAt);

private slots:
    void onNewConnection();
    void onTextMessage(const QString &message);
    void onSocketDisconnected();
    void onBrainEvent(const QString &sessionId, const jarvis::NormalizedBrainEvent &ev);
    // Flush a turn queued while the brain was busy (connected to Brain::turnFinished).
    void onTurnFinished(const QString &sessionId);

private:
    void handleRequest(QWebSocket *client, const Request &req);
public:
    // E43.02: the shared Contract A dispatcher (no gating, no send).
    Response dispatchRequest(QWebSocket *client, const Request &req);
    // E43.01: role scope for a remote desktop client (paired device, role
    // "client"): everything the local admin app can do EXCEPT the methods that
    // must stay on the server host or behind the phone's fingerprint.
    static bool clientMayCall(const QString &method, QString *why);
    // E43.04 deferred replies: the dispatcher records WHO asked (socket, id,
    // actor) before dispatch; an async handler takes it and answers later via
    // completeDeferred() — no nested event loop on the main thread.
    struct ReplyCtx {
        QPointer<QWebSocket> socket;
        Request req;
        QString actor;
        std::function<void(const Response &)> nativeReply;
    };
    void setReplyCtx(QWebSocket *socket, const Request &req, const QString &actor);
    void forgetSocket(QWebSocket *client);
    void completeDeferred(const ReplyCtx &ctx, const Response &resp);
    // Role a pairing code was minted for ("phone" if unknown). One-shot.
    QString takePairRole(const QString &code);
private:
    QHash<QString, QString> m_pairCodeRole;
    QSet<QString> m_inflightIdempotency; // request_id keys being answered right now
    ReplyCtx m_replyCtx;
    QNetworkAccessManager *m_nam = nullptr; // E43.04 async outpost proxy
    // Async outpost-mcp HTTP: cb(reachable, body) runs on the main thread when
    // the reply (or the timeout) lands.
    void outpostHttpAsync(const QString &httpMethod, const QString &path, const QJsonObject &body,
                          int timeoutMs, std::function<void(bool, QJsonObject)> cb);
    Response outpostProxyAsync(const Request &req, const QString &httpMethod, const QString &path,
                               const QJsonObject &body, int timeoutMs, const QString &auditName,
                               const QString &risk, const QString &auditSummary, bool remote,
                               bool auditNeedsRemoteOk = false);
    // Outpost/Proxmox flows still on the blocking helper run ONE at a time: a
    // second one is queued until the first returns instead of nesting inside it.
    int m_outpostNestDepth = 0;
    QList<ReplyCtx> m_outpostQueue;
    static bool isBlockingOutpostFamily(const QString &method);
    void drainOutpostQueue();
    void sendResponse(QWebSocket *client, const Response &resp);
    void broadcastSessionEvent(const QString &sessionId, const NormalizedBrainEvent &ev);
    // Persist + fan out a DAEMON-synthesized lifecycle event (turn_started on
    // send, final{cancelled} on Stop) to every surface WITHOUT onBrainEvent's
    // side effects (task-done toasts, hooks, subagent wakes, push).
    int publishLifecycleEvent(const QString &sessionId, const NormalizedBrainEvent &ev);
    // Sessions whose current turn was already announced by the daemon's own
    // turn_started — a brain-emitted duplicate (codex/api) is swallowed.
    QSet<QString> m_turnAnnounced;

    // Method handlers return a Response for the request id.
    Response handlePing(const Request &req);
    Response handleStatusGet(const Request &req);
    Response handleUiManifestGet(const Request &req);
    void broadcastUiManifestChanged();
    Response handleSettingsGet(const Request &req);
    Response handleSettingsSet(const Request &req);
    // Cross-platform self-update (update.* Contract A): check reports
    // {current,latest,behind,version}; apply runs the platform script's apply-mode.
    Response handleUpdateCheck(const Request &req);
    Response handleUpdateApply(const Request &req);
    Response handleModelList(const Request &req);
    Response handleSessionCreate(const Request &req);
    Response handleSessionSend(const Request &req);
    // session.wake — inject a turn into a session (queued if mid-turn) to resume
    // it: used by background jobs / monitors / sleep-timers to wake the agent when
    // their work finishes. Also drives the wake_notify phone behavior.
    Response handleSessionWake(const Request &req);
    Response handleSessionCancel(const Request &req);
    // plan.enter/plan.exit/plan.status — Plan Mode's self-initiated (ephemeral,
    // per-session) entry path, engine-facing only (see m_selfPlanModeSessions).
    // Distinct from the global, Settings-driven agent_mode == "plan".
    Response handlePlanEnter(const Request &req);
    Response handlePlanExit(const Request &req);
    Response handlePlanStatus(const Request &req);
    // plan.approve — present_plan's "Approve & Build" decision, per-session.
    // Codex review (PR #130): present_plan used to flip the GLOBAL Settings
    // agent_mode from "plan" to "build" on approval, which unrestricted EVERY
    // session under global Plan Mode, not just the one whose plan was actually
    // approved. This exempts just that session (m_planApprovedSessions) without
    // touching the global setting or any other session.
    Response handlePlanApprove(const Request &req);
    // Codex review (PR #130): called from handlePlanEnter/handlePlanExit/
    // handlePlanApprove — if `sessionId` has a LIVE Claude brain, mark it in
    // m_pendingPlanModeRebind so sendToSession() rebinds it (with the now-
    // current Plan-mode Options) the next time it's found idle. A no-op for
    // any other brain kind or if there's no live brain yet.
    void markPlanRebindIfClaudeLive(const QString &sessionId);
    Response handleSessionDelete(const Request &req);
    Response handleSessionList(const Request &req);
    Response handleSessionHistory(const Request &req);
    Response handleSessionSearch(const Request &req);
    Response handleSessionSetGoals(const Request &req);
    // Claude-Code-style hooks (hooks.* Contract A): list/add/remove/test.
    Response handleHooksList(const Request &req);
    Response handleHooksAdd(const Request &req);
    Response handleHooksRemove(const Request &req);
    Response handleHooksTest(const Request &req);
    // Trust policies (policy.* Contract A, jarvis#71): per-tool/per-app
    // allow/ask/deny rules enforced by the computer-use engine's policy gate.
    Response handlePolicyList(const Request &req);
    Response handlePolicyAdd(const Request &req);
    Response handlePolicyUpdate(const Request &req);
    Response handlePolicyRemove(const Request &req);
    Response handlePolicySetDefault(const Request &req);
    Response handlePolicyTest(const Request &req);
    // phone.mcp — proxy a phone-subsystem MCP tool call ({name, arguments}) to the
    // native phone server, keeping its bearer inside the daemon. Lets every surface
    // (desktop/Android/Chrome) drive all 55 phone tools over its existing Contract A
    // connection. Returns {data|text, tool, error?}. `timeoutMs` bounds the
    // nested event loop — the 5-min default suits the *_and_wait call tools, but
    // internal quick pushes (screening config, allowlist add) pass a short one so
    // a half-open phone server can't pin the daemon's event loop for minutes.
    Response handlePhoneMcp(const Request &req, int timeoutMs = 300000);
    // phone.http — proxy an arbitrary REST call ({method, path, body}) to the
    // native phone server's HTTP API (e.g. PUT /api/extensions/:ext/voice or
    // /model, GET/POST /api/screening, /api/sms-agent, /api/voices, /api/calls),
    // keeping the bearer in the daemon. Covers the per-agent config the original
    // app drives over HTTP (not MCP). Returns {status, data|text}.
    Response handlePhoneHttp(const Request &req, int timeoutMs = 30000);
    // phone.http as a client calls it: only the REST routes the app surfaces use
    // (PhoneBridgeRules' allow-list), so Core's admin token never reaches the
    // server's admin routes or the raw /mcp endpoint. Core's own calls use
    // handlePhoneHttp directly.
    Response handlePhoneHttpFromClient(const Request &req);
    // phone.ws.send{frame} — writes ONE allow-listed frame (the user's dial,
    // call_accept/reject/end, call_message, screening_take_over/end,
    // device_message_ack/read/reply) on Core's authenticated ext-100 phone socket,
    // so the hub tells the other party (REST call verbs only touch the database).
    // Errors: bad_request, phone_not_configured, phone_unreachable,
    // phone_not_connected. The hub's refusals come back as phone.event errors.
    Response handlePhoneWsSend(const Request &req);
    // phone.config get/set/test — read/write the Jarvis-managed phone.env
    // (Twilio creds, server tokens, port). Control/loopback channel ONLY.
    Response handlePhoneConfig(const Request &req);
    // phone.policy.* — phone-scoped capability policy ("what Cindro may do over
    // the phone"). list/set/reset/test. HARD-enforced for outbound tool actions
    // at the phone.mcp choke point below (deny) + the computer-use gate (ask);
    // answer_calls is HARD via screening config; the inbound-agent capabilities
    // are soft (guidance). Mirrored to the phone (Phone → Permissions).
    Response handlePhonePolicyList(const Request &req);
    Response handlePhonePolicySet(const Request &req);
    Response handlePhonePolicyReset(const Request &req);
    Response handlePhonePolicyTest(const Request &req);
    // Push the phone server's screening config to match an answer_calls value
    // (screen_unknown->enable, allowed_only->disable). Best-effort, short-timeout;
    // called by BOTH phone.policy.set and reset so a reset can't leave the phone
    // server in the pre-reset screening state while the UI shows the default.
    void applyAnswerCallsScreening(const QString &value);
    // phone.twilio_verify_* — Twilio Verified Caller ID automation via the Twilio
    // REST API (2010-04-01 OutgoingCallerIds). Control/loopback channel ONLY (it
    // reads the Twilio auth token from phone.env). verify_start ALSO adds the
    // number to the app allowlist.
    Response handleTwilioVerifyStart(const Request &req);
    Response handleTwilioVerifyStatus(const Request &req);
    Response handleTwilioCallerIdsList(const Request &req);
    // Real-time phone events (jarvis#76 item 3): persistent client socket to
    // the phone server's WS (authed as user ext 100) + opt-in control fan-out.
    void connectPhoneWs();
    void schedulePhoneWsReconnect(int delayMs);
    void onPhoneWsMessage(const QString &raw);
    void broadcastPhoneEvent(const QJsonObject &data);
    // phone.event {type:"bridge_state", connected} to control subscribers when
    // Core's ext-100 socket is authenticated or drops.
    void broadcastPhoneBridgeState(bool connected);
    Response handlePhoneEventSubscribe(QWebSocket *client, const Request &req);
    QWebSocket *m_phoneWs = nullptr;
    bool m_phoneWsReconnectPending = false;
    qint64 m_phoneWsReconnectDueMs = 0;   // when the pending retry fires
    quint64 m_phoneWsReconnectSeq = 0;    // a sooner retry supersedes a later one
    QSet<QWebSocket *> m_phoneEventClients;
    bool m_phoneAuthenticated = false;
    bool m_phoneIdentitySyncPending = false;
    bool m_phoneIdentitySyncRunning = false;
    bool m_phoneIdentitySyncAgain = false;
    quint64 m_phoneConnectionGeneration = 0;
    QString m_phoneUserExtension;
    QHash<QString, QString> m_phoneBotExtensions;
    QJsonObject nativePhoneStatus();
    void schedulePhoneIdentitySync(int delayMs = 0);
    void syncPhoneIdentities();

    // --- Phone calls, custom path (ControlServerPhoneCalls.cpp) ---------------
    // The daemon is the "custom extension": one agent socket per provisioned bot
    // extension on the vendored phone server. The server does the audio (Mistral
    // STT/TTS); the daemon sees text, routes each spoken turn into the bot's
    // standing chat and speaks the talker's send_message replies back.
    // See docs/PHONE_CALLS_PLAN.md.
    struct PhoneCall {
        QString id;
        QString extension;   // the bot's extension
        QString botId;
        QString sessionId;   // the bot's standing chat
        QString peer;        // 100 (user device) or 700 (PSTN)
        QString direction;   // inbound | outbound
        QString state;       // ringing | active | ended
        QString reason;
        QString origin;      // user | bot | proactive (outbound only)
        QString outcome;
        bool screening = false;
        int screeningTurns = 0;
        qint64 startedAt = 0;
        qint64 answeredAt = 0;
        qint64 endedAt = 0;
        QStringList transcript;
        QString agentSid;    // the phone agent's session for this call ("" = talker direct)
        QJsonObject toJson(const QString &botName) const;
    };
    // The thin phone agent in front of the talker (docs/PHONE_CALLS_PLAN.md):
    // one session per live call on the `phone` model role, with only say,
    // check_job, hand_off and end_call. Real work goes to the talker's queue.
    struct PhoneAgentState {
        QString callId;
        QString standingSid;
        QStringList pending;    // caller lines not yet given to the agent
        QStringList unhanded;   // caller lines since the last hand_off
        QString lastText;       // the turn's plain reply, spoken if it never used say
        bool said = false;
        bool interrupted = false; // barge-in: the running turn's output is stale
    };
    QHash<QString, PhoneAgentState> m_phoneAgents; // agent session -> state
    std::optional<ModelProfile> phoneAgentProfile(const QString &standingSid);
    std::optional<ModelProfile> talkerProfileFor(const BotRow &bot) const;
    QString startPhoneAgent(const QString &callId);
    void stopPhoneAgent(const QString &callId);
    void phoneAgentHear(const QString &callId, const QString &text);
    void pumpPhoneAgent(const QString &agentSid);
    QJsonArray phoneAgentGatewayTools() const;
    bool handlePhoneAgentTool(const SessionRow &row, const QString &name, const QJsonObject &args,
                              QString *text, bool *isError);
    void notePhoneAgentEvent(const QString &sid, const NormalizedBrainEvent &ev);
    struct PendingPhoneDial {
        QString botId;
        QString sessionId;
        QString reason;
        QString urgency;
        QString origin;
    };
    // phone.setup{action:"status"|"apply", expose_tailnet?} — control channel only.
    Response handlePhoneSetup(const Request &req);
    // phone.http / phone.config / phone.setup / phone.calls.* / phone.call.* on the control socket.
    static bool isPhoneControlMethod(const QString &m);
    Response dispatchPhoneControl(const Request &req);
    // phone.calls.list / phone.call.place{bot_id?, reason?} / phone.call.end{call_id}.
    Response handlePhoneCallsList(const Request &req);
    Response handlePhoneCallPlace(const Request &req);
    Response handlePhoneCallEnd(const Request &req);
    // phone.calls.settings{action:"get"|"set", answer_calls?, bot_id?+enabled?}:
    // which bots have a phone line (their extension is answered) and whether
    // bots answer calls at all. Stored in <config>/phone-calls.json.
    Response handlePhoneCallSettings(const Request &req);
    QJsonObject phoneCallSettingsJson();
    bool phoneBotLineOn(const QString &botId) const;
    bool phoneAnswersCalls() const;
    // Restart the phone server: the systemd unit where install.sh put one,
    // otherwise a server process this daemon runs itself (Windows, dev).
    bool restartPhoneServer();
    void startManagedPhoneServerIfConfigured();
    bool startManagedPhoneServer();
    QProcess *m_phoneServerProc = nullptr;
    bool handleTalkerEndCall(const SessionRow &row, QString *text, bool *isError);
    void connectPhoneCallAgents();
    void disconnectPhoneCallAgents();
    void onPhoneAgentMessage(const QString &extension, const QString &raw);
    bool dialFromBot(const PendingPhoneDial &dial, QString *err);
    void speakOnCall(const QString &callId, const QString &text);
    void finishPhoneCall(const QString &callId, const QString &outcome);
    void announcePhoneCall(const PhoneCall &call);
    QString phoneBotForExtension(const QString &extension) const;
    QString phoneCallPreamble(const QString &sid) const;
    void speakTalkerMessageOnCall(const QString &sid, const QString &text);
    bool handleTalkerCallUser(const SessionRow &row, const QJsonObject &args, QString *text, bool *isError);
    void onPhoneCallApprovalResolved(const QJsonObject &ev);
    QHash<QString, QWebSocket *> m_phoneAgentSockets;   // extension -> agent socket
    QSet<QString> m_phoneAgentOnline;                   // extensions authenticated as agents
    QHash<QString, PhoneCall> m_phoneCalls;             // live calls by phone-server call id
    QHash<QString, QString> m_phoneCallBySession;       // standing chat -> live call id
    QHash<QString, PendingPhoneDial> m_phoneDialApprovals; // approval id -> dial waiting for the user
    QHash<QString, PendingPhoneDial> m_phoneDialsInFlight; // bot extension -> dial sent, no dial_result yet
    QList<QJsonObject> m_phoneRecentCalls;              // newest first, at most 20
    PhoneCallGate m_phoneCallGate;
    bool m_phoneAgentReconnectPending = false;
    // Session manager (Contract A): a client declares which session ids it is
    // currently viewing; the daemon then fans session.event frames ONLY for those
    // ids to it. Needs the socket, so it is dispatched with `client` (unlike the
    // req-only handlers). Empty list => the client wants NO session events (e.g. a
    // freshly-opened desktop sitting on an empty chat). This is what stops a Chrome
    // co-work session's transcript from leaking into the desktop.
    Response handleSessionSubscribe(QWebSocket *client, const Request &req);
    Response handleApprovalRespond(const Request &req);
    // E44.03 daemon approval registry for SECURITY asks (trust-policy ask,
    // phone-permission ask, command scanner, TUI log path, present_plan). The
    // engine requests, the user answers with approval.respond (admin/device
    // only, structured allow/deny), the engine polls approval.status.
    Response handleApprovalRequest(const Request &req);
    Response handleApprovalStatus(const Request &req);
    Response handleApprovalCancel(const Request &req);
    Response handleApprovalList(const Request &req);
    // The desktop tells the daemon which live-widget scope it is currently viewing
    // (a chat session, the Canvas tab = "all", or a popped-out "widget:<id>"), so an
    // unwatched live widget can idle to save battery. Keyed by the socket so the
    // lease is dropped when the desktop disconnects. ~15s heartbeats refresh it.
    Response handleWidgetViewing(QWebSocket *client, const Request &req);

    // Contract A v2 handlers.
    Response handleMcpList(const Request &req);
    Response handleMcpAdd(const Request &req);
    Response handleMcpRemove(const Request &req);
    Response handleMcpSetEnabled(const Request &req);
    Response handleMcpTest(const Request &req);
    // CLI MCP servers (the brains' OWN configs: ~/.claude.json / ~/.codex) — list
    // them per brain so the user can toggle specific ones back ON (default isolated).
    Response handleMcpCliList(const Request &req);
    Response handleMcpCliSetEnabled(const Request &req);
    // Google connectors framework (Calendar/Docs/Drive/Gmail). A connector is a
    // disabled-by-default stdio MCP server "google-<service>" whose OAuth creds
    // are stored as write-only secrets and injected via the row's env map.
    Response handleConnectorsList(const Request &req);
    Response handleConnectorsAdd(const Request &req);
    // "Connect Google" OAuth (control/loopback ONLY — writes/reads secrets):
    // set_client stores the shared Google OAuth client (id+secret, write-only);
    // oauth_start opens a loopback listener + returns the consent URL; the
    // listener exchanges the code for a refresh token and enables the connector;
    // oauth_status polls the in-flight result; remove disconnects a connector.
    Response handleConnectorsSetClient(const Request &req);
    Response handleConnectorsOAuthStart(const Request &req);
    Response handleConnectorsOAuthStatus(const Request &req);
    Response handleConnectorsRemove(const Request &req);
    void onOAuthRedirect();                         // QTcpServer::newConnection slot
    void exchangeOAuthCode(const QString &code);    // POST to Google token endpoint
    void finishOAuth(bool ok, const QString &error, const QString &refreshToken);
    struct PendingOAuth {
        QString service, state, verifier, redirectUri, clientId, clientSecret;
        QTcpServer *server = nullptr;
        quint64 id = 0;                             // generation — guards stale callbacks
    };
    PendingOAuth *m_oauth = nullptr;                // at most one flow in flight
    quint64 m_oauthSeq = 0;                         // monotonic flow-generation counter
    QJsonObject m_oauthResult;                      // last {pending,connected,error,service}
    Response handlePluginsCatalog(const Request &req);
    Response handlePluginsInstall(const Request &req);
    Response handlePluginsSetEnabled(const Request &req);
    Response handlePluginsRemove(const Request &req);

    // Wave 7 install gating + sandboxed activation helpers.
    //   applyPluginEnable: on enable, wire the plugin's capability —
    //     - kind=mcp/both, stdio  -> launch SANDBOXED via PluginSandbox.
    //     - kind=mcp/both, http   -> add a URL+bearer MCP server to the registry.
    //     - kind=skill/both       -> drop the plugin's SKILL.md into the skills dir.
    //   applyPluginDisable: tear down the sandboxed PID / remove the MCP row.
    // Both are best-effort and audited; failures are returned to the caller.
    bool applyPluginEnable(const PluginManifest &m, QString *err);
    void applyPluginDisable(const PluginManifest &m);
    // The MCP-registry id derived for an http plugin (stable per plugin id).
    static QString pluginMcpServerId(const QString &pluginId);

    // Contract A v2 device pairing/management (surfaced in desktop Settings).
    Response handleDevicesPairStart(const Request &req);
    Response handleDevicesList(const Request &req);
    Response handleDevicesRevoke(const Request &req);
    // Mint a single-use code the Chrome/Edge extension redeems (unauthenticated,
    // localhost-only, at /control/pair?code=...) to claim the bearer + control
    // tokens — no hand-copying two secrets. Reuses the device PairingManager pool.
    Response handleExtensionPairStart(const Request &req);

    // Wave 5: nested agent desktop status + real-session take-over.
    Response handleAgentDesktopInfo(const Request &req);
    Response handleDesktopBudget(const Request &req);
    Response handleTakeOverRequest(const Request &req);
    // Esc / "stop" on the take-over overlay: cancel WHATEVER session is currently
    // driving the real screen (not necessarily the caller's), so Esc always stops it.
    Response handleTakeOverCancel(const Request &req);

    // 2FA + fingerprint cross-device unlock (FEATURE).
    //   auth.request -> mint a challenge + FCM-push every paired phone; FAIL-OPEN
    //                   {state:"approved",paired:false} when NO device is paired.
    //   auth.status  -> the current challenge state (poll fallback).
    //   auth.deny    -> mark a challenge denied + fan out.
    // (auth.approve is phone-only — handled by DeviceServer::devAuthApprove.)
    Response handleAuthRequest(const Request &req);
    Response handleAuthStatus(const Request &req);
    Response handleAuthDeny(const Request &req);
    //   auth.verify_pin -> local PIN unlock fallback (salted-hash check).
    Response handleAuthVerifyPin(const Request &req);
    // Fan an auth.event {challenge_id,state} out to every control client (clone of
    // broadcastSessionEvent) so the desktop lock-gate unlocks instantly.
    void broadcastAuthEvent(const QString &challengeId, const QString &state);
    // Fan a session.opened {session_id,title} out to every control client (clone of
    // broadcastAuthEvent) so the desktop raises/focuses + navigates to the new chat.
    void broadcastSessionOpened(const QString &sessionId, const QString &title);

    // Contract A v3: memory (HERMES_FEATURES §1).
    Response handleMemoryList(const Request &req);
    Response handleMemorySearch(const Request &req);
    Response handleMemoryAdd(const Request &req);
    Response handleMemoryEdit(const Request &req);
    Response handleMemoryRemove(const Request &req);
    // Knowledge graph (jarvis#70 phase 1): entities auto-extracted by
    // MemoryStore::add(), plus explicit graph editing/browsing.
    Response handleMemoryEntitiesList(const Request &req);
    Response handleMemoryEntityGet(const Request &req);
    Response handleMemoryLink(const Request &req);
    Response handleMemoryGraph(const Request &req);
    // Contract A v3: self-authored skills (HERMES_FEATURES §2).
    Response handleSkillsList(const Request &req);
    Response handleSkillsGet(const Request &req);
    Response handleSkillsCreate(const Request &req);
    Response handleSkillsInvoke(const Request &req);
    Response handleSkillsRemove(const Request &req);
    Response handleSkillsToday(const Request &req);
    // Lifecycle curation (jarvis#76 item 2).
    Response handleSkillsPin(const Request &req);
    Response handleSkillsListArchived(const Request &req);
    Response handleSkillsUnarchive(const Request &req);

    // Custom agents (subagents): definitions CRUD + dispatch a task to a child
    // session that runs as the agent (parent_session_id links it). agents.running
    // lists active child sessions; stop reuses session.cancel.
    Response handleAgentsList(const Request &req);
    Response handleAgentsGet(const Request &req);
    Response handleAgentsCreate(const Request &req);
    Response handleAgentsRemove(const Request &req);
    Response handleAgentsDispatch(const Request &req, bool remote = false);
    Response handleAgentsRunning(const Request &req);
    Response handleAgentsResult(const Request &req);

    // Wave 8: scheduler (cron/at) — schedule.create/list/set_enabled/remove.
    Response handleScheduleCreate(const Request &req);
    Response handleScheduleList(const Request &req);
    Response handleScheduleSetEnabled(const Request &req);
    Response handleScheduleUpdate(const Request &req);
    Response handleScheduleRemove(const Request &req);
    Response handleScheduleRunNow(const Request &req);
    Response handleScheduleWebhookToken(const Request &req);
    // TUI self-edit layout — tui.layout.list/add/edit/remove/reorder.
    Response handleTuiLayoutList(const Request &req);
    Response handleTuiLayoutAdd(const Request &req);
    Response handleTuiLayoutEdit(const Request &req);
    Response handleTuiLayoutRemove(const Request &req);
    Response handleTuiLayoutReorder(const Request &req);
    void broadcastTuiLayoutChanged();
    // Self-authored slash commands — command.list/create/remove/invoke.
    Response handleCommandList(const Request &req);
    Response handleCommandCreate(const Request &req);
    Response handleCommandRemove(const Request &req);
    Response handleCommandInvoke(const Request &req);
    // diff review actions (diff.stage/revert/commit/open_pr) — git in the
    // session's workdir via jarvis::GitOps.
    Response handleDiffStage(const Request &req);
    Response handleDiffRevert(const Request &req);
    Response handleDiffCommit(const Request &req);
    Response handleDiffOpenPr(const Request &req);
    // Outpost: remote-machine pairing + gated exec/screenshot proxied to the
    // outpost-mcp REST surface (:8798) over loopback.
    Response handleOutpostList(const Request &req);
    Response handleFleetRoute(const Request &req, const QString &sessionId);
    QJsonArray remoteFleetInventory(const SessionRow &row);
    Response handleOutpostPairStart(const Request &req);
    Response handleOutpostPairStatus(const Request &req);
    Response handleOutpostExec(const Request &req, bool remote);
    Response handleOutpostScreenshot(const Request &req);
    Response handleOutpostRevoke(const Request &req);
    // Loopback call to outpost-mcp; returns its parsed JSON body. Sets
    // *reachable=false on transport failure. `localTimeoutMs` bounds the local
    // wait — the default 60s suits the quick list/pair/screenshot/revoke calls,
    // while a long outpost.exec/install step passes a larger value (scaled off
    // the remote timeout) so the client doesn't abort work still running remotely.
    QJsonObject outpostHttp(const QString &httpMethod, const QString &path,
                            const QJsonObject &body, bool *reachable,
                            int localTimeoutMs = 60000,
                            const std::function<bool()> &authorized = {});
    // Proxmox workload manager: installs the always-on jarvisd-proxmox-agent +
    // proxmox-mcp onto a paired machine, and the status/report/restart_vm/
    // set_blocklist ops against it — every one of them is an outpost.exec
    // proxy (see execOnMachine), same as outpost.* above. handleProxmoxRestartVm
    // is the ONLY code path anywhere in this feature that runs `qm reboot` —
    // it is desktop/TUI/Web-triggered only, never called by the scheduled agent.
    Response handleOutpostInstallWorkload(const Request &req);
    Response handleProxmoxStatus(const Request &req);
    Response handleProxmoxInventory(const Request &req);
    Response handleProxmoxReport(const Request &req);
    Response handleProxmoxRestartVm(const Request &req);
    Response handleProxmoxSetBlocklist(const Request &req);
    // Lets a plain chat session ("tell the proxmox agent to...") queue a
    // free-text instruction the scheduled agent picks up and acts on next
    // tick via its own proxmox_get_directives tool — never executed here,
    // never bypasses the agent's own safety rails (blocklist/cooldown/
    // headroom/hotplug/no-restart still apply on the remote side).
    Response handleProxmoxSendDirective(const Request &req);
    // VM scout / JARVIS.md profiles / interview questions / agent tasks /
    // pinged watch rules — all outpost.exec proxies against the same host
    // files the proxmox-mcp tools use (the pve host is source of truth).
    // Free text NEVER rides inline in a shell command or a python -c string:
    // it travels base64 (answer/ask_agent) or as a base64 JSON payload file
    // (pinged_add/remove), and reply lookups fetch-then-filter daemon-side.
    Response handleProxmoxScout(const Request &req);
    Response handleProxmoxScoutStatus(const Request &req);
    Response handleProxmoxVmProfile(const Request &req);
    Response handleProxmoxQuestions(const Request &req);
    Response handleProxmoxAnswer(const Request &req);
    Response handleProxmoxAskAgent(const Request &req);
    Response handleProxmoxAgentReply(const Request &req);
    Response handleProxmoxPingedList(const Request &req);
    Response handleProxmoxPingedAdd(const Request &req);
    Response handleProxmoxPingedRemove(const Request &req);

    // --- Cindro Proxmox Dashboard: full-power operator + permission system ---
    // Installs the operator MCP (:8800) + the host-served dashboard (:8443) onto
    // a paired Proxmox host (depends on, never replaces, the workload manager).
    Response handleOutpostInstallDashboard(const Request &req);
    // proxmoxop.* verbs served BY the co-located host jarvisd (reachable from the
    // browser through the dashboard server's WS-proxy). Direct local file I/O on
    // the host's operator_policy/layout/tasks files — the SAME files the operator
    // MCP tools read/write, so the user (here) and Jarvis (via MCP) share one
    // source of truth. These are NOT outpost.exec proxies (the operator only ever
    // runs on the host).
    Response handleProxmoxOpPolicyGet(const Request &req);
    Response handleProxmoxOpPolicySet(const Request &req);
    Response handleProxmoxOpPendingList(const Request &req);
    Response handleProxmoxOpLayoutGet(const Request &req);
    Response handleProxmoxOpLayoutSet(const Request &req);
    Response handleProxmoxOpTasksList(const Request &req);
    Response handleProxmoxOpTaskCreate(const Request &req);
    Response handleProxmoxOpTaskUpdate(const Request &req);
    // Read-only proxy: call a FREE operator MCP tool (vm_list/status/node_status
    // /cluster_status/storage_list/...) directly for the dashboard's live tables,
    // WITHOUT the LLM. Mutating tools are refused here — those must go through the
    // operator chat so the permission gate applies.
    Response handleProxmoxOpTool(const Request &req);
    // The interactive permission gate the operator ApiBrain consults before each
    // tool (wired in makeBrain via ApiBrain::Options::approveTool). Returns 0 to
    // allow, 1 to deny. Free tools return immediately; "ask" blocks in a nested
    // event loop until approval.respond resolves it (mirrors the synchronous MCP
    // client). Mirrors proxmox_mcp/operator_store.py's resolver — keep in sync.
    // E08.08: async — answers via done(0 allow | 1 deny); never blocks the loop.
    void operatorGateAsync(const QString &sessionId, const QString &tool, const QJsonObject &args,
                           std::function<void(int)> done);
    void finishOperatorApproval(const QString &approvalId, int decision);
    CanonicalAction operatorAction(const QString &sessionId, const QString &tool, const QJsonObject &args);
    bool operatorExecutionAllowed(const QString &sessionId, const QString &tool, const QJsonObject &args, bool result = false);
    // Resolve a mutating tool's effect ("allow"|"ask"|"deny") from the policy
    // file; *matchOut (when non-null) gets the rule-match a subsequent "always"
    // should persist. Free tools should be filtered by operatorToolIsFree first.
    QString operatorResolveEffect(const QString &tool, const QJsonObject &args,
                                  QJsonObject *matchOut, bool *explicitAsk = nullptr);
    // Append a standing {match, effect:"allow"} rule (from an "always" answer).
    void operatorAppendAllowRule(const QJsonObject &match);
    // Reads/writes freely: reads + local board writes (mirrors FREE_TOOLS).
    static bool operatorToolIsFree(const QString &tool, const QJsonObject &args);
    // Broadcast a lightweight proxmoxop.approval frame so the Permissions page
    // updates live (the chat/side-rail already render the Contract B approval).
    void broadcastProxmoxOpApproval(const QString &sessionId, const QString &approvalId,
                                    const QString &summary, const QString &risk);
    // Deny + unblock any operator-approval gate this session is parked in. Called
    // from cancelSession/deleteSession: ApiBrain::cancel() only aborts network/MCP
    // waits, not our nested approval loop, so without this a cancelled session's
    // gate lingers until the 10-min TTL (and a follow-up prompt could resume it).
    void abortOperatorApprovals(const QString &sessionId);
    // Best-effort inbox pings for new agent questions / fired pinged events:
    // a 5-min poll over the machines in <data>/proxmox_machines.json (written
    // by install_workload, self-healed by proxmox.status ONLY — the one RPC
    // that actually verifies qm+pvesh — never by exec calls that merely
    // succeed on any machine with python3), deduped forever via
    // <data>/proxmox_seen_notifications.json. No phone.env -> silently
    // skipped; the Outpost page still shows everything.
    void pollProxmoxMailboxes();
    void registerProxmoxMachine(const QString &machine);
    void markProxmoxSeen(const QStringList &keys);
    bool phoneNotifyUser(const QString &title, const QString &message);
    // Shell out `cmd` on `machine` via outpost.exec; returns {ok,exit_code,
    // output,error} (outpost-mcp's shape). *reachable mirrors outpostHttp.
    // POSIX-shell ONLY (outpost-agent runs `cmd` under sh -c on Linux/macOS,
    // PowerShell on Windows — this helper's callers write bare sh syntax with
    // no Windows branch). Fine today: every caller (the Proxmox workload
    // manager) targets Linux-only Proxmox hosts, but don't reuse this
    // verbatim against a Windows-paired outpost machine without adding one.
    QJsonObject execOnMachine(const QString &machine, const QString &cmd,
                             double timeoutSec, bool *reachable);
    // Write `content` to `path` on `machine` (dir created 0700, file chmod'd
    // to `mode`) via base64-over-exec — sidesteps shell-quoting entirely
    // regardless of content, unlike an inline heredoc/printf. Used by
    // outpost.install_workload for config/secrets/systemd units. Same
    // POSIX-only caveat as execOnMachine (`install`/`chmod`/`base64 -d` have
    // no Windows equivalents wired up here).
    QJsonObject writeRemoteFile(const QString &machine, const QString &path,
                               const QByteArray &content, const QString &mode,
                               bool *reachable);
    // outpost-mcp's listening port. OUTPOST_MCP_PORT env override (mirrors
    // outpost_mcp/config.py's port()) wins; else the default 8798.
    static QString outpostPort();
    QString diffWorkdirFor(const QString &sessionId) const;
    // Wave 8: audit log surface.
    Response handleAuditList(const Request &req);

    // Fire a scheduled job: create a session + send its prompt (Scheduler's
    // FireFn). Returns the new session id (empty on failure).
    QString fireScheduledJob(const ScheduleRow &row);
    std::optional<QString> enqueueScheduleOccurrence(const ScheduleRow &row);
    QString scheduleTimeZone() const;
    QJsonObject coreClock(const QString &sid = {}) const;

    // PROMPT-INJECTION GATING (BUILD_SPEC). Scan a user turn / page text for an
    // ApiBrain session; if risky, emit an 'approval' NormalizedBrainEvent, audit
    // it, notify, and return true (caller BLOCKS the turn until approval). For
    // CLI brains this only audits (they run their own tool loop). `text` is the
    // user's turn (+ any screenshot/page text the daemon can see).
    bool gateForInjection(const QString &sessionId, const QString &brain,
                          const QString &text);

    // The Mistral bearer for the Voxtral voice proxy: the SettingsStore "mistral"
    // secret (loaded from ~/.config/jarvis/mistral_api_key on start). Empty when
    // unconfigured (voice handlers then return an error).
    QString mistralKey() const;

    // Create + wire a brain for a session row. Returns nullptr on unknown brain.
    // `agentMcpOverrides` (args non-empty for coworker+agent) replaces the
    // global computer-use override with the per-session nested-desktop engine,
    // and carries the bearer env vars for the codex child.
    void loadSessionProfile(const SessionRow &row);
    bool brainCanUseDesktop(const SessionRow &row);
    Brain *makeBrain(const SessionRow &row, const QString &cwdOverride);

    AgentDesktopInfo ensureAgentDesktop(const QString &sessionId, QString *err);
    QString agentDesktopDomain(const QString &sessionId);
    QString persistentDesktopBot(const QString &sessionId, const QString &domain);
    void revalidateAgentDesktopBindings();
    QSet<QString> m_explicitServerDesktops;
    void provisionAutoComputerDesktop(const SessionRow &row);

    // Memory injection (HERMES_FEATURES §1), applied for ALL brains:
    //   - prefetchMemoryBlock: top-k relevant memories rendered as a prompt
    //     block to PREPEND before the user's text on each turn.
    //   - syncTurnMemory: after a turn, persist a salient fact (best-effort
    //     heuristic) so memory grows even when the model doesn't call the tool.
    QString prefetchMemoryBlock(const QString &query);
    void syncTurnMemory(const QString &sessionId, const QString &userText);

    // First line of the policy preamble: explicitly states the assistant's
    // name/identity (Settings' assistant_name, default "Cindro"). CLI-shelled
    // brains (claude/codex) have no other system-prompt-level identity
    // establishment — see the doc comment at the definition for why this was
    // added (2026-07-17 live-tested regression).
    // Soft permission policy injected into the co-work preamble. Auto-ranks
    // tools high/medium/low by capability and tells the model to call ask_user
    // before acting at/above the user's configured permission_level. Returns a
    // clause to append after the co-work guide (empty when level == "low" and
    // no HIGH-risk confirm is wanted — but we always confirm the worst).
    // `tools` is the session's real tools/list (promptToolNames): a clause
    // names a tool only when the session has it.
    QString permissionPolicyClause(const QSet<QString> &tools) const;
    // Soft behavioral clause for the current agent_mode (plan/build/coworker),
    // appended to the co-work preamble right after permissionPolicyClause().
    // Empty for the balanced "coworker" default (the guide already covers it).
    QString modePolicyClause(const QSet<QString> &tools) const;
    // Clause advertising the self-initiated Plan Mode entry path
    // (enter_plan_mode/exit_plan_mode), independent of the current agent_mode.
    // Sent only to sessions whose catalog has the plan tools.
    QString planToolsClause() const;
    // Prompts must never name a tool the session lacks
    // (scripts/prompt_catalog_smoke.py). The names in this session's
    // tools/list; empty when the session has no Cindro tools at all.
    QSet<QString> promptToolNames(const QString &sid);
    // True when `tool` is listed, bare or as "<server>__<tool>".
    static bool offersTool(const QSet<QString> &tools, const QString &tool);
    // `text` without the sentences that name a tool this session lacks: not in
    // `tools` (its gateway catalog) and, when `engine` (a laptop session's
    // brain is given the engine directly), not an engine tool either.
    static QString withoutUnavailableTools(const QString &text, const QSet<QString> &tools, bool engine);

    // Render the base system block (memory) injected into ApiBrain's system
    // prompt at session.create time.
    QString memorySystemBlock();

    // Resolve a connector env value (a "secret:<key>" reference or a literal)
    // to the concrete value to inject into a brain's stdio MCP environment.
    // "secret:<key>" -> SettingsStore.apiKey(<key>); anything else is returned
    // as-is. Empty when the secret is unset (so a placeholder connector injects
    // nothing). Used by the codex + claude stdio env builders.
    QString resolveConnectorEnv(const QString &valueOrRef) const;

    Config m_config;
    QString m_controlToken;   // ADMIN token
    QString m_engineToken;    // E44.01 engine (restricted) token
    // Control clients authenticated with the ENGINE token. Anything not in
    // m_adminClients is treated as engine scope (fail closed).
    QSet<QWebSocket *> m_adminClients;
    QString m_currentActor;   // E44.02, see ActorScope
    QString m_lastError;

    QWebSocketServer *m_wsServer = nullptr;
    SessionStore m_store;

    // Contract A v2 domain stores/registries. SettingsStore owns config.toml
    // prefs + secrets.json; the registries wrap the SessionStore SQLite tables
    // and own the non-storage behavior (real MCP test, codex injection, catalog
    // parsing). Created in start() once m_store is open.
    SettingsStore m_settings;
    VoiceLibrary m_voiceLib; // named cloned-voice library (manifest + clips)
    bool m_configuringSpeech = false;
    // Cross-platform self-update: runs packaging/update.sh / windows/update.ps1
    // and parses their JSON. A QTimer re-checks `main` on the auto_update interval
    // and NOTIFIES on "behind" (never auto-applies). Configured in start().
    Updater m_updater;
    // Live-widget viewer leases (who is watching which live widget) — gates the
    // engine's live-widget supervisor so an unwatched widget stops doing work.
    WidgetLeaseRegistry m_widgetLeases;
    // TUI custom-page layout (Jarvis self-edits terminal pages via tui.layout.*).
    jarvis::TuiLayoutStore m_tuiLayoutStore;
    // Self-authored slash commands (command.* verbs) — mirrors SkillStore.
    jarvis::CommandStore m_commandStore;
    std::unique_ptr<McpRegistry> m_mcp;
    std::unique_ptr<PluginRegistry> m_plugins;
    // Wave 7: sandboxed launcher for kind=mcp/both stdio plugins (systemd-run
    // --user --scope, confined by the plugin's granted permissions; teardown by
    // PID). Tracks live plugin PIDs for the lifetime of the daemon.
    PluginSandbox m_sandbox;

    // Contract C shared machinery: paired-device store + daemon ed25519
    // identity, short-lived pairing codes, and the FCM push sender. Owned here
    // and reused by the DeviceServer.
    DeviceRegistry m_deviceReg;
    PairingManager m_pairing;
    // 2FA + fingerprint cross-device unlock: in-memory, TTL~120s challenges minted
    // by auth.request, approved by a paired phone (possession+biometric).
    AuthChallengeStore m_authChallenges;
    std::unique_ptr<FcmSender> m_fcm;
    // Set by DeviceServer: true iff a phone is connected + authed over the device WS.
    std::function<bool()> m_authedDeviceProbe;
    // Epoch-ms until which a desktop unlock is auto-approved (granted by a deliberate
    // phone-app action). 0 = no grace.
    qint64 m_deviceAuthGraceUntil = 0;
    // Brute-force throttle for the desktop unlock PIN (handleAuthVerifyPin only):
    // after kPinMaxAttempts consecutive wrong PINs, further attempts are refused
    // ('locked_out') for an escalating backoff window. A correct PIN resets both.
    static constexpr int kPinMaxAttempts = 5;
    static constexpr qint64 kPinMaxBackoffMs = 5 * 60 * 1000; // 5 min cap
    int m_pinFailCount = 0;
    qint64 m_pinLockedUntilMs = 0;

    // Model-generated session titles: a cheap async Mistral chat call names the
    // session from its first user message (replaces the truncated placeholder).
    QNetworkAccessManager *m_titleNam = nullptr;
    QSet<QString> m_titleGenStarted;   // fire once per session
    void generateSessionTitle(const QString &sessionId, const QString &seed);

    // Post-turn self-improvement review (jarvis#76 item 8): a cheap async model
    // call after each top-level turn that may persist ONE reusable fact to
    // long-term memory. Opt-in via the self_improve setting; never blocks.
    QNetworkAccessManager *m_reviewNam = nullptr;
    void firePostTurnReview(const QString &sessionId);

    // Live model catalogs for the CLI brains (codex/claude), fetched from the
    // CLI/account itself instead of relying solely on modelsForBrain()'s
    // hardcoded baseline. Async + TTL-cached so a slow/hung fetch never blocks
    // this single-threaded event loop (which also pumps every connected
    // brain's process I/O) — handleModelList() always answers from whatever's
    // currently cached and kicks a background refresh when stale.
    struct ModelCatalogEntry {
        QJsonArray models;
        qint64 fetchedAtMs = 0;
        bool lastFetchFailed = false;
        bool fetchInFlight = false;
        QJsonArray capabilities;
        QJsonArray pendingModels, pendingCapabilities;
        int pages = 0;
        QString detail;
    };
    QHash<QString, ModelCatalogEntry> m_liveModelCache; // key: brain ("codex"/"claude")
    QNetworkAccessManager *m_modelCatalogNam = nullptr;
    // Kicks an async refresh for `brain` if the cache is stale (or force-cleared
    // via handleModelList's `force` param) and no fetch is already in flight.
    // No-op for brains without a live source (currently only codex/claude).
    void refreshLiveModelCatalog(const QString &brain);
    void fetchCodexModelCatalog();
    void fetchClaudeModelCatalog();
    void fetchApiModelCatalog(const QString &provider);
    void receiveCodexModelCatalog(const QJsonObject &result, const QString &error);
    QJsonObject reviewerModels(bool refresh);
    QString judgeCredential() const;
    QString judgeAuthenticationFingerprint() const;
    QString reviewerConnectionId(const JudgeProfile &profile) const;
    void runCoreClaudeJudge(const JudgeProfile &profile, const QString &system, const QString &payload,
        std::function<void(const JudgeVerdict &)> done);
    void runCodexJudge(const JudgeProfile &profile, const QString &system, const QString &payload,
        std::function<void(const JudgeVerdict &)> done);
    // Records a completed fetch's outcome. On failure the PREVIOUS good
    // `models` are kept (only `lastFetchFailed`/`fetchedAtMs` change) so a
    // transient hiccup degrades to a short retry cooldown, not a reverted list.
    void storeLiveModelCatalog(const QString &brain, const QJsonArray &models, bool ok,
        const QJsonArray &capabilities = {});
    // modelsForBrain(brain)'s static baseline with the cached live catalog
    // appended (case/whitespace-insensitive dedup) — live entries are never
    // prepended, so firstModelForBrain()'s default-model pick is unaffected by
    // what happens to be in the live cache at any given moment.
    QJsonArray mergedModelsForBrain(const QString &brain) const;
    // Reads the Claude Code OAuth access token the CLI itself already stores,
    // trying CLAUDE_CONFIG_DIR / ~/.claude / ~/.claude-secondary in that order
    // (mirrors ClaudeBrain's own config-dir resolution and the dual-account
    // setup AGENTS.md documents). Empty when no session is logged in anywhere.
    QString claudeOauthAccessToken() const;
    // Cross-brain-mismatch guard: a session's stored model must be valid for
    // ITS brain (a stale claude model id sent to codex crashes the CLI). Reads
    // mergedModelsForBrain() — never triggers a fetch itself, since this runs
    // on the hot session-creation/resume path.
    QString coerceModelForBrain(const QString &brain, const QString &model);

    // Wave 5 intelligence backend: Jarvis-level long-term memory (SQLite+FTS5)
    // and self-authored skills. Memory is prefetched/injected before every brain
    // turn and synced after; skills are invokable + self-authoring.
    MemoryStore m_memory;
    SkillStore m_skills;
    // Custom agents (subagents): user/model-defined AGENT.md files. A dispatched
    // agent runs as a child session; its system prompt is injected on turn 1.
    AgentStore m_agents;
    // Claude-Code-style lifecycle hooks. HookStore loads ~/.config/jarvis/hooks.json
    // and fires per event (UserPromptSubmit can block/inject; tool/Stop/Notification
    // are observational). m_hookSessionContext holds SessionStart additionalContext
    // until the session's first turn drains it.
    HookStore m_hooks;
    QHash<QString, QString> m_hookSessionContext;
    // Trust policies (jarvis#71): daemon-side CRUD over the same
    // trust_policies.json the engine's tool gate enforces.
    TrustPolicyStore m_trustPolicies;
    // Phone-scoped capability policy ("what Cindro may do over the phone"):
    // consulted by handlePhoneMcp's deny-gate + surfaced via phone.policy.*.
    PhonePolicyStore m_phonePolicies;
    // Seed the built-in "internal_docs" capability-catalog skill (once).
    void seedInternalDocsSkill();
    // Seed the built-in "phone" skill — the playbook for calling/texting the user
    // and answering when they call/text in. Re-seeds on a version marker bump.
    void seedPhoneSkill();
    // Seed the built-in "planning" skill — Plan Mode methodology (research-first,
    // subagent fan-out, present_plan). Re-seeds on a version marker bump.
    void seedPlanningSkill();
    // Seed the native phone subsystem's MCP endpoint (call_user / notify_user /
    // twilio_* etc.) into the brain's registry from ~/.config/jarvis/phone.env, if
    // present. Idempotent; no-op when the phone isn't set up.
    void seedPhoneMcp();

    // Wave 8 co-worker ops backend: cron/at scheduler (fires session.create+send
    // via a QTimer tick), the audit log (every tool/action with risk), the
    // injection gate's notifier. All share the same jarvis.db file via
    // distinct connection names.
    Scheduler m_scheduler;
    AuditLog m_audit;
    // Durable kanban work queue (jarvis#76 item 7): store + dispatcher loop.
    // Worker sessions are tracked so turn-end resolves their item, tick
    // heartbeats prove liveness, and a daemon restart reclaims orphans.
    static constexpr int kMaxQueueWorkers = 2;
    static constexpr qint64 kQueueStaleMs = 3 * 60 * 1000;
    KanbanStore m_kanban;
    // E05.03: persisted approvals (first-valid-wins); E05.02: global event log +
    // request_id idempotency.
    ApprovalStore m_approvalStore;
    ActionStore m_actions{m_approvalStore};
    std::unique_ptr<QLockFile> m_actionLock;
    // E10: approval keys, the recovery PIN, per-approval challenges + used nonces.
    ApprovalKeyStore m_approvalKeys;
    // E11: trust domains, scoped kill switches, pre-change snapshots.
    TrustDomainStore m_domains;
    KillSwitchStore m_kills;
    SnapshotStore m_snapshots;
    Response dispatchSecurity(const Request &req);
    void applyKillSwitch(const QString &scope, const QString &id);
    QJsonObject stopReconciliation();
    int auditIngest(const QString &source, const QString &path, QString *err);
    QHash<QString, qint64> m_ingestOffsets; // source path -> bytes already ingested
    // E09: intents, the judge, the constitution.
    ConstitutionStore m_constitution;
    std::optional<JudgeProfile> m_judgeProfile;
    QHash<QString, JudgeVerdict> m_judgeCache;          // hash:rev:intent -> verdict
    QHash<QString, qint64> m_judgeCachedAt;
    QSet<QString> m_judgeInflight;
    QHash<QString, QList<std::function<void()>>> m_judgeReplies;
    QHash<QString, int> m_judgeDenials;
    QString m_judgeConfigError;
    JudgeVerdict m_judgeLastResult;
    int m_judgeCalls = 0;
    int m_judgeGeneration = 0;
    bool m_judgeChecking = false;
    bool m_judgeEvaluating = false;
    QJsonObject m_judgeEvalProgress;
    QString m_judgeUsageDay;
    int m_judgeDailyCalls = 0;
    qint64 m_judgeDailyTokens = 0;
    double m_judgeDailyCostUsd = 0;
    qint64 m_judgeLastCheckedAt = 0;
    QString m_judgeLastDevice;
    QString m_judgeLastError;
    bool m_judgeLegacyCredential = false;
    void saveIntents();
    void loadIntents();
    QHash<QString, IntentEnvelope> m_intents;           // session -> envelope
    // A talker chat's latest signed USER record (never authority: only its
    // history, omission count and truncated flag are read). A turn that is not
    // the user's (a check-in, a phone bridge line) or an expired intent must
    // not wipe what the chat's record says is missing (noteIntent).
    QHash<QString, IntentEnvelope> m_talkerChains;
    QHash<QString, QString> m_sessionSchedule;          // session -> schedule id (unattended)
    struct JudgeWait {
        std::function<void(const JudgeVerdict &)> done;
        QTimer *timer = nullptr;
        QString deviceId;
    };
    QHash<QString, JudgeWait> m_judgeLaptopWaits;       // request id -> waiter
    QJsonObject m_judgeEval;                            // last eval report
    QJsonObject m_judgeActivation; // signed authority, separate from test results
    QHash<QString, QJsonArray> m_judgeEvaluationRules; // compiled synthetic sessions only
    void startJudgeEvaluation();
    void prepareJudgeEvaluationCase(const QJsonObject &test, const QString &sessionId,
                                    CanonicalAction &action, Decision &decision);
    QString judgeBudgetUnavailable() const;
    bool judgeEvaluationCurrent() const;
    bool judgeActivationValid() const;
    // E24 gateway state.
    class QTcpServer *m_gatewayServer = nullptr;
    int m_gatewayPort = 0;
    QHash<QString, QString> m_gatewayTokens;            // token -> session id (audience)
    QHash<QString, QString> m_gatewayTokenBySession;
    QHash<QString, QJsonObject> m_sessionDiagnostics;
    // Per session: gateway tools whose own schema already defines `status`
    // (forwarded as-is instead of being stripped; see ToolStatus).
    QHash<QString, QSet<QString>> m_statusOwnerTools;
    // Raw tools before ToolStatus. `discover` false (prompt building) never
    // probes an upstream (no process spawn, no network, no nested event loop,
    // no pin/quarantine bookkeeping): discovered tools come from the session's
    // last tools/list, or the approved pins before its first listing.
    QJsonArray gatewayCatalog(const SessionRow &row, bool talker, bool discover = true);
    // Names in each session's last tools/list (gatewayHandle).
    QHash<QString, QSet<QString>> m_lastListedTools;
    // Why gatewayHandle refuses every Cindro tool in this session (empty when
    // it does not). promptToolNames mirrors it.
    QString gatewayRefusal(const QString &sessionId);
    static QSet<QString> statusOwners(const QJsonArray &tools);
    // Talker/worker architecture (docs/TALKER_WORKER.md).
    JobStore m_jobs;
    QHash<QString, QList<qint64>> m_talkerInflight; // talker sid -> chat_events in its running turn
    QSet<QString> m_talkerSilentTurn;               // the next sendToSession adds no user bubble
    QHash<QString, int> m_talkerToolCalls;          // talker sid -> tool calls this turn
    QHash<QString, QList<qint64>> m_talkerInflightUser; // the user_message subset of m_talkerInflight
    QSet<QString> m_talkerTurnErrored;              // the talker's running turn reported an error
    QHash<qint64, int> m_talkerEventAttempts;       // chat_event id -> talker turns that did not finish it
    // Set only while drainTalker calls sendToSession: the user's own lines,
    // the only text allowed to become user intent (empty = keep the intent).
    QHash<QString, QString> m_talkerTurnIntent;
    QString m_pendingJobDispatch;                   // job id start_job is dispatching a worker for
    // Talker sid -> the images that came with the user's latest message (only
    // files under attachments/<sid>/); each user turn replaces them.
    QHash<QString, QStringList> m_talkerImages;
    // Talkers whose running turn carries the user's own words: only such a turn
    // may hand m_talkerImages to a job. Cleared at the turn's end.
    QSet<QString> m_talkerUserWords;
    QStringList m_pendingJobImages;                 // images start_job passes to the worker it dispatches
    // CLI coding workers (ControlServerCoding.cpp)
    struct CodingDevice {
        QJsonArray agents;            // the laptop's latest agents snapshot
        QJsonArray sessions;          // the laptop's latest sessions snapshot
        bool sessionsKnown = false;
        qint64 windowStart = 0;       // event rate limit
        int windowEvents = 0;
    };
    QHash<QString, CodingDevice> m_codingDevices;
    struct CodingPermission {
        QString requestId, sessionId, summary;
        qint64 raisedAt = 0;
    };
    QHash<QString, CodingPermission> m_codingPermissions;   // job id -> the open CLI permission prompt
    QHash<QString, QStringList> m_codingTails;             // job id -> the last terminal lines
    // A laptop call Core waits on: its outcome, and (once) the approval it
    // waits for, so Settings can show that card on the row.
    struct CodingWaiter {
        std::function<void(const Response &)> done;
        std::function<void(const QString &approvalId)> awaiting;
        bool announced = false;
    };
    QHash<QString, CodingWaiter> m_codingCalls;            // action id -> waiter
    // coding.install / coding.login run under a one-off task of their own (see
    // beginCodingSetupScope); what the bot's conversation had before comes back
    // when the call is over.
    struct CodingSetupScope {
        QString intentId;
        std::optional<IntentEnvelope> intent, actionIntent;
        std::optional<QString> task, objective, origin;
    };
    QHash<QString, CodingSetupScope> m_codingSetupScopes;  // bot session -> the scope in force
    QHash<QString, qint64> m_codingCardsShown;             // session|need|device|agent -> last shown
    QHash<QString, qint64> m_talkerUserAt;                 // talker session -> last user message
    QHash<QString, QString> m_talkerUserText;              // talker session -> that message's text
    bool m_codingInternalCall = false;
    Response handleSessionDiagnostics(const Request &req);
    bool localProviderHost() const;
    bool hostsDeviceProviders() const;
    QString localProviderOwnerId() const;
    mutable QString m_localProviderOwner;
    Response localProviderOwner(const Request &req);
    QJsonObject m_botTargets;                           // bot id -> {device_id, environment, label}
    void loadBotTargets();
    bool saveBotTargets();
    void applyDefaultRemoteTarget(const SessionRow &row);
    Response handleBotDefaultTarget(const Request &req);
    QJsonObject m_toolPins;                             // "server/tool" -> {schema_hash, approved_at, state}
    void startGateway();
    void onGatewayConnection();
    void notifyGatewayToolsChanged(const QString &sessionId = {});
    QHash<QString, QList<QPointer<QTcpSocket>>> m_gatewaySubscribers;
    struct GatewayHttpSession {
        QString token;
        qint64 lastSeen = 0;
        QList<QPointer<QTcpSocket>> streams;
    };
    QHash<QString, GatewayHttpSession> m_gatewayHttpSessions;
    QJsonObject gatewayHandle(const QString &sessionId, const QJsonObject &rpc,
                              const std::function<void(const QJsonObject &)> &reply,
                              const ApprovalRow *continuation = nullptr);
    McpServerRow resolveMcpUpstream(McpServerRow server) const;
    std::optional<McpServerRow> gatewayDesktop(const QString &sessionId, const QString &key);
    bool authorizeDesktopNetwork(const QString &sid, const QUrl &url, const CanonicalAction &basis);
    QByteArray desktopEngineGrant(const QString &sid, const QString &tool, const QJsonObject &args, const QJsonObject &context = {}) const;
    void ensureGatewayDesktopAsync(const QString &sessionId, std::function<void(bool, const QString &)> done);
    Response callGatewayDesktop(const SessionRow &row, const QString &tool, QJsonObject args,
                                const std::function<void(const Response &)> &complete,
                                const ActionRow *execution = nullptr, const QJsonObject *context = nullptr);
    void gatewayDesktopRpc(const QString &sid, const QString &tool, const QJsonObject &args,
                           const QString &actionId, const std::function<void(const Response &)> &complete, const QJsonObject &browserContext = {});
    QJsonArray desktopToolMatrix();
    QStringList missingDesktopToolDependencies(const QJsonObject &tool) const;
    void checkDesktopToolDependencies();
    void releaseDesktopTaskInput(const QString &sid, const QJsonObject &owner = {});
    Response callGatewayPhoneTool(const SessionRow &row, const QString &tool, const QJsonObject &args, const ActionRow *execution = nullptr,
                                  const std::function<void(const Response &)> &complete = {});
    Response callGatewayWorkerTool(const SessionRow &row, const QString &tool, const QJsonObject &args,
                                   const ActionRow *execution = nullptr,
                                   const std::function<void(const Response &)> &complete = {});
    QHash<QString, std::function<void()>> m_desktopCallCancels;
    QHash<QString, QString> m_desktopCallSessions;
    QHash<QString, QJsonObject> m_desktopTaskOrigins;
    QHash<QString, QJsonObject> m_desktopInputScopes;
    QStringList m_missingDesktopToolDependencies;
    bool gatewayTeamAllowed(const SessionRow &row);
    bool isManagedNativeWorker(const SessionRow &row) const;
    QString nativeCompanionId(const SessionRow &row);
    std::optional<BotRow> nativeWorkerParent(const SessionRow &row);
    // The chat's bot a worker session acts for: the worker belongs to that
    // bot, the chat is the bot's standing chat, nothing is killed, and both
    // run in the same desktop domain. Shared by nativeWorkerParent and the
    // device fallback in deviceBotFor, so the two never disagree.
    std::optional<BotRow> workerParentBot(const SessionRow &row, const QString &chatSessionId);
    Decision nativeWorkerParentPolicy(const SessionRow &row, const BotRow &parent, CanonicalAction action);
    std::optional<WorkspaceRoot> nativeWorkerWorkspace(const SessionRow &row, WorkspaceAccess access);
    bool localWorkspaceSession(const SessionRow &row);
    QString localWorkspacePrincipal(const SessionRow &row);
    std::optional<WorkspaceRoot> localWorkspaceRoot(const SessionRow &row, WorkspaceAccess access);
    QString localWorkspaceRootIdentity(const SessionRow &row);
    QString localWorkspaceDomain(const SessionRow &row);
    bool bindLocalWorkspace(const SessionRow &row, const QString &directory, QString *error);
    Response handleSessionWorkspace(const Request &req);
    Response dispatchLocalWorkspace(const SessionRow &row, const Request &req);
    QJsonObject localWorkspaceBinding(const SessionRow &row);
    bool loadLocalWorkspaceBindings();
    QJsonObject m_localWorkspaceBindings;
    bool m_localWorkspaceBindingsLoaded = false;
    Response dispatchBrainTeam(const QString &sessionId, const QString &tool, const QJsonObject &args);
    QJsonArray gatewayTools(const QString &sessionId, bool discover = true);
    struct LiveDeviceProvider {
        QString generation;
        QJsonObject report;
        qint64 lastSeen = 0;
        std::function<bool(const QJsonObject &)> send;
        std::function<void()> close;
        qint64 lastReport = 0;
        bool receiptsReceived = false;
    };
    struct RemoteDeviceCall {
        QString deviceId, generation, digest;
        std::function<void(const Response &)> complete;
        qint64 lastProgress = 0;
    };
    QHash<QString, LiveDeviceProvider> m_deviceProviders;
    QHash<QString, RemoteDeviceCall> m_remoteCalls; // keyed by durable Action ID
    QHash<QString, QByteArray> m_remoteActionImages; // transient, verified PNGs only
    QByteArray takeRemoteActionImage(const QString &sessionId, const QString &actionId);
    void revokeRemoteLeases(const QString &deviceId = {}, const QString &sessionId = {});
    QJsonArray remoteDeviceTools(const SessionRow &row);
    QJsonArray selectedRemoteDeviceTools(const SessionRow &row);
    // Per-turn device tools (docs/TALKER_WORKER.md "Device tools"): every
    // granted, online, pinned and lent device tool as <device>__<tool>.
    struct FlatDeviceRoute { QString deviceId; QString environment; QString tool; };
    std::optional<BotRow> deviceBotFor(const SessionRow &row);
    QJsonArray flatDeviceTools(const SessionRow &row);
    // What a talker's jobs can use on devices shared with its bot (not coding
    // agents): [{name, environments: [{id, label}]}], from the live inventory.
    QJsonArray sharedDevicesFor(const SessionRow &talker);
    // A shared device tool a session may be offered: available, lent, not a
    // remote-control tool, and not denied by policy for this session.
    bool deviceToolOffered(const SessionRow &row, const QString &deviceId, const QString &environmentId,
                           const QJsonObject &tool, const DeviceLend &lend);
    QString sharedDevicesLine(const SessionRow &talker);
    QJsonObject jobApprovalWait(const JobRow &job);
    Response callFlatDeviceTool(const SessionRow &row, const QString &name, const QJsonObject &args,
                                const std::function<void(const Response &)> &complete);
    QHash<QString, QHash<QString, FlatDeviceRoute>> m_flatDeviceRoutes;
    // Per session: device id -> its flat-name prefix, fixed the first time the
    // session sees the device. A name never moves to another device, even
    // when its device goes offline and a same-named one remains.
    QHash<QString, QHash<QString, QString>> m_flatDevicePrefixes;
    static bool isGatewayGroupPrefix(const QString &prefix);
    bool m_flatDeviceCall = false;
    void releaseRemoteTarget(const SessionRow &row);
    Decision decideRemoteDeviceOperation(const CanonicalAction &transport, const QString &sessionId,
                                         bool dryRun, bool *judgePending = nullptr);
    static QString desktopPolicyName(QString tool);
    QJsonArray remoteDeviceInventory(const SessionRow *row = nullptr);
    Response approveDeviceProvider(const Request &req);
    Response configureOwnDeviceProvider(const Request &req);
    bool providerOwnerAvailable(const QString &deviceId) const;
    QString remoteDeviceGrant(const SessionRow &row, const QString &deviceId);
    QJsonObject remoteDeviceEnvironment(const QJsonObject &report, const QString &environment) const;
    Response callRemoteDevice(const SessionRow &row, const QString &tool, QJsonObject args,
                              const ActionRow *execution = nullptr,
                              const std::function<void(const Response &)> &complete = {});
    bool remoteDeviceResultAllowed(const ActionRow &action);
    void revokeRemoteCalls(const QString &deviceId = {}, const QString &sessionId = {});
    void remoteDeviceChanged(const QString &deviceId);
    bool sendRemoteCancel(const QString &actionId);
    QJsonArray nativeToolsForSession(const SessionRow &row);
    QJsonArray nativeToolMatrix();
    static QJsonObject redactNativeToolResult(const QJsonObject &result);
    QString nativeToolPrerequisite(const SessionRow &row, const QString &family,
                                   bool executive, const QString &scope);
    CanonicalAction nativeToolAction(const SessionRow &row, const QString &name, const QJsonObject &args);
    struct WorkspaceRecipeCapture {
        QString rootId;
        QString rootPath;
        QString owner;
        QString policyHash;
        QString digest;
        QString error;
        std::shared_ptr<QTemporaryDir> snapshot;
    };
    Response callNativeTool(const SessionRow &row, const QString &name, QJsonObject args,
                            const std::function<void(const Response &)> &complete,
                            const ActionRow *execution = nullptr, bool judgeRetried = false, qint64 receivedAtMs = 0,
                            const std::shared_ptr<WorkspaceRecipeCapture> &capture = {});
    void captureWorkspaceRecipe(const WorkspaceRoot &workspace, const CanonicalAction &action, const QString &sid,
                                bool materialize,
                                const std::function<void(const std::shared_ptr<WorkspaceRecipeCapture> &)> &ready);
    Response runWorkspaceRecipe(const ActionRow &action, const QJsonObject &args, const QString &root,
                                const std::shared_ptr<QTemporaryDir> &snapshot,
                                const std::function<void(const Response &)> &complete);
    struct GitHubPublication;
    Response prepareGitHubChanges(const SessionRow &row, CanonicalAction &action, bool includeContents);
    Response publishGitHubChanges(const ActionRow &action, const CanonicalAction &canonical, const QJsonArray &files,
                                  const std::function<void(const Response &)> &complete);
    void advanceGitHubPublication(const std::shared_ptr<GitHubPublication> &run);
    QString workspaceRecipeReadPolicyHash();
    Response requestNativeAction(const SessionRow &row, const QString &tool, const QString &label,
                                 const QJsonObject &args, const CanonicalAction &action,
                                 const Decision &decision, const QString &continuation, bool approvalRequired,
                                 const QJsonObject &changes, bool privateResult, const QString &requestHash);
    Response dispatchActions(const Request &req, const QString &nativeSession = {});
    void pumpActions();
    void scheduleActionPump();
    void publishAction(const ActionRow &action);
    void finishAction(const QString &id, const Response &result, int persistRetry = 0);
    QJsonObject actionForWorker(const ActionRow &action);
    bool claimNativeAction(const ActionRow &action, const QJsonObject &dispatchBinding = {});
    void cancelActionTask(const QString &sessionId);
    bool sendStructuredTurn(const QString &sessionId, const QJsonArray &events, QString *error = nullptr);
    bool enqueueStructuredEvent(const QString &sessionId, const QString &eventId, const QJsonObject &event);
    bool structuredTurnReady(const QString &sessionId) const;
    void finishStructuredTurn(const QString &sessionId);
    QHash<QString, QString> m_actionTasks;
    QHash<QString, QString> m_actionObjectives;
    QHash<QString, QString> m_actionOrigins;
    QHash<QString, IntentEnvelope> m_actionIntent;
    QHash<QString, QJsonArray> m_structuredTurnEvents;
    QSet<QString> m_structuredTurnErrors;
    QSet<QString> m_runningActions;
    QString m_runningWorkspaceRecipe;
    int m_workspaceRecipeCaptures = 0;
    bool m_actionPumpScheduled = false;
    bool m_actionPumpActive = false;
    bool m_actionRecoveryDone = false;
    qint64 m_nextActionMaintenance = 0;
    void runApprovalExecution(const QString &id);
    void finishApprovalExecution(const QString &id, const Response &result);
    void publishApprovalExecution(const ApprovalRow &row, const QString &state);
    QString approvalRequestHash(const QString &sessionId, const QString &tool, const QJsonObject &args);
    std::optional<ApprovalRow> recentApprovalExecution(const QString &sessionId, const QString &requestHash,
                                                       const QString &actionHash);
    Response renderChatWidget(const SessionRow &row, const QJsonObject &args);
    Response shareDesktopScreenshot(const SessionRow &row, const QJsonObject &args, const McpCallResult *capture = nullptr);
    void updateChatWidgetViews();
    QJsonValue coreWidgetMetric(const QString &metric);
    QJsonObject coreResourceSummary();
    void loadToolPins();
    bool saveToolPins();
    Response dispatchGateway(const Request &req);
    // E12: the model-blind vault + browser profiles.
    VaultStore m_vault;
    BrowserProfileStore m_profiles;
    QHash<QString, qint64> m_vaultLoginAt;              // session -> last fill (frame blackout)
    QHash<QString, QString> m_vaultApprovals;           // session|origin -> approval id
    Response dispatchVault(const Request &req);
    void vaultFillAsync(const QString &profileDir, const VaultEntry &e, const QString &password,
                        std::function<void(bool, const QString &)> done);
    QString sessionBot(const QString &sessionId);
    QString judgeKey(const QString &actionHash, int rev, const QString &sessionId);
    bool authenticIntent(const IntentEnvelope &intent) const;
    IntentEnvelope effectiveIntent(const QString &sessionId);
    bool judgePending(const QString &key) const;
    Response deferSecurityReview(const QString &key, const QString &sessionId,
                                 const std::function<void(const Response &)> &complete,
                                 const std::function<Response()> &retry);
    void delegateIntent(const QString &parentSession, const QString &childSession, const QString &jobId = QString());
    // A new user turn in a talker chat: re-sign its running jobs onto it (see ControlServer.cpp).
    void carryTalkerJobs(const QString &talkerSid, const IntentEnvelope &previous);
    bool talkerTurnTrusted(const QString &talkerSid, const IntentEnvelope &turn) const;
    bool userClientActor(const QString &actor);
    void releaseHeldTalkerTurn(const QString &sid);
    QString judgeUnavailableReason() const;
    QString judgeUnavailable(QString *laptopDevice = nullptr) const;
    QJsonObject judgeStatus() const;
    QString judgeCredentialSlot() const;
    void resetJudgeHealth();
    void runJudge(const CanonicalAction &a, const Decision &d, const QString &sessionId,
                  std::function<void(const JudgeVerdict &)> done);
    void noteIntent(const QString &sessionId, const QString &text, const QString &trigger,
                    const QString &scheduleId = QString(), bool replaceTaskScope = false);
    Response dispatchJudge(const Request &req);
    void loadJudgeState();
    bool saveJudgeState();
    std::unique_ptr<RecoveryPin> m_recoveryPin;
    QHash<QString, ApprovalChallenge> m_challenges;
    QSet<QString> m_usedApprovalNonces;
    QHash<QString, QString> m_keyEnrolNonce; // device id -> enrolment nonce
    QString m_lastApprovalScope;             // scope the last authorized allow carried
    bool authorizeApproval(const QString &approvalId, const QJsonObject &auth,
                           QString *code, QString *err);
    Response handleRecoveryPin(const Request &req);
    Response handleApprovalPending(const Request &req);
    // E04.04 per-device lend settings; E04.02 live device state (filled by the
    // device channel's hello/heartbeat; read by the TaskRouter).
    LendPolicyStore m_lend;
    WorktreeManager m_worktrees; // E06.05
    PolicyStore m_policy;        // E08
    QHash<QString, int> m_policyCumulative; // "actor:hourBucket" -> sends/deletes allowed
    QHash<QString, int> m_policyBatch;      // batchKey -> actions
public:
    struct DeviceLive {
        QString kind;      // phone | laptop | pc | vm | server
        QString platform;  // android | linux | windows | ...
        QString name;
        QJsonObject caps;
        QJsonObject resources;
        qint64 lastHeartbeat = 0;
        bool online = false;
        // Sent device.heartbeat at least once on this connection. Only those are
        // swept for missed heartbeats; an older app that never heartbeats counts
        // as online while its socket is open (no disconnect loop after an update).
        bool heartbeats = false;
    };
    void noteDeviceLive(const QString &deviceId, const DeviceLive &d);
    void noteDeviceOffline(const QString &deviceId);
    QHash<QString, DeviceLive> deviceLive() const { return m_deviceLive; }
    LendPolicyStore &lend() { return m_lend; }
    RouteDevices routeDevices() const;
    LendSettings routeLend() const;
    RouteResult routeTask(const RouteSpec &spec) const;
    // Re-route waiting tasks (a device came online / lend changed).
    void rerouteWaitingTasks();
public:
    // E08.04 (public for tests/smokes)
    static QString nativeHookCommand(const QString &sessionId);
    static bool isSecurityMethod(const QString &m);
    static bool isJudgeMethod(const QString &m);
    // E24: the per-session MCP gateway.
    static bool isGatewayMethod(const QString &m);
    static bool isVaultMethod(const QString &m);
    QString gatewayUrl(const QString &sessionId) const;
    QString gatewayToken(const QString &sessionId);
    int gatewayPort() const { return m_gatewayPort; }
    // E09.07: a verdict from the laptop's Claude CLI (client device RPC).
    Response handleJudgeResult(const Request &req);
    CanonicalAction callerAction(const QJsonObject &o);   // E08.07
    Response handlePolicyConsume(const Request &req);
    void onPolicyChanged(const QString &reason);
    QString writeNativeHookSettings(const QString &sessionId);
private:
    QHash<QString, QStringList> m_workerScopes; // E08.06: subagent session -> task scope (tool groups)
    QSet<QString> m_activeNativeWorkers;
    QHash<QString, DeviceLive> m_deviceLive;
    QJsonArray m_outpostMachinesCache; // last /api/machines answer (E04.01 overview)
    struct OutpostCapture {
        qint64 expiresAt = 0;
        QJsonObject image;
    };
    QCache<QString, OutpostCapture> m_outpostCaptures{64 * 1024 * 1024};
    QJsonArray lentTools(const QString &deviceId, const DeviceLive &live) const;
    void announceDevicesChanged(const QString &deviceId, const QString &state);
    static constexpr qint64 kTaskLeaseMs = 3 * 60 * 1000;
    // E06.07: worker sessions are children of a standing session so the roster
    // only shows permanent bots. agent name ("" = the shared work queue) -> sid.
    QString standingSessionFor(const QString &agent);
    void startOrResumeTask(const WorkItem &item);
    // E06.08 runaway-delegation guard. Returns an error message, empty if allowed.
    QString delegationRefusal(const QString &callerSession, bool spawningSubagent);
    static constexpr int kMaxChildrenPerSession = 4;
    static constexpr int kMaxLiveSubagents = 8;
    static constexpr int kMaxTasksPerSessionPerHour = 20;
    QHash<QString, QList<qint64>> m_taskCreatesBySession;
    EventLog m_eventLog;
    void restorePersistedApprovals();
    bool applyStandingApproval(const ApprovalRow &approval, QString *error);
    bool validateStandingGrant(StandingGrant &grant, QString *error);
    bool saveStandingGrant(const StandingGrant &grant, const QString &approvedBy, QString *error);
    void noteGlobalEvent(const QString &sessionId, const NormalizedBrainEvent &ev);
    void announceApprovalResolved(const QJsonObject &ev);
    QTimer *m_queueTimer = nullptr;
    QTimer *m_proxmoxMailboxTimer = nullptr;
    QHash<QString, QString> m_queueItemBySession; // sessionId -> work item id
    void tickWorkQueue();
    NotifyService m_notify;
    // Sessions currently BLOCKED awaiting an injection-gate approval, mapped to
    // the held user turn (text + image paths) so an 'allow' can resume it.
    struct HeldTurn {
        QString text;
        QStringList images;
        QString source;
        QString scheduleId;
        QString messageId;
        QString clientTimeZone;
        QString actor; // authenticated sender retained across queue/restart
        bool replaceTaskScope = false;
        QJsonObject browserContext; // untrusted page metadata, separate from user intent
        bool talkerTurn = false;    // a talker turn: only `intentText` is user intent
        QString intentText;
        bool talkerUserTurn = false; // the user's words in a talker chat: approval carries its jobs
        // The envelope noteIntent signed for this turn's own source (and the
        // talker chain record) while it was held: approval puts back exactly
        // these, never the user's previous intent. Empty optional = unchanged.
        std::optional<IntentEnvelope> envelope;
        std::optional<IntentEnvelope> chain;
    };
    QHash<QString, HeldTurn> m_injectionHeld;
    // Sessions whose held turn the user just allowed and whose brain had been
    // retired meanwhile: respondApprovalFor resends it once past the gate.
    QSet<QString> m_injectionApprovedOnce;
    // The envelope and talker chain signed when that turn was held: the resend
    // puts back exactly these (as the live-brain path does), never signing the
    // turn again at approval. Present only for the duration of the resend.
    struct HeldIntents {
        std::optional<IntentEnvelope> envelope;
        std::optional<IntentEnvelope> chain;
    };
    QHash<QString, HeldIntents> m_injectionResendIntents;
    // Turns the user sent while the brain was still busy; flushed on turnFinished
    // so a fast follow-up is never rejected as "brain is busy".
    QHash<QString, HeldTurn> m_pendingTurns;
    // Tool-loop guardrails (jarvis#76 item 4): the last ToolCall per session
    // (paired with its ToolResult), the per-session repeat window, and a
    // once-per-turn latch so the soft warn doesn't spam. Cleared on turn end /
    // cancel / delete.
    struct PendingToolCall {
        QString name;
        QString argsJson;
    };
    QHash<QString, PendingToolCall> m_lastToolCall;
    QHash<QString, QList<ToolLoopGuard::Entry>> m_toolLoop;
    QSet<QString> m_toolLoopWarned;
    // Sessions with a hard-stop cancel QUEUED (one event-loop tick away). If
    // the turn ends first (user cancel raced in and the guardrail turn already
    // flushed), the deferred cancel must become a no-op — otherwise it would
    // kill the FRESH guardrail-response turn instead of the loop.
    QSet<QString> m_toolLoopStopping;
    // Sessions the USER stopped (session.cancel / take_over.cancel). A cancelled turn
    // still emits turnFinished (twice for CLI brains: once from cancel(), once when the
    // killed process reports exit), and onTurnFinished used to treat that like a normal
    // end of turn: replay a held turn, send the persistent-goal "[AUTO-CONTINUE] keep
    // working" nudge, resolve queue items. So Stop would report stopped and the agent
    // started a NEW turn straight away. Sticky until the user sends a real message.
    QSet<QString> m_userStopped;
    // Sessions that have already received the one-time co-work guidance preamble.
    QSet<QString> m_coworkGuided;
    // Sessions that have already received the one-time policy preamble
    // (permission_level + agent_mode + trust-policy clauses). Fires on turn 1 of
    // EVERY non-subagent session, independent of whether an agent desktop exists
    // — the co-work screen-targeting guide (m_coworkGuided) stays gated on either
    // a real nested desktop OR the auto-global-engine fallback (m_autoGlobalEngineSessions):
    // a session with NEITHER has no computer-use tools at all, so there's nothing
    // to guide.
    QSet<QString> m_policyGuided;
    // Per-session custom-agent system prompt (set when a session runs AS an agent)
    // and the set of sessions that have already had it injected (turn 1 only).
    QHash<QString, QString> m_sessionAgentPrompt;
    // Dispatched subagents awaiting completion: child session id -> parent session
    // id. When the child's turn finishes we WAKE the parent with the child's summary
    // + status (so the main agent reviews the result instead of redoing the work).
    QHash<QString, QString> m_subagentPendingWake;
    // The child's last assistant message (its summary), for the wake + agents.result.
    QString subagentSummary(const QString &sessionId);
    // If `childSid` is a dispatched subagent awaiting completion, WAKE its parent
    // with the summary + status (one-shot). Called on the child's `final` event
    // (reliable) AND turnFinished (backup); m_subagentPendingWake.take makes it once.
    void wakeParentForSubagent(const QString &childSid);

    // Wave 5: per-coworker(agent) nested desktops + their bound engines.
    AgentDesktop m_agentDesktops{AgentDesktop::Options{.daemonControlPort = m_config.controlPort}};
    bool m_shuttingDown = false;
    DesktopRelay m_desktopRelay{this};
    struct PersonalDesktopControl {
        QPointer<QWebSocket> client;
        QString actor;
        int port = 0;
        QString bearer;
        QString swaysock;
        QString sessionId;
        bool ready = false;
        bool busy = false;
    };
    QHash<QString, PersonalDesktopControl> m_personalDesktopControl;
    // sessionId set: real-session take-over currently active (overlay shown).
    QSet<QString> m_takeOverActive;
    // Pending daemon-side gated approvals (real-screen take-over + injection gate),
    // keyed by a RANDOM, unguessable approval id. respondApprovalFor() only honors
    // an id that is actually pending for THAT exact session, so a forged /
    // enumerated "takeover-<sid>"/"inject-<sid>" can no longer trigger the action.
    static constexpr qint64 kApprovalTtlMs = 10 * 60 * 1000; // 10 min
    struct PendingApproval {
        QString sessionId;
        QString kind;         // "takeover" | "inject" | "proxmox-op" | "ask" | "plan" | "install"
        qint64 expiresAt = 0; // epoch ms
        // E44.03/E44.06 registry asks only:
        QString askKind;      // caller's tag: tool|phone|cmd_scan|tui_log|plan|mcp.add|plugins.install
        QString question;
        QJsonArray options;
        QString risk;
        QJsonObject payload;  // install: the request to replay once allowed
        qint64 createdAt = 0;
    };
    QHash<QString, PendingApproval> m_pendingApprovals;
    // Resolved registry asks, kept briefly so the engine's approval.status poll
    // can read the decision (single read is not required; entries expire).
    struct ResolvedApproval {
        QString decision;     // "allow" | "deny" | "cancelled"
        QString note;         // plan revision feedback (can only ever DENY)
        QString kind;
        QString sessionId;
        QString subject;      // install: what was approved
        bool consumed = false;
        qint64 at = 0;
        QString by;           // E05.03: actor that resolved it ("device:<id>", "admin")
    };
    QHash<QString, ResolvedApproval> m_resolvedApprovals;
    QString registerAsk(const QString &kind, const QString &askKind,
                        const QString &sessionId, const QString &question,
                        const QJsonArray &options, const QString &risk,
                        const QJsonObject &payload, qint64 ttlMs, ActionRow *managed = nullptr);
    void reapResolvedApprovals();
    void broadcastAdminEvent(const QString &event, const QJsonObject &data);
    QJsonObject pendingAskJson(const QString &id, const PendingApproval &pa) const;
    // E44.06: true (and marks it consumed) iff `approvalId` is a registry
    // install approval the user ALLOWED for exactly `subject`.
    bool consumeInstallApproval(const QString &approvalId, const QString &subject);
    Response needsInstallApproval(const Request &req, const QString &subject,
                                  const QString &summary, QJsonObject result);

    // E44.04: real-screen (global :8794 engine) injection needs an ACTIVE,
    // user-approved take-over. Sessions that would have got the global engine
    // but have no approval yet are tracked here; their brain is built WITHOUT
    // it, a take-over approval is requested, and the brain is rebuilt (on the
    // next idle turn) once setTakeOverActive() flips.
    bool realScreenApproved(const QString &sessionId) const
    {
        return m_takeOverActive.contains(sessionId);
    }
    QSet<QString> m_realScreenWanted;   // wanted the global engine, not approved
    QSet<QString> m_realScreenInjected; // brain currently has the global engine
    QSet<QString> m_realScreenAsked;    // a take-over approval was auto-requested
    QSet<QString> m_pendingTakeOverRebind;
    // Interactive Proxmox-operator tool-approval gates ("ask" effect): the
    // operator ApiBrain blocks in a nested event loop per approval id until the
    // user answers via approval.respond. Keyed by the same random approval id
    // that's registered in m_pendingApprovals (kind "proxmox-op").
    struct OperatorApproval {
        QEventLoop *loop = nullptr; // legacy sync gate only: quit on resolve
        std::function<void(int)> done; // E08.08 async gate: called once with the decision
        QTimer *ttl = nullptr;      // async gate TTL (deny on expiry)
        int decision = 1;           // 0 allow, 1 deny (default deny on TTL/cancel)
        QString sessionId;
        QString summary;
        QString risk;
        QJsonObject match;          // {tool,verb?,method?} to persist on "always"

        CanonicalAction action;
        int policyRev = 0;
    };
    QHash<QString, OperatorApproval> m_operatorApprovals;
    struct OperatorExecution {
        CanonicalAction action;
        int policyRev = 0;
        bool humanApproved = false;
        qint64 expiresAt = 0;
        bool dispatched = false;
    };
    QHash<QString, OperatorExecution> m_operatorExecutions;
    // Drop TTL-expired pending approvals AND any prior pending approval for this
    // (sessionId, kind) before registering a new one, so a session that re-gates
    // repeatedly (or a device that requests take-over then never answers) can't
    // grow m_pendingApprovals without bound; only the latest id stays honored.
    void reapPendingApprovals(const QString &sessionId, const QString &kind);
    // sessionIds whose nested desktop was AUTO-spawned (let_jarvis_use_computer)
    // for a non-co-work chat. These are torn down when the session goes idle so a
    // plain chat doesn't leak a compositor per turn; an EXPLICIT coworker+agent
    // desktop is NOT in this set and stays up for live-view/take-over.
    QSet<QString> m_autoComputerSessions;
    // sessionIds marked at createSession() time for the auto-computer-use
    // global-engine fallback (see createSession()'s autoComputer branch) —
    // skipped the isolated nested desktop entirely, so makeBrain() must inject
    // the global :8794 engine instead of leaving computer-use tools empty. Also
    // used to gate the no-isolation variant of the co-work guide (m_coworkGuided)
    // so the model is told its "computer_use" tools are actually the user's REAL
    // screen here, instead of silently believing (and faking) it has an isolated
    // agent desktop.
    QSet<QString> m_autoGlobalEngineSessions;
    // sessionIds whose brain was constructed WITHOUT computer-use overrides
    // because AgentDesktop::ensure() hit transient contention (Windows
    // "sandbox_busy:") at createSession() time — codex/claude bake their MCP
    // config at spawn, so simply re-provisioning the desktop later (the BATTERY
    // check below) isn't enough; sendToSession() rebinds (tears down + rebuilds)
    // the brain the first time it finds the desktop actually up for one of
    // these, then drops it from this set. See createSession()'s autoComputer
    // transientBusy branch.
    QSet<QString> m_pendingComputerUseRebind;
    // sessionIds the MODEL put into PLAN mode itself via enter_plan_mode (Plan
    // Mode, ephemeral/self-initiated path) — distinct from the global, persisted
    // Settings agent_mode. In-memory only; cleared on session DELETE (not
    // cancel — session.cancel only interrupts the current turn, per
    // enter_plan_mode's own "lasts until exit_plan_mode/present_plan" contract
    // — Codex review, PR #130) and by exit_plan_mode/present_plan's Approve &
    // Build. See plan.enter/plan.exit/plan.status and computer_use_mcp/
    // policy.py's _plan_mode_gate.
    QSet<QString> m_selfPlanModeSessions;
    // sessionIds present_plan's "Approve & Build" has approved OUT of the
    // GLOBAL Settings-driven PLAN agent_mode (plan.approve) — per-session, so
    // approving one session's plan never lifts the restriction for another
    // session still under the same global setting. Checked FIRST in
    // handlePlanStatus, ahead of the global setting. In-memory only; cleared
    // on session delete (not cancel — see m_selfPlanModeSessions above).
    QSet<QString> m_planApprovedSessions;
    // sessionIds whose Plan-mode status (self-initiated enter/exit, or
    // present_plan's approval) changed while their live brain was mid-turn —
    // ClaudeBrain's --disallowedTools (Write/Edit/NotebookEdit/Bash/Task) are
    // baked in at construction, so a plan.enter/plan.exit/plan.approve call
    // (always itself an MCP tool call FROM within the current turn — the
    // brain is inherently busy right then, so it can't be rebuilt
    // synchronously) marks the session here instead. sendToSession() rebinds
    // (tears down + rebuilds) the brain the first time it's next found idle,
    // same pattern as m_pendingComputerUseRebind. Codex review (PR #130):
    // CodexBrain has no equivalent — its --sandbox is a single whole-process
    // setting that ALSO controls whether MCP tool calls auto-cancel, so
    // tightening it on Plan entry would break computer-use; that gap stays
    // documented, not fixed (core/tests/codex_buildargs_test.cpp asserts it
    // deliberately). Claude's permissionMode/disallowedTools are independent,
    // so rebuilding costs nothing extra here.
    QSet<QString> m_pendingPlanModeRebind;
    // sessionId -> last turn time (ms). Drives the idle-teardown sweep below.
    QHash<QString, qint64> m_deskLastActive;
    // Idle-teardown sweep: tears an AUTO desktop down when its session hasn't been
    // viewed (no widget lease) and hasn't run a turn for a while — battery. The
    // port/bearer reservation is kept so the next turn re-provisions it identically.
    QTimer *m_deskIdleTimer = nullptr;
    void sweepIdleDesktops();
    QStringList desktopViewerScopes() const;
    void updateDesktopProtection();
    QString botViewingSession(const QString &botId, const QString &deskId = {});
    QHash<QString, int> m_deviceDesktopViewers;
    // Skill lifecycle curation (jarvis#76 item 2): hourly stale-skill archive.
    QTimer *m_skillSweepTimer = nullptr;
    void sweepStaleSkills();
    // Tool-loop guardrail (jarvis#76 item 4).
    void observeToolLoop(const QString &sessionId, const NormalizedBrainEvent &ev);

    // Authenticated client sockets.
    QSet<QWebSocket *> m_clients;
    // Session-manager scoping. A client that has sent session.subscribe is "scoped":
    // it receives session.event frames ONLY for the ids in m_subscriptions[client].
    // Clients that never subscribe are NOT scoped and keep the legacy broadcast, so
    // older clients (and the separate phone DeviceServer channel) are unaffected.
    // This is the fix for "a Chrome co-work session shows up in the desktop chat".
    QSet<QWebSocket *> m_scopedClients;
    QHash<QWebSocket *, QSet<QString>> m_subscriptions;
    // Control clients that OPT IN to widget.render/remove/clear over the control
    // WS (the Chrome extension). The desktop NEVER subscribes — it tails the
    // widgets.jsonl file directly — so it never double-renders. Empty by default.
    QSet<QWebSocket *> m_widgetClients;
    QTimer *m_widgetTimer = nullptr;
    struct ChatWidgetView {
        QHash<QString, QJsonObject> bindings;
        QHash<QString, QJsonObject> values;
        bool refresh = true;
    };
    QHash<QString, ChatWidgetView> m_chatWidgetViews;
    QTimer *m_chatWidgetTimer = nullptr;
    quint64 m_lastWidgetCpuTotal = 0;
    quint64 m_lastWidgetCpuIdle = 0;
    QHash<QString, QJsonArray> m_liveChartSamples;
    qint64 m_widgetOffset = 0;
    // Newest widget-record `ts` we've already broadcast. Used ONLY on bus
    // rotation to dedup the retained tail (which mixes already-sent records with
    // genuinely-new ones) without either double-rendering or dropping frames.
    qint64 m_lastWidgetTs = 0;
    void startWidgetWatch();
    void readWidgetTail();
    QString widgetsBusPath() const;
    Response handleWidgetSubscribe(QWebSocket *client, const Request &req);
    // sessionId -> live brain.
    QHash<QString, Brain *> m_brains;
    // session id -> RESOLVED brain working dir (cwd override else the config
    // default, mirroring makeBrain). In-memory only; diff.* runs git here.
    QHash<QString, QString> m_sessionCwd;

    // Truthful bot-face signals (E01.04), observed from the session's own event
    // stream; session.list folds them + approvals + brain busy into `face_state`
    // via core BotFaceState. Speaking/streaming (talking) and mic-open
    // (listening) are NOT visible here — Message events arrive whole and voice
    // is client-side — so surfaces layer those on locally. In-memory only (a restarted daemon has no live
    // turns, so empty == idle is truthful). Busy-gated at read time, so a flag
    // left over from a killed turn can never show.
    struct FaceTrack {
        qint64 lastEventMs = 0;   // any event (surprised window)
        qint64 completedAtMs = 0; // last CLEAN turn end (happy window)
        QHash<QString, bool> tools; // active call ID -> whether it is waiting for an answer
        bool turnErrored = false; // an Error arrived this turn (no "done")
    };
    QHash<QString, FaceTrack> m_faceTrack;

    // ---- E13 the team (ControlServerTeam.cpp) ---------------------------------
    TeamStore m_team;
    qint64 m_inboxCursor = 0;
    bool m_deliveringInbox = false;
    QHash<QString, QString> m_lastToolLabel;             // session -> current activity label
    QHash<QString, QList<QJsonObject>> m_recentDecisions; // session -> recent policy decisions (detail record)
    QHash<QString, QPair<qint64, QString>> m_toolCallStart; // session|call -> (start ms, tool)
    QHash<QString, QJsonObject> m_sessionTokens;         // session -> token totals
    QHash<QString, QString> m_routeReason;               // session -> why it runs where it runs
    QSet<QString> m_heldSyncedTurns, m_heldSyncedWakes;
    QHash<QString, QJsonObject> m_heldTurnData;
    QHash<QString, QStringList> m_hiddenSuggestions;     // bot -> hidden suggestion ids
    void initTeam();
    Response dispatchTeam(const Request &req, bool fromNativeGateway = false);
    void bindSessionBot(const QString &sid, const QString &agentName, const QString &parentSid,
                        const QString &standingBotId);
    QString botOf(const QString &sid);
    std::optional<BotRow> botRowOf(const QString &sid);
    QString ensureStanding(const QString &botId, QString *err = nullptr);
    void deliverInbox();
    void finishInboxStructuredTurn(const QString &sid, const QJsonArray &events, bool success);
    QString inboxRefusal(const QString &from, const QString &to);
    QString inboxDomain(const QString &id);
    QJsonObject botPanel(const BotRow &b);
    QJsonObject botFaceJson(const BotRow &b);
    void syncHeldQueues();
    void restoreHeldQueues();
    void applyTeamApproval(const QJsonObject &action, const QString &approvalId);
    QString askTeamApproval(const QString &sid, const QString &question, const QJsonObject &action, const QString &tool);
    QJsonArray proposeSpecialists(const QString &answers);
    void annotateToolEvent(const QString &sid, NormalizedBrainEvent &ev);
    void noteDecisionForDetail(const QString &sid, const CanonicalAction &a, const Decision &d);
    QString callerBot(const QJsonObject &p);

    // ---- E14 intelligence (ControlServerIntel.cpp) -------------------------------
    ProfileStore m_modelProfiles;
    ModelCapabilities m_caps;
    UsageLedger m_usage;
    QHash<QString, ModelProfile> m_sessionProfile;   // session -> the profile it was created with
    std::optional<ModelProfile> m_nextSessionProfile; // an approved fallback for the next createSession
    QJsonObject m_capacity;                          // provider caps, reserved interactive slots, budgets
    QJsonObject m_authHealth;                        // provider -> {ok, detail}
    QJsonArray m_deferrals;                          // recent admission deferrals (newest first)
    QHash<QString, QString> m_lastAdmissionNote;     // work item -> last deferral reason logged
    void initIntel();
    Response dispatchIntel(const Request &req);
    void saveCapabilities();
    void seedCapabilities();
    QJsonObject botModelSettings(const BotRow &bot);
    std::optional<ModelProfile> profileForBot(const BotRow &bot) const;
    QString modelForProfile(const ModelProfile &profile) const;
    bool syncStandingModel(const QString &sid, QString *error);
    bool switchSessionModel(const SessionRow &row, const QString &brain, const QString &model);
    QString providerOf(const QString &sid);
    std::optional<ModelProfile> profileForNewSession(const QString &agentName, const QString &parentSid,
                                                      const QString &standingBotId);
    void noteUsage(const QString &sid, const NormalizedBrainEvent &ev);
    AdmissionState admissionState();
    AdmissionDecision admitWork(const QString &cls, const QString &bot, const QString &title,
                                std::optional<ModelProfile> *fallback = nullptr);
    void refreshAuthHealth();
    QJsonObject authProblems() const;
    void runProfileTest(const QString &provider, const QString &model);

    // ---- E15 proactive (ControlServerProactive.cpp) ---------------------------------
public:
    QJsonArray notificationsForReplay(const QString &deviceId);
    QJsonObject notificationJson(const Notification &n);
    bool ackNotification(qint64 id) { return m_proactive.ackNotification(id); }
private:
    ProactiveStore m_proactive;
    QJsonObject m_proactiveCfg;
    QHash<QString, QString> m_clientTimeZones;
    qint64 m_lastDigestAt = 0;
    void initProactive();
    Response dispatchProactive(const Request &req);
    void saveProactiveCfg();
    QString preferredTimeZone(const QString &sessionId = {}) const;
    QJsonObject currentTimeContext(const QString &sessionId) const;
    QString withCurrentTime(const QString &sessionId, const QString &text, const QSet<QString> &tools) const;
    DeliveryPolicy deliveryPolicy();
    void syncBriefingSchedules();
    qint64 modeHoldFor(const Notification &n, qint64 nowMs);
    qint64 notifyUser(const QString &agent, const QString &kind, const QString &urgency, const QString &title,
                      const QString &body, const QJsonObject &payload, const QString &dedupe);
    void deliverNotifications();
    void noteTurnDone(const QString &sid, const NormalizedBrainEvent &ev);
    QJsonObject runBriefing(const QString &kind, const QString &nativeSession = {}, const QString &lead = {});
    Response ingestEvent(const Request &req);
    QList<BusEvent> githubWebhookEvents(const QString &ghEvent, const QString &delivery, const QJsonObject &j);
    void onBusPublished();
    QJsonObject commandCenter();
    std::optional<Response> maybeProposeWrite(const Request &req);

    // ---- E45 connectors (ControlServerConnectors.cpp) --------------------------------
    ConnectorBroker m_broker;
    QNetworkAccessManager *m_brokerNet = nullptr;
    QHash<QString, QJsonObject> m_oauthPendingBroker;
    QJsonArray m_calendarCache;
    void initConnectors();
    Response dispatchConnectors(const Request &req);
    void withToken(const QString &conn, std::function<void(const QString &token, const QString &err)> cb);
    void brokerHttp(const QString &conn, const QString &verb, const QUrl &url, const QByteArray &body,
                    std::function<void(int status, const QByteArray &body, const QString &err)> cb,
                    const std::function<bool()> &beforeSend = {});
    Response executeNativeConnector(const ActionRow &action, const QString &scope,
                                    const QJsonObject &operation, const std::function<void(const Response &)> &complete);
    void pollConnectors();
    Response connectorQuery(const Request &req);
    Response connectorAction(const Request &req);

    // ---- E46 chief of staff (ControlServerChief.cpp, docs/PROACTIVE.md) -----------------
public:
    static bool isChiefMethod(const QString &m);
private:
    ProactiveLedger m_chief;
    QJsonObject m_chiefState;                 // gmail cursor, watch, last check-in (chief_state.json)
    QList<qint64> m_chiefQueue;               // items waiting for triage, oldest first
    bool m_chiefBusy = false;                 // one model call at a time
    QList<qint64> m_chiefAlertTimes;          // when alerts were delivered (rate limit)
    QSet<QString> m_orderBusy;                // standing orders with a pick in flight
    bool m_gmailSyncing = false;
    bool m_gmailPulling = false;
    bool m_calendarBaselined = false;
    // What a talker turn was shown, so send_message can mark it told.
    QHash<QString, QList<qint64>> m_talkerTurnItems;
    QHash<QString, QString> m_talkerTurnVia;  // alert | checkin
    QSet<QString> m_talkerTurnUser;           // the turn carries the user's own words
    // The turn also carries untrusted data: [CHAT EVENTS], a picture, browser
    // page context, or worker output a talker tool read during the turn.
    QSet<QString> m_talkerTurnEvents;
    QSet<QString> m_talkerTurnRetry;          // drainTalker re-sends a turn that did not complete
    // Workers of jobs started in a trusted user turn: only these are carried
    // onto later user turns (carryTalkerJobs). In memory: after a restart a
    // running job is cut off at the next user turn, as before (fails closed).
    QSet<QString> m_talkerCarriableWorkers;
    void initChief();
    void saveChiefState();
    Response dispatchChief(const Request &req);
    TriageSettings triageSettings() const;
    QString chiefDay() const;
    qint64 chiefDayStart() const;
    qint64 chiefIngest(ProactiveItem item);
    void chiefPump();
    void chiefTriageNext();
    void chiefApply(qint64 itemId, TriageDecision d);
    void chiefDeliver(const ProactiveItem &item);
    void chiefTellDirect(const QList<qint64> &itemIds, const QString &via);
    void chiefTold(const QString &sid, const QString &text, NormalizedBrainEvent *ev);
    void chiefTalkerTurnEnded(const QString &sid, bool completed);
    QString chiefTalkerBlock(const QString &sid);
    bool handleChiefTalkerTool(const SessionRow &row, const QString &name, const QJsonObject &args,
                               QString *text, bool *isError);
    void chiefTick();
    void chiefCheckin(bool force);
    void chiefChanged(const QString &what);
    void runChiefModel(const QString &system, const QJsonObject &payload,
                       std::function<void(bool ok, const QString &text)> done);
    void runBriefingWithLead(const QString &kind);
    void chiefJobEnded(const JobRow &job, const QString &state, const QString &detail);
    void noteTalkerTurn(const QString &sid, const QString &turnSource, const QStringList &images);
    QString startJob(const QString &chatSid, const QString &title, const QString &instructions,
                     const QString &hint, const QString &origin, const QString &originRef, QString *err,
                     const QStringList &images = {});
    CanonicalAction orderAction(const StandingOrder &o) const;
    void ordersTick();
    void runOrder(const StandingOrder &o, bool manual);
    void startOrderJob(const StandingOrder &o, const QString &occurrence, const QString &targetRef,
                       const QString &title, const QString &instructions);
    void syncGoogle();
    void gmailSync();
    void gmailFetch(QStringList ids, const QString &cursor);
    void gmailPull();
    void gmailWatchRenew();
    Response chiefGoogleWatch(const Request &req);

    // ---- E17 personal modes (ControlServerModes.cpp) ----------------------------------
    ModeStore m_modes;
    // ---- M4 / E18.01 ui.prefs (ControlServerUi.cpp) ----
public:
    static bool isUiMethod(const QString &m);
    Response dispatchUi(const Request &req);
    // Talker/worker jobs (ControlServerJobs.cpp).
    static bool isJobsMethod(const QString &m);
    Response dispatchJobs(const Request &req);
    QString botArchitecture(const QString &botId) const;
    bool isTalkerSession(const QString &sid);
    QJsonArray talkerGatewayTools() const;
    QJsonArray jobWorkerGatewayTools() const;
    // later/deferred: a tool that waits on a laptop (a CLI coding worker)
    // answers through later and sets *deferred; the gateway replies then.
    bool handleJobGatewayTool(const SessionRow &row, const QString &name, const QJsonObject &args,
                              QString *text, bool *isError,
                              const std::function<void(const QString &, bool)> &later = {},
                              bool *deferred = nullptr);
    // ask_user question cards (ControlServerJobs.cpp): a talker's or a job
    // worker's question is shown to the user as a card on every app and the
    // answer (a tapped option or typed text) goes back to whoever asked.
    struct PendingQuestion {
        QString id;
        QString chatSessionId; // the conversation the card belongs to
        QString jobId;         // empty: the talker itself asked
        QString question;
        QStringList options;
        qint64 createdAt = 0;
    };
    QString openQuestion(const QString &chatSessionId, const QString &jobId, const QString &question,
                         const QStringList &options);
    // Close the open question(s) of a job (jobId set) or of the talker itself
    // (jobId empty) and tell the apps so the card goes away.
    void closeQuestions(const QString &chatSessionId, const QString &jobId, const QString &reason);
    QJsonObject questionJson(const PendingQuestion &q);
    Response answerQuestion(const Request &req);
    QHash<QString, PendingQuestion> m_pendingQuestions;
    // CLI coding workers on a laptop (ControlServerCoding.cpp, docs/CODING_WORKERS.md).
    // Claude Code, Codex and Cursor run on the user's computer under its
    // device provider's "coding" environment; Core drives them with signed
    // device calls and maps their streamed events onto the job.
    static constexpr const char *kCodingEnvironment = "coding";
    bool codingEventFrame(const QString &deviceId, const QJsonObject &event);
    void codingDeviceOffline(const QString &deviceId);
    // Run one coding_* tool on a laptop as the talker's bot. Core-only: a
    // model never names these tools. done always runs exactly once; awaiting
    // runs (at most once) when the call waits for the user's approval, also
    // when a security review creates that approval after this returns.
    struct CodingCallStart {
        std::optional<Response> settled; // it already finished (done ran): a refusal or the answer
        QString actionId;                // otherwise the Action Core waits on, if it exists yet
        QString approvalId;              // ... and the approval that Action waits for
    };
    CodingCallStart codingCall(const SessionRow &row, const QString &deviceId, const QString &tool,
                               const QJsonObject &arguments, std::function<void(const Response &)> done,
                               std::function<void(const QString &)> awaiting = {});
    void codingActionUpdated(const ActionRow &a);
    // coding.install / coding.login {device_id, agent}: the user's own Install /
    // Sign in button for a laptop's CLI. Runs the laptop's coding_install /
    // coding_login through codingCall; progress is broadcast as coding.install.
    Response codingSetupRequest(const Request &req);
    std::optional<SessionRow> codingSetupRow(const QString &deviceId, QString *busyBot);
    QString beginCodingSetupScope(const SessionRow &row, const QString &text);
    void endCodingSetupScope(const QString &sessionId, const QString &intentId);
    void broadcastCodingInstall(const QString &deviceId, const QString &agent, const QString &action,
                                const QString &state, const QString &message, const QString &approvalId = QString());
    // The in-chat card with the setup buttons a bot gets when it can't code
    // yet: need share | install | login. Returns the line for the tool result.
    QString presentCodingSetupCard(const SessionRow &row, const QString &need, const QString &deviceId,
                                   const QString &agent);
    // Online laptops that share a coding environment with this conversation's bot.
    QStringList codingDevicesFor(const SessionRow &row);
    QJsonArray codingInventory(const SessionRow *row);
    bool startCodingJob(const SessionRow &row, const QJsonObject &args, QString *text, bool *isError,
                        const std::function<void(const QString &, bool)> &later, bool *deferred);
    bool messageCodingJob(const SessionRow &row, const JobRow &job, const QString &text, bool fromUser,
                          QString *reply, bool *isError, const std::function<void(const QString &, bool)> &later,
                          bool *deferred, std::optional<bool> decision = std::nullopt);
    void stopCodingSession(const JobRow &job, const QString &how);
    QJsonObject decorateJob(const JobRow &job, QJsonObject o) const;
    void recordJobEvent(const QString &sid, const NormalizedBrainEvent &ev);
    bool finishJobWorkerTurn(const QString &childSid);
    bool queueTalkerUserMessage(const QString &sid, const QString &text, const QString &messageId);
    void drainTalker(const QString &sid);
    void talkerTurnFinished(const QString &sid);
    void announceJob(const QString &jobId);
    QString talkerWorkerPreamble(const QString &sid);
    void checkJobBudgets();
    // false (and *error) only for an unknown job. *cancelled: whether the job
    // was still running and its row really moved to "cancelled" (a job that
    // already ended keeps its state; only what it still owns is tidied up).
    bool cancelJob(const QString &jobId, const QString &reason, QString *error, bool *cancelled = nullptr);
    // Stops a job's laptop CLI session and its worker session, but only what
    // the job still owns (a newer job may have resumed the same session).
    void releaseJobWork(const JobRow &job);
    void deliverJobInbox(const QString &jobId);
    void failJob(const QString &jobId, const QString &error);
    // A job's worker session was stopped (cancelSession): end its job.
    void jobWorkerStopped(const QString &workerSid);
    // The user stopped the talker: cancel the chat's jobs.
    void talkerStopped(const QString &sid);
    // The talker's tool cap: end only the talker's current turn.
    void interruptTalkerTurn(const QString &sid);
    // Approvals of job workers and subagents land in the bot's chat
    // (docs/TALKER_WORKER.md › Approvals from workers). The link
    // {chat_session_id, job_id?, job_title} rides in the approval payload.
    QJsonObject approvalChatLink(const QString &sessionId);
    static QJsonObject approvalLinkFields(const QJsonObject &payload);
    static void mergeApprovalLink(QJsonObject &into, const QJsonObject &link, bool keepExisting = false);
    static bool approvalSessionMatches(const QString &approvalSession, const QJsonObject &payload,
                                       const QString &caller);
    void jobApprovalRaised(const QString &approvalId, const QJsonObject &payload, const QString &question);
    // Call wherever a pending approval is resolved or dropped (see AGENTS.md).
    void jobApprovalReleased(const QString &approvalId, bool outcomeFollows = false);
    void deliverJobApprovalOutcome(const ApprovalRow &row, const QString &state);
    void helperApprovalOutcome(const ApprovalRow &row, const QString &state);
    void syncJobApprovalWait(const QString &jobId);
    bool jobAwaitsApproval(const QString &jobId, bool undecidedOnly) const;
    void scheduleJobApprovalFlush(const QString &jobId, int attempt);
    bool flushJobApprovalOutcome(const QString &jobId);
    void withdrawJobApprovals(const QString &jobId);
    void withdrawEndedJobApprovals();
    void cancelRegistryApproval(const QString &approvalId, const QString &by);
    // A job's approval, from the ask until its outcome reached the worker.
    struct JobApproval {
        QString jobId;
        QString summary;     // "Needs you · <summary>"
        bool decided = false; // the user answered (or it expired / was cancelled)
        QJsonObject outcome;  // settled, waiting for the worker to take a turn
    };
    QHash<QString, JobApproval> m_jobApprovals;   // approval id -> its job wait
    QHash<QString, QString> m_jobApprovalAsked;   // job id -> the needs_input question an approval set
    QHash<QString, QJsonObject> m_approvalLinks;  // pending approval id -> its chat link
    QSet<QString> m_inferredParentSessions;       // helpers whose parent Core guessed (agents.dispatch)
    QSet<QString> m_helperOutcomesTold;           // helper approvals whose outcome the talker heard
    // The source-marked prompt of a Core event delivery (shared with sendStructuredTurn).
    static QString coreEventPrompt(const QJsonArray &events);
    int retryTalkerEvents(const QString &sid, const QList<qint64> &ids);
    // E21.02: the first-run conversation's resumable state (ControlServerOnboarding.cpp)
    static bool isOnboardingMethod(const QString &m);
    // E21.09: a bot's server workspace, synced both ways with a laptop folder.
    static bool isWorkspaceMethod(const QString &m);
    static bool isSafeWorkspaceRoot(const WorkspaceRoot &root);
    Response dispatchWorkspace(const Request &req, const QString &nativeBot = {});
    Response dispatchMobileWorkspace(const Request &req);
    QString botWorkspaceRoot(const QString &botId);
    std::optional<WorkspaceRoot> primaryWorkspace(const QString &botId, QString *error = nullptr);
    bool applyWorkspaceSyncPeer(const QJsonObject &action, QString *error);
    bool pauseWorkspaceSync(QJsonObject &registry, const QString &id, const QString &device, QString *error);
    bool revokeWorkspaceSync(const QString &owner, const QString &device, QString *error);
    void retryWorkspaceSyncPauses();
    void notifyWorkspaceConflict(const WorkspaceRoot &root, const QString &copy);
    void retryWorkspaceConflictNotices();
    void notifySyncthingConflicts();
    bool m_workspaceSyncTransition = false;
    QSet<QString> m_workspaceConflictNotices;
    QHash<QString, qint64> m_workspaceConflictNoticeTime;
    QHash<QString, QSet<QString>> m_pendingWorkspaceConflictNotices;
    bool applyWorkspaceApproval(const QJsonObject &action, const QString &approvalId, QString *error);
    WorkspaceRegistry m_workspaces;
    bool serverWorkerNeedsWorkspace(const SessionRow &row) const;
    bool mayCreateServerWorker(const Request &req, const QString &parent) const;
    std::optional<WorkspaceProcess> workerWorkspace(const SessionRow &row, const QString &requested,
                                                    const QString &taskId, QString *error);
    WorkspaceAccess approvedWorkerPath(const QString &parentSession, const QString &path);
    void revalidateWorkerWorkspaces();
    QHash<QString, WorkspaceProcess> m_workerMounts;
    void configureDesktopWorkspaces(const QString &sessionId,
                                    std::function<void(bool, const QString &)> done = {});
    QJsonArray desktopWorkspaceStatus(const QString &sessionId);
    QHash<QString, QList<std::function<void(bool, const QString &)>>> m_desktopWorkspaceWaiters;
    // E23.10: task-scoped desktop requests use the existing managed workers.
    bool configureWorkerDesktop(const QString &sessionId, const QString &mode,
                                const QStringList &scope, const QString &requestedCwd, QString *error);
    std::optional<BotRow> desktopBotForSession(const SessionRow &row);
    QString desktopOwnerForSession(const SessionRow &row);
    QString desktopControlRefusal(const SessionRow &row);
    QString desktopWorkerToolRefusal(const SessionRow &row, const QString &tool);
    void ensureWorkerDesktopAsync(const SessionRow &row, std::function<void(bool, const QString &)> done);
    void releaseWorkerDesktop(const QString &sessionId);
    void sweepWorkerDesktopLeases();
    DesktopLease m_workerDesktopLeases;
    QSet<QString> m_workerDesktopQuiescent;
    QSet<QString> m_workerDesktopReleasing;
    QTimer *m_workerDesktopLeaseTimer = nullptr;
    struct WsSha { qint64 size = 0; qint64 mtime = 0; QString sha; QByteArray version; };
    QHash<QString, WsSha> m_wsShaCache;          // abs path -> last hash (workspace.manifest)
    QString cachedSha(const QString &abs, const QFileInfo &fi);
    Response dispatchOnboarding(const Request &req, bool proofVerified = false);
    void seedOnboardingSkill();
    void seedVideoSkill();
    QJsonObject onboardingState();
    bool saveOnboarding(const QJsonObject &next);
    void publishOnboarding();
    void refreshOnboardingCodex();
    QJsonArray onboardingProviders() const;
    std::optional<ModelProfile> onboardingProfile(const QJsonObject &selection,
                                                  QString *error) const;
    QString onboardingPrompt(const SessionRow &row);
    void filterOnboardingEvent(const QString &id, NormalizedBrainEvent &event);
    // Drops internal marker lines (CINDRO_CARD proposals, echoed context
    // headers; jarvis/InternalMarkers.h) from a model-authored message before
    // it is stored or shown. Returns false when nothing visible is left.
    bool scrubModelMessage(const QString &sid, NormalizedBrainEvent &event);
    void commitOnboardingCards(const QString &id);
    Response applyOnboardingCard(const Request &req, const QJsonObject &card);
    static bool isExecutiveConversation(const SessionRow &row);
    bool isExecutiveSetup(const SessionRow &row) const;
    bool isActiveOnboarding(const QString &sid) const;
    QJsonObject presentOnboardingCard(const QString &sid, const QJsonObject &proposal, bool standingReview = false);
    void refreshExecutiveConversation();
    QJsonObject m_onboarding;
    QHash<QString, QJsonArray> m_onboardingCards;
    QSet<QString> m_cardPresentedThisTurn;
    QJsonArray m_onboardingCodexModels;
    QJsonObject m_onboardingCodexAccount;
    QSet<QString> m_onboardingCodexQueries;
    QString m_onboardingCodexError;
    qint64 m_onboardingCodexChecked = 0;
    QJsonObject uiPrefs();
private:
    QJsonObject m_uiPrefs;
    // ---- M3 E16 layered memory (ControlServerMemory.cpp) ----
public:
    static bool isMemoryV2Method(const QString &m);
private:
    Response dispatchMemoryV2(const Request &req, const QString &newMemoryId = {});
    void initMemoryLayers();
    void saveMemorySettings();
    MemoryAccess memoryAccessForSession(const QString &sid);
    MemoryAccess memoryAccessForRequest(const Request &req);
    QString memoryEpoch(const QString &sid);
    QString compileTurnContext(const QString &sid, const QString &text, const QSet<QString> &tools);
    void noteMemoryEvent(const QString &sid, const NormalizedBrainEvent &ev);
    void noteTurnEpisode(const QString &sid);
    void noteTaskEpisode(const QString &sid, const QString &itemId, const QString &title,
                         const QString &summary, bool failed);
    void configureApiBrainMemory(ApiBrain::Options &opts, const QString &sid);
    QJsonArray sessionTranscript(const QString &sid, int maxMessages);
    void sweepMemoryRetention();
    ContextCompiler m_compiler;
    HashEmbedder m_embedder;
    QJsonObject m_memSettings;
    QString m_memSettingsPath;
    QString m_memBootNonce;
    QHash<QString, int> m_memTurn;
    QHash<QString, int> m_histTokens;
    QHash<QString, QJsonObject> m_ctxMeter;
    QHash<QString, QString> m_handoff;
    QHash<QString, QString> m_lastUserText;
    QHash<QString, QString> m_turnAssistantText;
    CodexAppServerBrain *chatgptAccount();
    CodexAppServerBrain *m_chatgptAccount = nullptr;
    QHash<QString, QList<ReplyCtx>> m_chatgptPending;
    // F1: ONE ChatGPT sign-in at a time. Every account/login/start makes Codex
    // ask for a new device code and drop the login it was polling for, so the
    // code another click, page or phone already shows would never complete.
    // While a code is live every client gets that same code.
    QJsonObject m_chatgptLogin;     // live device-code login (+ expiresAt), or {}
    qint64 m_chatgptLoginReuseUntil = 0; // hand the live code out until then
    QString m_chatgptLoginStarting; // login type of the account/login/start in flight
    QTimer *m_chatgptStartTimer = nullptr; // a hung start fails its callers
    QSet<QString> m_chatgptReplaced; // loginIds Codex dropped for a newer code
    bool chatgptLoginLive() const;
    void startChatgptLogin(const QString &type);
    void finishChatgptLoginStart(const QJsonObject &result, const QString &error);
    void endChatgptLogin(const QString &loginId, const QString &error);
    static QString plainChatgptLoginError(const QString &raw);
    // In-app Claude Code sign-in on a Core server: claude-guard --login-session
    // runs `claude setup-token` on a PTY; the URL and the resulting token are
    // read from its output (the token is stored by the guard, never kept).
    QProcess *m_claudeLogin = nullptr;
    QString m_claudeLoginId;
    QString m_claudeLoginOutput;
    QString m_claudeLoginUrl;
    bool m_claudeLoginStored = false;
    QJsonObject claudeLoginState() const;
    void finishClaudeLogin(bool ok, const QString &detail);
    Response handleClaudeAuth(const Request &req, bool human);
    bool m_applyingReview = false; // review.approve replaying a proposal (never a param)
    QHash<QString, qint64> m_modeSignals; // signal -> until ms
    void initModes();
    ResolvedMode resolveMode(qint64 nowMs);
    QJsonObject activeModeJson(qint64 nowMs);
    Response dispatchModes(const Request &req);
    void noteFaceEvent(const QString &sessionId, const NormalizedBrainEvent &ev);
    QString faceStateFor(const QString &sessionId, qint64 nowMs) const;

    // E07.05: persisted stop latch. While engaged, sendToSession refuses, the
    // work-queue dispatcher and the scheduler stay paused.
    EmergencyStop m_emergency;
    QJsonObject emergencyStopAll(const QString &reason, const QString &origin);
    // E07.01: audit.verify (chain check, optional anchor) / audit.export (JSONL).
    Response handleAuditVerify(const Request &req);
    Response handleAuditExport(const Request &req);
};

} // namespace jarvis
