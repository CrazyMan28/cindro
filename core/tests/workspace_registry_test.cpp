#include "jarvis/WorkspaceRegistry.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QTemporaryDir>

#include <cstdio>

using namespace jarvis;

namespace {
int failures = 0;
void check(bool ok, const char *message)
{
    if (!ok) {
        std::fprintf(stderr, "FAIL: %s\n", message);
        ++failures;
    }
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir dir;
    if (!dir.isValid())
        return 1;
    const QString path = dir.filePath(QStringLiteral("registry.json"));
    const QString primary = dir.filePath(QStringLiteral("primary"));
    const QString second = dir.filePath(QStringLiteral("second"));
    QDir().mkdir(primary);
    QDir().mkdir(second);
    WorkspaceRegistry registry(path);
    QString error;
    check(registry.open(&error), "create the registry");
    check(registry.addRoot({"root-main", "bot-a", "Main", primary, {}, {}}, &error),
          "register an owner and its primary root");
    check(registry.addRoot({"root-notes", "bot-a", "Notes", second, {}, {}}, &error),
          "one bot can own multiple roots");
    check(!registry.addRoot({"root-alias", "bot-b", "Alias", primary, {}, {}}, &error),
          "two independent owners cannot register the same directory");
    check(registry.canAccess("root-main", "bot-a", WorkspaceAccess::Write), "owner may write");
    check(!registry.canAccess("root-main", "bot-b", WorkspaceAccess::Read), "unshared root is private");
    check(registry.setAccess("root-main", "bot-b", WorkspaceAccess::Read, &error), "share read access");
    check(registry.canAccess("root-main", "bot-b", WorkspaceAccess::Read), "reader can access the shared root");
    check(!registry.canAccess("root-main", "bot-b", WorkspaceAccess::Write), "reader cannot write");
    check(registry.setDevicePath("root-main", "dual-linux", "/home/me/Main", &error), "set Linux mapping");
    check(registry.setDevicePath("root-main", "dual-windows", "C:/Users/me/Main", &error), "set Windows mapping");
    check(!registry.setDevicePath("root-main", "bad", "../outside", &error), "reject relative device path");
    check(registry.setDevicePath("root-main", QStringLiteral("Léa’s laptop:win"),
                                 QStringLiteral("//nas/projects/Main"), &error), "preserve a legacy Unicode UNC mapping");

    WorkspaceRegistry reopened(path);
    check(reopened.open(&error), "open existing registry");
    const auto record = reopened.root("root-main");
    check(record && record->devicePaths.value("dual-linux") == "/home/me/Main" &&
              record->devicePaths.value("dual-windows") == "C:/Users/me/Main", "persist per-device mappings");
    check(reopened.rootsFor("bot-b").size() == 1, "listing enforces persisted access");
    check(record && record->devicePaths.value(QStringLiteral("Léa’s laptop:win")) == "//nas/projects/Main",
          "the legacy UNC mapping survives a reload");
    check(reopened.revokeShares("bot-b", &error), "revoke shares on archive");
    check(reopened.rootsFor("bot-b").isEmpty(), "revocation takes effect immediately");
    return failures != 0;
}
