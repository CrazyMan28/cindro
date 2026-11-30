// E12.01 / E12.05: the vault is encrypted at rest and recoverable; profiles
// refuse an unshared bot, share works, the lock is single-holder.

#include "jarvis/Redactor.h"
#include "jarvis/VaultStore.h"

#include <QCoreApplication>
#include <QFile>
#include <QTemporaryDir>
#include <QFileInfo>
#include <QJsonDocument>

#include <cstdio>

using namespace jarvis;

namespace {
int g_failures = 0;
void check(bool c, const char *m)
{
    std::fprintf(stderr, "%s: %s\n", c ? "ok" : "FAIL", m);
    if (!c)
        ++g_failures;
}
QByteArray slurp(const QString &p)
{
    QFile f(p);
    return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir td;
    const QString pw = QStringLiteral("correct horse battery staple 42!");
    VaultStore v(td.path());
    QString err;
    check(v.open(&err), "vault opens (key created)");
    VaultEntry e;
    e.origin = "https://Login.Example.com/path?x=1";
    e.username = "issac";
    e.mode = "auto";
    const QString id = v.add(e, pw, &err);
    check(!id.isEmpty(), "credential added");
    check(v.get(id)->origin == "https://login.example.com", "origin normalized to scheme+host");
    check(!slurp(td.filePath("vault.json")).contains(pw.toUtf8()) && !slurp(td.filePath("vault.key")).isEmpty(),
          "encrypted at rest: the password is not in vault.json");
    check(!QString::fromUtf8(QJsonDocument(v.get(id)->toMeta()).toJson()).contains(pw), "metadata never carries the secret");
    check(v.secret(id) == pw, "the daemon can decrypt it");
    check(Redactor::redact("log: " + pw) != "log: " + pw, "a used secret is redacted from any later log line");
    check(v.forOrigin("https://login.example.com/other") && !v.forOrigin("https://evil.example.com"),
          "lookup is bound to the exact origin");
    VaultEntry bad = e;
    bad.origin = "javascript:alert(1)";
    check(v.add(bad, "x", &err).isEmpty(), "a non-http origin is refused");

    // recovery: lose the key file, restore with the PIN
    const QByteArray blob = v.recoveryBlob("482913", &err);
    check(!blob.isEmpty() && !blob.contains(pw.toUtf8()), "recovery blob made");
    QFile::remove(td.filePath("vault.key"));
    VaultStore lost(td.path());
    lost.open(&err); // creates a NEW key: the old entries cannot be read
    check(lost.secret(id).isEmpty(), "without the old key the entries stay sealed");
    check(!lost.restoreFromRecovery(blob, "000000", &err), "wrong recovery PIN fails");
    check(lost.restoreFromRecovery(blob, "482913", &err) && lost.secret(id) == pw, "recovery restores the vault");

    // profiles
    BrowserProfileStore ps(td.filePath("profiles"));
    ps.setDir(td.filePath("profiles"));
    const QString pid = ps.create("researcher", "school", true, &err);
    check(!pid.isEmpty() && QFileInfo::exists(ps.profileDir(pid)), "profile created with its own dir");
    check(!ps.acquire(pid, "s1", "cindro", "school", &err), "another bot's unshared profile is refused");
    check(!ps.acquire(pid, "s1", "researcher", "personal", &err), "the wrong trust domain is refused");
    check(ps.acquire(pid, "s1", "researcher", "school", &err), "its own bot gets it");
    check(!ps.acquire(pid, "s2", "researcher", "school", &err), "a second session cannot take the lock");
    ps.share(pid, "cindro", true);
    ps.release("s1");
    check(ps.acquire(pid, "s3", "cindro", "school", &err), "shared with cindro: it works");
    check(ps.heldBy("s3") == pid, "lock holder recorded");
    check(ps.remove(pid) && !QFileInfo::exists(ps.profileDir(pid)), "removing a profile deletes its data");

    std::fprintf(stderr, g_failures ? "vault_store_test: %d FAILED\n" : "vault_store_test: all passed\n", g_failures);
    return g_failures ? 1 : 0;
}
