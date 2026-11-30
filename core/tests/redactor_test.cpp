// ctest: E07.01 secret redaction (Redactor) — what must be masked, and what
// must survive so audit lines stay useful.

#include "jarvis/Redactor.h"

#include <QCoreApplication>

#include <cstdio>

using jarvis::Redactor;

namespace {
int g_failures = 0;
void check(bool cond, const char *msg)
{
    if (!cond) { std::fprintf(stderr, "FAIL: %s\n", msg); ++g_failures; }
    else { std::fprintf(stderr, "ok: %s\n", msg); }
}
void masked(const QString &in, const QString &secret, const char *msg)
{
    const QString out = Redactor::redact(in);
    const bool ok = !out.contains(secret) && out.contains(Redactor::marker());
    if (!ok)
        std::fprintf(stderr, "  in : %s\n  out: %s\n", qPrintable(in), qPrintable(out));
    check(ok, msg);
}
void kept(const QString &in, const char *msg)
{
    const QString out = Redactor::redact(in);
    if (out != in)
        std::fprintf(stderr, "  in : %s\n  out: %s\n", qPrintable(in), qPrintable(out));
    check(out == in, msg);
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);

    masked(QStringLiteral("login password=hunter2hunter2 ok"), QStringLiteral("hunter2hunter2"), "password=");
    masked(QStringLiteral("{\"api_key\": \"AbCdEf123456\"}"), QStringLiteral("AbCdEf123456"), "JSON api_key");
    masked(QStringLiteral("client_secret: s3cr3t-value"), QStringLiteral("s3cr3t-value"), "client_secret:");
    masked(QStringLiteral("GET /cb?code=1&access_token=ya29.a0AfH6&x=1"), QStringLiteral("ya29.a0AfH6"), "query param token");
    masked(QStringLiteral("Authorization: Bearer abcdefghijklmnop"), QStringLiteral("abcdefghijklmnop"), "Bearer header");
    masked(QStringLiteral("https://user:p4ssw0rd@git.example.com/repo"), QStringLiteral("p4ssw0rd"), "URL userinfo");
    masked(QStringLiteral("key sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX"), QStringLiteral("sk-proj-ABCDEFGHIJKLMNOP"), "OpenAI key");
    masked(QStringLiteral("anthropic sk-ant-api03-ABCDEFGHIJKLMNOPQRST"), QStringLiteral("sk-ant-api03-ABCDEFGH"), "Anthropic key");
    masked(QStringLiteral("gh ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"), QStringLiteral("ghp_ABCDEFGHIJ"), "GitHub PAT");
    masked(QStringLiteral("gh github_pat_11ABCDEFG0123456789_abcdefghijklmnop"), QStringLiteral("github_pat_11ABCDEFG"), "GitHub fine-grained PAT");
    masked(QStringLiteral("slack xoxb-123456789012-abcdefABCDEF"), QStringLiteral("xoxb-123456789012"), "Slack token");
    // Fake key-shaped fixtures are assembled at runtime so no literal in the repo looks
    // like a real credential to secret scanners (GitHub push protection).
    const QString fakeAwsId = QStringLiteral("AK") + QStringLiteral("IA") + QStringLiteral("ABCDEFGHIJKLMNOP");
    masked(QStringLiteral("aws ") + fakeAwsId, fakeAwsId, "AWS access key id");
    masked(QStringLiteral("google AIzaSyA-1234567890abcdefghijklmnopqrstu"), QStringLiteral("AIzaSyA-1234567890"), "Google API key");
    masked(QStringLiteral("jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dBjftJeZ4CVPmB92K27uhbUJU1p1r"),
           QStringLiteral("eyJhbGciOiJIUzI1NiJ9"), "JWT");
    masked(QStringLiteral("ctl 3f7a1c9e2b4d6f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7081"),
           QStringLiteral("3f7a1c9e2b4d6f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7081"), "64-hex control token");
    masked(QStringLiteral("age AGE-SECRET-KEY-1QYQSZQGPQYQSZQGPQYQSZQGPQYQSZQGPQYQSZQGPQYQSZQGPQYQSZ"),
           QStringLiteral("AGE-SECRET-KEY-1QYQSZQGP"), "age identity");
    const QString fakeRandom = QStringLiteral("Zk3mQ9vL2xP7wR4tY8uN") + QStringLiteral("1bC6dF0gH5jK3sA9eW2q");
    masked(QStringLiteral("random ") + fakeRandom, QStringLiteral("Zk3mQ9vL2xP7wR4tY8uN"), "url-safe random token");
    masked(QStringLiteral("-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----"),
           QStringLiteral("b3BlbnNzaC1rZXktdjEAAAAA"), "PEM private key block");

    Redactor::registerSecret(QStringLiteral("short"));
    kept(QStringLiteral("a short note"), "secrets shorter than 8 chars are not registered");
    Redactor::registerSecret(QStringLiteral("plain-but-registered-value"));
    masked(QStringLiteral("value was plain-but-registered-value."), QStringLiteral("plain-but-registered-value"),
           "registered exact secret");
    Redactor::clearRegisteredSecrets();
    kept(QStringLiteral("value was plain-but-registered-value."), "cleared registry stops masking");

    kept(QStringLiteral("scheduled job 'Morning brief' -> 7f3e2a10-4b5c-4d6e-8f90-a1b2c3d4e5f6"), "session uuid kept");
    kept(QStringLiteral("update available: 4ecf62a1b2c3 -> d4ae01e9f8a7"), "short git shas kept");
    kept(QStringLiteral("work item wq-1 -> session s-2"), "ordinary ids kept");
    kept(QStringLiteral("/home/user/projects/cindro/core/src/AuditLog.cpp edited"), "file paths kept");
    kept(QStringLiteral("enqueued: Refactor the settings page into smaller components"), "prose kept");
    kept(QStringLiteral("token exchange ok for the bearer of news"), "the words token/bearer in prose kept");
    masked(QStringLiteral("Authorization: Token 0a1b2c3d4e5f6a7b8c9d0e1f"), QStringLiteral("0a1b2c3d4e5f6a7b8c9d0e1f"), "Token auth header");
    kept(QStringLiteral("mcp.add computer-use http://127.0.0.1:8794/mcp"), "plain URL kept");

    const QString twice = Redactor::redact(Redactor::redact(QStringLiteral("password=abcdefgh123")));
    check(twice == QStringLiteral("password=[REDACTED]"), "redaction is idempotent");

    if (g_failures) {
        std::fprintf(stderr, "\n%d check(s) FAILED\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "\nall redactor checks passed\n");
    return 0;
}
