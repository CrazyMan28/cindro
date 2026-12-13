#pragma once

// CodexAppServerBrain (E14.14) — ChatGPT-subscription bots through OpenAI's
// official `codex app-server` (JSON-RPC 2.0 over stdio, newline-delimited),
// signed in with "Sign in with ChatGPT". ONE long-lived app-server process per
// session holds the thread; each user message is a `turn/start` on it — no full
// `codex exec` process per message.
//
//   initialize{clientInfo} -> initialized -> thread/start{cwd, model, sandbox,
//   approvalPolicy, developerInstructions} (or thread/resume{threadId})
//   -> turn/start{threadId, input:[{type:text}], effort}
//   <- turn/started, item/started, item/completed, thread/tokenUsage/updated,
//      account/rateLimits/updated, turn/completed, error
//
// Notifications map to Contract B events in parseAppServerMessage() (pure,
// unit-tested against the protocol's own JSON schema shapes).

#include "jarvis/Brain.h"
#include "jarvis/WorkspaceProcess.h"
#include "jarvis/Protocol.h"

#include <QHash>
#include <QJsonObject>
#include <QList>
#include <QMap>
#include <QProcess>
#include <QTimer>
#include <QStringList>

namespace jarvis {

// Pure: one JSON-RPC message from the app-server -> Contract B events.
QList<NormalizedBrainEvent> parseAppServerMessage(const QJsonObject &msg);

class CodexAppServerBrain : public Brain {
    Q_OBJECT
public:
    struct Options {
        WorkspaceProcess workspace;
        QString program = QStringLiteral("codex");
        QString cwd;
        QString model;
        QString effort;                        // low | medium | high ("" = default)
        QString sandbox = QStringLiteral("workspace-write");
        QString resumeThreadId;
        QStringList configOverrides;           // -c key=value (MCP servers etc.)
        QMap<QString, QString> extraEnv;
        QString codexHome;
        bool forceChatGptLogin = true;
        bool requireResume = false;
        bool useLocalEnvironment = false;
        int turnTimeoutMs = 0;
        // After Stop, how long a provider may take to honour turn/interrupt
        // before its process is killed (a hung provider never answers it).
        int interruptGraceMs = 3000;
    };
    explicit CodexAppServerBrain(Options opts, QObject *parent = nullptr);
    ~CodexAppServerBrain() override;

    void send(const QString &text, const QStringList &images = {}) override;
    void cancel() override;
    void forceStop() override;
    void setSystemPromptAppend(const QString &text) override;
    void setBotInstructions(const QString &text) override;
    void invalidateGatewayTools() override;
    bool isBusy() const override { return m_busy; }
    QString threadId() const { return m_threadId; }
    QStringList buildArgs() const;

    // E14.14 account side (Sign in with ChatGPT inside Cindro): the same
    // app-server answers account/read, account/login/start (chatgpt |
    // chatgptDeviceCode), account/logout and account/rateLimits/read. An
    // account-only instance never starts a thread.
    void setAccountOnly(bool on) { m_accountOnly = on; }
    void accountRequest(const QString &method, const QJsonObject &params = {});
    // Kill the app-server now (pending account requests fail, appServerStopped
    // fires); the next request starts a new one.
    void stopAppServer();
    QJsonObject threadParams() const;

signals:
    void providerThreadOpened(bool resumed);
    void accountResult(const QString &method, const QJsonObject &result, const QString &error);
    void accountNotice(const QString &method, const QJsonObject &params);
    // The app-server process ended. A sign-in it was polling for died with it:
    // the device code it handed out will never complete.
    void appServerStopped(const QString &error);

private:
    void ensureStarted();
    void processStopped(const QString &error);
    qint64 request(const QString &method, const QJsonObject &params);
    void notify(const QString &method, const QJsonObject &params);
    void onStdout();
    void handle(const QJsonObject &msg);
    void startTurn();
    void prepareTurn();
    void finishTurn();
    void endTurnNow();

    Options m_opts;
    QProcess *m_proc = nullptr;
    QByteArray m_buf;
    qint64 m_nextId = 1;
    QHash<qint64, QString> m_pending; // request id -> method
    bool m_initialized = false;
    bool m_busy = false;
    QTimer m_turnTimeout;
    QTimer m_interruptGrace; // Stop asked; the provider has this long to honour it
    QString m_threadId;
    QString m_turnId;
    QString m_devInstructions;
    QString m_queuedText;
    QStringList m_queuedImages;
    bool m_accountOnly = false;
    bool m_threadRequested = false;
    bool m_gatewayToolsDirty = false;
    QList<QPair<QString, QJsonObject>> m_accountQueue;
};

} // namespace jarvis
