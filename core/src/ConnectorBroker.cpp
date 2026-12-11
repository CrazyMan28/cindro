#include "jarvis/ConnectorBroker.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QSaveFile>
#include <QUrlQuery>

#include <openssl/evp.h>
#include <openssl/pem.h>

namespace jarvis {

namespace {
QString s(const QJsonObject &o, const char *k) { return o.value(QString::fromLatin1(k)).toString(); }
QByteArray b64url(const QByteArray &b) { return b.toBase64(QByteArray::Base64UrlEncoding | QByteArray::OmitTrailingEquals); }
qint64 isoMs(const QString &iso)
{
    if (iso.isEmpty())
        return 0;
    QDateTime d = QDateTime::fromString(iso, Qt::ISODateWithMs);
    if (!d.isValid())
        d = QDateTime::fromString(iso, Qt::ISODate);
    if (!d.isValid() && iso.size() == 10) // all-day "2026-12-01"
        d = QDateTime(QDate::fromString(iso, QStringLiteral("yyyy-MM-dd")), QTime(0, 0));
    return d.isValid() ? d.toMSecsSinceEpoch() : 0;
}
} // namespace

QJsonObject Connection::toJson() const
{
    return QJsonObject{{QStringLiteral("id"), id},           {QStringLiteral("provider"), provider},
                       {QStringLiteral("account"), account}, {QStringLiteral("scopes"), QJsonArray::fromStringList(scopes)},
                       {QStringLiteral("status"), status},   {QStringLiteral("config"), config},
                       {QStringLiteral("created"), created}};
}

const QStringList &ConnectorBroker::knownScopes()
{
    static const QStringList k = {QStringLiteral("calendar.read"), QStringLiteral("calendar.write"),
                                  QStringLiteral("gmail.read"),    QStringLiteral("gmail.write"),
                                  QStringLiteral("drive.read"),
                                  QStringLiteral("github.read"),   QStringLiteral("github.write"),
                                  QStringLiteral("canvas.read")};
    return k;
}

QString ConnectorBroker::providerOfScope(const QString &scope)
{
    const QString head = scope.section(QLatin1Char('.'), 0, 0);
    if (head == QStringLiteral("calendar") || head == QStringLiteral("gmail") || head == QStringLiteral("drive"))
        return QStringLiteral("google");
    return head; // github | canvas
}

bool ConnectorBroker::load()
{
    m_conns.clear();
    m_grants = QJsonObject();
    QFile f(m_path);
    if (m_path.isEmpty() || !f.open(QIODevice::ReadOnly))
        return false;
    const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
    for (const QJsonValue &v : o.value(QStringLiteral("connections")).toArray()) {
        const QJsonObject c = v.toObject();
        Connection x;
        x.id = s(c, "id");
        x.provider = s(c, "provider");
        x.account = s(c, "account");
        for (const QJsonValue &sc : c.value(QStringLiteral("scopes")).toArray())
            x.scopes << sc.toString();
        x.status = s(c, "status");
        x.config = c.value(QStringLiteral("config")).toObject();
        x.created = qint64(c.value(QStringLiteral("created")).toDouble());
        if (!x.id.isEmpty())
            m_conns.insert(x.id, x);
    }
    m_grants = o.value(QStringLiteral("grants")).toObject();
    return true;
}

bool ConnectorBroker::save() const
{
    if (m_path.isEmpty())
        return false;
    QJsonArray conns;
    for (const Connection &c : m_conns)
        conns.append(c.toJson());
    QDir().mkpath(QFileInfo(m_path).absolutePath());
    QSaveFile f(m_path);
    if (!f.open(QIODevice::WriteOnly))
        return false;
    f.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    f.write(QJsonDocument(QJsonObject{{QStringLiteral("connections"), conns}, {QStringLiteral("grants"), m_grants}})
                .toJson(QJsonDocument::Indented));
    return f.commit();
}

std::optional<Connection> ConnectorBroker::connection(const QString &id) const
{
    if (auto it = m_conns.constFind(id); it != m_conns.constEnd())
        return *it;
    return std::nullopt;
}

void ConnectorBroker::upsert(const Connection &in)
{
    Connection c = in;
    const auto previous = connection(c.id);
    if (previous || c.created == 0)
        c.created = qMax(QDateTime::currentMSecsSinceEpoch(), previous ? previous->created + 1 : 0);
    m_tokens.remove(c.id);
    m_conns.insert(c.id, c);
    save();
}

bool ConnectorBroker::revoke(const QString &id)
{
    auto it = m_conns.find(id);
    if (it == m_conns.end())
        return false;
    it->status = QStringLiteral("revoked");
    for (const char *f : {"refresh_token", "access_token", "token", "app_private_key", "client_secret", "webhook_secret"})
        setSecret(id, QString::fromLatin1(f), QString());
    m_tokens.remove(id);
    // every grant on this provider goes too
    QJsonObject g;
    for (auto bit = m_grants.begin(); bit != m_grants.end(); ++bit) {
        QJsonArray keep;
        for (const QJsonValue &v : bit.value().toArray())
            if (providerOfScope(v.toString()) != it->provider)
                keep.append(v);
        g.insert(bit.key(), keep);
    }
    m_grants = g;
    save();
    return true;
}

bool ConnectorBroker::grant(const QString &bot, const QString &scope)
{
    if (!knownScopes().contains(scope) || bot.isEmpty())
        return false;
    QJsonArray a = m_grants.value(bot).toArray();
    if (!a.contains(scope))
        a.append(scope);
    m_grants.insert(bot, a);
    return save();
}

bool ConnectorBroker::ungrant(const QString &bot, const QString &scope)
{
    QJsonArray a = m_grants.value(bot).toArray(), out;
    for (const QJsonValue &v : a)
        if (v.toString() != scope)
            out.append(v);
    m_grants.insert(bot, out);
    return save();
}

QStringList ConnectorBroker::grantsFor(const QString &bot) const
{
    QStringList out;
    for (const QJsonValue &v : m_grants.value(bot).toArray())
        out << v.toString();
    return out;
}

QString ConnectorBroker::refusal(const QString &bot, const QString &scope) const
{
    const QString prov = providerOfScope(scope);
    const auto c = connection(prov);
    if (!c || c->status != QStringLiteral("connected"))
        return QStringLiteral("%1 isn't connected").arg(prov);
    // a connection covers only what the user consented to at the provider
    const QString service = scope.section(QLatin1Char('.'), 0, 0);
    if (prov == QStringLiteral("google") && !c->scopes.isEmpty() && !c->scopes.contains(service))
        return QStringLiteral("you didn't connect Google %1").arg(service);
    if (bot == QStringLiteral("*"))
        return QString(); // the user (or the briefing acting for them)
    if (!grantsFor(bot).contains(scope))
        return QStringLiteral("this bot has no %1 access (Settings → Connections)").arg(scope);
    return QString();
}

void ConnectorBroker::cacheToken(const QString &conn, const QString &token, qint64 expiresAtMs)
{
    m_tokens.insert(conn, qMakePair(token, expiresAtMs));
}

QString ConnectorBroker::cachedToken(const QString &conn, qint64 nowMs) const
{
    const auto it = m_tokens.constFind(conn);
    if (it == m_tokens.constEnd() || it->second - 60000 <= nowMs)
        return QString();
    return it->first;
}

QByteArray ConnectorBroker::githubAppJwt(const QString &appId, const QByteArray &pem, qint64 nowSecs)
{
    const QByteArray header = b64url(R"({"alg":"RS256","typ":"JWT"})");
    const QByteArray payload = b64url(QJsonDocument(QJsonObject{{QStringLiteral("iat"), nowSecs - 60},
                                                                {QStringLiteral("exp"), nowSecs + 540},
                                                                {QStringLiteral("iss"), appId}})
                                          .toJson(QJsonDocument::Compact));
    const QByteArray signingInput = header + '.' + payload;
    BIO *bio = BIO_new_mem_buf(pem.constData(), int(pem.size()));
    EVP_PKEY *key = bio ? PEM_read_bio_PrivateKey(bio, nullptr, nullptr, nullptr) : nullptr;
    if (bio)
        BIO_free(bio);
    if (!key)
        return QByteArray();
    QByteArray sig;
    EVP_MD_CTX *ctx = EVP_MD_CTX_new();
    size_t len = 0;
    if (ctx && EVP_DigestSignInit(ctx, nullptr, EVP_sha256(), nullptr, key) == 1
        && EVP_DigestSign(ctx, nullptr, &len, reinterpret_cast<const unsigned char *>(signingInput.constData()), signingInput.size()) == 1) {
        sig.resize(int(len));
        if (EVP_DigestSign(ctx, reinterpret_cast<unsigned char *>(sig.data()), &len,
                           reinterpret_cast<const unsigned char *>(signingInput.constData()), signingInput.size()) == 1)
            sig.resize(int(len));
        else
            sig.clear();
    }
    EVP_MD_CTX_free(ctx);
    EVP_PKEY_free(key);
    return sig.isEmpty() ? QByteArray() : signingInput + '.' + b64url(sig);
}

QJsonObject ConnectorBroker::githubAppManifest(const QString &webhookUrl, const QString &redirectUrl)
{
    // Minimum permissions for what Cindro does (E45.13): read code, PRs and
    // checks; comment, request reviews, rerun checks, merge (each merge is still
    // a policy ask in Cindro).
    return QJsonObject{
        {QStringLiteral("name"), QStringLiteral("Cindro")},
        {QStringLiteral("url"), QStringLiteral("https://github.com/CrazyMan28/cindro")},
        {QStringLiteral("hook_attributes"), QJsonObject{{QStringLiteral("url"), webhookUrl}, {QStringLiteral("active"), !webhookUrl.isEmpty()}}},
        {QStringLiteral("redirect_url"), redirectUrl},
        {QStringLiteral("public"), false},
        {QStringLiteral("default_permissions"), QJsonObject{{QStringLiteral("contents"), QStringLiteral("write")},
                                                            {QStringLiteral("pull_requests"), QStringLiteral("write")},
                                                            {QStringLiteral("issues"), QStringLiteral("write")},
                                                            {QStringLiteral("checks"), QStringLiteral("read")},
                                                            {QStringLiteral("actions"), QStringLiteral("write")},
                                                            {QStringLiteral("metadata"), QStringLiteral("read")}}},
        {QStringLiteral("default_events"), QJsonArray{QStringLiteral("check_run"), QStringLiteral("pull_request"),
                                                      QStringLiteral("issues"), QStringLiteral("issue_comment"),
                                                      QStringLiteral("pull_request_review")}}};
}

QJsonArray ConnectorBroker::normalizeCalendarEvents(const QJsonObject &list)
{
    QJsonArray out;
    for (const QJsonValue &v : list.value(QStringLiteral("items")).toArray()) {
        const QJsonObject e = v.toObject();
        if (s(e, "status") == QStringLiteral("cancelled"))
            continue;
        const QJsonObject st = e.value(QStringLiteral("start")).toObject(), en = e.value(QStringLiteral("end")).toObject();
        out.append(QJsonObject{{QStringLiteral("id"), s(e, "id")},
                               {QStringLiteral("title"), s(e, "summary")},
                               {QStringLiteral("location"), s(e, "location")},
                               {QStringLiteral("start"), double(isoMs(s(st, "dateTime").isEmpty() ? s(st, "date") : s(st, "dateTime")))},
                               {QStringLiteral("end"), double(isoMs(s(en, "dateTime").isEmpty() ? s(en, "date") : s(en, "dateTime")))},
                               {QStringLiteral("all_day"), s(st, "dateTime").isEmpty()},
                               {QStringLiteral("updated"), s(e, "updated")},
                               {QStringLiteral("etag"), s(e, "etag")},
                               {QStringLiteral("link"), s(e, "htmlLink")}});
    }
    return out;
}

QJsonArray ConnectorBroker::normalizeGmailList(const QJsonObject &list, const QJsonArray &details)
{
    QJsonArray out;
    QHash<QString, QJsonObject> byId;
    for (const QJsonValue &v : details)
        byId.insert(s(v.toObject(), "id"), v.toObject());
    for (const QJsonValue &v : list.value(QStringLiteral("messages")).toArray()) {
        const QString id = s(v.toObject(), "id");
        const QJsonObject d = byId.value(id);
        QString from, subject;
        for (const QJsonValue &h : d.value(QStringLiteral("payload")).toObject().value(QStringLiteral("headers")).toArray()) {
            const QString n = s(h.toObject(), "name").toLower();
            if (n == QStringLiteral("from"))
                from = s(h.toObject(), "value");
            else if (n == QStringLiteral("subject"))
                subject = s(h.toObject(), "value");
        }
        out.append(QJsonObject{{QStringLiteral("id"), id},
                               {QStringLiteral("thread_id"), s(v.toObject(), "threadId")},
                               {QStringLiteral("from"), from},
                               {QStringLiteral("subject"), subject},
                               {QStringLiteral("snippet"), s(d, "snippet").left(200)},
                               {QStringLiteral("ref"), QStringLiteral("gmail:") + id}}); // a reference, not the mail body
    }
    return out;
}

QJsonArray ConnectorBroker::normalizeDriveFiles(const QJsonObject &list)
{
    QJsonArray out;
    for (const QJsonValue &v : list.value(QStringLiteral("files")).toArray()) {
        const QJsonObject f = v.toObject();
        out.append(QJsonObject{{QStringLiteral("id"), s(f, "id")}, {QStringLiteral("name"), s(f, "name")},
                               {QStringLiteral("mime"), s(f, "mimeType")}, {QStringLiteral("modified"), s(f, "modifiedTime")},
                               {QStringLiteral("link"), s(f, "webViewLink")}, {QStringLiteral("ref"), QStringLiteral("drive:") + s(f, "id")}});
    }
    return out;
}

QJsonArray ConnectorBroker::normalizePulls(const QJsonArray &pulls)
{
    QJsonArray out;
    for (const QJsonValue &v : pulls) {
        const QJsonObject p = v.toObject();
        out.append(QJsonObject{{QStringLiteral("number"), p.value(QStringLiteral("number"))},
                               {QStringLiteral("title"), s(p, "title")},
                               {QStringLiteral("state"), s(p, "state")},
                               {QStringLiteral("draft"), p.value(QStringLiteral("draft")).toBool()},
                               {QStringLiteral("author"), s(p.value(QStringLiteral("user")).toObject(), "login")},
                               {QStringLiteral("head_sha"), s(p.value(QStringLiteral("head")).toObject(), "sha")},
                               {QStringLiteral("head"), s(p.value(QStringLiteral("head")).toObject(), "ref")},
                               {QStringLiteral("base"), s(p.value(QStringLiteral("base")).toObject(), "ref")},
                               {QStringLiteral("url"), s(p, "html_url")},
                               {QStringLiteral("updated"), s(p, "updated_at")}});
    }
    return out;
}

QJsonArray ConnectorBroker::normalizeCheckRuns(const QJsonObject &runs)
{
    QJsonArray out;
    for (const QJsonValue &v : runs.value(QStringLiteral("check_runs")).toArray()) {
        const QJsonObject r = v.toObject();
        out.append(QJsonObject{{QStringLiteral("id"), r.value(QStringLiteral("id"))},
                               {QStringLiteral("name"), s(r, "name")},
                               {QStringLiteral("status"), s(r, "status")},
                               {QStringLiteral("conclusion"), s(r, "conclusion")},
                               {QStringLiteral("url"), s(r, "html_url")},
                               {QStringLiteral("summary"), s(r.value(QStringLiteral("output")).toObject(), "summary").left(400)}});
    }
    return out;
}

QJsonArray ConnectorBroker::normalizeIssues(const QJsonArray &issues)
{
    QJsonArray out;
    for (const QJsonValue &v : issues) {
        const QJsonObject i = v.toObject();
        if (i.contains(QStringLiteral("pull_request")))
            continue; // /issues returns PRs too
        out.append(QJsonObject{{QStringLiteral("number"), i.value(QStringLiteral("number"))},
                               {QStringLiteral("title"), s(i, "title")},
                               {QStringLiteral("repo"), s(i.value(QStringLiteral("repository")).toObject(), "full_name")},
                               {QStringLiteral("url"), s(i, "html_url")},
                               {QStringLiteral("updated"), s(i, "updated_at")}});
    }
    return out;
}

QJsonArray ConnectorBroker::numberDiff(const QString &diff)
{
    QJsonArray out;
    static const QRegularExpression hunk(QStringLiteral(R"(^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@)"));
    int oldNo = 0, newNo = 0;
    QString file;
    for (const QString &line : diff.split(QLatin1Char('\n'))) {
        if (line.startsWith(QStringLiteral("+++ "))) {
            file = line.mid(4).startsWith(QStringLiteral("b/")) ? line.mid(6) : line.mid(4);
            continue;
        }
        if (line.startsWith(QStringLiteral("--- ")) || line.startsWith(QStringLiteral("diff --git")) || line.startsWith(QStringLiteral("index ")))
            continue;
        if (const auto m = hunk.match(line); m.hasMatch()) {
            oldNo = m.captured(1).toInt();
            newNo = m.captured(2).toInt();
            out.append(QJsonObject{{QStringLiteral("file"), file}, {QStringLiteral("type"), QStringLiteral("hunk")}, {QStringLiteral("text"), line}});
            continue;
        }
        if (line.startsWith(QLatin1Char('+')))
            out.append(QJsonObject{{QStringLiteral("file"), file}, {QStringLiteral("type"), QStringLiteral("add")},
                                   {QStringLiteral("new"), newNo++}, {QStringLiteral("text"), line.mid(1)}});
        else if (line.startsWith(QLatin1Char('-')))
            out.append(QJsonObject{{QStringLiteral("file"), file}, {QStringLiteral("type"), QStringLiteral("del")},
                                   {QStringLiteral("old"), oldNo++}, {QStringLiteral("text"), line.mid(1)}});
        else if (line.startsWith(QLatin1Char(' ')))
            out.append(QJsonObject{{QStringLiteral("file"), file}, {QStringLiteral("type"), QStringLiteral("ctx")},
                                   {QStringLiteral("old"), oldNo++}, {QStringLiteral("new"), newNo++}, {QStringLiteral("text"), line.mid(1)}});
    }
    return out;
}

QJsonArray ConnectorBroker::normalizeCanvasAssignments(const QJsonArray &canvas, const QString &course)
{
    QJsonArray out;
    for (const QJsonValue &v : canvas) {
        const QJsonObject a = v.toObject();
        out.append(QJsonObject{{QStringLiteral("id"), a.value(QStringLiteral("id"))},
                               {QStringLiteral("course"), course},
                               {QStringLiteral("title"), s(a, "name")},
                               {QStringLiteral("due"), double(isoMs(s(a, "due_at")))},
                               {QStringLiteral("points"), a.value(QStringLiteral("points_possible"))},
                               {QStringLiteral("submitted"), a.value(QStringLiteral("has_submitted_submissions")).toBool()},
                               {QStringLiteral("url"), s(a, "html_url")}});
    }
    return out;
}

QStringList ConnectorBroker::googleScopesFor(const QStringList &services)
{
    QStringList out;
    for (const QString &sv : services) {
        if (sv == QStringLiteral("calendar"))
            out << QStringLiteral("https://www.googleapis.com/auth/calendar.events"); // read + (approved) writes
        else if (sv == QStringLiteral("gmail"))
            out << QStringLiteral("https://www.googleapis.com/auth/gmail.readonly");
        else if (sv == QStringLiteral("gmail_compose")) // E46: reply drafts (sending still asks)
            out << QStringLiteral("https://www.googleapis.com/auth/gmail.compose");
        else if (sv == QStringLiteral("gmail_push"))    // E46: Gmail watch -> Pub/Sub pull
            out << QStringLiteral("https://www.googleapis.com/auth/pubsub");
        else if (sv == QStringLiteral("drive"))
            out << QStringLiteral("https://www.googleapis.com/auth/drive.metadata.readonly");
    }
    out << QStringLiteral("openid") << QStringLiteral("email");
    return out;
}

QUrl ConnectorBroker::googleConsentUrl(const QString &clientId, const QStringList &scopes, const QString &redirectUri,
                                       const QString &state, const QString &codeChallenge)
{
    QUrl u(QStringLiteral("https://accounts.google.com/o/oauth2/v2/auth"));
    QUrlQuery q;
    q.addQueryItem(QStringLiteral("client_id"), clientId);
    q.addQueryItem(QStringLiteral("redirect_uri"), redirectUri);
    q.addQueryItem(QStringLiteral("response_type"), QStringLiteral("code"));
    q.addQueryItem(QStringLiteral("scope"), scopes.join(QLatin1Char(' ')));
    q.addQueryItem(QStringLiteral("access_type"), QStringLiteral("offline"));
    q.addQueryItem(QStringLiteral("prompt"), QStringLiteral("consent"));
    q.addQueryItem(QStringLiteral("state"), state);
    q.addQueryItem(QStringLiteral("code_challenge"), codeChallenge);
    q.addQueryItem(QStringLiteral("code_challenge_method"), QStringLiteral("S256"));
    u.setQuery(q);
    return u;
}

} // namespace jarvis
