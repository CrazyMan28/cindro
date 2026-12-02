// E45: broker state (grants, revoke wipes secrets + grants at once), GitHub
// App JWT (RS256, verified with the public key), normalizers, numbered diffs.
#include "jarvis/ConnectorBroker.h"

#include <QCoreApplication>
#include <QHash>
#include <QJsonDocument>
#include <QTemporaryDir>
#include <cstdio>

#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/rsa.h>

using namespace jarvis;

namespace {
int g_fail = 0;
void check(bool c, const char *m)
{
    if (!c) { std::fprintf(stderr, "FAIL: %s\n", m); ++g_fail; }
}
QJsonObject J(const char *s) { return QJsonDocument::fromJson(s).object(); }
}

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir td;
    QHash<QString, QString> secrets;
    ConnectorBroker b;
    b.setSecrets([&](const QString &k) { return secrets.value(k); }, [&](const QString &k, const QString &v) { secrets.insert(k, v); });
    b.setPath(td.filePath("broker.json"));
    check(!b.refusal("*", "calendar.read").isEmpty(), "nothing connected -> refused");
    b.upsert(Connection{"google", "google", "sam@example.com", {"calendar", "gmail"}});
    b.setSecret("google", "refresh_token", "1//refresh");
    check(b.refusal("*", "calendar.read").isEmpty(), "the user reads the calendar");
    check(!b.refusal("*", "drive.read").isEmpty(), "a service the user didn't connect is refused");
    check(!b.refusal("b_forge", "calendar.read").isEmpty(), "a bot without the scope is refused");
    check(b.grant("b_forge", "calendar.read") && b.refusal("b_forge", "calendar.read").isEmpty(), "granted -> allowed");
    check(!b.grant("b_forge", "everything"), "unknown scopes refused");
    ConnectorBroker b2;
    b2.setPath(td.filePath("broker.json"));
    check(b2.grantsFor("b_forge").contains("calendar.read") && b2.connection("google").has_value(), "state persists (no secrets in the file)");
    QFile f(td.filePath("broker.json"));
    f.open(QIODevice::ReadOnly);
    check(!f.readAll().contains("1//refresh"), "the refresh token is not in broker.json");
    check(b.revoke("google"), "revoke");
    check(secrets.value(ConnectorBroker::secretKey("google", "refresh_token")).isEmpty(), "revoke wipes the token");
    check(!b.refusal("*", "calendar.read").isEmpty() && b.grantsFor("b_forge").isEmpty(), "revoke removes access immediately");
    b.cacheToken("github", "ghs_x", 10000000);
    check(b.cachedToken("github", 0) == "ghs_x" && b.cachedToken("github", 9990000).isEmpty(), "access tokens expire (with a minute's margin)");

    // ---- GitHub App JWT --------------------------------------------------------
    EVP_PKEY *key = EVP_RSA_gen(2048);
    BIO *bio = BIO_new(BIO_s_mem());
    PEM_write_bio_PrivateKey(bio, key, nullptr, nullptr, 0, nullptr, nullptr);
    char *data = nullptr;
    const long len = BIO_get_mem_data(bio, &data);
    const QByteArray pem(data, int(len));
    const QByteArray jwt = ConnectorBroker::githubAppJwt("12345", pem, 1796000000);
    const QList<QByteArray> parts = jwt.split('.');
    check(parts.size() == 3, "JWT has three parts");
    const QJsonObject claims = QJsonDocument::fromJson(QByteArray::fromBase64(parts.value(1), QByteArray::Base64UrlEncoding)).object();
    check(claims.value("iss").toString() == "12345" && claims.value("exp").toInteger() - claims.value("iat").toInteger() <= 600,
          "JWT claims (iss, <= 10 min)");
    const QByteArray sig = QByteArray::fromBase64(parts.value(2), QByteArray::Base64UrlEncoding);
    const QByteArray signedPart = parts.value(0) + '.' + parts.value(1);
    EVP_MD_CTX *ctx = EVP_MD_CTX_new();
    EVP_DigestVerifyInit(ctx, nullptr, EVP_sha256(), nullptr, key);
    const int ok = EVP_DigestVerify(ctx, reinterpret_cast<const unsigned char *>(sig.constData()), sig.size(),
                                    reinterpret_cast<const unsigned char *>(signedPart.constData()), signedPart.size());
    check(ok == 1, "RS256 signature verifies with the app's public key");
    EVP_MD_CTX_free(ctx);
    BIO_free(bio);
    EVP_PKEY_free(key);
    check(ConnectorBroker::githubAppJwt("1", "not a key", 1).isEmpty(), "a bad key gives no JWT");

    // ---- normalizers --------------------------------------------------------------
    const QJsonArray ev = ConnectorBroker::normalizeCalendarEvents(J(R"({"items":[
        {"id":"e1","summary":"Physics exam","start":{"dateTime":"2026-12-01T09:00:00Z"},"end":{"dateTime":"2026-12-01T11:00:00Z"}},
        {"id":"e2","status":"cancelled","summary":"gone"},
        {"id":"e3","summary":"Holiday","start":{"date":"2026-12-24"},"end":{"date":"2026-12-25"}}]})"));
    check(ev.size() == 2 && ev[0].toObject().value("title").toString() == "Physics exam" && ev[1].toObject().value("all_day").toBool(),
          "calendar events normalized (cancelled dropped, all-day kept)");
    const QJsonArray pr = ConnectorBroker::normalizePulls(QJsonDocument::fromJson(R"([{"number":7,"title":"Fix","state":"open","user":{"login":"sam"},"head":{"sha":"abc","ref":"f"},"base":{"ref":"main"}}])").array());
    check(pr.size() == 1 && pr[0].toObject().value("head_sha").toString() == "abc", "pulls normalized");
    const QJsonArray is = ConnectorBroker::normalizeIssues(QJsonDocument::fromJson(R"([{"number":1,"title":"a"},{"number":2,"title":"pr","pull_request":{}}])").array());
    check(is.size() == 1, "issues exclude PRs");
    const QJsonArray cr = ConnectorBroker::normalizeCheckRuns(J(R"({"check_runs":[{"id":9,"name":"build","status":"completed","conclusion":"failure"}]})"));
    check(cr.size() == 1 && cr[0].toObject().value("conclusion").toString() == "failure", "check runs normalized");
    const QJsonArray nd = ConnectorBroker::numberDiff("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -10,3 +10,3 @@\n keep\n-old\n+new\n keep2");
    check(nd.size() == 5 && nd[2].toObject().value("old").toInt() == 11 && nd[3].toObject().value("new").toInt() == 11
              && nd[2].toObject().value("file").toString() == "x",
          "diff lines carry old/new line numbers");
    const QJsonArray ca = ConnectorBroker::normalizeCanvasAssignments(QJsonDocument::fromJson(R"([{"id":3,"name":"Essay","due_at":"2026-12-05T23:59:00Z"}])").array(), "English");
    check(ca.size() == 1 && ca[0].toObject().value("due").toDouble() > 0, "canvas assignments normalized");
    const QUrl cu = ConnectorBroker::googleConsentUrl("cid", ConnectorBroker::googleScopesFor({"calendar"}), "http://127.0.0.1:5555/cb", "st", "chal");
    check(cu.toString().contains("access_type=offline") && cu.toString().contains("code_challenge_method=S256")
              && cu.toString().contains("calendar.events"),
          "consent URL: offline refresh token, PKCE, minimum calendar scope");
    const QJsonObject man = ConnectorBroker::githubAppManifest("https://relay/x", "http://127.0.0.1/cb");
    check(man.value("default_permissions").toObject().value("metadata").toString() == "read" && !man.value("public").toBool(),
          "app manifest: private app, minimum permissions");

    if (g_fail == 0)
        std::fprintf(stderr, "connector_broker_test: all checks passed\n");
    return g_fail == 0 ? 0 : 1;
}
