// E10.03 / E10.08: every bad approval proof is rejected; the recovery PIN locks
// out after 3 tries and the lockout survives a restart.

#include "jarvis/ApprovalProof.h"
#include "jarvis/RecoveryPin.h"

#include <QCoreApplication>
#include <QTemporaryDir>

#include <openssl/evp.h>
#include <openssl/x509.h>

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

struct Key {
    EVP_PKEY *k = nullptr;
    QString spki;
    Key()
    {
        k = EVP_EC_gen("P-256");
        unsigned char *der = nullptr;
        const int n = i2d_PUBKEY(k, &der);
        spki = QString::fromLatin1(QByteArray(reinterpret_cast<char *>(der), n).toBase64());
        OPENSSL_free(der);
    }
    ~Key() { EVP_PKEY_free(k); }
    QString sign(const QByteArray &msg) const
    {
        EVP_MD_CTX *ctx = EVP_MD_CTX_new();
        size_t len = 0;
        EVP_DigestSignInit(ctx, nullptr, EVP_sha256(), nullptr, k);
        EVP_DigestSign(ctx, nullptr, &len, reinterpret_cast<const unsigned char *>(msg.constData()), size_t(msg.size()));
        QByteArray sig(int(len), 0);
        EVP_DigestSign(ctx, reinterpret_cast<unsigned char *>(sig.data()), &len,
                       reinterpret_cast<const unsigned char *>(msg.constData()), size_t(msg.size()));
        sig.resize(int(len));
        EVP_MD_CTX_free(ctx);
        return QString::fromLatin1(sig.toBase64());
    }
};

ApprovalChallenge challenge()
{
    ApprovalChallenge c;
    c.approvalId = QStringLiteral("ask-1");
    c.nonce = QStringLiteral("n0nce");
    c.actionHash = QStringLiteral("abc");
    c.policyRev = 7;
    c.expiresAt = 2'000'000;
    c.scopes = {QStringLiteral("once"), QStringLiteral("standing")};
    c.daemonFp = QStringLiteral("fp-core");
    return c;
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    Key bio, cred, other;
    const QHash<QString, QString> keys{{QStringLiteral("bio"), bio.spki}, {QStringLiteral("cred"), cred.spki}};
    const QString dev = QStringLiteral("dev-phone");
    const qint64 now = 1'000'000;
    using R = ApprovalProof::Result;

    auto proof = [&](const ApprovalChallenge &signedFor, const Key &k, const QString &slot,
                     const QString &scope = QStringLiteral("once"), const QString &method = QString(),
                     const QString &signedDev = QStringLiteral("dev-phone")) {
        ApprovalProofInput p;
        p.keySlot = slot;
        p.scope = scope;
        p.sigB64 = k.sign(ApprovalProof::message(signedFor, scope,
                                                 method.isEmpty() ? ApprovalProof::methodForSlot(slot) : method,
                                                 signedDev));
        return p;
    };

    check(ApprovalProof::isP256PublicKey(bio.spki), "P-256 key accepted");
    {
        EVP_PKEY *ed = EVP_PKEY_Q_keygen(nullptr, nullptr, "ED25519");
        unsigned char *der = nullptr;
        const int n = i2d_PUBKEY(ed, &der);
        check(!ApprovalProof::isP256PublicKey(QString::fromLatin1(QByteArray((char *)der, n).toBase64())),
              "a non-P-256 key is refused at enrolment");
        OPENSSL_free(der);
        EVP_PKEY_free(ed);
        Key k384;
        EVP_PKEY_free(k384.k);
        k384.k = EVP_EC_gen("P-384");
        unsigned char *d2 = nullptr;
        const int n2 = i2d_PUBKEY(k384.k, &d2);
        check(!ApprovalProof::isP256PublicKey(QString::fromLatin1(QByteArray((char *)d2, n2).toBase64())),
              "a P-384 key is refused");
        OPENSSL_free(d2);
    }

    const ApprovalChallenge c = challenge();
    QSet<QString> used;
    check(ApprovalProof::verify(c, proof(c, bio, "bio"), dev, keys, now, &used) == R::Ok, "valid biometric proof verifies");
    check(ApprovalProof::verify(c, proof(c, bio, "bio"), dev, keys, now, &used) == R::Replayed, "replay: same nonce twice is refused");

    QSet<QString> fresh;
    check(ApprovalProof::verify(c, proof(c, other, "bio"), dev, keys, now, &fresh) == R::BadSignature,
          "forged: a key that is not enrolled does not verify");
    // relabel: the signature was made for different server-side values
    for (int i = 0; i < 6; ++i) {
        ApprovalChallenge s = c;
        const char *what = "";
        switch (i) {
        case 0: s.approvalId = "ask-2"; what = "relabel: another approval id"; break;
        case 1: s.actionHash = "evil"; what = "relabel: another action hash"; break;
        case 2: s.policyRev = 6; what = "relabel: an older policy revision"; break;
        case 3: s.daemonFp = "fp-other"; what = "relabel: a proof for another daemon"; break;
        case 4: s.nonce = "other"; what = "relabel: another nonce"; break;
        case 5: s.expiresAt = 3'000'000; what = "relabel: a stretched expiry"; break;
        }
        check(ApprovalProof::verify(c, proof(s, bio, "bio"), dev, keys, now, &fresh) == R::BadSignature, what);
    }
    check(ApprovalProof::verify(c, proof(c, bio, "bio", "once", "biometric", "dev-laptop"), dev, keys, now, &fresh)
              == R::BadSignature, "relabel: signed for another device id");
    check(ApprovalProof::verify(c, proof(c, cred, "bio"), dev, keys, now, &fresh) == R::BadSignature,
          "method: the PIN key cannot pass as the biometric key");
    check(ApprovalProof::verify(c, proof(c, bio, "cred", "once", "biometric"), dev, keys, now, &fresh) == R::BadSignature,
          "method: the method is bound to the key that signed");
    check(ApprovalProof::verify(c, proof(c, cred, "cred"), dev, keys, now, &fresh) == R::Ok,
          "device-PIN key verifies as method device_pin");
    QSet<QString> f2;
    check(ApprovalProof::verify(c, proof(c, bio, "bio", "task"), dev, keys, now, &f2) == R::ScopeNotOffered,
          "a scope the card did not offer is refused");
    check(ApprovalProof::verify(c, proof(c, bio, "bio", "standing"), dev, keys, now, &f2) == R::Ok,
          "an offered scope (standing) verifies");
    QSet<QString> f3;
    check(ApprovalProof::verify(c, proof(c, bio, "bio"), dev, keys, 2'000'001, &f3) == R::Expired, "stale: past expiry");
    check(ApprovalProof::verify(c, proof(c, bio, "bio"), dev, {{QStringLiteral("cred"), cred.spki}}, now, &f3)
              == R::UnknownKey, "no biometric key enrolled -> unknown key");
    ApprovalProofInput junk;
    junk.keySlot = "bio";
    junk.sigB64 = "AAAA";
    check(ApprovalProof::verify(c, junk, dev, keys, now, &f3) == R::BadSignature, "garbage signature");
    junk.keySlot = "voice";
    check(ApprovalProof::verify(c, junk, dev, keys, now, &f3) == R::Malformed, "unknown key slot (e.g. voice) is malformed");
    check(ApprovalProof::verify(c, proof(c, bio, "bio"), QString(), keys, now, &f3) == R::Malformed,
          "no authenticated device -> malformed");

    // ---- recovery PIN ----------------------------------------------------------
    QTemporaryDir td;
    const QString path = td.filePath("recovery_pin.json");
    {
        RecoveryPin pin(path);
        QString err;
        check(!pin.isSet() && pin.check("123456", now) == RecoveryPin::Check::NotSet, "no PIN set yet");
        check(!pin.set("12ab", QString(), &err), "a non-numeric / short PIN is refused");
        check(pin.set("482913", QString(), &err), "PIN set (Argon2id)");
        check(!pin.set("111111", QStringLiteral("000000"), &err), "changing the PIN needs the current one");
        check(pin.check("482913", now) == RecoveryPin::Check::Ok, "right PIN ok");
        check(pin.check("000000", now) == RecoveryPin::Check::Wrong, "wrong 1");
        check(pin.check("000001", now) == RecoveryPin::Check::Wrong, "wrong 2");
        check(pin.check("000002", now) == RecoveryPin::Check::LockedOut, "wrong 3 -> locked");
        check(pin.check("482913", now + 1000) == RecoveryPin::Check::LockedOut, "even the right PIN is refused while locked");
    }
    {
        RecoveryPin again(path); // "restart"
        check(again.check("482913", now + 60'000) == RecoveryPin::Check::LockedOut, "the lockout survives a restart");
        check(again.check("482913", now + RecoveryPin::kLockMs + 1) == RecoveryPin::Check::Ok,
              "after 30 minutes the right PIN works again");
    }

    std::fprintf(stderr, g_failures ? "approval_proof_test: %d FAILED\n" : "approval_proof_test: all passed\n", g_failures);
    return g_failures ? 1 : 0;
}
