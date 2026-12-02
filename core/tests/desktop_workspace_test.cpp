#include "jarvis/DesktopWorkspace.h"
#include "jarvis/FileBroker.h"
#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QTemporaryDir>
#include <cstdio>
#include <algorithm>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

using namespace jarvis;
int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir dir;
    const QString root = dir.filePath("host"), copy = dir.filePath("copy");
    QDir().mkpath(root + "/.aws");
    QDir().mkpath(root + "/private-directory");
    QDir().mkpath(copy);
    const auto write = [](const QString &path, const QByteArray &data) {
        QFile file(path); return file.open(QIODevice::WriteOnly) && file.write(data) == data.size();
    };
    if (!write(root + "/allowed.txt", "original") || !write(root + "/.env", "private") ||
        !write(root + "/.aws/auth.json", "private") || !write(root + "/auth.json", "private") ||
        !write(root + "/key.pem", "private") || !write(root + "/ordinary.txt", "my password is fixturesecret") ||
        !write(root + "/private-directory/note.txt", "denied") || !write(root + "/denied.txt", "denied") ||
        !QFile::link(root + "/.env", root + "/shortcut")) return 1;
    if (!write(dir.filePath("outside-file"), "outside") ||
        ::link(QFile::encodeName(dir.filePath("outside-file")).constData(), QFile::encodeName(root + "/hardlink").constData()) != 0) return 1;
    const int socket = ::socket(AF_UNIX, SOCK_STREAM, 0);
    sockaddr_un address{}; address.sun_family = AF_UNIX;
    const auto socketPath = QFile::encodeName(root + "/daemon-endpoint");
    if (socket < 0 || socketPath.size() >= int(sizeof(address.sun_path))) return 1;
    std::copy(socketPath.begin(), socketPath.end(), address.sun_path);
    if (::bind(socket, reinterpret_cast<sockaddr *>(&address), sizeof(address)) != 0) return 1;
    const auto snapshot = DesktopWorkspace::capture(root, copy, "fixture", [](const QString &path) { return path != "denied.txt" && !path.startsWith("private-directory"); });
    int failures = 0;
    const auto check = [&](bool ok, const char *description) {
        if (!ok) { std::fprintf(stderr, "FAIL: %s\n", description); ++failures; }
    };
    check(!snapshot.directory.isEmpty(), qPrintable(snapshot.error));
    check(QFile::exists(copy + "/allowed.txt"), "authorized regular file is copied");
    for (const QString &name : {QStringLiteral(".env"), QStringLiteral(".aws/auth.json"), QStringLiteral("auth.json"),
            QStringLiteral("key.pem"), QStringLiteral("daemon-endpoint"), QStringLiteral("shortcut"), QStringLiteral("hardlink"),
            QStringLiteral("ordinary.txt"), QStringLiteral("denied.txt"), QStringLiteral("private-directory")})
        check(!QFile::exists(copy + '/' + name), "private or special file is excluded");
    check(write(root + "/late-secret.txt", "late"), "fixture adds host file after capture");
    check(!QFile::exists(copy + "/late-secret.txt"), "later host additions cannot enter desktop");
    check(write(copy + "/allowed.txt", "app edit"), "application edits its private copy");
    FileBroker host(root, 1024), working(copy, 1024);
    const auto baseline = host.read("allowed.txt");
    check(baseline.contents == "original", "application edit does not overwrite host");
    check(snapshot.revisions.value("allowed.txt").toString() == DesktopWorkspace::revision(baseline.sha256), "baseline records broker revision");
    check(host.write("allowed.txt", "external", &baseline.sha256).status == FileBroker::Status::Ok, "host can change independently");
    check(host.write("allowed.txt", working.read("allowed.txt").contents, &baseline.sha256).status == FileBroker::Status::Conflict,
          "publishing stale app edit respects existing broker conflict");
    ::close(socket);
    return failures ? 1 : 0;
}
