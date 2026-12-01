#include "FolderSync.h"
#include "jarvis/WorkspaceExcludes.h"

#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QSaveFile>
#include <QSet>
#include <QStandardPaths>
#include <memory>

namespace {
constexpr qint64 kMaxFile = 16LL * 1024 * 1024;

QString sha256(const QByteArray &d) { return QString::fromLatin1(QCryptographicHash::hash(d, QCryptographicHash::Sha256).toHex()); }

QString conflictName(const QString &rel, int n = 1)
{
    const QFileInfo fi(rel);
    const QString dir = fi.path() == QStringLiteral(".") ? QString() : fi.path() + QLatin1Char('/');
    const QString suffix = fi.completeSuffix();
    return dir + fi.baseName() + (n <= 1 ? QStringLiteral(" (laptop)") : QStringLiteral(" (laptop %1)").arg(n)) + (suffix.isEmpty() ? QString() : QLatin1Char('.') + suffix);
}
} // namespace

struct FolderSync::Run {
    QString bot, dir;
    Done done;
    QJsonObject state;                  // {dir, base:{path:sha}, cache:{path:{size,mtime,sha}}}
    QHash<QString, QString> base, local, remote;
    QSet<QString> skipped;              // present on a side but not synced (too big, link, unreadable)
    bool truncated = false;             // the server listed only part of the workspace
    QJsonObject cache;
    bool first = false;
    QStringList todo;                   // paths still to handle
    int up = 0, down = 0, delRemote = 0, delLocal = 0, conflicts = 0;
    QStringList errors;
};

FolderSync::FolderSync(QObject *parent) : QObject(parent)
{
    m_stateDir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation) + QStringLiteral("/sync");
}

QString FolderSync::statePath(const QString &bot) const
{
    QString safe = bot;
    safe.replace(QRegularExpression(QStringLiteral("[^A-Za-z0-9_.-]")), QStringLiteral("_"));
    return m_stateDir + QLatin1Char('/') + safe + QStringLiteral(".json");
}

FolderSync::Op FolderSync::decide(const QString &l, const QString &r, const QString &b, bool first)
{
    if (l == r)
        return l.isEmpty() ? Op::Forget : Op::Adopt; // same on both sides: just remember it
    if (first) {
        // Merge only: copy what's missing, keep both when they differ, never delete.
        if (l.isEmpty())
            return Op::Download;
        if (r.isEmpty())
            return Op::Upload;
        return Op::Conflict;
    }
    const bool lChanged = l != b, rChanged = r != b;
    if (lChanged && !rChanged)
        return l.isEmpty() ? Op::DeleteRemote : Op::Upload;
    if (rChanged && !lChanged)
        return r.isEmpty() ? Op::DeleteLocal : Op::Download;
    // both changed (differently)
    if (l.isEmpty())
        return Op::Download; // deleted here, edited there: the edit wins
    if (r.isEmpty())
        return Op::Upload;   // deleted there, edited here: the edit wins
    return Op::Conflict;
}

void FolderSync::sync(const QString &bot, const QString &localDir, Done done)
{
    if (!m_rpc || bot.isEmpty() || localDir.isEmpty() || m_busy.contains(bot)) {
        if (done)
            done(false, QStringLiteral("busy"));
        return;
    }
    const QString canonical = QFileInfo(localDir).canonicalFilePath();
    if (jarvis::workspaceSyncRootExcluded(canonical.isEmpty() ? localDir : canonical)) {
        const QString error = QStringLiteral("Credential and browser locations cannot sync");
        emit status(bot, error, false);
        if (done)
            done(false, error);
        return;
    }
    QDir().mkpath(localDir);
    QDir().mkpath(m_stateDir);
    auto r = std::make_shared<Run>();
    r->bot = bot;
    r->dir = QFileInfo(localDir).absoluteFilePath();
    r->done = std::move(done);
    m_busy.insert(bot, true);
    emit status(bot, QStringLiteral("Syncing…"), true);

    QFile sf(statePath(bot));
    if (sf.open(QIODevice::ReadOnly))
        r->state = QJsonDocument::fromJson(sf.readAll()).object();
    if (r->state.value(QStringLiteral("dir")).toString() != r->dir)
        r->state = QJsonObject{{QStringLiteral("dir"), r->dir}}; // a new folder: start over (merge)
    const QJsonObject b = r->state.value(QStringLiteral("base")).toObject();
    r->first = !r->state.contains(QStringLiteral("base"));
    for (auto it = b.begin(); it != b.end(); ++it)
        r->base.insert(it.key(), it.value().toString());
    r->cache = r->state.value(QStringLiteral("cache")).toObject();

    // Scan this side (hash only what changed since the last scan).
    QJsonObject cache;
    jarvis::WorkspaceSyncEntries entries(r->dir);
    while (entries.next()) {
        const QFileInfo &fi = entries.info;
        const QString &rel = entries.path;
        if (entries.excluded)
            continue;
        const QString abs = fi.absoluteFilePath();
        if (fi.isSymLink() || fi.size() > kMaxFile) {
            r->skipped.insert(rel); // present here: never read as "deleted here"
            continue;
        }
        const qint64 mt = fi.lastModified().toMSecsSinceEpoch();
        QJsonObject c = r->cache.value(rel).toObject();
        QString sha = c.value(QStringLiteral("sha")).toString();
        if (sha.isEmpty() || qint64(c.value(QStringLiteral("size")).toDouble()) != fi.size()
            || qint64(c.value(QStringLiteral("mtime")).toDouble()) != mt) {
            QFile f(abs);
            if (!f.open(QIODevice::ReadOnly)) {
                r->skipped.insert(rel);
                continue;
            }
            sha = sha256(f.readAll());
        }
        cache.insert(rel, QJsonObject{{QStringLiteral("size"), double(fi.size())}, {QStringLiteral("mtime"), double(mt)},
                                      {QStringLiteral("sha"), sha}});
        r->local.insert(rel, sha);
    }
    r->cache = cache;

    m_rpc(QStringLiteral("workspace.manifest"), QVariantMap{{QStringLiteral("bot"), bot},
                                                           {QStringLiteral("mapping_path"), r->dir},
                                                           {QStringLiteral("exclusion_policy"), 1}},
          [this, r](bool ok, const QVariantMap &res, const QString &err) {
              if (!ok)
                  return finish(r, false, err);
              if (res.value(QStringLiteral("transport")).toString() == QStringLiteral("syncthing"))
                  return finish(r, true, QStringLiteral("Syncthing manages this workspace"));
              r->truncated = res.value(QStringLiteral("truncated")).toBool();
              for (const QVariant &v : res.value(QStringLiteral("skipped")).toList())
                  r->skipped.insert(v.toString());
              for (const QVariant &v : res.value(QStringLiteral("files")).toList()) {
                  const QVariantMap f = v.toMap();
                  r->remote.insert(f.value(QStringLiteral("path")).toString(), f.value(QStringLiteral("sha256")).toString());
              }
              QSet<QString> all;
              for (const auto *h : {&r->local, &r->remote, &r->base})
                  for (auto it = h->begin(); it != h->end(); ++it)
                      if (!jarvis::workspaceSyncExcluded(it.key()))
                          all.insert(it.key());
              r->todo = QStringList(all.begin(), all.end());
              r->todo.sort();
              step(r);
          });
}

void FolderSync::step(std::shared_ptr<Run> r)
{
    while (!r->todo.isEmpty()) {
        const QString rel = r->todo.takeFirst();
        const QString l = r->local.value(rel), rm = r->remote.value(rel), b = r->base.value(rel);
        const QString abs = r->dir + QLatin1Char('/') + rel;
        // Absent is not deleted when that side skipped the path or listed only part
        // of itself: leave it alone (and keep its base) until both sides see it.
        if (r->skipped.contains(rel) || (r->truncated && rm.isEmpty() && !l.isEmpty()))
            continue;
        const Op op = decide(l, rm, b, r->first);
        auto next = [this, r] { step(r); };
        auto failed = [this, r, rel](const QString &e) { r->errors << rel + QStringLiteral(": ") + e; step(r); };
        switch (op) {
        case Op::None:
            continue;
        case Op::Adopt:
            r->base.insert(rel, l);
            continue;
        case Op::Forget:
            r->base.remove(rel);
            continue;
        case Op::DeleteLocal:
            QFile::remove(abs);
            r->base.remove(rel);
            r->cache.remove(rel);
            ++r->delLocal;
            continue;
        case Op::DeleteRemote:
            m_rpc(QStringLiteral("workspace.remove"), {{QStringLiteral("bot"), r->bot}, {QStringLiteral("path"), rel}, {QStringLiteral("base_sha"), rm}},
                  [r, rel, next, failed](bool ok, const QVariantMap &, const QString &e) {
                      if (!ok) return failed(e);
                      r->base.remove(rel);
                      ++r->delRemote;
                      next();
                  });
            return;
        case Op::Upload: {
            QFile f(abs);
            if (!f.open(QIODevice::ReadOnly)) { r->errors << rel; continue; }
            const QByteArray d = f.readAll();
            m_rpc(QStringLiteral("workspace.write"),
                  {{QStringLiteral("bot"), r->bot}, {QStringLiteral("path"), rel}, {QStringLiteral("base_sha"), rm},
                   {QStringLiteral("data_b64"), QString::fromLatin1(d.toBase64())}},
                  [r, rel, l, next, failed](bool ok, const QVariantMap &, const QString &e) {
                      if (!ok) return failed(e);
                      r->base.insert(rel, l);
                      ++r->up;
                      next();
                  });
            return;
        }
        case Op::Download:
        case Op::Conflict:
            m_rpc(QStringLiteral("workspace.read"), {{QStringLiteral("bot"), r->bot}, {QStringLiteral("path"), rel}},
                  [this, r, rel, abs, op, l, next, failed](bool ok, const QVariantMap &res, const QString &e) {
                      if (!ok) return failed(e);
                      const QByteArray d = QByteArray::fromBase64(res.value(QStringLiteral("data_b64")).toString().toLatin1());
                      const QString sha = sha256(d);
                      QString keptRel;
                      if (op == Op::Conflict) {
                          // keep this laptop's version beside it, and send that one up too
                          // a name no side has used yet: an earlier conflict copy is never overwritten
                          for (int n = 1;; ++n) {
                              keptRel = conflictName(rel, n);
                              if (!r->local.contains(keptRel) && !r->remote.contains(keptRel) && !r->base.contains(keptRel)
                                  && !QFileInfo::exists(r->dir + QLatin1Char('/') + keptRel))
                                  break;
                          }
                          if (!QFile::rename(abs, r->dir + QLatin1Char('/') + keptRel))
                              return failed(QStringLiteral("can't keep this laptop's copy"));
                      }
                      QDir().mkpath(QFileInfo(abs).absolutePath());
                      QSaveFile f(abs);
                      if (!f.open(QIODevice::WriteOnly) || f.write(d) != d.size() || !f.commit())
                          return failed(QStringLiteral("can't write here"));
                      r->base.insert(rel, sha);
                      r->cache.remove(rel);
                      if (op == Op::Conflict) {
                          ++r->conflicts;
                          r->local.insert(keptRel, l);
                          r->todo.prepend(keptRel); // uploads it (new on the server)
                          if (!r->remote.contains(keptRel))
                              r->remote.insert(keptRel, QString());
                      } else {
                          ++r->down;
                      }
                      next();
                  });
            return;
        }
    }
    finish(r, r->errors.isEmpty(), r->errors.join(QStringLiteral("; ")));
}

void FolderSync::finish(std::shared_ptr<Run> r, bool ok, const QString &why)
{
    m_busy.remove(r->bot);
    if (ok || !r->errors.isEmpty()) {
        // Save what did sync, even if a few files failed (they retry next time).
        QJsonObject base;
        for (auto it = r->base.begin(); it != r->base.end(); ++it)
            base.insert(it.key(), it.value());
        r->state.insert(QStringLiteral("base"), base);
        r->state.insert(QStringLiteral("cache"), r->cache);
        QSaveFile f(statePath(r->bot));
        if (f.open(QIODevice::WriteOnly)) {
            f.write(QJsonDocument(r->state).toJson(QJsonDocument::Compact));
            f.commit();
        }
    }
    QString summary;
    if (!ok && r->errors.isEmpty())
        summary = QStringLiteral("Couldn't sync: ") + why;
    else {
        QStringList parts;
        if (r->up) parts << QStringLiteral("%1 up").arg(r->up);
        if (r->down) parts << QStringLiteral("%1 down").arg(r->down);
        if (r->delRemote + r->delLocal) parts << QStringLiteral("%1 removed").arg(r->delRemote + r->delLocal);
        if (r->conflicts) parts << QStringLiteral("%1 kept both").arg(r->conflicts);
        summary = QStringLiteral("Synced · %1 files").arg(r->base.size())
                + (parts.isEmpty() ? QString() : QStringLiteral(" · ") + parts.join(QStringLiteral(", ")));
        if (!r->errors.isEmpty())
            summary += QStringLiteral(" · %1 failed").arg(r->errors.size());
    }
    emit status(r->bot, summary, ok);
    if (r->done)
        r->done(ok, summary);
}
