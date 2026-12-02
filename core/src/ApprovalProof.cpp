#include "jarvis/ApprovalProof.h"

#include "jarvis/ActionCanon.h"

#include <QJsonArray>

#include <openssl/ec.h>
#include <openssl/evp.h>
#include <openssl/obj_mac.h>
#include <openssl/x509.h>

#include <memory>

namespace jarvis {

QJsonObject ApprovalChallenge::toJson() const
{
    return QJsonObject{{QStringLiteral("approval_id"), approvalId},
                       {QStringLiteral("nonce"), nonce},
                       {QStringLiteral("action_hash"), actionHash},
                       {QStringLiteral("policy_rev"), policyRev},
                       {QStringLiteral("expires_at"), double(expiresAt)},
                       {QStringLiteral("scopes"), QJsonArray::fromStringList(scopes)},
                       {QStringLiteral("daemon_fp"), daemonFp}};
}

ApprovalProofInput ApprovalProofInput::fromJson(const QJsonObject &o)
{
    ApprovalProofInput p;
    p.keySlot = o.value(QStringLiteral("key")).toString();
    p.scope = o.value(QStringLiteral("scope")).toString(QStringLiteral("once"));
    p.sigB64 = o.value(QStringLiteral("sig")).toString();
    return p;
}

QString ApprovalProof::methodForSlot(const QString &slot)
{
    if (slot == QStringLiteral("bio"))
        return QStringLiteral("biometric");
    if (slot == QStringLiteral("cred"))
        return QStringLiteral("device_pin");
    return QString();
}

QByteArray ApprovalProof::message(const ApprovalChallenge &c, const QString &scope,
                                  const QString &method, const QString &deviceId)
{
    const QJsonObject o{{QStringLiteral("approval_id"), c.approvalId},
                        {QStringLiteral("nonce"), c.nonce},
                        {QStringLiteral("action_hash"), c.actionHash},
                        {QStringLiteral("policy_rev"), c.policyRev},
                        {QStringLiteral("expires_at"), double(c.expiresAt)},
                        {QStringLiteral("scope"), scope},
                        {QStringLiteral("method"), method},
                        {QStringLiteral("device_id"), deviceId},
                        {QStringLiteral("daemon_fp"), c.daemonFp}};
    return QByteArrayLiteral("cindro-approval-v1\n") + ActionCanon::canonicalize(o);
}

namespace {
struct PkeyFree { void operator()(EVP_PKEY *k) const { EVP_PKEY_free(k); } };
struct MdFree { void operator()(EVP_MD_CTX *c) const { EVP_MD_CTX_free(c); } };
using Pkey = std::unique_ptr<EVP_PKEY, PkeyFree>;

Pkey loadP256(const QString &spkiB64)
{
    const QByteArray der = QByteArray::fromBase64(spkiB64.toLatin1());
    if (der.isEmpty())
        return {};
    const unsigned char *p = reinterpret_cast<const unsigned char *>(der.constData());
    Pkey k(d2i_PUBKEY(nullptr, &p, long(der.size())));
    if (!k || EVP_PKEY_base_id(k.get()) != EVP_PKEY_EC)
        return {};
    char group[64] = {0};
    size_t len = 0;
    if (EVP_PKEY_get_utf8_string_param(k.get(), "group", group, sizeof group, &len) != 1
        || QByteArray(group) != QByteArrayLiteral("prime256v1"))
        return {};
    return k;
}
} // namespace

bool ApprovalProof::isP256PublicKey(const QString &spkiB64)
{
    return bool(loadP256(spkiB64));
}

bool ApprovalProof::verifySignature(const QString &spkiB64, const QByteArray &msg, const QByteArray &derSig)
{
    Pkey k = loadP256(spkiB64);
    if (!k || derSig.isEmpty() || derSig.size() > 80)
        return false;
    std::unique_ptr<EVP_MD_CTX, MdFree> ctx(EVP_MD_CTX_new());
    if (!ctx || EVP_DigestVerifyInit(ctx.get(), nullptr, EVP_sha256(), nullptr, k.get()) != 1)
        return false;
    return EVP_DigestVerify(ctx.get(), reinterpret_cast<const unsigned char *>(derSig.constData()),
                            size_t(derSig.size()),
                            reinterpret_cast<const unsigned char *>(msg.constData()),
                            size_t(msg.size())) == 1;
}

ApprovalProof::Result ApprovalProof::verify(const ApprovalChallenge &c, const ApprovalProofInput &p,
                                            const QString &deviceId, const QHash<QString, QString> &keys,
                                            qint64 nowMs, QSet<QString> *usedNonces)
{
    const QString method = methodForSlot(p.keySlot);
    if (method.isEmpty() || p.sigB64.isEmpty() || deviceId.isEmpty() || c.nonce.isEmpty())
        return Result::Malformed;
    const QString key = keys.value(p.keySlot);
    if (key.isEmpty())
        return Result::UnknownKey;
    if (!c.scopes.contains(p.scope))
        return Result::ScopeNotOffered;
    if (c.expiresAt > 0 && nowMs > c.expiresAt)
        return Result::Expired;
    if (usedNonces && usedNonces->contains(c.nonce))
        return Result::Replayed;
    if (!verifySignature(key, message(c, p.scope, method, deviceId), QByteArray::fromBase64(p.sigB64.toLatin1())))
        return Result::BadSignature;
    if (usedNonces)
        usedNonces->insert(c.nonce);
    return Result::Ok;
}

QString ApprovalProof::resultName(Result r)
{
    switch (r) {
    case Result::Ok: return QStringLiteral("ok");
    case Result::Malformed: return QStringLiteral("malformed proof");
    case Result::UnknownKey: return QStringLiteral("no approval key of that kind is enrolled for this device");
    case Result::ScopeNotOffered: return QStringLiteral("that scope was not offered");
    case Result::Expired: return QStringLiteral("the approval expired");
    case Result::Replayed: return QStringLiteral("that approval nonce was already used");
    case Result::BadSignature: return QStringLiteral("the signature does not match this approval");
    }
    return QString();
}

} // namespace jarvis
