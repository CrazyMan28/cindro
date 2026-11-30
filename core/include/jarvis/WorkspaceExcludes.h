#pragma once

#include <QSet>
#include <QString>
#include <QStringList>

namespace jarvis {

// Applied both before hashing a manifest entry and before transferring it.
// Compare case-insensitively so a case change between Windows and Linux cannot
// turn a protected path into an ordinary file.
inline bool workspaceSyncExcluded(QString path)
{
    static const QSet<QString> protectedNames{
        QStringLiteral("vault"), QStringLiteral("secrets"), QStringLiteral("credentials"),
        QStringLiteral("browser-profiles"), QStringLiteral("browser_profiles"), QStringLiteral("user data"),
        QStringLiteral("chromium-profile"), QStringLiteral("chrome-profile"), QStringLiteral("cookies"),
        QStringLiteral("cookies-journal"), QStringLiteral("login data"), QStringLiteral("local state"),
        QStringLiteral("cindro-state"), QStringLiteral("cindro_state"), QStringLiteral("jarvis-state"),
        QStringLiteral("admin_token"), QStringLiteral("control_token"), QStringLiteral("mcp_token"),
        QStringLiteral("outpost_mcp_token"), QStringLiteral("outpost_operator_token"),
        QStringLiteral("proxmox_inventory_token"), QStringLiteral("device_keys.json"),
        QStringLiteral("approval_keys.json"), QStringLiteral("recovery_pin.json"),
        QStringLiteral("auth.json"), QStringLiteral("token.json"), QStringLiteral("tokens.json"),
        QStringLiteral("cache"), QStringLiteral("caches"), QStringLiteral("node_modules"),
        QStringLiteral("__pycache__"), QStringLiteral("tmp"), QStringLiteral("temp"),
    };
    static const QStringList protectedFilePrefixes{
        QStringLiteral("secrets."), QStringLiteral("credentials."), QStringLiteral("client_secret"),
        QStringLiteral("service-account"), QStringLiteral("service_account"),
        QStringLiteral("id_rsa"), QStringLiteral("id_ecdsa"), QStringLiteral("id_ed25519"),
    };
    static const QStringList protectedSuffixes{
        QStringLiteral(".key"), QStringLiteral(".pem"), QStringLiteral(".p12"), QStringLiteral(".pfx"),
        QStringLiteral(".jks"), QStringLiteral(".kdbx"), QStringLiteral(".sock"), QStringLiteral(".socket"),
        QStringLiteral(".db"), QStringLiteral(".db-wal"), QStringLiteral(".db-shm"), QStringLiteral(".db-journal"),
        QStringLiteral(".sqlite"), QStringLiteral(".sqlite-wal"), QStringLiteral(".sqlite-shm"),
        QStringLiteral(".sqlite-journal"), QStringLiteral(".sqlite3"), QStringLiteral(".sqlite3-wal"),
        QStringLiteral(".sqlite3-shm"), QStringLiteral(".sqlite3-journal"), QStringLiteral(".mdb"),
        QStringLiteral(".db3"), QStringLiteral(".dump"), QStringLiteral(".tmp"), QStringLiteral(".part"),
        QStringLiteral(".crdownload"),
    };
    path.replace(QLatin1Char('\\'), QLatin1Char('/'));
    QString previous;
    for (QString part : path.toCaseFolded().split(QLatin1Char('/'), Qt::SkipEmptyParts)) {
        // Windows ignores trailing periods and spaces on ordinary paths.
        while (part.endsWith(QLatin1Char('.')) || part.endsWith(QLatin1Char(' ')))
            part.chop(1);
        if (part.isEmpty() || part.startsWith(QLatin1Char('.')) || protectedNames.contains(part))
            return true;
        if ((previous == QStringLiteral("chrome") || previous == QStringLiteral("chromium")) &&
            (part == QStringLiteral("default") || part.startsWith(QStringLiteral("profile "))))
            return true;
        previous = part;
        for (const QString &prefix : protectedFilePrefixes)
            if (part.startsWith(prefix) && !part.endsWith(QStringLiteral(".pub")))
                return true;
        for (const QString &suffix : protectedSuffixes)
            if (part.endsWith(suffix))
                return true;
    }
    return false;
}

} // namespace jarvis
