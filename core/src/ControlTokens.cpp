#include "jarvis/ControlTokens.h"

#include "jarvis/Config.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QRandomGenerator>

namespace jarvis {

namespace {

QString baseDir(const QString &configDir)
{
    return configDir.isEmpty() ? Config::configDir() : configDir;
}

QString readTrimmed(const QString &path)
{
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly))
        return QString();
    return QString::fromLatin1(f.readAll().trimmed());
}

QString freshToken()
{
    // 32 bytes from the OS CSPRNG, hex-encoded (same shape as the pre-E44
    // libsodium token, so clients that sanity-check the length keep working).
    QByteArray buf(32, Qt::Uninitialized);
    auto *rng = QRandomGenerator::system();
    for (int i = 0; i < buf.size(); ++i)
        buf[i] = char(rng->bounded(256));
    return QString::fromLatin1(buf.toHex());
}

// Write `token` to `path` with 0600 permissions applied BEFORE the secret
// lands (an existing file is truncated in place, so its mode is re-applied
// first too).
bool writeSecret(const QString &path, const QString &token, QString *err)
{
    QFile f(path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        if (err)
            *err = QStringLiteral("cannot write ") + path + QStringLiteral(": ") + f.errorString();
        return false;
    }
    if (!f.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner)) {
        f.close();
        f.remove();
        if (err)
            *err = QStringLiteral("cannot chmod 0600 ") + path;
        return false;
    }
    const QByteArray bytes = token.toLatin1();
    if (f.write(bytes) != bytes.size()) {
        if (err)
            *err = QStringLiteral("short write to ") + path;
        return false;
    }
    f.close();
    return true;
}

} // namespace

QString ControlTokens::adminDir(const QString &configDir)
{
    return baseDir(configDir) + QStringLiteral("/admin");
}

QString ControlTokens::adminTokenPath(const QString &configDir)
{
    return adminDir(configDir) + QStringLiteral("/admin_token");
}

QString ControlTokens::engineTokenPath(const QString &configDir)
{
    return baseDir(configDir) + QStringLiteral("/control_token");
}

bool ControlTokens::ensure(ControlTokens *out, QString *err, const QString &configDir)
{
    if (!out)
        return false;
    *out = ControlTokens{};
    const QString base = baseDir(configDir);
    if (!QDir().mkpath(base)) {
        if (err)
            *err = QStringLiteral("cannot create ") + base;
        return false;
    }
    const QString adir = adminDir(configDir);
    if (!QDir().mkpath(adir)) {
        if (err)
            *err = QStringLiteral("cannot create ") + adir;
        return false;
    }
    // 0700: only the owner may list/traverse the admin dir.
    QFile::setPermissions(adir, QFileDevice::ReadOwner | QFileDevice::WriteOwner |
                                    QFileDevice::ExeOwner);

    const QString apath = adminTokenPath(configDir);
    const QString epath = engineTokenPath(configDir);
    const QString legacy = readTrimmed(epath);

    QString admin = readTrimmed(apath);
    bool adminCreated = false;
    if (admin.isEmpty()) {
        admin = freshToken();
        if (!writeSecret(apath, admin, err))
            return false;
        adminCreated = true;
    } else {
        // Re-assert 0600 on every start (best-effort; the value is already there).
        QFile::setPermissions(apath, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    }

    // The engine token lives at the legacy path. Rotate it when the admin
    // token was just created (first start after the split: the old value was
    // the full-power token and may have been read by a model shell), when it
    // is missing, or if it somehow equals the admin token.
    QString engine = legacy;
    if (adminCreated || engine.isEmpty() || engine == admin) {
        do {
            engine = freshToken();
        } while (engine == admin);
        if (!writeSecret(epath, engine, err))
            return false;
        out->rotatedLegacy = adminCreated && !legacy.isEmpty();
    } else {
        QFile::setPermissions(epath, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    }

    out->admin = admin;
    out->engine = engine;
    return true;
}

QString ControlTokens::readAdminToken(const QString &configDir)
{
    return readTrimmed(adminTokenPath(configDir));
}

QStringList ControlTokens::secretEnvNames()
{
    return {QStringLiteral("JARVIS_ADMIN_TOKEN"), QStringLiteral("JARVIS_ADMIN_TOKEN_FILE"),
            QStringLiteral("JARVIS_CONTROL_TOKEN"), QStringLiteral("CINDRO_ADMIN_TOKEN"),
            QStringLiteral("CINDRO_CORE_CONTROL_TOKEN"), QStringLiteral("JARVIS_CONTROL_URL")};
}

void ControlTokens::scrubChildEnvironment(QProcessEnvironment &env)
{
    for (const QString &k : secretEnvNames())
        env.remove(k);
}

bool ControlTokens::equals(const QString &a, const QString &b)
{
    if (a.isEmpty() || b.isEmpty())
        return false;
    const QByteArray x = a.toUtf8();
    const QByteArray y = b.toUtf8();
    if (x.size() != y.size())
        return false;
    unsigned char diff = 0;
    for (int i = 0; i < x.size(); ++i)
        diff |= static_cast<unsigned char>(x[i] ^ y[i]);
    return diff == 0;
}

} // namespace jarvis
