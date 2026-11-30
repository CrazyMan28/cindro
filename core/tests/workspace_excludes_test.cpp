#include "jarvis/WorkspaceExcludes.h"

#include <QStringList>
#include <cstdio>

using jarvis::workspaceSyncExcluded;

int main()
{
    const QStringList excluded{
        ".env", "project/.ENV.production", "project\\secrets.JSON", "repo/.git/config",
        "repo/.codex/auth.json", "repo/.claude/settings.json", "ssh/private.pem",
        "vault/notes.txt", "keystore/key.pfx", "Desktop/Browser-Profiles/Profile 1/Cookies",
        "project/db.sqlite-wal", "project/control_token", "logs/agent.sock",
        "project/node_modules/example/index.js", "project/__pycache__/module.pyc",
        "project/cindro-state/messages.jsonl", "project/service-account-prod.json",
        "project/id_ed25519", "project/credentials.yml", "Chrome/Default/Preferences",
        "chromium/Profile 2/History", "vault. /notes.txt", "project/private.pem. ",
        "backup/vault.json", "dev/application_default_credentials.json",
        "cli-auth/config.toml", "profile/logins.json", "gh/hosts.yml",
    };
    const QStringList allowed{"README.md", "src/test_auth.cpp", "notes/key-management.md",
                               "photos/school.jpg", "docs/secrets-guide.md", "keys/example.pub"};
    for (const QString &path : excluded) {
        if (!workspaceSyncExcluded(path)) {
            std::fprintf(stderr, "FAIL: expected sync exclusion for %s\n", qPrintable(path));
            return 1;
        }
    }
    for (const QString &path : allowed) {
        if (workspaceSyncExcluded(path)) {
            std::fprintf(stderr, "FAIL: expected sync to include %s\n", qPrintable(path));
            return 1;
        }
    }
    if (!jarvis::workspaceSyncRootExcluded("C:/Users/A/AppData/Local/Google/Chrome/User Data/Default") ||
        !jarvis::workspaceSyncRootExcluded("/home/a/.config/chromium/Profile 2") ||
        !jarvis::workspaceSyncRootExcluded("/home/a/.mozilla/firefox/k4cc.default") ||
        jarvis::workspaceSyncRootExcluded("/tmp/local-project") ||
        jarvis::workspaceSyncRootExcluded("/home/a/.local/share/project")) {
        std::fprintf(stderr, "FAIL: sync root layout exclusions\n");
        return 1;
    }
    return 0;
}
