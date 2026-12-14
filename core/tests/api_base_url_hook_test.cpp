// The test-only base URL hook (JARVIS_API_BASE_URL): the daemon points ApiBrain sessions at a
// local mock model server for live app tests. Only loopback http(s) URLs are honoured, so the
// variable can never send a provider key off the machine.

#include "jarvis/ApiBrain.h"

#include <QString>

#include <cstdio>

using jarvis::ApiBrain;

namespace {

int g_failures = 0;

void expect(const QString &input, const QString &want)
{
    const QString got = ApiBrain::loopbackBaseUrlOverride(input);
    if (got != want) {
        std::fprintf(stderr, "FAIL: %s -> \"%s\" (want \"%s\")\n", qUtf8Printable(input),
                     qUtf8Printable(got), qUtf8Printable(want));
        ++g_failures;
    } else {
        std::fprintf(stderr, "ok: %s\n", qUtf8Printable(input));
    }
}

} // namespace

int main()
{
    // Unset: no override.
    expect(QString(), QString());
    expect(QStringLiteral("   "), QString());
    // Loopback hosts, with a trailing slash trimmed.
    expect(QStringLiteral("http://127.0.0.1:41234/v1"), QStringLiteral("http://127.0.0.1:41234/v1"));
    expect(QStringLiteral("http://127.0.0.1:41234/v1/"), QStringLiteral("http://127.0.0.1:41234/v1"));
    expect(QStringLiteral("http://localhost:9/v1"), QStringLiteral("http://localhost:9/v1"));
    expect(QStringLiteral("http://[::1]:5/v1"), QStringLiteral("http://[::1]:5/v1"));
    expect(QStringLiteral("https://127.0.0.1:443/v1"), QStringLiteral("https://127.0.0.1:443/v1"));
    // Anything that could leave the machine, or smuggle credentials, is refused.
    expect(QStringLiteral("https://api.openai.com/v1"), QString());
    expect(QStringLiteral("http://127.0.0.1.example.com/v1"), QString());
    expect(QStringLiteral("http://10.0.0.5:8080/v1"), QString());
    expect(QStringLiteral("http://user:pw@127.0.0.1:1/v1"), QString());
    expect(QStringLiteral("ftp://127.0.0.1/v1"), QString());
    expect(QStringLiteral("file:///etc/passwd"), QString());
    expect(QStringLiteral("http://127.0.0.1:1/v1?x=1"), QString());
    expect(QStringLiteral("http://127.0.0.1:1/v1#frag"), QString());
    expect(QStringLiteral("not a url"), QString());

    if (g_failures) {
        std::fprintf(stderr, "%d failure(s)\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "all passed\n");
    return 0;
}
