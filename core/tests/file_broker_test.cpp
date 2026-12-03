#include "jarvis/FileBroker.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QTemporaryDir>
#include <atomic>
#include <cstdio>
#include <thread>
#include <sys/stat.h>
#include <unistd.h>

using jarvis::FileBroker;
using Status = FileBroker::Status;

namespace {
int failures = 0;
void check(bool ok, const char *message)
{
    if (!ok) {
        std::fprintf(stderr, "FAIL: %s\n", message);
        ++failures;
    }
}
}

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir dir;
    const QString workspace = dir.filePath("workspace");
    const QString outside = dir.filePath("outside");
    if (!dir.isValid() || !QDir().mkpath(workspace + "/docs") || !QDir().mkpath(outside))
        return 1;
    FileBroker broker(workspace, 1024);
    const QString absent;
    const auto written = broker.write("docs/note.md", "first", &absent);
    check(written.status == Status::Ok, "create inside workspace");
    check(broker.read("docs/note.md").contents == "first", "read inside workspace");
    check(broker.write("docs/note.md", "bad overwrite", &absent).status == Status::Conflict,
          "must-be-absent precondition");
    const auto current = broker.inspect("docs/note.md", {}, {});
    check(broker.inspect("docs/note.md", current.version, current.sha256).contents.isEmpty(),
          "unmodified open file can reuse the hash");
    check(broker.write("docs/note.md", "second", &written.sha256).status == Status::Ok, "edit from current hash");
    check(broker.remove("docs/note.md", &written.sha256).status == Status::Conflict, "stale deletes conflict");
    check(broker.write("../outside/secret", "blocked").status == Status::InvalidPath, "traversal rejected");
    check(broker.read("docs/../docs/note.md").status == Status::InvalidPath, "normalized traversal rejected");
    {
        const QString chosenRoot = dir.filePath("selected-project");
        check(QDir().mkpath(chosenRoot), "create an explicitly selected project");
        const int descriptor = FileBroker::openDirectory(chosenRoot);
        const QString identity = FileBroker::directoryIdentity(descriptor);
        if (descriptor >= 0) ::close(descriptor);
        check(!identity.isEmpty(), "project identity comes from the opened descriptor");
        FileBroker pinned(chosenRoot, 1024, identity);
        check(pinned.write("note.txt", "selected").status == Status::Ok, "pinned project permits authorized writes");
        check(QDir().rename(chosenRoot, dir.filePath("old-project")) && QDir().mkpath(chosenRoot), "replace project root with a different directory");
        check(pinned.read("note.txt").status != Status::Ok && pinned.write("outside.txt", "blocked").status != Status::Ok &&
              pinned.list({}, {}, 10).status != Status::Ok && pinned.listPage({}, {}, 10).status != Status::Ok,
              "root replacement cannot reuse a signed directory authorization");
    }

    QFile secret(outside + "/secret");
    if (!secret.open(QIODevice::WriteOnly) || secret.write("outside") != 7)
        return 1;
    secret.close();
    check(QFile::link(secret.fileName(), workspace + "/file-link"), "seed symlink to outside file");
    check(QFile::link(outside, workspace + "/dir-link"), "seed symlink to outside directory");
    check(::link(QFile::encodeName(secret.fileName()).constData(),
                 QFile::encodeName(workspace + "/hard-link").constData()) == 0, "seed hard link");
    check(broker.read("file-link").status == Status::InvalidPath, "don't read through a symlink");
    check(broker.write("dir-link/elsewhere", "blocked").status == Status::InvalidPath, "don't write through a symlink");
    check(broker.read("hard-link").status == Status::InvalidPath, "don't read hard-linked private files");
    check(broker.remove("file-link").status == Status::InvalidPath, "don't remove a symlink through the broker");
    check(::mkfifo(QFile::encodeName(workspace + "/pipe").constData(), 0600) == 0, "seed a FIFO");
    check(broker.read("pipe").status == Status::InvalidPath, "don't block on a special file");

    const auto firstPage = broker.listPage({}, {}, 1);
    check(firstPage.status == Status::Ok && firstPage.entries.size() == 1 &&
          firstPage.entries.first().name == "docs" && firstPage.entries.first().directory,
          "listing omits special files and links");
    const auto child = broker.listPage("docs", {}, 16);
    check(child.status == Status::Ok && child.entries.size() == 1 &&
          child.entries.first().name == "note.md" && !child.entries.first().directory,
          "list the contents of an approved directory");
    check(broker.listPage("dir-link", {}, 16).status == Status::InvalidPath,
          "listing never follows a symlink");
    check(broker.listPage("../outside", {}, 16).status == Status::InvalidPath,
          "listing never traverses above the workspace");
    check(broker.listPage({}, "docs", 1).entries.isEmpty(), "cursor skips prior entries");

    // Exercise real path swaps while the broker resolves and writes the same
    // relative path. At no point may operations follow the outside symlink.
    const QString chosen = workspace + "/switch";
    const QString held = workspace + "/held";
    check(QDir().mkpath(chosen), "seed a replaceable directory");
    std::atomic<bool> stop = false;
    std::thread swapper([&] {
        while (!stop.load()) {
            if (!QDir().rename(chosen, held))
                continue;
            QFile::link(outside, chosen);
            QFile::remove(chosen);
            QDir().rename(held, chosen);
        }
    });
    for (int attempt = 0; attempt < 128; ++attempt) {
        check(broker.read("switch/secret").contents != "outside", "swap cannot redirect a read");
        broker.write("switch/created-by-broker", "private");
    }
    stop.store(true);
    swapper.join();
    check(!QFile::exists(outside + "/created-by-broker"), "swap cannot redirect a write");
    check(secret.open(QIODevice::ReadOnly) && secret.readAll() == "outside", "outside file survives");
    check(broker.remove("docs/note.md").removed && !QFile::exists(workspace + "/docs"), "delete tidies empty parent");
    return failures != 0;
}
