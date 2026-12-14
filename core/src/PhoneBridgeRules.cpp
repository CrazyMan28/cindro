#include "jarvis/PhoneBridgeRules.h"

namespace jarvis {

QStringList phoneWsSendTypes()
{
    return {};
}

bool phoneWsFrameAllowed(const QJsonObject &frame, const QString &socketExtension, QString *why)
{
    Q_UNUSED(frame);
    Q_UNUSED(socketExtension);
    if (why)
        *why = QStringLiteral("not implemented");
    return false;
}

bool phoneHttpAllowed(const QString &method, const QString &path, QString *why)
{
    Q_UNUSED(method);
    Q_UNUSED(path);
    if (why)
        *why = QStringLiteral("not implemented");
    return true;
}

bool phoneMcpHttpError(int status, const QByteArray &body, QString *code, QString *message)
{
    Q_UNUSED(status);
    Q_UNUSED(body);
    Q_UNUSED(code);
    Q_UNUSED(message);
    return false;
}

} // namespace jarvis
