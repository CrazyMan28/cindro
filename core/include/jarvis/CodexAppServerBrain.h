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
#include "jarvis/Protocol.h"

#include <QHash>
#include <QJsonObject>
#include <QList>
#include <QMap>
#include <QProcess>
#include <QStringList>

namespace jarvis {

// Pure: one JSON-RPC message from the app-server -> Contract B events.
QList<NormalizedBrainEvent> parseAppServerMessage(const QJsonObject &msg);

class CodexAppServerBrain : public Brain {
    Q_OBJECT
public:
    struct Options {
        QString program = QStringLiteral("codex");
        QString cwd;
        QString model;
        QString effort;                        // low | medium | high ("" = default)
        QString sandbox = QStringLiteral("workspace-write");
        QString resumeThreadId;
        QStringList configOverrides;           // -c key=value (MCP servers etc.)
        QMap<QString, QString> extraEnv;
        QString codexHome;
    };
    explicit CodexAppServerBrain(Options opts, QObject *parent = nullptr);
    ~CodexAppServerBrain() override;

    void send(const QString &text, const QStringList &images = {}) override;
    void cancel() override;
    void setSystemPromptAppend(const QString &text) override;
    bool isBusy() const override { return m_busy; }
    QString threadId() const { return m_threadId; }
    QStringList buildArgs() const;

private:
    void ensureStarted();
    qint64 request(const QString &method, const QJsonObject &params);
    void notify(const QString &method, const QJsonObject &params);
    void onStdout();
    void handle(const QJsonObject &msg);
    void startTurn();
    void finishTurn();

    Options m_opts;
    QProcess *m_proc = nullptr;
    QByteArray m_buf;
    qint64 m_nextId = 1;
    QHash<qint64, QString> m_pending; // request id -> method
    bool m_initialized = false;
    bool m_busy = false;
    QString m_threadId;
    QString m_turnId;
    QString m_devInstructions;
    QString m_queuedText;
    QStringList m_queuedImages;
};

} // namespace jarvis
