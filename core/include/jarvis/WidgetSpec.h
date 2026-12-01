#pragma once

#include <QJsonObject>
#include <QString>

namespace jarvis::WidgetSpec {

// Empty on success. The server-first renderers consume a finite allowlist of
// declarative properties. Legacy engine widgets retain their existing DSL.
QString validate(const QJsonObject &spec);
bool validId(const QString &id);
QJsonObject renderTool();

// Check the encoding and dimensions before sending raster bytes to a decoder.
bool isBoundedPng(const QByteArray &bytes, quint32 maxDimension, quint64 maxPixels);

} // namespace jarvis::WidgetSpec
