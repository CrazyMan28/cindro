#include "jarvis/Config.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QStandardPaths>
#include <QStringList>
#include <QTextStream>

namespace jarvis {

namespace {

// Strip surrounding whitespace and matching single/double quotes from a TOML value.
QString unquote(QString v)
{
    v = v.trimmed();
    if (v.size() >= 2) {
        const QChar a = v.front();
        const QChar b = v.back();
        if ((a == QLatin1Char('"') && b == QLatin1Char('"')) ||
            (a == QLatin1Char('\'') && b == QLatin1Char('\''))) {
            return v.mid(1, v.size() - 2);
        }
    }
    return v;
}

} // namespace

QString Config::configDir()
{
    // Multi-profile isolation (jarvis#76 item 15): JARVIS_CONFIG_DIR points a
    // second daemon/desktop instance at its own config root (own control_token,
    // secrets.json, config.toml with its own ports). Unset = today's path,
    // byte-identical: BUILD_SPEC pins ~/.config/jarvis (not XDG-overridable).
    const QString override = qEnvironmentVariable("JARVIS_CONFIG_DIR");
    if (!override.isEmpty())
        return override;
    return QDir::homePath() + QStringLiteral("/.config/jarvis");
}

QString Config::configFilePath()
{
    return configDir() + QStringLiteral("/config.toml");
}

QString Config::controlTokenPath()
{
    return configDir() + QStringLiteral("/control_token");
}

QString Config::effectiveCwd() const
{
    if (!defaultCwd.isEmpty())
        return defaultCwd;
    return QDir::homePath();
}

Config Config::load()
{
    Config cfg = loadFromFile(configFilePath());
    // The systemd unit on cindro-core sets JARVIS_ROLE=server; it wins over the file.
    const QString envRole = qEnvironmentVariable("JARVIS_ROLE").trimmed().toLower();
    if (envRole == QStringLiteral("server") || envRole == QStringLiteral("client"))
        cfg.role = envRole;
    return cfg;
}

Config Config::loadFromFile(const QString &path)
{
    QFile f(path);
    if (!f.exists() || !f.open(QIODevice::ReadOnly | QIODevice::Text))
        return Config{};
    const QString text = QString::fromUtf8(f.readAll());
    f.close();
    return parseToml(text);
}

Config Config::parseToml(const QString &text)
{
    Config cfg;
    QString section; // current [section] for dotted keys like ports.control

    const QStringList lines = text.split(QLatin1Char('\n'));
    for (QString line : lines) {
        line = line.trimmed();
        if (line.isEmpty() || line.startsWith(QLatin1Char('#')))
            continue;

        if (line.startsWith(QLatin1Char('[')) && line.endsWith(QLatin1Char(']'))) {
            section = line.mid(1, line.size() - 2).trimmed();
            continue;
        }

        const int eq = line.indexOf(QLatin1Char('='));
        if (eq < 0)
            continue;

        QString key = line.left(eq).trimmed();
        QString value = unquote(line.mid(eq + 1));

        // Strip inline comments from unquoted scalar values.
        if (!value.startsWith(QLatin1Char('"')) && !value.startsWith(QLatin1Char('\''))) {
            const int hash = value.indexOf(QLatin1Char('#'));
            if (hash >= 0)
                value = value.left(hash).trimmed();
        }

        // Build the fully-qualified key (section-prefixed unless already dotted).
        QString fq = key;
        if (!section.isEmpty() && !key.contains(QLatin1Char('.')))
            fq = section + QLatin1Char('.') + key;

        if (fq == QStringLiteral("default_brain")) {
            cfg.defaultBrain = value;
        } else if (fq == QStringLiteral("default_model")) {
            cfg.defaultModel = value;
        } else if (fq == QStringLiteral("claude_account")) {
            // Only "max" selects the secondary (Max) account; anything else
            // (including unset/garbage) stays on Pro so the brain never
            // accidentally inherits the Max account.
            cfg.claudeAccount = (value == QStringLiteral("max"))
                                    ? QStringLiteral("max")
                                    : QStringLiteral("pro");
        } else if (fq == QStringLiteral("control_port") ||
                   fq == QStringLiteral("ports.control")) {
            bool ok = false;
            const int p = value.toInt(&ok);
            if (ok)
                cfg.controlPort = p;
        } else if (fq == QStringLiteral("device_port") ||
                   fq == QStringLiteral("ports.device")) {
            bool ok = false;
            const int p = value.toInt(&ok);
            if (ok)
                cfg.devicePort = p;
        } else if (fq == QStringLiteral("role")) {
            // Anything but an exact "server" stays a client (fail toward the laptop rules).
            cfg.role = (value.trimmed().toLower() == QStringLiteral("server"))
                           ? QStringLiteral("server")
                           : QStringLiteral("client");
        } else if (fq == QStringLiteral("server_claude_guard")) {
            cfg.serverClaudeGuard = value;
        } else if (fq == QStringLiteral("server_claude_config_dir")) {
            cfg.serverClaudeConfigDir = value;
        } else if (fq == QStringLiteral("default_cwd") ||
                   fq == QStringLiteral("cwd") ||
                   fq == QStringLiteral("cwd.default")) {
            cfg.defaultCwd = value;
        }
    }

    return cfg;
}

} // namespace jarvis
