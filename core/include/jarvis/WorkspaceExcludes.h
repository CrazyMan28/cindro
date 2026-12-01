#pragma once

#include <QDir>
#include <QDirIterator>
#include <QSet>
#include <QString>
#include <QStringList>

#include <memory>

namespace jarvis {

inline const QSet<QString> &workspaceExcludedNames()
{
    static const QSet<QString> protectedNames{
        QStringLiteral("vault"), QStringLiteral("vault.json"), QStringLiteral("vault.salt"),
        QStringLiteral("secrets"), QStringLiteral("credentials"), QStringLiteral("cli-auth"),
        QStringLiteral("browser-profiles"), QStringLiteral("browser_profiles"), QStringLiteral("user data"),
        QStringLiteral("chromium-profile"), QStringLiteral("chrome-profile"), QStringLiteral("cookies"),
        QStringLiteral("cookies-journal"), QStringLiteral("login data"), QStringLiteral("login data-journal"),
        QStringLiteral("web data"), QStringLiteral("web data-journal"), QStringLiteral("local state"),
        QStringLiteral("logins.json"), QStringLiteral("logins-backup.json"), QStringLiteral("key4.db"),
        QStringLiteral("application_default_credentials.json"), QStringLiteral("terraform.tfstate.backup"),
        QStringLiteral("cindro-state"), QStringLiteral("cindro_state"), QStringLiteral("jarvis-state"),
        QStringLiteral("admin_token"), QStringLiteral("control_token"), QStringLiteral("mcp_token"),
        QStringLiteral("outpost_mcp_token"), QStringLiteral("outpost_operator_token"),
        QStringLiteral("proxmox_inventory_token"), QStringLiteral("device_keys.json"),
        QStringLiteral("approval_keys.json"), QStringLiteral("recovery_pin.json"),
        QStringLiteral("auth.json"), QStringLiteral("token.json"), QStringLiteral("tokens.json"),
        QStringLiteral("cache"), QStringLiteral("caches"), QStringLiteral("node_modules"),
        QStringLiteral("__pycache__"), QStringLiteral("tmp"), QStringLiteral("temp"),
    };
    return protectedNames;
}

inline const QStringList &workspaceExcludedPrefixes()
{
    static const QStringList protectedFilePrefixes{
        QStringLiteral("secrets."), QStringLiteral("credentials."), QStringLiteral("client_secret"),
        QStringLiteral("service-account"), QStringLiteral("service_account"),
        QStringLiteral("id_rsa"), QStringLiteral("id_ecdsa"), QStringLiteral("id_ed25519"),
    };
    return protectedFilePrefixes;
}

inline const QStringList &workspaceExcludedSuffixes()
{
    static const QStringList protectedSuffixes{
        QStringLiteral(".key"), QStringLiteral(".pem"), QStringLiteral(".p12"), QStringLiteral(".pfx"),
        QStringLiteral(".jks"), QStringLiteral(".kdbx"), QStringLiteral(".sock"), QStringLiteral(".socket"),
        QStringLiteral(".db"), QStringLiteral(".db-wal"), QStringLiteral(".db-shm"), QStringLiteral(".db-journal"),
        QStringLiteral(".sqlite"), QStringLiteral(".sqlite-wal"), QStringLiteral(".sqlite-shm"),
        QStringLiteral(".sqlite-journal"), QStringLiteral(".sqlite3"), QStringLiteral(".sqlite3-wal"),
        QStringLiteral(".sqlite3-shm"), QStringLiteral(".sqlite3-journal"), QStringLiteral(".mdb"),
        QStringLiteral(".db3"), QStringLiteral(".dump"), QStringLiteral(".tmp"), QStringLiteral(".part"),
        QStringLiteral(".crdownload"), QStringLiteral(".tfstate"), QStringLiteral(".tfstate.backup"),
    };
    return protectedSuffixes;
}

// Applied both before hashing a manifest entry and before transferring it.
// Compare case-insensitively so a case change between Windows and Linux cannot
// turn a protected path into an ordinary file.
inline bool workspaceSyncExcluded(QString path)
{
    const auto &protectedNames = workspaceExcludedNames();
    const auto &protectedFilePrefixes = workspaceExcludedPrefixes();
    const auto &protectedSuffixes = workspaceExcludedSuffixes();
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
        if (previous == QStringLiteral("gh") && part == QStringLiteral("hosts.yml"))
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

// A selected root can itself sit inside an excluded profile, so a relative
// manifest path alone is insufficient. Ignore ordinary ancestor directories,
// e.g. a project inside /tmp or ~/.local/share.
inline bool workspaceSyncRootExcluded(QString path)
{
    path.replace(QLatin1Char('\\'), QLatin1Char('/'));
    const auto parts = QDir::cleanPath(path).toCaseFolded().split(QLatin1Char('/'), Qt::SkipEmptyParts);
    if (parts.isEmpty())
        return true;
    static const QSet<QString> protectedAncestors{
        QStringLiteral(".ssh"), QStringLiteral(".gnupg"), QStringLiteral(".aws"), QStringLiteral(".azure"),
        QStringLiteral(".codex"), QStringLiteral(".claude"), QStringLiteral(".computer-use"),
        QStringLiteral(".mozilla"), QStringLiteral("firefox"), QStringLiteral("google-chrome"),
        QStringLiteral("chromium"), QStringLiteral("browser-profiles"), QStringLiteral("browser_profiles"),
        QStringLiteral("chrome-profile"), QStringLiteral("chromium-profile"), QStringLiteral("user data"),
        QStringLiteral("cli-auth"), QStringLiteral("vault"), QStringLiteral("secrets"),
        QStringLiteral("credentials"), QStringLiteral("cindro-state"), QStringLiteral("jarvis-state"),
    };
    const auto normalized = QStringLiteral("/") + parts.join(QLatin1Char('/')) + QLatin1Char('/');
    if (normalized.contains(QStringLiteral("/.local/share/jarvis/")) ||
        normalized.contains(QStringLiteral("/.config/jarvis/")))
        return true;
    for (const QString &part : parts)
        if (protectedAncestors.contains(part))
            return true;
    return workspaceSyncExcluded(parts.last());
}

// Iterates one directory at a time, yielding an excluded directory once
// without enumerating its contents. Symlinks never become recursion roots.
class WorkspaceSyncEntries {
public:
    explicit WorkspaceSyncEntries(const QString &root, bool includeDirectories = false)
        : m_root(root), m_dirs{root}, m_includeDirectories(includeDirectories) {}

    bool next()
    {
        for (;;) {
            if (m_dir && m_dir->hasNext()) {
                m_dir->next();
                info = m_dir->fileInfo();
                path = m_root.relativeFilePath(info.absoluteFilePath());
                excluded = workspaceSyncExcluded(path);
                if (info.isDir() && !info.isSymLink() && !excluded) {
                    m_dirs.append(info.absoluteFilePath());
                    if (!m_includeDirectories)
                        continue;
                }
                return true;
            }
            if (m_dirs.isEmpty())
                return false;
            m_dir = std::make_unique<QDirIterator>(m_dirs.takeLast(), QDir::AllEntries | QDir::NoDotAndDotDot);
        }
    }

    QFileInfo info;
    QString path;
    bool excluded = false;

private:
    QDir m_root;
    QStringList m_dirs;
    std::unique_ptr<QDirIterator> m_dir;
    bool m_includeDirectories = false;
};

} // namespace jarvis
