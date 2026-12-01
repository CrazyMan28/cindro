#pragma once

// M4 / E21.09: two-way sync between a folder on THIS laptop and a bot's
// workspace on the server (workspace.* RPCs). Three-way against the hashes of
// the last successful sync, so it knows which side changed:
//
//   only here changed   -> upload        only there changed -> download
//   deleted here        -> delete there  deleted there      -> delete here
//   both changed        -> keep both: the server's copy takes the name, this
//                          laptop's is kept as "name (laptop).ext" and uploaded
//
// The first sync of a folder never deletes anything: it merges both sides.
// Hidden files, links and files over 16 MB are skipped.

#include <QHash>
#include <QObject>
#include <QString>
#include <QVariantMap>
#include <functional>

class FolderSync : public QObject
{
    Q_OBJECT
public:
    using Reply = std::function<void(bool ok, const QVariantMap &result, const QString &error)>;
    using Rpc = std::function<void(const QString &method, const QVariantMap &params, Reply reply)>;
    using Done = std::function<void(bool ok, const QString &summary)>;

    explicit FolderSync(QObject *parent = nullptr);
    void setRpc(Rpc rpc) { m_rpc = std::move(rpc); }
    // Where the per-bot sync state lives (defaults to the app data dir).
    void setStateDir(const QString &dir) { m_stateDir = dir; }

    void sync(const QString &bot, const QString &localDir, Done done = {});
    bool busy(const QString &bot) const { return m_busy.contains(bot); }

    struct Local { qint64 size = 0; qint64 mtime = 0; QString sha; };
    // Pure planning step (unit-tested): which ops to run for each path.
    enum class Op { None, Upload, Download, DeleteRemote, DeleteLocal, Conflict, Adopt, Forget };
    static Op decide(const QString &local, const QString &remote, const QString &base, bool firstSync);

signals:
    void status(const QString &bot, const QString &text, bool ok);

private:
    struct Run;
    void reviewRemovals(const std::shared_ptr<Run> &r, Op operation);
    void step(std::shared_ptr<Run> r);
    void finish(std::shared_ptr<Run> r, bool ok, const QString &why);
    QString statePath(const QString &bot) const;

    Rpc m_rpc;
    QString m_stateDir;
    QHash<QString, bool> m_busy;
};
