// E45 — the connector broker on the daemon: OAuth for a headless server
// (consent opened on a PAIRED client, refresh tokens kept here only), Cindro's
// GitHub App (installation tokens) or a token, Canvas; typed queries; actions
// through policy.decide (merge asks; calendar writes only after approval,
// exactly once); pollers that feed the event bus (GitHub, Calendar, Gmail);
// per-bot scopes and revoke. Tokens never leave the daemon (also redacted).

#include "ControlServer.h"
#include <QRegularExpression>
#include "jarvis/ProactiveLedger.h"

#include "jarvis/Config.h"
#include "jarvis/DataPaths.h"
#include "jarvis/InjectionGuard.h"
#include "jarvis/PolicyEngine.h"
#include "jarvis/Redactor.h"

#include <QCryptographicHash>
#include <QDateTime>
#include <QJsonDocument>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QRandomGenerator>
#include <QTimer>
#include <QUrlQuery>

namespace jarvis {

namespace {
bool isHuman(const QString &a) { return a == QStringLiteral("admin") || a.startsWith(QStringLiteral("device:")); }
QString str(const QJsonObject &o, const char *k) { return o.value(QString::fromLatin1(k)).toString(); }
QString rnd(int n)
{
    QByteArray b(n, Qt::Uninitialized);
    for (char &c : b)
        c = char(QRandomGenerator::system()->bounded(256));
    return QString::fromLatin1(b.toBase64(QByteArray::Base64UrlEncoding | QByteArray::OmitTrailingEquals));
}
QString githubApi() { return qEnvironmentVariable("JARVIS_GITHUB_API", QStringLiteral("https://api.github.com")); }
QString googleApi() { return qEnvironmentVariable("JARVIS_GOOGLE_API", QStringLiteral("https://www.googleapis.com")); }
QString googleTokenUrl() { return qEnvironmentVariable("JARVIS_GOOGLE_TOKEN_URL", QStringLiteral("https://oauth2.googleapis.com/token")); }

void collectConnectorText(const QJsonValue &value, QString &input)
{
    if (value.isString()) {
        input += value.toString();
        input += QLatin1Char('\n');
    } else if (value.isArray()) {
        for (const auto &item : value.toArray())
            collectConnectorText(item, input);
    } else if (value.isObject()) {
        for (const auto &item : value.toObject())
            collectConnectorText(item, input);
    }
}
} // namespace

bool ControlServer::isConnectorMethod(const QString &m) { return m.startsWith(QStringLiteral("connector.")); }

void ControlServer::initConnectors()
{
    m_broker.setSecrets(
        [this](const QString &k) {
            const QString v = m_settings.apiKey(k);
            if (!v.isEmpty())
                Redactor::registerSecret(v);
            return v;
        },
        [this](const QString &k, const QString &v) {
            m_settings.setApiKey(k, v);
            if (!v.isEmpty())
                Redactor::registerSecret(v);
            m_settings.saveSecrets();
        });
    m_broker.setPath(Config::configDir() + QStringLiteral("/broker.json"));
    m_brokerNet = new QNetworkAccessManager(this);
    auto *t = new QTimer(this);
    t->setInterval(qMax(30, qEnvironmentVariableIntValue("JARVIS_POLL_SECONDS") > 0 ? qEnvironmentVariableIntValue("JARVIS_POLL_SECONDS") : 300) * 1000);
    connect(t, &QTimer::timeout, this, [this] { pollConnectors(); });
    t->start();
    QTimer::singleShot(5000, this, [this] { pollConnectors(); });
}

// ---- HTTP with a server-held token ------------------------------------------------
void ControlServer::withToken(const QString &conn, std::function<void(const QString &token, const QString &err)> cb)
{
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const auto identity = m_broker.connection(conn);
    const auto current = [this, conn, identity] {
        const auto live = m_broker.connection(conn);
        return identity && live && live->status == QStringLiteral("connected") &&
            live->account == identity->account && live->created == identity->created;
    };
    if (!current())
        return cb({}, QStringLiteral("The connector is unavailable."));
    if (const QString t = m_broker.cachedToken(conn, now); !t.isEmpty())
        return cb(t, QString());
    if (conn == QStringLiteral("google")) {
        const QString refresh = m_broker.secret(QStringLiteral("google"), QStringLiteral("refresh_token"));
        if (refresh.isEmpty())
            return cb(QString(), QStringLiteral("Google isn't connected"));
        QUrlQuery form;
        form.addQueryItem(QStringLiteral("grant_type"), QStringLiteral("refresh_token"));
        form.addQueryItem(QStringLiteral("refresh_token"), refresh);
        form.addQueryItem(QStringLiteral("client_id"), m_broker.secret(QStringLiteral("google"), QStringLiteral("client_id")));
        form.addQueryItem(QStringLiteral("client_secret"), m_broker.secret(QStringLiteral("google"), QStringLiteral("client_secret")));
        QNetworkRequest rq{QUrl(googleTokenUrl())};
        rq.setTransferTimeout(30000);
        rq.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/x-www-form-urlencoded"));
        QNetworkReply *r = m_brokerNet->post(rq, form.toString(QUrl::FullyEncoded).toUtf8());
        connect(r, &QNetworkReply::finished, this, [this, r, cb, current] {
            if (!current()) {
                r->deleteLater();
                return cb({}, QStringLiteral("The Google connection changed during token refresh."));
            }
            const QJsonObject o = QJsonDocument::fromJson(r->readAll()).object();
            r->deleteLater();
            const QString at = str(o, "access_token");
            if (at.isEmpty())
                return cb(QString(), QStringLiteral("Google token refresh failed: ") + str(o, "error"));
            Redactor::registerSecret(at);
            m_broker.cacheToken(QStringLiteral("google"), at,
                                QDateTime::currentMSecsSinceEpoch() + qint64(o.value(QStringLiteral("expires_in")).toInt(3600)) * 1000);
            cb(at, QString());
        });
        return;
    }
    if (conn == QStringLiteral("github")) {
        const auto c = m_broker.connection(QStringLiteral("github"));
        const QString appId = c ? str(c->config, "app_id") : QString();
        const auto installations = c ? c->config.value(QStringLiteral("installation_ids")).toArray() : QJsonArray();
        const QString inst = installations.isEmpty() ? QString() : installations.first().toVariant().toString();
        if (!appId.isEmpty() && !inst.isEmpty()) {
            // E45.10: Cindro acts as ITS OWN app — an installation token, never the user's.
            const QByteArray jwt = ConnectorBroker::githubAppJwt(
                appId, m_broker.secret(QStringLiteral("github"), QStringLiteral("app_private_key")).toUtf8(),
                QDateTime::currentSecsSinceEpoch());
            if (jwt.isEmpty())
                return cb(QString(), QStringLiteral("the GitHub App key is unreadable"));
            QNetworkRequest rq{QUrl(githubApi() + QStringLiteral("/app/installations/%1/access_tokens").arg(inst))};
            rq.setTransferTimeout(30000);
            rq.setRawHeader("Authorization", "Bearer " + jwt);
            rq.setRawHeader("Accept", "application/vnd.github+json");
            QNetworkReply *r = m_brokerNet->post(rq, QByteArray("{}"));
            connect(r, &QNetworkReply::finished, this, [this, r, cb, current] {
                if (!current()) {
                    r->deleteLater();
                    return cb({}, QStringLiteral("The GitHub connection changed during token refresh."));
                }
                const QJsonObject o = QJsonDocument::fromJson(r->readAll()).object();
                r->deleteLater();
                const QString t = str(o, "token");
                if (t.isEmpty())
                    return cb(QString(), QStringLiteral("GitHub App token failed: ") + str(o, "message"));
                Redactor::registerSecret(t);
                m_broker.cacheToken(QStringLiteral("github"), t, QDateTime::currentMSecsSinceEpoch() + 50LL * 60 * 1000);
                cb(t, QString());
            });
            return;
        }
        const QString pat = m_broker.secret(QStringLiteral("github"), QStringLiteral("token"));
        return pat.isEmpty() ? cb(QString(), QStringLiteral("GitHub isn't connected")) : cb(pat, QString());
    }
    const QString tok = m_broker.secret(conn, QStringLiteral("token"));
    cb(tok, tok.isEmpty() ? QStringLiteral("%1 isn't connected").arg(conn) : QString());
}

void ControlServer::brokerHttp(const QString &conn, const QString &verb, const QUrl &url, const QByteArray &body,
                               std::function<void(int status, const QByteArray &body, const QString &err)> cb,
                               const std::function<bool()> &beforeSend)
{
    withToken(conn, [this, conn, verb, url, body, cb, beforeSend](const QString &token, const QString &err) {
        if (!err.isEmpty())
            return cb(beforeSend ? -1 : 0, QByteArray(), err);
        if (beforeSend && !beforeSend())
            return cb(-1, {}, QStringLiteral("The connector authorization changed before the request was sent."));
        QNetworkRequest rq(url);
        if (beforeSend)
            rq.setTransferTimeout(20000);
        rq.setRawHeader("Authorization", (conn == QStringLiteral("github") && !token.startsWith(QStringLiteral("ghs_"))
                                                  && !token.startsWith(QStringLiteral("gh"))
                                              ? QByteArray("token ")
                                              : QByteArray("Bearer "))
                                             + token.toUtf8());
        if (conn == QStringLiteral("github"))
            rq.setRawHeader("Accept", url.path().endsWith(QStringLiteral(".diff")) ? "application/vnd.github.diff" : "application/vnd.github+json");
        rq.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
        rq.setAttribute(QNetworkRequest::RedirectPolicyAttribute,
                        beforeSend ? QNetworkRequest::ManualRedirectPolicy : QNetworkRequest::NoLessSafeRedirectPolicy);
        QNetworkReply *r = m_brokerNet->sendCustomRequest(rq, verb.toUtf8(), body);
        connect(r, &QNetworkReply::finished, this, [r, cb] {
            const int st = r->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
            const QByteArray b = r->readAll();
            r->deleteLater();
            cb(st, b, st >= 200 && st < 300 ? QString() : QStringLiteral("HTTP %1").arg(st));
        });
    });
}

Response ControlServer::executeNativeConnector(const ActionRow &a, const QString &scope, const QJsonObject &op,
                                               const std::function<void(const Response &)> &complete)
{
    if (!complete)
        return Response::failure(0, QStringLiteral("unavailable"), QStringLiteral("Connector result delivery is unavailable."));
    const QString connectionId = ConnectorBroker::providerOfScope(scope);
    const auto stillAuthorized = [this, a, scope, op, connectionId] {
        const auto connection = m_broker.connection(connectionId);
        const auto owner = m_team.bot(a.botId);
        const auto row = m_store.get(a.sessionId);
        if (!row || m_userStopped.contains(a.sessionId) || m_emergency.isEngaged() ||
            QDateTime::currentMSecsSinceEpoch() > a.expiresAt || m_policy.rev() != a.policyRev)
            return false;
        auto canonical = nativeToolAction(*row, a.operation, a.arguments);
        canonical.task = a.taskId;
        canonical.source = a.details.value(QStringLiteral("origin")).toString();
        canonical.target = scope == QStringLiteral("calendar.write") ? QStringLiteral("calendar:primary")
            : QStringLiteral("repo:") + str(op, "repo");
        canonical.args.insert(QStringLiteral("account"), op.value(QStringLiteral("account")));
        canonical.args.insert(QStringLiteral("connection_since"), op.value(QStringLiteral("connection_since")));
        const auto policy = decideAction(canonical, a.sessionId, true);
        if (policy.decision == QStringLiteral("deny") ||
            (a.approvalId.isEmpty() && policy.decision != QStringLiteral("allow")))
            return false;
        return connection && connection->account == str(op, "account") && connection->created == op.value(QStringLiteral("connection_since")).toInteger() &&
            owner && !owner->archived && m_store.standingSession(a.botId) == a.sessionId &&
            m_broker.refusal(a.botId, scope).isEmpty();
    };
    const bool calendar = a.operation == QStringLiteral("calendar.event.create");
    const QString base = calendar ? googleApi() + QStringLiteral("/calendar/v3/calendars/primary/events")
        : githubApi() + QStringLiteral("/repos/%1/pulls/%2/merge").arg(str(op, "repo")).arg(op.value(QStringLiteral("number")).toInt());
    QString key = a.id.mid(4);
    key.remove(QLatin1Char('-'));
    QJsonObject body = op.value(QStringLiteral("event")).toObject();
    if (calendar) {
        body.insert(QStringLiteral("id"), key);
        body.insert(QStringLiteral("extendedProperties"), QJsonObject{{QStringLiteral("private"),
            QJsonObject{{QStringLiteral("cindroAction"), a.id}}}});
    } else {
        body = {{QStringLiteral("sha"), str(op, "head_sha")}, {QStringLiteral("merge_method"), QStringLiteral("squash")}};
    }
    brokerHttp(connectionId, calendar ? QStringLiteral("POST") : QStringLiteral("PUT"), QUrl(base),
        QJsonDocument(body).toJson(QJsonDocument::Compact),
        [this, calendar, base, key, a, complete, stillAuthorized](int status, const QByteArray &bytes, const QString &error) {
            const auto uncertain = [complete] {
                complete(Response::failure(0, QStringLiteral("uncertain"),
                    QStringLiteral("The connector outcome could not be confirmed. Check the target before asking Core to run it again.")));
            };
            if (error.isEmpty()) {
                const auto output = QJsonDocument::fromJson(bytes).object();
                if (calendar && str(output, "id") == key)
                    return complete(Response::success(0, {{QStringLiteral("calendar_event_created"), true},
                                                         {QStringLiteral("provider_event_id"), key}}));
                if (!calendar && output.value(QStringLiteral("merged")).toBool())
                    return complete(Response::success(0, {{QStringLiteral("merged"), true},
                                                         {QStringLiteral("merge_commit"), str(output, "sha")}}));
                return uncertain();
            }
            if (calendar && (status == 409 || status == 0 || status >= 500) && stillAuthorized()) {
                brokerHttp(QStringLiteral("google"), QStringLiteral("GET"), QUrl(base + QLatin1Char('/') + key), {},
                    [key, a, complete, uncertain](int, const QByteArray &bytes, const QString &error) {
                        const auto record = QJsonDocument::fromJson(bytes).object();
                        const auto properties = record.value(QStringLiteral("extendedProperties")).toObject()
                            .value(QStringLiteral("private")).toObject();
                        if (error.isEmpty() && str(record, "id") == key && str(properties, "cindroAction") == a.id)
                            complete(Response::success(0, {{QStringLiteral("calendar_event_created"), true},
                                                           {QStringLiteral("provider_event_id"), key},
                                                           {QStringLiteral("reconciled"), true}}));
                        else
                            uncertain();
                    }, stillAuthorized);
                return;
            }
            if ((calendar && status == 409) || status == 0 || status >= 500)
                return uncertain();
            complete(Response::failure(0, QStringLiteral("connector_failed"),
                status == 409 && !calendar ? QStringLiteral("The pull request head no longer matches the approved commit.")
                                           : Redactor::redact(error).left(300)));
        }, stillAuthorized);
    return Response::deferredReply(0);
}

// ---- pollers (E15.09 / E15.10 / E45.09 / E45.11 polling fallback) --------------------
void ControlServer::pollConnectors()
{
    if (m_emergency.isEngaged())
        return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    // E46: Gmail (history sync) and the calendar window are read by syncGoogle(),
    // which also runs every minute on its own timer.
    syncGoogle();
    if (auto gh = m_broker.connection(QStringLiteral("github")); gh && gh->status == QStringLiteral("connected")) {
        // assigned issues (one event per assignment)
        brokerHttp(QStringLiteral("github"), QStringLiteral("GET"), QUrl(githubApi() + QStringLiteral("/issues?filter=assigned&state=open&per_page=50")), {},
                   [this](int, const QByteArray &b, const QString &err) {
            if (!err.isEmpty())
                return;
            for (const QJsonValue &v : ConnectorBroker::normalizeIssues(QJsonDocument::fromJson(b).array())) {
                const QJsonObject i = v.toObject();
                m_proactive.publish(BusEvent{0, QStringLiteral("github"), QStringLiteral("github.issue.assigned"),
                                             QStringLiteral("gh:issue:%1#%2:assigned").arg(str(i, "repo")).arg(i.value(QStringLiteral("number")).toInt()),
                                             str(i, "title"), i, 0});
            }
            onBusPublished();
        });
        // failing checks on the repos the bots watch
        for (const QJsonValue &rv : gh->config.value(QStringLiteral("watch_repos")).toArray()) {
            const QString repo = rv.toString();
            brokerHttp(QStringLiteral("github"), QStringLiteral("GET"), QUrl(githubApi() + QStringLiteral("/repos/%1/pulls?state=open&per_page=20").arg(repo)), {},
                       [this, repo](int, const QByteArray &b, const QString &err) {
                if (!err.isEmpty())
                    return;
                for (const QJsonValue &pv : ConnectorBroker::normalizePulls(QJsonDocument::fromJson(b).array())) {
                    const QString sha = str(pv.toObject(), "head_sha");
                    const QString title = str(pv.toObject(), "title");
                    brokerHttp(QStringLiteral("github"), QStringLiteral("GET"),
                               QUrl(githubApi() + QStringLiteral("/repos/%1/commits/%2/check-runs").arg(repo, sha)), {},
                               [this, repo, title](int, const QByteArray &cb, const QString &cerr) {
                        if (!cerr.isEmpty())
                            return;
                        for (const QJsonValue &cv : ConnectorBroker::normalizeCheckRuns(QJsonDocument::fromJson(cb).object())) {
                            const QJsonObject c = cv.toObject();
                            const QString concl = str(c, "conclusion");
                            if (concl == QStringLiteral("failure") || concl == QStringLiteral("timed_out"))
                                m_proactive.publish(BusEvent{0, QStringLiteral("github"), QStringLiteral("github.check.failed"),
                                                             QStringLiteral("gh:check:%1:%2").arg(c.value(QStringLiteral("id")).toVariant().toString(), concl),
                                                             str(c, "name") + QStringLiteral(" on ") + title,
                                                             QJsonObject{{QStringLiteral("repo"), repo}, {QStringLiteral("conclusion"), concl},
                                                                         {QStringLiteral("url"), c.value(QStringLiteral("url"))}}, 0});
                        }
                        onBusPublished();
                    });
                }
            });
        }
    }
}

// ---- queries + actions -----------------------------------------------------------
Response ControlServer::connectorQuery(const Request &req)
{
    const QJsonObject p = req.params;
    const QString source = str(p, "source"), what = str(p, "what");
    const QString bot = isHuman(currentActor()) ? QStringLiteral("*") : (botOf(str(p, "session_id")).isEmpty() ? QStringLiteral("?") : botOf(str(p, "session_id")));
    const QString scope = source == QStringLiteral("github") ? QStringLiteral("github.read") : source + QStringLiteral(".read");
    if (const QString why = m_broker.refusal(bot, scope); !why.isEmpty())
        return Response::failure(req.id, QStringLiteral("forbidden"), why);
    if (!m_replyCtx.socket && !m_replyCtx.nativeReply)
        return Response::failure(req.id, QStringLiteral("unavailable"), QStringLiteral("connector queries need a live connection"));
    const ReplyCtx rc = m_replyCtx;
    auto done = [this, rc](const Response &r) { completeDeferred(rc, r); };
    auto json = [](const QByteArray &b) { return QJsonDocument::fromJson(b); };
    QString conn = source == QStringLiteral("github") ? QStringLiteral("github") : source == QStringLiteral("canvas") ? QStringLiteral("canvas") : QStringLiteral("google");
    const auto connection = m_broker.connection(conn);
    QUrl url;
    std::function<QJsonObject(const QByteArray &)> shape;
    const QString repo = str(p, "repo");
    const int number = p.value(QStringLiteral("number")).toInt();
    if (source == QStringLiteral("calendar") && what == QStringLiteral("events")) {
        url = QUrl(googleApi() + QStringLiteral("/calendar/v3/calendars/primary/events"));
        QUrlQuery q;
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        q.addQueryItem(QStringLiteral("timeMin"), QDateTime::fromMSecsSinceEpoch(now).toUTC().toString(Qt::ISODate));
        q.addQueryItem(QStringLiteral("timeMax"), QDateTime::fromMSecsSinceEpoch(now + qint64(qBound(1, p.value(QStringLiteral("days")).toInt(2), 31)) * 86400000).toUTC().toString(Qt::ISODate));
        q.addQueryItem(QStringLiteral("singleEvents"), QStringLiteral("true"));
        q.addQueryItem(QStringLiteral("orderBy"), QStringLiteral("startTime"));
        url.setQuery(q);
        shape = [json](const QByteArray &b) { return QJsonObject{{QStringLiteral("events"), ConnectorBroker::normalizeCalendarEvents(json(b).object())}}; };
    } else if (source == QStringLiteral("gmail") && what == QStringLiteral("recent")) {
        url = QUrl(googleApi() + QStringLiteral("/gmail/v1/users/me/messages?maxResults=20&q=") + QString::fromUtf8(QUrl::toPercentEncoding(str(p, "q").isEmpty() ? QStringLiteral("newer_than:2d") : str(p, "q"))));
        shape = [json](const QByteArray &b) { return QJsonObject{{QStringLiteral("messages"), ConnectorBroker::normalizeGmailList(json(b).object(), {})}}; };
    } else if (source == QStringLiteral("drive") && what == QStringLiteral("recent")) {
        url = QUrl(googleApi() + QStringLiteral("/drive/v3/files?pageSize=20&orderBy=modifiedTime%20desc&fields=files(id,name,mimeType,modifiedTime,webViewLink)"));
        shape = [json](const QByteArray &b) { return QJsonObject{{QStringLiteral("files"), ConnectorBroker::normalizeDriveFiles(json(b).object())}}; };
    } else if (source == QStringLiteral("github") && what == QStringLiteral("pulls")) {
        url = QUrl(githubApi() + QStringLiteral("/repos/%1/pulls?state=%2&per_page=30").arg(repo, str(p, "state").isEmpty() ? QStringLiteral("open") : str(p, "state")));
        shape = [json](const QByteArray &b) { return QJsonObject{{QStringLiteral("pulls"), ConnectorBroker::normalizePulls(json(b).array())}}; };
    } else if (source == QStringLiteral("github") && what == QStringLiteral("pull")) {
        url = QUrl(githubApi() + QStringLiteral("/repos/%1/pulls/%2").arg(repo).arg(number));
        shape = [json](const QByteArray &b) {
            const QJsonArray one = ConnectorBroker::normalizePulls(QJsonArray{json(b).object()});
            const auto pull = json(b).object();
            return QJsonObject{{QStringLiteral("pull"), one.isEmpty() ? QJsonValue() : one.first()},
                               {QStringLiteral("head_sha"), pull.value(QStringLiteral("head")).toObject().value(QStringLiteral("sha"))},
                               {QStringLiteral("body"), pull.value(QStringLiteral("body")).toString().left(4000)}};
        };
    } else if (source == QStringLiteral("github") && what == QStringLiteral("diff")) {
        url = QUrl(githubApi() + QStringLiteral("/repos/%1/pulls/%2.diff").arg(repo).arg(number));
        shape = [](const QByteArray &b) { return QJsonObject{{QStringLiteral("lines"), ConnectorBroker::numberDiff(QString::fromUtf8(b.left(2 * 1024 * 1024)))}}; };
    } else if (source == QStringLiteral("github") && what == QStringLiteral("checks")) {
        url = QUrl(githubApi() + QStringLiteral("/repos/%1/commits/%2/check-runs").arg(repo, str(p, "sha")));
        shape = [json](const QByteArray &b) { return QJsonObject{{QStringLiteral("checks"), ConnectorBroker::normalizeCheckRuns(json(b).object())}}; };
    } else if (source == QStringLiteral("github") && what == QStringLiteral("step_logs")) {
        url = QUrl(githubApi() + QStringLiteral("/repos/%1/actions/jobs/%2/logs").arg(repo, p.value(QStringLiteral("job_id")).toVariant().toString()));
        shape = [](const QByteArray &b) { return QJsonObject{{QStringLiteral("log"), QString::fromUtf8(b.right(64 * 1024))}}; };
    } else if (source == QStringLiteral("github") && what == QStringLiteral("comments")) {
        url = QUrl(githubApi() + QStringLiteral("/repos/%1/issues/%2/comments?per_page=50").arg(repo).arg(number));
        shape = [json](const QByteArray &b) {
            QJsonArray out;
            for (const QJsonValue &v : json(b).array())
                out.append(QJsonObject{{QStringLiteral("author"), v.toObject().value(QStringLiteral("user")).toObject().value(QStringLiteral("login"))},
                                       {QStringLiteral("body"), v.toObject().value(QStringLiteral("body")).toString().left(2000)},
                                       {QStringLiteral("created"), v.toObject().value(QStringLiteral("created_at"))}});
            return QJsonObject{{QStringLiteral("comments"), out}};
        };
    } else if (source == QStringLiteral("github") && what == QStringLiteral("assigned")) {
        url = QUrl(githubApi() + QStringLiteral("/issues?filter=assigned&state=open&per_page=50"));
        shape = [json](const QByteArray &b) { return QJsonObject{{QStringLiteral("issues"), ConnectorBroker::normalizeIssues(json(b).array())}}; };
    } else if (source == QStringLiteral("canvas") && (what == QStringLiteral("courses") || what == QStringLiteral("assignments"))) {
        const auto c = m_broker.connection(QStringLiteral("canvas"));
        const QString base = c ? str(c->config, "base_url") : QString();
        url = QUrl(base + (what == QStringLiteral("courses") ? QStringLiteral("/api/v1/courses?enrollment_state=active")
                                                             : QStringLiteral("/api/v1/courses/%1/assignments?bucket=upcoming").arg(p.value(QStringLiteral("course_id")).toVariant().toString())));
        const QString course = str(p, "course");
        shape = [json, what, course](const QByteArray &b) {
            if (what == QStringLiteral("courses")) {
                QJsonArray out;
                for (const QJsonValue &v : json(b).array())
                    out.append(QJsonObject{{QStringLiteral("id"), v.toObject().value(QStringLiteral("id"))},
                                           {QStringLiteral("name"), v.toObject().value(QStringLiteral("name"))}});
                return QJsonObject{{QStringLiteral("courses"), out}};
            }
            return QJsonObject{{QStringLiteral("assignments"), ConnectorBroker::normalizeCanvasAssignments(json(b).array(), course)}};
        };
    } else {
        return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("unknown query %1.%2").arg(source, what));
    }
    brokerHttp(conn, QStringLiteral("GET"), url, {}, [this, done, shape, rc, conn, connection, bot, scope](int, const QByteArray &b, const QString &err) {
        if (!err.isEmpty())
            return done(Response::failure(rc.req.id, QStringLiteral("upstream"), err));
        const auto current = m_broker.connection(conn);
        if (!current || !connection || current->account != connection->account || current->created != connection->created ||
            !m_broker.refusal(bot, scope).isEmpty())
            return done(Response::failure(rc.req.id, QStringLiteral("forbidden"), QStringLiteral("Access changed before the connector replied.")));
        // redact: nothing token-shaped leaves, even if an API echoed one
        const QJsonObject o = shape(b);
        if (!isHuman(rc.actor) || rc.nativeReply) {
            QString input;
            collectConnectorText(o, input);
            const auto scan = InjectionGuard::scanText(input, QStringLiteral("connector result"));
            if (scan.risk == QStringLiteral("high")) {
                m_audit.record(QStringLiteral("injection.connector_read"), false, scan.risk, scan.summary(),
                               str(rc.req.params, "session_id"));
                return done(Response::failure(rc.req.id, QStringLiteral("untrusted_content"),
                    QStringLiteral("Core withheld this connector result because it contained unsafe instructions. Continue with the authorized task.")));
            }
        }
        const QString txt = Redactor::redact(QString::fromUtf8(QJsonDocument(o).toJson(QJsonDocument::Compact)));
        done(Response::success(rc.req.id, QJsonDocument::fromJson(txt.toUtf8()).object()));
    });
    return Response::deferredReply(req.id);
}

Response ControlServer::connectorAction(const Request &req)
{
    // E45.02 / E45.08: every action is a policy decision; an ask becomes a bound
    // approval and the SAME action then runs exactly once (redeemBound).
    const QJsonObject p = req.params;
    const QString source = str(p, "source"), what = str(p, "what");
    const QString sid = str(p, "session_id");
    const bool human = isHuman(currentActor());
    const QString bot = human ? QStringLiteral("*") : (botOf(sid).isEmpty() ? QStringLiteral("?") : botOf(sid));
    const QString scope = source == QStringLiteral("github") ? QStringLiteral("github.write") : source + QStringLiteral(".write");
    if (const QString why = m_broker.refusal(bot, scope); !why.isEmpty())
        return Response::failure(req.id, QStringLiteral("forbidden"), why);
    static const QHash<QString, QString> tools = {
        {QStringLiteral("github.merge"), QStringLiteral("github.pr.merge")},
        {QStringLiteral("github.comment"), QStringLiteral("github.comment.create")},
        {QStringLiteral("github.reply"), QStringLiteral("github.comment.create")},
        {QStringLiteral("github.request_review"), QStringLiteral("github.review.request")},
        {QStringLiteral("github.rerun"), QStringLiteral("github.checks.rerun")},
        {QStringLiteral("calendar.create"), QStringLiteral("calendar.event.create")},
        {QStringLiteral("calendar.update"), QStringLiteral("calendar.event.update")},
        // E46: a reply draft is not sent; sending it and answering an invitation always ask.
        {QStringLiteral("calendar.respond"), QStringLiteral("calendar.event.respond")},
        {QStringLiteral("gmail.draft"), QStringLiteral("gmail.draft.create")},
        {QStringLiteral("gmail.send_draft"), QStringLiteral("gmail.draft.send")}};
    const QString key = source + QLatin1Char('.') + what;
    if (!tools.contains(key))
        return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("unknown action ") + key);
    CanonicalAction a;
    a.tool = tools.value(key);
    a.target = source == QStringLiteral("github") ? QStringLiteral("repo:") + str(p, "repo")
             : source == QStringLiteral("gmail") ? QStringLiteral("gmail:me") : QStringLiteral("calendar:primary");
    if (source == QStringLiteral("gmail")) {
        const auto g = m_broker.connection(QStringLiteral("google"));
        if (!g || !g->scopes.contains(QStringLiteral("gmail_compose")))
            return Response::failure(req.id, QStringLiteral("not_connected"),
                                     QStringLiteral("Connect Gmail with \"Draft replies\" turned on first."));
    }
    // Checked before anything is asked: a draft's header fields are single lines
    // (a line break would let text add recipients or headers).
    if (what == QStringLiteral("draft")) {
        const QJsonObject da = p.value(QStringLiteral("args")).toObject();
        static const QRegularExpression breaks(QStringLiteral("[\\r\\n]"));
        const QString to = da.value(QStringLiteral("to")).toString();
        if (!to.contains(QLatin1Char('@')) || to.size() > 320 || to.contains(breaks)
            || da.value(QStringLiteral("subject")).toString().contains(breaks)
            || da.value(QStringLiteral("in_reply_to")).toString().contains(breaks)
            || da.value(QStringLiteral("body")).toString().trimmed().isEmpty())
            return Response::failure(req.id, QStringLiteral("bad_request"),
                                     QStringLiteral("a draft needs one recipient address, a one-line subject and a body"));
    }
    if (what == QStringLiteral("respond") &&
        !QStringList{QStringLiteral("accepted"), QStringLiteral("declined"), QStringLiteral("tentative")}
             .contains(p.value(QStringLiteral("args")).toObject().value(QStringLiteral("response")).toString()))
        return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("response: accepted | declined | tentative"));
    a.args = p.value(QStringLiteral("args")).toObject();
    a.args.insert(QStringLiteral("repo"), str(p, "repo"));
    a.args.insert(QStringLiteral("number"), p.value(QStringLiteral("number")));
    a.actor = human ? QStringLiteral("you") : sessionBot(sid);
    a.actorKind = human ? QStringLiteral("user") : QStringLiteral("agent");
    Decision d = decideAction(a, sid);
    // merges and calendar writes ALWAYS ask (even for the user's own click: it's a fingerprint)
    const bool mustAsk = a.tool == QStringLiteral("github.pr.merge") || a.tool.startsWith(QStringLiteral("calendar.event."))
                         || a.tool == QStringLiteral("gmail.draft.send");
    if (d.decision == QStringLiteral("deny"))
        return Response::failure(req.id, QStringLiteral("policy_denied"), d.reason);
    const QString aid = str(p, "approval_id");
    if (d.decision == QStringLiteral("ask") || mustAsk) {
        if (aid.isEmpty() || !redeemBound(aid, a)) {
            Decision dd = d;
            dd.decision = QStringLiteral("ask");
            if (dd.reason.isEmpty() || d.decision == QStringLiteral("allow"))
                dd.reason = a.tool == QStringLiteral("github.pr.merge") ? QStringLiteral("Merging changes the main branch")
                          : a.tool == QStringLiteral("gmail.draft.send") ? QStringLiteral("This sends an email as you")
                          : a.tool == QStringLiteral("gmail.draft.create") ? QStringLiteral("This saves a draft in your mailbox")
                          : a.tool == QStringLiteral("calendar.event.respond") ? QStringLiteral("This answers an invitation as you")
                                                                               : QStringLiteral("This writes to your calendar");
            const QString nid = registerAsk(
                QStringLiteral("ask"), QStringLiteral("connector"), sid,
                QStringLiteral("%1 on %2?").arg(a.tool, a.target), QJsonArray{QStringLiteral("Allow"), QStringLiteral("Deny")},
                QStringLiteral("high"),
                QJsonObject{{QStringLiteral("binding"), QJsonObject{{QStringLiteral("action"), a.toJson()},
                                                                    {QStringLiteral("action_hash"), a.hash()},
                                                                    {QStringLiteral("actor"), a.actor},
                                                                    {QStringLiteral("policy_rev"), d.policyRev}}},
                            {QStringLiteral("card"), PolicyEngine::approvalCard(a, dd, QStringLiteral("high"))}},
                600000);
            return Response::success(req.id, QJsonObject{{QStringLiteral("state"), QStringLiteral("needs_approval")},
                                                         {QStringLiteral("approval_id"), nid}});
        }
    }
    if (!m_replyCtx.socket)
        return Response::failure(req.id, QStringLiteral("unavailable"), QStringLiteral("connector actions need a live connection"));
    const ReplyCtx rc = m_replyCtx;
    const QString repo = str(p, "repo");
    const int number = p.value(QStringLiteral("number")).toInt();
    QString verb = QStringLiteral("POST");
    QUrl url;
    QJsonObject body;
    if (what == QStringLiteral("merge")) {
        verb = QStringLiteral("PUT");
        url = QUrl(githubApi() + QStringLiteral("/repos/%1/pulls/%2/merge").arg(repo).arg(number));
        body = QJsonObject{{QStringLiteral("merge_method"), a.args.value(QStringLiteral("method")).toString(QStringLiteral("squash"))}};
    } else if (what == QStringLiteral("comment") || what == QStringLiteral("reply")) {
        url = QUrl(githubApi() + QStringLiteral("/repos/%1/issues/%2/comments").arg(repo).arg(number));
        body = QJsonObject{{QStringLiteral("body"), a.args.value(QStringLiteral("body")).toString()}};
    } else if (what == QStringLiteral("request_review")) {
        url = QUrl(githubApi() + QStringLiteral("/repos/%1/pulls/%2/requested_reviewers").arg(repo).arg(number));
        body = QJsonObject{{QStringLiteral("reviewers"), a.args.value(QStringLiteral("reviewers")).toArray()}};
    } else if (what == QStringLiteral("rerun")) {
        url = QUrl(githubApi() + QStringLiteral("/repos/%1/check-runs/%2/rerequest").arg(repo, a.args.value(QStringLiteral("check_run_id")).toVariant().toString()));
    } else if (what == QStringLiteral("create") || what == QStringLiteral("update")) {
        const QString evId = a.args.value(QStringLiteral("event_id")).toString();
        verb = what == QStringLiteral("create") ? QStringLiteral("POST") : QStringLiteral("PATCH");
        url = QUrl(googleApi() + QStringLiteral("/calendar/v3/calendars/primary/events") + (evId.isEmpty() ? QString() : QStringLiteral("/") + evId));
        body = a.args.value(QStringLiteral("event")).toObject();
    }
    else if (what == QStringLiteral("draft")) {
        // RFC 822 built by Core; header fields cannot carry line breaks (GoogleSync::draftRaw).
        const QString raw = GoogleSync::draftRaw(a.args.value(QStringLiteral("to")).toString(), a.args.value(QStringLiteral("subject")).toString(),
                                                 a.args.value(QStringLiteral("body")).toString(), a.args.value(QStringLiteral("in_reply_to")).toString());
        if (raw.isEmpty())
            return Response::failure(req.id, QStringLiteral("bad_request"), QStringLiteral("a draft needs a valid to, a subject and a body"));
        url = QUrl(googleApi() + QStringLiteral("/gmail/v1/users/me/drafts"));
        QJsonObject message{{QStringLiteral("raw"), raw}};
        if (!a.args.value(QStringLiteral("thread_id")).toString().isEmpty())
            message.insert(QStringLiteral("threadId"), a.args.value(QStringLiteral("thread_id")).toString());
        body = QJsonObject{{QStringLiteral("message"), message}};
    } else if (what == QStringLiteral("send_draft")) {
        url = QUrl(googleApi() + QStringLiteral("/gmail/v1/users/me/drafts/send"));
        body = QJsonObject{{QStringLiteral("id"), a.args.value(QStringLiteral("draft_id")).toString()}};
    }
    const QString conn = source == QStringLiteral("github") ? QStringLiteral("github") : QStringLiteral("google");
    if (what == QStringLiteral("respond")) {
        // Read the event, change only the user's own attendee entry, write it back.
        const QString evId = a.args.value(QStringLiteral("event_id")).toString();
        const QString response = a.args.value(QStringLiteral("response")).toString();
        const QUrl evUrl(googleApi() + QStringLiteral("/calendar/v3/calendars/primary/events/") + QString::fromUtf8(QUrl::toPercentEncoding(evId)));
        brokerHttp(conn, QStringLiteral("GET"), evUrl, {}, [this, rc, a, evUrl, response](int, const QByteArray &b, const QString &err) {
            if (!err.isEmpty())
                return completeDeferred(rc, Response::failure(rc.req.id, QStringLiteral("upstream"), err));
            QJsonArray attendees = QJsonDocument::fromJson(b).object().value(QStringLiteral("attendees")).toArray();
            bool found = false;
            for (int i = 0; i < attendees.size(); ++i) {
                QJsonObject at = attendees.at(i).toObject();
                if (at.value(QStringLiteral("self")).toBool()) {
                    at.insert(QStringLiteral("responseStatus"), response);
                    attendees.replace(i, at);
                    found = true;
                }
            }
            if (!found)
                return completeDeferred(rc, Response::failure(rc.req.id, QStringLiteral("bad_request"),
                                                              QStringLiteral("You are not an attendee of that event.")));
            brokerHttp(QStringLiteral("google"), QStringLiteral("PATCH"), evUrl,
                       QJsonDocument(QJsonObject{{QStringLiteral("attendees"), attendees}}).toJson(QJsonDocument::Compact),
                       [this, rc, a](int st, const QByteArray &, const QString &e2) {
                m_audit.record(QStringLiteral("connector.action"), e2.isEmpty(), QStringLiteral("high"),
                               QStringLiteral("%1 %2 -> %3").arg(a.tool, a.target).arg(st), QString());
                completeDeferred(rc, e2.isEmpty() ? Response::success(rc.req.id, QJsonObject{{QStringLiteral("ok"), true}, {QStringLiteral("status"), st}})
                                                  : Response::failure(rc.req.id, QStringLiteral("upstream"), e2));
            });
        });
        return Response::deferredReply(req.id);
    }
    brokerHttp(conn, verb, url, QJsonDocument(body).toJson(QJsonDocument::Compact),
               [this, rc, a](int st, const QByteArray &b, const QString &err) {
        m_audit.record(QStringLiteral("connector.action"), err.isEmpty(), QStringLiteral("high"),
                       QStringLiteral("%1 %2 -> %3").arg(a.tool, a.target).arg(st), QString());
        if (!err.isEmpty())
            return completeDeferred(rc, Response::failure(rc.req.id, QStringLiteral("upstream"), err + QStringLiteral(": ") + Redactor::redact(QString::fromUtf8(b.left(300)))));
        QJsonObject result{{QStringLiteral("ok"), true}, {QStringLiteral("status"), st}};
        if (a.tool == QStringLiteral("gmail.draft.create"))
            result.insert(QStringLiteral("draft_id"), QJsonDocument::fromJson(b).object().value(QStringLiteral("id")));
        completeDeferred(rc, Response::success(rc.req.id, result));
    });
    return Response::deferredReply(req.id);
}

Response ControlServer::dispatchConnectors(const Request &req)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    const bool human = isHuman(currentActor());
    auto ok = [&](const QJsonObject &o) { return Response::success(req.id, o); };
    auto fail = [&](const QString &c, const QString &w) { return Response::failure(req.id, c, w); };
    static const QSet<QString> agentOk = {QStringLiteral("connector.list"), QStringLiteral("connector.query"),
                                          QStringLiteral("connector.action"), QStringLiteral("connector.calendar.suggest")};
    if (!human && !agentOk.contains(m))
        return fail(QStringLiteral("forbidden"), QStringLiteral("forbidden: only the user connects accounts and grants access"));

    if (m == QStringLiteral("connector.list")) {
        QJsonArray conns;
        for (const Connection &c : m_broker.connections())
            conns.append(c.toJson()); // config + scopes only — never a token
        QJsonObject info{{QStringLiteral("connections"), conns},
            {QStringLiteral("grants"), human ? m_broker.grants() : QJsonObject()},
            {QStringLiteral("scopes"), QJsonArray::fromStringList(ConnectorBroker::knownScopes())}};
        if (human)
            info.insert(QStringLiteral("google_oauth_configured"),
                        !m_broker.secret(QStringLiteral("google"), QStringLiteral("client_id")).isEmpty());
        return ok(info);
    }
    if (m == QStringLiteral("connector.scopes"))
        return ok(QJsonObject{{QStringLiteral("grants"), m_broker.grants()}});
    if (m == QStringLiteral("connector.grant") || m == QStringLiteral("connector.ungrant")) {
        const bool g = m == QStringLiteral("connector.grant");
        const bool r = g ? m_broker.grant(str(p, "bot"), str(p, "scope")) : m_broker.ungrant(str(p, "bot"), str(p, "scope"));
        m_audit.record(m, r, QStringLiteral("medium"), QStringLiteral("%1 %2").arg(str(p, "bot"), str(p, "scope")));
        return r ? ok(QJsonObject{{QStringLiteral("grants"), m_broker.grants()}}) : fail(QStringLiteral("bad_request"), QStringLiteral("unknown scope"));
    }
    if (m == QStringLiteral("connector.revoke")) {
        const bool r = m_broker.revoke(str(p, "id"));
        m_audit.record(m, r, QStringLiteral("high"), str(p, "id"));
        if (str(p, "id") == QStringLiteral("google"))
            m_calendarCache = QJsonArray();
        return r ? ok(QJsonObject{{QStringLiteral("ok"), true}}) : fail(QStringLiteral("not_found"), QStringLiteral("no such connection"));
    }
    // ---- Google (E45.07): consent on a paired client, tokens here only --------------
    if (m == QStringLiteral("connector.google.oauth.begin")) {
        const QString redirect = str(p, "redirect_uri");
        const QUrl callback(redirect, QUrl::StrictMode);
        if (!callback.isValid() || callback.scheme() != QStringLiteral("http") || callback.port() <= 0 ||
            (callback.host() != QStringLiteral("127.0.0.1") && callback.host() != QStringLiteral("localhost")) ||
            !callback.userInfo().isEmpty() || callback.hasQuery() || callback.hasFragment())
            return fail(QStringLiteral("bad_request"), QStringLiteral("redirect_uri must be the client's own loopback"));
        const QString clientId = str(p, "client_id").isEmpty() ? m_broker.secret(QStringLiteral("google"), QStringLiteral("client_id")) : str(p, "client_id");
        if (clientId.isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("add Cindro's Google OAuth client first (client_id / client_secret)"));
        if (!str(p, "client_id").isEmpty()) {
            m_broker.setSecret(QStringLiteral("google"), QStringLiteral("client_id"), str(p, "client_id"));
            m_broker.setSecret(QStringLiteral("google"), QStringLiteral("client_secret"), str(p, "client_secret"));
        }
        QStringList services;
        for (const QJsonValue &v : p.value(QStringLiteral("services")).toArray())
            if (QStringList{QStringLiteral("calendar"), QStringLiteral("gmail"), QStringLiteral("drive"),
                            // E46: instant mail (Pub/Sub pull) and reply drafts are opt-in scopes
                            QStringLiteral("gmail_push"), QStringLiteral("gmail_compose")}.contains(v.toString()))
                services << v.toString();
        if (services.isEmpty())
            services << QStringLiteral("calendar");
        const QString state = rnd(18), verifier = rnd(48);
        const QString challenge = QString::fromLatin1(QCryptographicHash::hash(verifier.toLatin1(), QCryptographicHash::Sha256)
                                                          .toBase64(QByteArray::Base64UrlEncoding | QByteArray::OmitTrailingEquals));
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        for (auto it = m_oauthPendingBroker.begin(); it != m_oauthPendingBroker.end();) {
            if (now - it.value().value(QStringLiteral("at")).toInteger() > 10 * 60 * 1000)
                it = m_oauthPendingBroker.erase(it);
            else
                ++it;
        }
        if (m_oauthPendingBroker.size() >= 16)
            return fail(QStringLiteral("too_many_pending"), QStringLiteral("Wait for an existing Google sign-in to expire."));
        m_oauthPendingBroker.insert(state, QJsonObject{{QStringLiteral("verifier"), verifier}, {QStringLiteral("redirect"), redirect},
                                                       {QStringLiteral("services"), QJsonArray::fromStringList(services)},
                                                       {QStringLiteral("actor"), currentActor()}, {QStringLiteral("at"), now}});
        return ok(QJsonObject{{QStringLiteral("auth_url"), ConnectorBroker::googleConsentUrl(clientId, ConnectorBroker::googleScopesFor(services), redirect, state, challenge).toString()},
                              {QStringLiteral("state"), state}});
    }
    if (m == QStringLiteral("connector.google.oauth.finish")) {
        const QString state = str(p, "state");
        const QJsonObject pend = m_oauthPendingBroker.value(state);
        if (pend.isEmpty() || str(pend, "actor") != currentActor() ||
            QDateTime::currentMSecsSinceEpoch() - pend.value(QStringLiteral("at")).toInteger() > 10 * 60 * 1000)
            return fail(QStringLiteral("bad_request"), QStringLiteral("that consent expired or was never started on this device"));
        if (str(p, "code").isEmpty() || str(p, "code").size() > 4096)
            return fail(QStringLiteral("bad_request"), QStringLiteral("invalid authorization code"));
        if (!m_replyCtx.socket)
            return fail(QStringLiteral("unavailable"), QStringLiteral("needs a live connection"));
        m_oauthPendingBroker.remove(state);
        const ReplyCtx rc = m_replyCtx;
        QUrlQuery form;
        form.addQueryItem(QStringLiteral("code"), str(p, "code"));
        form.addQueryItem(QStringLiteral("client_id"), m_broker.secret(QStringLiteral("google"), QStringLiteral("client_id")));
        form.addQueryItem(QStringLiteral("client_secret"), m_broker.secret(QStringLiteral("google"), QStringLiteral("client_secret")));
        form.addQueryItem(QStringLiteral("redirect_uri"), str(pend, "redirect"));
        form.addQueryItem(QStringLiteral("grant_type"), QStringLiteral("authorization_code"));
        form.addQueryItem(QStringLiteral("code_verifier"), str(pend, "verifier"));
        QNetworkRequest rq{QUrl(googleTokenUrl())};
        rq.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/x-www-form-urlencoded"));
        QNetworkReply *r = m_brokerNet->post(rq, form.toString(QUrl::FullyEncoded).toUtf8());
        connect(r, &QNetworkReply::finished, this, [this, r, rc, pend] {
            const QJsonObject o = QJsonDocument::fromJson(r->readAll()).object();
            r->deleteLater();
            const QString refresh = str(o, "refresh_token");
            if (refresh.isEmpty())
                return completeDeferred(rc, Response::failure(rc.req.id, QStringLiteral("upstream"),
                                                              QStringLiteral("Google returned no refresh token: ") + str(o, "error")));
            m_broker.setSecret(QStringLiteral("google"), QStringLiteral("refresh_token"), refresh);
            if (!str(o, "access_token").isEmpty())
                m_broker.cacheToken(QStringLiteral("google"), str(o, "access_token"),
                                    QDateTime::currentMSecsSinceEpoch() + qint64(o.value(QStringLiteral("expires_in")).toInt(3600)) * 1000);
            // the account e-mail from the id_token's payload (no verification needed: it's ours, over TLS)
            QString email;
            const QList<QByteArray> parts = str(o, "id_token").toLatin1().split('.');
            if (parts.size() == 3)
                email = QJsonDocument::fromJson(QByteArray::fromBase64(parts[1], QByteArray::Base64UrlEncoding)).object().value(QStringLiteral("email")).toString();
            QStringList services;
            for (const QJsonValue &v : pend.value(QStringLiteral("services")).toArray())
                services << v.toString();
            m_broker.upsert(Connection{QStringLiteral("google"), QStringLiteral("google"), email, services});
            m_audit.record(QStringLiteral("connector.connect"), true, QStringLiteral("medium"),
                           QStringLiteral("google %1 (%2)").arg(email, services.join(QLatin1Char(','))));
            QTimer::singleShot(0, this, [this] { pollConnectors(); });
            completeDeferred(rc, Response::success(rc.req.id, QJsonObject{{QStringLiteral("connected"), true},
                                                                          {QStringLiteral("account"), email},
                                                                          {QStringLiteral("services"), QJsonArray::fromStringList(services)}}));
        });
        return Response::deferredReply(req.id);
    }
    // ---- GitHub (E45.10): Cindro's own app, or a token --------------------------------
    if (m == QStringLiteral("connector.github.app.manifest"))
        return ok(QJsonObject{{QStringLiteral("manifest"), ConnectorBroker::githubAppManifest(str(p, "webhook_url"), str(p, "redirect_url"))},
                              {QStringLiteral("create_url"), str(p, "org").isEmpty() ? QStringLiteral("https://github.com/settings/apps/new")
                                                                                     : QStringLiteral("https://github.com/organizations/%1/settings/apps/new").arg(str(p, "org"))}});
    if (m == QStringLiteral("connector.github.app.set")) {
        if (str(p, "app_id").isEmpty() || str(p, "private_key").isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("app_id and private_key are required"));
        if (ConnectorBroker::githubAppJwt(str(p, "app_id"), str(p, "private_key").toUtf8(), QDateTime::currentSecsSinceEpoch()).isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("that private key can't sign"));
        m_broker.setSecret(QStringLiteral("github"), QStringLiteral("app_private_key"), str(p, "private_key"));
        if (!str(p, "webhook_secret").isEmpty())
            m_broker.setSecret(QStringLiteral("github"), QStringLiteral("webhook_secret"), str(p, "webhook_secret"));
        Connection c = m_broker.connection(QStringLiteral("github")).value_or(Connection{QStringLiteral("github"), QStringLiteral("github")});
        c.status = QStringLiteral("connected");
        c.account = str(p, "app_slug").isEmpty() ? QStringLiteral("Cindro (app %1)").arg(str(p, "app_id")) : str(p, "app_slug");
        c.config.insert(QStringLiteral("app_id"), str(p, "app_id"));
        c.config.insert(QStringLiteral("installation_ids"), p.value(QStringLiteral("installation_ids")).toArray());
        if (p.value(QStringLiteral("watch_repos")).isArray())
            c.config.insert(QStringLiteral("watch_repos"), p.value(QStringLiteral("watch_repos")).toArray());
        m_broker.upsert(c);
        m_broker.dropToken(QStringLiteral("github"));
        m_audit.record(m, true, QStringLiteral("high"), c.account);
        return ok(c.toJson());
    }
    if (m == QStringLiteral("connector.github.token.set")) {
        if (str(p, "token").isEmpty())
            return fail(QStringLiteral("bad_request"), QStringLiteral("token is required"));
        m_broker.setSecret(QStringLiteral("github"), QStringLiteral("token"), str(p, "token"));
        if (!str(p, "webhook_secret").isEmpty())
            m_broker.setSecret(QStringLiteral("github"), QStringLiteral("webhook_secret"), str(p, "webhook_secret"));
        Connection c = m_broker.connection(QStringLiteral("github")).value_or(Connection{QStringLiteral("github"), QStringLiteral("github")});
        c.status = QStringLiteral("connected");
        c.account = str(p, "account");
        c.config.remove(QStringLiteral("app_id"));
        c.config.remove(QStringLiteral("installation_ids"));
        if (p.value(QStringLiteral("watch_repos")).isArray())
            c.config.insert(QStringLiteral("watch_repos"), p.value(QStringLiteral("watch_repos")).toArray());
        m_broker.upsert(c);
        return ok(c.toJson());
    }
    if (m == QStringLiteral("connector.canvas.set")) {
        const QUrl u(str(p, "base_url"));
        if (u.scheme() != QStringLiteral("https") && !u.host().startsWith(QStringLiteral("127.0.0.1")))
            return fail(QStringLiteral("bad_request"), QStringLiteral("Canvas base_url must be https"));
        m_broker.setSecret(QStringLiteral("canvas"), QStringLiteral("token"), str(p, "token"));
        m_broker.upsert(Connection{QStringLiteral("canvas"), QStringLiteral("canvas"), str(p, "account"), {QStringLiteral("canvas")},
                                   QStringLiteral("connected"), QJsonObject{{QStringLiteral("base_url"), str(p, "base_url")}}});
        return ok(QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m.startsWith(QStringLiteral("connector.google.watch.")))
        return chiefGoogleWatch(req);
    if (m == QStringLiteral("connector.poll")) {
        pollConnectors();
        return ok(QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("connector.query"))
        return connectorQuery(req);
    if (m == QStringLiteral("connector.action"))
        return connectorAction(req);
    if (m == QStringLiteral("connector.calendar.suggest")) {
        // E45.08: a suggestion NEVER writes — it's a card the user may turn into an approved write.
        Proposal pr;
        pr.kind = QStringLiteral("calendar");
        pr.by = botOf(str(p, "session_id")).isEmpty() ? QStringLiteral("?") : botOf(str(p, "session_id"));
        pr.session = str(p, "session_id");
        pr.payload = p.value(QStringLiteral("event")).toObject();
        const qint64 id = m_proactive.propose(pr);
        if (!id)
            return fail(QStringLiteral("store_error"), QStringLiteral("Could not save the calendar suggestion."));
        notifyUser(QStringLiteral("exec"), QStringLiteral("review"), QStringLiteral("low"), QStringLiteral("Calendar suggestion"),
                   pr.payload.value(QStringLiteral("summary")).toString(), QJsonObject{{QStringLiteral("proposal_id"), id}},
                   QStringLiteral("proposal:%1").arg(id));
        return ok(QJsonObject{{QStringLiteral("suggested"), true}, {QStringLiteral("proposal_id"), id}});
    }
    return fail(QStringLiteral("unknown_method"), m);
}

} // namespace jarvis
