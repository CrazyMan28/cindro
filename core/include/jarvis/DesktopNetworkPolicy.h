#pragma once
#include <QHostAddress>
#include <QRegularExpression>
#include <QStringList>
#include <QUrl>

namespace jarvis {
// DNS and public-address checks still happen in the host egress broker on every
// connection. This validates an exact origin, never a URL pattern or subdomain grant.
inline QString desktopNetworkOrigin(const QUrl &url)
{
    if (!url.isValid() || !url.userInfo().isEmpty() ||
        (url.scheme() != QStringLiteral("https") && url.scheme() != QStringLiteral("http")))
        return {};
    const auto host = QString::fromLatin1(QUrl::toAce(url.host())).toLower();
    static const QRegularExpression dns(QStringLiteral("\\A[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?\\z"));
    QHostAddress address;
    if (!dns.match(host).hasMatch() || !host.contains(QLatin1Char('.')) || address.setAddress(host) ||
        host.endsWith(QStringLiteral(".localhost")) || host.endsWith(QStringLiteral(".local")) ||
        host.endsWith(QStringLiteral(".internal")) || host.contains(QStringLiteral("..")))
        return {};
    const int port = url.port(url.scheme() == QStringLiteral("https") ? 443 : 80);
    if (port != 80 && port != 443)
        return {};
    QUrl origin;
    origin.setScheme(url.scheme());
    origin.setHost(host);
    if (port != (url.scheme() == QStringLiteral("https") ? 443 : 80)) origin.setPort(port);
    return origin.toString(QUrl::FullyEncoded);
}

inline QStringList desktopFirstPartyOrigins(const QUrl &url)
{
    // Maintained Core code, never inferred from page text, redirects, certificates
    // or a model-supplied "trusted" flag. Exact hosts only; no suffix wildcards.
    const auto origin = desktopNetworkOrigin(url);
    if (!origin.startsWith(QStringLiteral("https://")) || url.port(443) != 443) return {};
    const auto host = url.host().toLower();
    QStringList hosts;
    if (host == QStringLiteral("github.com") || host == QStringLiteral("www.github.com"))
        hosts = {QStringLiteral("github.com"), QStringLiteral("www.github.com"), QStringLiteral("github.githubassets.com"), QStringLiteral("api.github.com"), QStringLiteral("uploads.github.com"),
            QStringLiteral("avatars.githubusercontent.com"),
            QStringLiteral("camo.githubusercontent.com"), QStringLiteral("raw.githubusercontent.com"),
            QStringLiteral("objects.githubusercontent.com"), QStringLiteral("release-assets.githubusercontent.com"),
            QStringLiteral("user-images.githubusercontent.com"), QStringLiteral("private-user-images.githubusercontent.com"),
            QStringLiteral("media.githubusercontent.com")};
    else if (host == QStringLiteral("google.com") || host == QStringLiteral("www.google.com") ||
             host == QStringLiteral("accounts.google.com") || host == QStringLiteral("myaccount.google.com"))
        hosts = {QStringLiteral("google.com"), QStringLiteral("www.google.com"), QStringLiteral("accounts.google.com"), QStringLiteral("myaccount.google.com"),
            QStringLiteral("www.gstatic.com"), QStringLiteral("ssl.gstatic.com"), QStringLiteral("fonts.gstatic.com"),
            QStringLiteral("fonts.googleapis.com"), QStringLiteral("apis.google.com"), QStringLiteral("oauth2.googleapis.com"),
            QStringLiteral("accounts.googleusercontent.com"), QStringLiteral("lh3.googleusercontent.com")};
    QStringList result;
    for (const auto &dependency : hosts) {
        const auto related = QStringLiteral("https://") + dependency;
        if (related != origin) result.append(related);
    }
    return result;
}
} // namespace jarvis
