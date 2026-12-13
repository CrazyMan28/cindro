#include "Bridge.h"
#include "jarvis/ControlTokens.h"
#include <algorithm>
#include <utility>
#include "FrameProvider.h"
#include "jarvis/CliResolve.h"
#include "jarvis/DataPaths.h"
#include "jarvis/DesktopFrame.h"

#include <QWebSocket>
#include <QSet>
#include <QJsonDocument>
#include <QJsonObject>
#include <QJsonArray>
#include <QJsonValue>
#include <QFile>
#include <QSaveFile>
#include <QDir>
#include <QSettings>
#include <QSysInfo>
#include <QFileInfo>
#include <QStandardPaths>
#include <QUrl>
#include <QUrlQuery>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include "jarvis/CliResolve.h"
#include <QTimer>
#include <QRegularExpression>
#include <QNetworkAccessManager>
#include <QNetworkRequest>
#include <QNetworkReply>
#include <QFileSystemWatcher>
#include <QProcess>
#include <memory>
#include <QStandardPaths>
#include <QDateTime>
#include <QTimeZone>
#include <QtMath>
#include <QDebug>
#include <QGuiApplication>
#include <QScreen>
#include <QBuffer>
#include <QImage>
#include <QImageReader>
#include <QColor>
#include <QTextBlock>
#include <QTextCursor>
#include <QTextDocument>
#include <QTextFragment>
#include <QCoreApplication>
#include <QCryptographicHash>
#include <QDesktopServices>
#include <QClipboard>
#include <QDataStream>
#include <QAudioSource>
#include <QAudioFormat>
#include <QAudioDevice>
#include <QMediaDevices>
#include <QMediaPlayer>
#include <QAudioOutput>

#ifdef Q_OS_WIN
// <windows.h> is already pulled in (WIN32_LEAN_AND_MEAN + NOMINMAX) via the
// force-included windows/shell/posix_compat.h, which means <windows.h> does
// NOT drag in the legacy Winsock 1 headers -- so <iphlpapi.h> (GetIfTable2 /
// MIB_IF_TABLE2 / FreeMibTable, the NET stats source below; it pulls in
// <netioapi.h> itself) needs <winsock2.h> + <ws2tcpip.h> included FIRST,
// exactly as documented at the top of the SDK's netioapi.h. Linked via
// windows/CMakeLists.txt (iphlpapi is Windows-only).
#include <winsock2.h>
#include <ws2tcpip.h>
#include <iphlpapi.h>
#endif

namespace { QString jarvisConfigDir(); } // defined below

namespace {

bool isChatWebLink(const QString &value)
{
    const QUrl url(value, QUrl::StrictMode);
    return url.isValid() && !url.host().isEmpty() && url.userInfo().isEmpty()
        && (url.scheme() == QStringLiteral("https") || url.scheme() == QStringLiteral("http"));
}

// Decode a sized raster only. In particular neither an SVG nor an original
// file URL can become a preview source. The allocation cap also covers files
// whose declared size does not match their decoded dimensions.
QString rasterPreview(const QByteArray &base64, int maxEncodedSize)
{
    if (base64.isEmpty() || base64.size() > maxEncodedSize)
        return {};
    QByteArray bytes = QByteArray::fromBase64(base64, QByteArray::AbortOnBase64DecodingErrors);
    QBuffer input(&bytes);
    input.open(QIODevice::ReadOnly);
    QImageReader reader(&input);
    reader.setDecideFormatFromContent(true);
    const QByteArray format = reader.format();
    if (format != "png" && format != "jpeg" && format != "webp")
        return {};
    const QSize size = reader.size();
    if (!size.isValid() || size.isEmpty() || qint64(size.width()) * size.height() > 16000000)
        return {};
    if (size.width() > 1440 || size.height() > 1080)
        reader.setScaledSize(size.scaled(1440, 1080, Qt::KeepAspectRatio));
    const QImage image = reader.read();
    QByteArray encoded;
    QBuffer output(&encoded);
    output.open(QIODevice::WriteOnly);
    const bool alpha = image.hasAlphaChannel();
    if (image.isNull() || !image.save(&output, alpha ? "PNG" : "JPEG", alpha ? -1 : 88))
        return {};
    return (alpha ? QStringLiteral("data:image/png;base64,")
                  : QStringLiteral("data:image/jpeg;base64,"))
        + QString::fromLatin1(encoded.toBase64());
}

} // namespace

QString Bridge::formatChatMarkdown(const QString &markdown, const QColor &linkColor,
                                  const QColor &codeBackground, const QColor &codeInk) const
{
    constexpr int maxDisplayChars = 12000;
    QTextDocument document;
    auto features = QTextDocument::MarkdownFeatures(QTextDocument::MarkdownDialectGitHub);
    features.setFlag(QTextDocument::MarkdownNoHTML);
    document.setMarkdown(markdown.left(maxDisplayChars), features);

    // Qt's Markdown parser understands reference links and entities. Inspect its
    // normalized formats instead of filtering Markdown with a URL regex.
    struct Rewrite { int start; int length; QTextCharFormat format; QString replacement; };
    QList<Rewrite> rewrites;
    for (QTextBlock block = document.begin(); block.isValid(); block = block.next()) {
        for (auto it = block.begin(); !it.atEnd(); ++it) {
            const QTextFragment fragment = it.fragment();
            QTextCharFormat format = fragment.charFormat();
            if (format.isImageFormat()) {
                auto image = format.toImageFormat();
                const QString source = image.name();
                static const QRegularExpression inlineRaster(
                    QStringLiteral("^data:image/(?:png|jpeg|webp);base64,"));
                const auto prefix = inlineRaster.match(source);
                const QString preview = prefix.hasMatch()
                    ? rasterPreview(source.mid(prefix.capturedEnd()).toLatin1(), 12000) : QString();
                if (!preview.isEmpty()) {
                    image.setName(preview);
                    rewrites.push_back({fragment.position(), fragment.length(), image, {}});
                    continue;
                }
                const QString alt = image.stringProperty(QTextFormat::ImageAltText);
                QTextCharFormat replacement;
                if (isChatWebLink(source)) {
                    replacement.setAnchor(true);
                    replacement.setAnchorHref(source);
                    replacement.setForeground(linkColor);
                    replacement.setFontUnderline(true);
                }
                rewrites.push_back({fragment.position(), fragment.length(), replacement,
                                    alt.isEmpty() ? tr("Image") : alt});
            } else if (format.isAnchor()) {
                if (isChatWebLink(format.anchorHref())) {
                    format.setForeground(linkColor);
                    format.setFontUnderline(true);
                } else {
                    format.setAnchor(false);
                    format.setAnchorHref({});
                    format.clearForeground();
                    format.setFontUnderline(false);
                }
                rewrites.push_back({fragment.position(), fragment.length(), format, {}});
            }
        }
    }
    for (auto it = rewrites.crbegin(); it != rewrites.crend(); ++it) {
        QTextCursor cursor(&document);
        cursor.setPosition(it->start);
        cursor.setPosition(it->start + it->length, QTextCursor::KeepAnchor);
        if (it->replacement.isEmpty())
            cursor.setCharFormat(it->format);
        else
            cursor.insertText(it->replacement, it->format);
    }
    // The prototype's code styling: fenced blocks as a quiet mono panel, inline
    // code on a tinted chip. Only when the caller passes the palette.
    if (codeBackground.isValid()) {
        QList<Rewrite> codeRuns;
        QList<int> fencedBlocks;
        for (QTextBlock block = document.begin(); block.isValid(); block = block.next()) {
            const bool fenced = block.blockFormat().hasProperty(QTextFormat::BlockCodeFence)
                || block.blockFormat().hasProperty(QTextFormat::BlockCodeLanguage);
            if (fenced)
                fencedBlocks.push_back(block.position());
            for (auto it = block.begin(); !it.atEnd(); ++it) {
                const QTextFragment fragment = it.fragment();
                QTextCharFormat format = fragment.charFormat();
                if (!fenced && !format.fontFixedPitch())
                    continue;
                if (!fenced)
                    format.setBackground(codeBackground);
                if (codeInk.isValid())
                    format.setForeground(codeInk);
                codeRuns.push_back({fragment.position(), fragment.length(), format, {}});
            }
        }
        for (const int position : fencedBlocks) {
            QTextCursor cursor(&document);
            cursor.setPosition(position);
            QTextBlockFormat bf = cursor.blockFormat();
            bf.setBackground(codeBackground);
            cursor.setBlockFormat(bf);
        }
        for (const auto &run : codeRuns) {
            QTextCursor cursor(&document);
            cursor.setPosition(run.start);
            cursor.setPosition(run.start + run.length, QTextCursor::KeepAnchor);
            cursor.setCharFormat(run.format);
        }
    }
    if (markdown.size() > maxDisplayChars) {
        QTextCursor cursor(&document);
        cursor.movePosition(QTextCursor::End);
        cursor.insertBlock(QTextBlockFormat{}, QTextCharFormat{});
        cursor.insertText(tr("… This message was shortened for display."));
    }
    const QString html = document.toHtml();
    const auto start = html.indexOf(QLatin1String("<body"));
    const auto content = html.indexOf(QLatin1Char('>'), start) + 1;
    const auto end = html.lastIndexOf(QLatin1String("</body>"));
    return start >= 0 && content > start && end >= content
        ? html.mid(content, end - content) : markdown.left(maxDisplayChars).toHtmlEscaped();
}

void Bridge::loadChatAttachment(const QString &sessionId, const QString &fileId)
{
    static const QRegularExpression idPattern(QStringLiteral("\\Ashot_[a-f0-9]{32}\\z"));
    if (!m_connected || sessionId.isEmpty()
        || (sessionId != m_sessionId && sessionId != m_onboardingSession)
        || !idPattern.match(fileId).hasMatch()) {
        emit chatAttachmentLoaded(fileId, {}, tr("The attachment is unavailable."));
        return;
    }
    const QString key = sessionId + QLatin1Char('/') + fileId;
    if (const auto *preview = m_chatAttachmentPreviews.object(key)) {
        emit chatAttachmentLoaded(fileId, *preview, {});
        return;
    }
    if (m_chatAttachmentRequests.contains(key))
        return;
    m_chatAttachmentRequests.insert(key);
    callWith(QStringLiteral("attachment.get"),
             {{QStringLiteral("session_id"), sessionId}, {QStringLiteral("file_id"), fileId}},
             [this, key, fileId](bool ok, const QVariantMap &result, const QString &) {
        m_chatAttachmentRequests.remove(key);
        const QString preview = ok && result.value(QStringLiteral("file_id")).toString() == fileId
            ? rasterPreview(result.value(QStringLiteral("b64")).toString().toLatin1(), 8 * 1024 * 1024)
            : QString();
        if (!preview.isEmpty())
            m_chatAttachmentPreviews.insert(key, new QString(preview), preview.size() * sizeof(QChar));
        emit chatAttachmentLoaded(fileId, preview,
                                  preview.isEmpty() ? tr("The image could not be loaded.") : QString());
    });
}

Bridge::Bridge(QObject *parent)
    : QObject(parent)
    , m_socket(new QWebSocket(QString(), QWebSocketProtocol::VersionLatest, this))
    , m_outbox(jarvis::dataDir() + QStringLiteral("/desktop_outbox.json"))
    , m_remote(jarvisConfigDir())
{
    // Decide "existing install" before this run's first connection is recorded.
    (void)setupModeChosen();
    // E05.05: anything typed while the server was unreachable survives an app
    // restart and is sent once on the next connection.
    m_outbox.load();
#ifdef Q_OS_WIN
    {
        auto *consentTimer = new QTimer(this);
        consentTimer->setInterval(400);
        connect(consentTimer, &QTimer::timeout, this, &Bridge::pollDesktopConsent);
        consentTimer->start();
    }
#endif
    m_reconnectTimer = new QTimer(this);
    m_reconnectTimer->setSingleShot(true);
    connect(m_reconnectTimer, &QTimer::timeout, this, &Bridge::connectToDaemon);
    // E43.03: latency to a remote server (ping) and the device heartbeat.
    m_liveTimer = new QTimer(this);
    m_liveTimer->setInterval(10000);
    connect(m_liveTimer, &QTimer::timeout, this, [this] {
        if (!m_connected || !m_remoteMode)
            return;
        m_pingSentMs = QDateTime::currentMSecsSinceEpoch();
        request(QStringLiteral("ping"), {}, QStringLiteral("__latency__"));
        if (++m_liveTicks % 3 == 0)
            request(QStringLiteral("device.heartbeat"), laptopCaps(), QStringLiteral("__heartbeat__"));
    });
    connect(m_socket, &QWebSocket::connected, this, &Bridge::onConnected);
    connect(m_socket, &QWebSocket::disconnected, this, &Bridge::onDisconnected);
    connect(m_socket, &QWebSocket::textMessageReceived, this, &Bridge::onTextMessageReceived);
    connect(m_socket, &QWebSocket::binaryMessageReceived, this, &Bridge::handleDesktopFrame);
    connect(this, &Bridge::sessionIdChanged, this, [this] {
        ++m_browserEndpointGeneration;
        m_browserShotPending = false;
        m_browserStatusPending = false;
        m_browserTabId = -1;
        emit browserReadyChanged();
    });
    connect(m_socket, QOverload<QAbstractSocket::SocketError>::of(&QWebSocket::errorOccurred),
            this, &Bridge::onSocketError);

    // ---- COMPUTER page: live-video poller (engine GET /video/frame) ---------
    m_net = new QNetworkAccessManager(this);
    m_videoBearer = computeUseBearer();
    m_frameTimer = new QTimer(this);
    m_frameTimer->setInterval(125);   // ~8 fps local preview poll
    connect(m_frameTimer, &QTimer::timeout, this, &Bridge::pollFrame);

    // Watch for ask_user questions from the model (file bus → chat card).
    startQuestionWatch();
    // Watch for model-rendered widgets (render_widget file bus → CANVAS page).
    startWidgetWatch();
    // Always tail the agent-pointer bus so the take-over overlay can AUTO-ARM the
    // instant the agent acts on the REAL screen (which="real"), even outside an
    // explicit take-over.
    startPointerTail();

    // ---- Real system stats (HUD strip + Home dashboard) --------------------
    m_statsTimer = new QTimer(this);
    m_statsTimer->setInterval(1500);   // 1.5 s — cheap /proc reads
    connect(m_statsTimer, &QTimer::timeout, this, &Bridge::pollStats);
    pollStats();          // prime once so the UI isn't blank on first paint
    probeGpu();           // one-shot nvidia-smi probe
    m_statsTimer->start();

    // Whenever the active session changes, ask the daemon whether it has a nested
    // agent desktop so the in-chat peek can mirror it live (works for plain chats,
    // not just explicit co-work). A small delay lets the daemon finish provisioning.
    connect(this, &Bridge::sessionIdChanged, this, [this]() {
        setHasAgentDesktop(false);          // unknown until the query answers
        QTimer::singleShot(400, this, &Bridge::refreshAgentDesktop);
    });
}

Bridge::~Bridge()
{
    stopPointerTail();
}

// ---- Real system stats ----------------------------------------------------
// Cheap, dependency-free: parse /proc/stat (CPU), /proc/meminfo (RAM), and
// /proc/net/dev (throughput) on a 1.5 s timer; GPU comes from an async
// nvidia-smi probe (best-effort, disabled after the first miss). All deltas are
// computed against the previous sample so the first tick just primes baselines.
void Bridge::pollStats()
{
    const qint64 nowMs = QDateTime::currentMSecsSinceEpoch();
    const qreal dtSec = m_statsPrevMs > 0 ? (nowMs - m_statsPrevMs) / 1000.0 : 0.0;

#ifdef Q_OS_WIN
    // --- CPU: GetSystemTimes (100ns ticks: idle/kernel/user) -----------------
    // Windows has no /proc/stat. kernelTime INCLUDES idle time (documented
    // GetSystemTimes behavior), so total=kernel+user mirrors /proc/stat's "sum
    // of all jiffies incl. idle", keeping the same delta math as Linux below.
    {
        FILETIME idleFt, kernelFt, userFt;
        if (::GetSystemTimes(&idleFt, &kernelFt, &userFt)) {
            auto toU64 = [](const FILETIME &ft) -> quint64 {
                return (quint64(ft.dwHighDateTime) << 32) | ft.dwLowDateTime;
            };
            const quint64 idle = toU64(idleFt);
            const quint64 total = toU64(kernelFt) + toU64(userFt);
            if (m_cpuPrevTotal > 0 && total > m_cpuPrevTotal) {
                const quint64 dTotal = total - m_cpuPrevTotal;
                const quint64 dIdle = idle >= m_cpuPrevIdle ? idle - m_cpuPrevIdle : 0;
                const qreal busy = dTotal > 0 ? 100.0 * (dTotal - dIdle) / dTotal : 0.0;
                m_cpuPercent = qBound(0.0, busy, 100.0);
            }
            m_cpuPrevTotal = total;
            m_cpuPrevIdle = idle;
        }
    }

    // --- RAM: GlobalMemoryStatusEx (physical bytes) ---------------------------
    {
        MEMORYSTATUSEX ms;
        ms.dwLength = sizeof(ms);
        if (::GlobalMemoryStatusEx(&ms)) {
            const quint64 totalKb = static_cast<quint64>(ms.ullTotalPhys) / 1024;
            const quint64 availKb = static_cast<quint64>(ms.ullAvailPhys) / 1024;
            if (totalKb > 0) {
                const quint64 usedKb = totalKb > availKb ? totalKb - availKb : 0;
                m_ramTotalGb = totalKb / 1048576.0;
                m_ramUsedGb = usedKb / 1048576.0;
                m_ramPercent = 100.0 * usedKb / totalKb;
            }
        }
    }

    // --- NET: GetIfTable2 (iphlpapi), sum real (non-loopback, up) ifaces -----
    {
        MIB_IF_TABLE2 *table = nullptr;
        if (::GetIfTable2(&table) == NO_ERROR && table) {
            quint64 rx = 0, tx = 0;
            for (ULONG i = 0; i < table->NumEntries; ++i) {
                const MIB_IF_ROW2 &row = table->Table[i];
                if (row.Type == IF_TYPE_SOFTWARE_LOOPBACK)
                    continue;
                if (row.OperStatus != IfOperStatusUp)
                    continue;
                rx += row.InOctets;
                tx += row.OutOctets;
            }
            ::FreeMibTable(table);
            if (m_netPrevRx > 0 && dtSec > 0.05) {
                const qreal dRx = rx >= m_netPrevRx ? rx - m_netPrevRx : 0;
                const qreal dTx = tx >= m_netPrevTx ? tx - m_netPrevTx : 0;
                m_netDownMbps = (dRx * 8.0 / 1e6) / dtSec;   // megabits/s
                m_netUpMbps = (dTx * 8.0 / 1e6) / dtSec;
            }
            m_netPrevRx = rx;
            m_netPrevTx = tx;
        }
    }
#else
    // --- CPU: aggregate jiffies delta from /proc/stat's first "cpu" line ---
    {
        QFile f(QStringLiteral("/proc/stat"));
        if (f.open(QIODevice::ReadOnly | QIODevice::Text)) {
            const QString line = QString::fromUtf8(f.readLine());
            f.close();
            const QStringList p = line.split(QLatin1Char(' '), Qt::SkipEmptyParts);
            if (p.size() >= 8 && p.at(0) == QStringLiteral("cpu")) {
                quint64 total = 0, idle = 0;
                for (int i = 1; i < p.size(); ++i) {
                    const quint64 v = p.at(i).toULongLong();
                    total += v;
                    if (i == 4 || i == 5) idle += v;   // idle + iowait
                }
                if (m_cpuPrevTotal > 0 && total > m_cpuPrevTotal) {
                    const quint64 dTotal = total - m_cpuPrevTotal;
                    const quint64 dIdle = idle - m_cpuPrevIdle;
                    const qreal busy = dTotal > 0 ? 100.0 * (dTotal - dIdle) / dTotal : 0.0;
                    m_cpuPercent = qBound(0.0, busy, 100.0);
                }
                m_cpuPrevTotal = total;
                m_cpuPrevIdle = idle;
            }
        }
    }

    // --- RAM: MemTotal - MemAvailable from /proc/meminfo (kB) ---
    {
        QFile f(QStringLiteral("/proc/meminfo"));
        if (f.open(QIODevice::ReadOnly | QIODevice::Text)) {
            quint64 totalKb = 0, availKb = 0;
            // NB: /proc files report size 0, so QFile::atEnd() is unreliable —
            // read until readLine() returns empty instead.
            QByteArray raw;
            while (!(raw = f.readLine()).isEmpty()) {
                const QString l = QString::fromUtf8(raw);
                if (l.startsWith(QStringLiteral("MemTotal:")))
                    totalKb = l.split(QLatin1Char(' '), Qt::SkipEmptyParts).value(1).toULongLong();
                else if (l.startsWith(QStringLiteral("MemAvailable:"))) {
                    availKb = l.split(QLatin1Char(' '), Qt::SkipEmptyParts).value(1).toULongLong();
                    break;
                }
            }
            f.close();
            if (totalKb > 0) {
                const quint64 usedKb = totalKb > availKb ? totalKb - availKb : 0;
                m_ramTotalGb = totalKb / 1048576.0;
                m_ramUsedGb = usedKb / 1048576.0;
                m_ramPercent = 100.0 * usedKb / totalKb;
            }
        }
    }

    // --- NET: sum rx/tx bytes across real ifaces from /proc/net/dev ---
    {
        QFile f(QStringLiteral("/proc/net/dev"));
        if (f.open(QIODevice::ReadOnly | QIODevice::Text)) {
            quint64 rx = 0, tx = 0;
            QByteArray raw;
            while (!(raw = f.readLine()).isEmpty()) {
                const QString l = QString::fromUtf8(raw);
                const int colon = l.indexOf(QLatin1Char(':'));
                if (colon < 0) continue;
                const QString iface = l.left(colon).trimmed();
                if (iface == QStringLiteral("lo") || iface.isEmpty()) continue;
                const QStringList c = l.mid(colon + 1).split(QLatin1Char(' '), Qt::SkipEmptyParts);
                if (c.size() >= 9) { rx += c.at(0).toULongLong(); tx += c.at(8).toULongLong(); }
            }
            f.close();
            if (m_netPrevRx > 0 && dtSec > 0.05) {
                const qreal dRx = rx >= m_netPrevRx ? rx - m_netPrevRx : 0;
                const qreal dTx = tx >= m_netPrevTx ? tx - m_netPrevTx : 0;
                m_netDownMbps = (dRx * 8.0 / 1e6) / dtSec;   // megabits/s
                m_netUpMbps = (dTx * 8.0 / 1e6) / dtSec;
            }
            m_netPrevRx = rx;
            m_netPrevTx = tx;
        }
    }
#endif

    m_statsPrevMs = nowMs;
    emit statsChanged();
}

void Bridge::probeGpu()
{
    if (m_gpuProbed)
        return;
    auto *proc = new QProcess(this);
    connect(proc, QOverload<int, QProcess::ExitStatus>::of(&QProcess::finished), this,
            [this, proc](int code, QProcess::ExitStatus) {
        m_gpuProbed = true;
        if (code == 0) {
            const QString out = QString::fromUtf8(proc->readAllStandardOutput()).trimmed();
            // CSV: name, utilization.gpu [%], memory.used [MiB], memory.total [MiB]
            const QStringList row = out.split(QLatin1Char('\n')).value(0).split(QLatin1Char(','));
            if (row.size() >= 4) {
                m_gpuName = row.at(0).trimmed();
                m_gpuPercent = row.at(1).trimmed().toDouble();
                m_gpuMemUsedMb = row.at(2).trimmed().toDouble();
                m_gpuMemTotalMb = row.at(3).trimmed().toDouble();
                m_gpuPresent = true;
            }
        }
        emit statsChanged();
        proc->deleteLater();
        // Keep GPU fresh while present: re-probe every few stats ticks.
        if (m_gpuPresent) {
            m_gpuProbed = false;
            QTimer::singleShot(4500, this, &Bridge::probeGpu);
        }
    });
    proc->start(QStringLiteral("nvidia-smi"),
                {QStringLiteral("--query-gpu=name,utilization.gpu,memory.used,memory.total"),
                 QStringLiteral("--format=csv,noheader,nounits")});
}

namespace {

// The daemon's config root, resolved EXACTLY like jarvis::Config::configDir()
// (the sidebar deliberately does not link jarvis-core): JARVIS_CONFIG_DIR
// override for profile isolation (jarvis#76 item 15), else ~/.config/jarvis.
QString jarvisConfigDir()
{
    const QString override = qEnvironmentVariable("JARVIS_CONFIG_DIR");
    return override.isEmpty()
               ? QDir::homePath() + QStringLiteral("/.config/jarvis")
               : override;
}

// The profile's control port from config.toml [ports] control=N (default 8795).
// A hardcoded 8795 silently connected a second-profile sidebar to the WRONG
// daemon. Mirrors jarvis::Config::parseToml's [ports] handling.
int configuredControlPort()
{
    QFile f(jarvisConfigDir() + QStringLiteral("/config.toml"));
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return 8795;
    QString section;
    for (const QString &raw :
         QString::fromUtf8(f.readAll()).split(QLatin1Char('\n'))) {
        const QString line = raw.trimmed();
        if (line.startsWith(QLatin1Char('[')) && line.endsWith(QLatin1Char(']'))) {
            section = line.mid(1, line.size() - 2).trimmed();
            continue;
        }
        if (section != QStringLiteral("ports") ||
            !line.startsWith(QStringLiteral("control")))
            continue;
        const int eq = line.indexOf(QLatin1Char('='));
        if (eq < 0)
            continue;
        bool ok = false;
        const int p = line.mid(eq + 1).trimmed().toInt(&ok);
        if (ok && p > 0 && p < 65536)
            return p;
    }
    return 8795;
}

} // namespace

QString Bridge::readControlToken()
{
    // MUST match the daemon's write path byte-for-byte. jarvisd writes the token via
    // jarvis::Config::controlTokenPath() == QDir::homePath()/.config/jarvis/control_token
    // on EVERY platform — the daemon does NOT use QStandardPaths. If we resolve the
    // path differently here the token is never found and the control-WS auth fails.
    //   * Linux: QStandardPaths::ConfigLocation == ~/.config, so the old code matched —
    //     EXCEPT when XDG_CONFIG_HOME was set (daemon ignores it → drift).
    //   * Windows: QStandardPaths::ConfigLocation == %APPDATA%\... which is a DIFFERENT
    //     directory than $HOME/.config → "control_token not found", the whole HUD stays
    //     offline, and setup re-runs every launch. Reading $HOME/.config fixes it.
    //
    // E44.01: the desktop is an ADMIN client. jarvisd keeps the admin token in
    // <config>/admin/admin_token (dir 0700); <config>/control_token now holds
    // the restricted ENGINE token (computer-use / anything a model can reach).
    // Fall back to control_token only for a pre-E44 daemon that has no admin
    // dir yet (there it is still the single full-power token).
    for (const QString &path : {jarvisConfigDir() + QStringLiteral("/admin/admin_token"),
                                jarvisConfigDir() + QStringLiteral("/control_token")}) {
        QFile f(path);
        if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
            continue;
        const QString tok = QString::fromUtf8(f.readAll()).trimmed();
        if (!tok.isEmpty())
            return tok;
    }
    return QString();
}

QString Bridge::computeUseBearer()
{
    // The per-session computer-use engine inherits the tailnet bearer from
    // ~/.computer-use/config.yaml (key: bearer_token / token). We only need it to
    // poll GET /video/frame for the local preview. Parse leniently — it is a tiny
    // YAML file of "key: value" lines, so a regex-free line scan is enough and
    // avoids pulling in a YAML dependency.
    const QString path = QDir::homePath() + QStringLiteral("/.computer-use/config.yaml");
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return QString();
    const QStringList lines = QString::fromUtf8(f.readAll()).split(QLatin1Char('\n'));
    for (const QString &raw : lines) {
        const QString line = raw.trimmed();
        for (const QString &key : { QStringLiteral("bearer_token"),
                                    QStringLiteral("bearer"),
                                    QStringLiteral("token") }) {
            if (line.startsWith(key + QLatin1Char(':'))) {
                QString val = line.mid(key.size() + 1).trimmed();
                if (val.startsWith(QLatin1Char('"')) && val.endsWith(QLatin1Char('"'))
                    && val.size() >= 2)
                    val = val.mid(1, val.size() - 2);
                if (val.startsWith(QLatin1Char('\'')) && val.endsWith(QLatin1Char('\''))
                    && val.size() >= 2)
                    val = val.mid(1, val.size() - 2);
                if (!val.isEmpty())
                    return val;
            }
        }
    }
    return QString();
}

QString Bridge::controlUrl()
{
    QUrl url;
    url.setScheme(QStringLiteral("ws"));
    url.setHost(QStringLiteral("127.0.0.1"));
    // Respect the profile's configured control port (config.toml [ports]) —
    // a second isolated daemon (JARVIS_CONFIG_DIR profile, jarvis#76 item 15)
    // binds elsewhere; a hardcoded 8795 silently connected to the WRONG daemon.
    url.setPort(configuredControlPort());
    url.setPath(QStringLiteral("/control/ws"));

    QUrlQuery q;
    q.addQueryItem(QStringLiteral("token"), readControlToken());
    url.setQuery(q);
    return url.toString();
}

void Bridge::setStatus(const QString &s)
{
    if (m_status == s)
        return;
    m_status = s;
    emit statusChanged();
}

void Bridge::connectToDaemon()
{
    // Never re-open a socket that is still connecting / handshaking (a backoff
    // tick during pairing used to drop the pairing socket mid-flight).
    if (m_connected || m_socket->state() != QAbstractSocket::UnconnectedState)
        return;
    if (m_remoteBlocked && m_pairCode.isEmpty())
        return; // refused or identity changed: wait until the user re-pairs/forgets
    setStatus(QStringLiteral("connecting"));
    // E43.03: a paired remote cindro-core wins over the local daemon; a pairing
    // in progress dials the URL being paired.
    m_remoteAuthed = false;
    const bool wasRemote = m_remoteMode;
    if (!m_pairCode.isEmpty()) {
        m_remoteMode = true;
        m_socket->open(QUrl(m_pairUrl));
    } else if (m_remote.load()) {
        m_remoteMode = true;
        m_socket->open(QUrl(m_remote.url()));
    } else {
        m_remoteMode = false;
        if (readControlToken().isEmpty()) {
            setStatus(QStringLiteral("no token"));
            emit connectionErrorOccurred(QStringLiteral("admin token not found at ~/.config/jarvis/admin/admin_token "
                                                        "(is jarvisd running?)"), false);
            // Still attempt connect; daemon may reject, which surfaces a clear error.
        }
        m_socket->open(QUrl(controlUrl()));
    }
    if (wasRemote != m_remoteMode)
        emit serverChanged();
}

QString Bridge::serverLabel() const
{
    if (!m_remoteMode)
        return QStringLiteral("This computer");
    const QString name = m_remote.serverName().isEmpty() ? QStringLiteral("cindro-core")
                                                         : m_remote.serverName();
    if (!m_connected)
        return QStringLiteral("cindro-core unreachable");
    return m_latencyMs >= 0 ? QStringLiteral("Streaming from %1 · %2 ms").arg(name).arg(m_latencyMs)
                            : QStringLiteral("Streaming from %1").arg(name);
}

void Bridge::pairWithServer(const QString &url, const QString &code)
{
    const QString u = RemoteServer::normalizeUrl(url);
    static const QRegularExpression codeRe(QStringLiteral("^\\d{6}$"));
    if (u.isEmpty() || !codeRe.match(code.trimmed()).hasMatch()) {
        emit pairingResult(false, QStringLiteral("Enter the server address and the 6-digit code."));
        return;
    }
    m_pairUrl = u;
    m_pairCode = code.trimmed();
    m_remoteBlocked = false;
    m_reconnectTimer->stop();
    if (m_socket->state() != QAbstractSocket::UnconnectedState)
        m_socket->abort();
    m_connected = false;
    m_chatAttachmentPreviews.clear();
    m_actions.clear();
    m_approvalOutcomes.clear();
    emit approvalsChanged();
    m_inspectedActions.clear();
    m_actionInspections.clear();
    m_actionHistoryError.clear();
    emit actionHistoryChanged();
    emit connectedChanged();
    connectToDaemon();
}

#ifdef Q_OS_WIN
namespace {
void runWindowsSharingEngine(QObject *owner, const QJsonObject &request,
                             std::function<void(QJsonObject, QString)> done)
{
    const auto program = QCoreApplication::applicationDirPath() + QStringLiteral("/engine/jarvis-engine.exe");
    if (!QFileInfo::exists(program)) {
        done({}, QObject::tr("The Windows sharing engine is missing. Repair the Cindro installation."));
        return;
    }
    auto *process = new QProcess(owner);
    auto *timeout = new QTimer(process);
    timeout->setSingleShot(true);
    QObject::connect(timeout, &QTimer::timeout, process, &QProcess::kill);
    QObject::connect(process, &QProcess::started, process, [process, request] {
        process->write(QJsonDocument(request).toJson(QJsonDocument::Compact));
        process->closeWriteChannel();
    });
    QObject::connect(process, &QProcess::errorOccurred, owner, [process, done](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart) {
            done({}, QObject::tr("Could not start Windows sharing. Repair the Cindro installation."));
            process->deleteLater();
        }
    });
    QObject::connect(process, &QProcess::finished, owner, [process, timeout, done](int code, QProcess::ExitStatus status) {
        const bool expired = !timeout->isActive();
        timeout->stop();
        const auto reply = QJsonDocument::fromJson(process->readAllStandardOutput()).object();
        const auto error = status != QProcess::NormalExit || code != 0 || reply.isEmpty()
            ? (expired ? QObject::tr("Windows sharing timed out. Check your connection and retry.")
                       : QObject::tr("Windows sharing could not finish. Retry from This computer."))
            : reply.value(QStringLiteral("error")).toString();
        done(reply, error);
        process->deleteLater();
    });
    process->setCreateProcessArgumentsModifier([](QProcess::CreateProcessArguments *args) { args->flags |= CREATE_NO_WINDOW; });
    timeout->start(45000);
    process->start(program, {QStringLiteral("--device-provider"), QStringLiteral("--desktop-setup")});
}
}
#endif

void Bridge::windowsProviderSetup(const QVariantMap &settings)
{
#ifdef Q_OS_WIN
    if (m_windowsProviderBusy)
        return;
    if (!m_remote.configured()) {
        // Standalone: this computer's own jarvisd hosts the provider over
        // loopback; it tells us the owner identity to use (no Core pairing).
        if (!m_connected) {
            emit windowsProviderSetupResult({}, tr("Cindro is starting. Try again in a moment."));
            return;
        }
        m_windowsProviderBusy = true;
        callWith(QStringLiteral("mcp.provider.local_owner"), {}, [this, settings](bool ok, const QVariantMap &owner, const QString &why) {
            m_windowsProviderBusy = false;
            if (!ok) {
                emit windowsProviderSetupResult({}, why.isEmpty() ? tr("This computer could not prepare sharing.") : why);
                return;
            }
            runWindowsProviderSetup(settings, owner.value(QStringLiteral("core_url")).toString(),
                                    owner.value(QStringLiteral("fingerprint")).toString(),
                                    owner.value(QStringLiteral("client_id")).toString(), true);
        });
        return;
    }
    const auto key = QByteArray::fromBase64(m_remote.pinnedServerKey().toLatin1(), QByteArray::AbortOnBase64DecodingErrors);
    if (key.size() != 32) {
        emit windowsProviderSetupResult({}, tr("Pair this Windows app with Core before sharing."));
        return;
    }
    runWindowsProviderSetup(settings, m_remote.url(), QString::fromLatin1(QCryptographicHash::hash(key, QCryptographicHash::Sha256).toHex()),
                            m_remote.deviceId(), false);
#else
    Q_UNUSED(settings)
    emit windowsProviderSetupResult({}, tr("Windows sharing runs on the Windows computer."));
#endif
}

#ifdef Q_OS_WIN
void Bridge::runWindowsProviderSetup(const QVariantMap &settings, const QString &coreUrl, const QString &fingerprint,
                                     const QString &clientId, bool local)
{
    if (m_windowsProviderBusy)
        return;
    m_windowsProviderBusy = true;
    const auto finish = [this](const QVariantMap &status, const QString &error) {
        m_windowsProviderBusy = false;
        emit windowsProviderSetupResult(status, error);
    };
    // The pairing this setup was started under must still be the current one
    // (remote mode); a local setup is bound to this computer's own daemon.
    const auto unchanged = [this, coreUrl, fingerprint, clientId, local]() {
        if (local)
            return !m_remote.configured();
        return clientId == m_remote.deviceId() && coreUrl == m_remote.url() &&
            fingerprint == QString::fromLatin1(QCryptographicHash::hash(
                QByteArray::fromBase64(m_remote.pinnedServerKey().toLatin1()), QCryptographicHash::Sha256).toHex());
    };
    QJsonObject input{{QStringLiteral("core_url"), coreUrl}, {QStringLiteral("client_id"), clientId},
        {QStringLiteral("fingerprint"), fingerprint}};
    if (settings.value(QStringLiteral("reset")).toBool())
        input.insert(QStringLiteral("reset"), true);
    else if (settings.value(QStringLiteral("chrome_reset_profile")).toBool())
        input.insert(QStringLiteral("chrome_reset_profile"), true);
    else if (!settings.isEmpty())
        input.insert(QStringLiteral("settings"), QJsonObject::fromVariantMap(settings));
    runWindowsSharingEngine(this, input, [this, input, unchanged, local, finish](QJsonObject local_, QString error) {
        if (!error.isEmpty()) { finish({}, error); return; }
        if (!unchanged()) { finish({}, tr("Core pairing changed. Reopen This computer.")); return; }
        const auto registration = local_.take(QStringLiteral("registration")).toObject();
        const auto method = local_.value(QStringLiteral("reset_requested")).toBool() ? QStringLiteral("mcp.provider.self.reset")
            : registration.isEmpty() ? QStringLiteral("mcp.provider.self.status")
            : QStringLiteral("mcp.provider.self.configure");
        const int rpc = callWith(method, registration.toVariantMap(),
            [this, input, local_, registration, unchanged, local, finish](bool ok, const QVariantMap &result, const QString &why) {
                if (!ok) { finish(local_.toVariantMap(), why + (local ? tr(" Retry in Settings → This computer.")
                                                                     : tr(" Retry in Settings → This computer; update Core if it does not support sharing."))); return; }
                if (!unchanged()) { finish({}, tr("Core pairing changed. Reopen This computer.")); return; }
                auto complete = [local_, result, local, finish](QJsonObject committed, const QString &error) {
                    auto status = committed.isEmpty() ? local_.toVariantMap() : committed.toVariantMap();
                    status.insert(QStringLiteral("core"), result);
                    status.insert(QStringLiteral("standalone"), local);
                    finish(status, error);
                };
                if (local_.value(QStringLiteral("reset_requested")).toBool() || !registration.isEmpty()) {
                    auto ack = input;
                    ack.remove(QStringLiteral("settings"));
                    ack.remove(QStringLiteral("reset"));
                    if (local_.value(QStringLiteral("reset_requested")).toBool())
                        ack.insert(QStringLiteral("forget"), true);
                    else {
                        ack.insert(QStringLiteral("ack_revision"), local_.value(QStringLiteral("revision")));
                        for (const auto &entry : result.value(QStringLiteral("devices")).toList()) {
                            const auto device = entry.toMap();
                            if (device.value(QStringLiteral("device_id")).toString() == local_.value(QStringLiteral("device_id")).toString())
                                ack.insert(QStringLiteral("minimum_revision"), QJsonValue::fromVariant(device.value(QStringLiteral("setup_revision"))));
                        }
                    }
                    runWindowsSharingEngine(this, ack, complete);
                } else {
                    complete({}, {});
                }
            });
        if (rpc >= 0)
            QTimer::singleShot(20000, this, [this, rpc] {
                if (auto reply = m_callbacks.take(rpc))
                    reply(false, {}, tr("Core did not respond. Your local sharing choices are saved."));
            });
    });
}
#endif

QString Bridge::installMode() const
{
    if (m_remote.configured())
        return QStringLiteral("client");
#ifdef Q_OS_WIN
    QSettings ini(qEnvironmentVariable("APPDATA") + QStringLiteral("/Cindro/client-mode.ini"), QSettings::IniFormat);
    if (ini.value(QStringLiteral("cindro/mode")).toString() == QStringLiteral("client"))
        return QStringLiteral("client");
#endif
    return QStringLiteral("standalone");
}

bool Bridge::setupModeChosen() const
{
    // An install that already ran, or is already paired with a Core, made its
    // choice. Look at the files: QML asks before the first connection attempt
    // has loaded the Core pairing into m_remote.
    static const bool existingInstall = QSettings().value(QStringLiteral("everConnectedLocal")).toBool() ||
        QFile::exists(jarvisConfigDir() + QStringLiteral("/remote_server.json")) ||
        QFile::exists(jarvisConfigDir() + QStringLiteral("/remote_server.parked.json"));
    return existingInstall || m_remote.configured() || QSettings().value(QStringLiteral("setupModeChosen")).toBool();
}

void Bridge::markSetupModeChosen()
{
    QSettings().setValue(QStringLiteral("setupModeChosen"), true);
}

bool Bridge::hasParkedCore() const
{
    return m_remote.hasParked();
}

QString Bridge::switchInstallMode(const QString &mode)
{
#ifdef Q_OS_WIN
    if (mode != QStringLiteral("standalone") && mode != QStringLiteral("client"))
        return tr("Unknown mode.");
    if (mode == QStringLiteral("standalone") && !m_remote.park())
        return tr("Could not set the Core pairing aside. Nothing changed.");
    if (mode == QStringLiteral("client") && m_remote.hasParked() && !m_remote.unpark())
        return tr("Could not restore the earlier Core pairing.");
    const QString dir = qEnvironmentVariable("APPDATA") + QStringLiteral("/Cindro");
    QDir().mkpath(dir);
    {
        QSettings ini(dir + QStringLiteral("/client-mode.ini"), QSettings::IniFormat);
        ini.setValue(QStringLiteral("cindro/mode"), mode);
        ini.sync();
        if (ini.status() != QSettings::NoError)
            return tr("Could not save the mode.");
    }
    // Restart through the launcher so the right services start: standalone
    // runs the local daemon and engine; client stops them (local data stays).
    const QString app = QCoreApplication::applicationDirPath();
    QString script = QStringLiteral("Start-Sleep -Seconds 2; ");
    if (mode == QStringLiteral("client"))
        script += QStringLiteral("Stop-Process -Name jarvisd,jarvis-engine,outpost-mcp -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 1; ");
    script += QStringLiteral("Start-Process -FilePath '%1' -WorkingDirectory '%2'")
                  .arg(QDir::toNativeSeparators(app + QStringLiteral("/jarvis-start.cmd")).replace(QLatin1Char('\''), QStringLiteral("''")),
                       QDir::toNativeSeparators(app).replace(QLatin1Char('\''), QStringLiteral("''")));
    if (!QProcess::startDetached(QStringLiteral("powershell.exe"), {QStringLiteral("-NoProfile"), QStringLiteral("-WindowStyle"),
                                QStringLiteral("Hidden"), QStringLiteral("-Command"), script}))
        return tr("Saved. Restart Cindro to switch.");
    QTimer::singleShot(300, qApp, &QCoreApplication::quit);
    return QString();
#else
    Q_UNUSED(mode)
    return tr("Switching modes is available in the Windows app.");
#endif
}

QVariantMap Bridge::windowsChromeStatus() const
{
    QVariantMap out;
#ifdef Q_OS_WIN
    const QDir root(qEnvironmentVariable("LOCALAPPDATA") + QStringLiteral("/Cindro/device-provider"));
    QFile file(root.filePath(QStringLiteral("status.json")));
    if (file.open(QIODevice::ReadOnly) && file.size() < 65536) {
        const auto status = QJsonDocument::fromJson(file.readAll()).object();
        // Same freshness rule as the engine's _desktop_setup: a stopped provider is not "connected".
        const bool fresh = QDateTime::currentMSecsSinceEpoch() / 1000.0 - status.value(QStringLiteral("updated")).toDouble() < 30;
        out.insert(QStringLiteral("fresh"), fresh);
        out.insert(QStringLiteral("chrome_connected"), fresh && status.value(QStringLiteral("chrome_connected")).toBool());
        out.insert(QStringLiteral("chrome_state"), fresh ? status.value(QStringLiteral("chrome_state")).toString(QStringLiteral("waiting"))
                                                         : QStringLiteral("provider_offline"));
        out.insert(QStringLiteral("chrome_access"), status.value(QStringLiteral("chrome_access")).toString());
        if (fresh && status.contains(QStringLiteral("desktop_unlocked")))
            out.insert(QStringLiteral("desktop_unlocked"), status.value(QStringLiteral("desktop_unlocked")).toBool());
    } else {
        out.insert(QStringLiteral("fresh"), false);
        out.insert(QStringLiteral("chrome_connected"), false);
        out.insert(QStringLiteral("chrome_state"), QStringLiteral("provider_offline"));
    }
    out.insert(QStringLiteral("chrome_profile_pinned"), QFileInfo::exists(root.filePath(QStringLiteral("chrome-profile.json"))));
    const auto extension = root.filePath(QStringLiteral("chrome-extension"));
    if (QFileInfo::exists(extension + QStringLiteral("/manifest.json")))
        out.insert(QStringLiteral("extension_path"), QDir::toNativeSeparators(extension));
#endif
    return out;
}

void Bridge::pollDesktopConsent()
{
#ifdef Q_OS_WIN
    const QDir root(qEnvironmentVariable("LOCALAPPDATA") + QStringLiteral("/Cindro/device-provider"));
    if (!root.exists())
        return;
    // The engine asks here only while this heartbeat is fresh; otherwise it
    // falls back to its own Windows prompt.
    {
        QSaveFile alive(root.filePath(QStringLiteral("app-alive.json")));
        if (alive.open(QIODevice::WriteOnly)) {
            alive.write(QJsonDocument(QJsonObject{{QStringLiteral("pid"), QCoreApplication::applicationPid()},
                {QStringLiteral("updated"), QDateTime::currentMSecsSinceEpoch()}}).toJson(QJsonDocument::Compact));
            alive.commit();
        }
    }
    QFile file(root.filePath(QStringLiteral("consent/request.json")));
    QJsonObject request;
    if (file.size() < 8192 && file.open(QIODevice::ReadOnly))
        request = QJsonDocument::fromJson(file.readAll()).object();
    const QString id = request.value(QStringLiteral("id")).toString();
    const bool live = QRegularExpression(QStringLiteral("\\A[a-f0-9]{32}\\z")).match(id).hasMatch() &&
        request.value(QStringLiteral("expires")).toInteger() > QDateTime::currentMSecsSinceEpoch();
    if (!live) {
        if (!m_desktopConsentId.isEmpty())
            emit desktopConsentClosed(std::exchange(m_desktopConsentId, QString()));
        return;
    }
    if (id == m_desktopConsentId)
        return;
    if (!m_desktopConsentId.isEmpty())
        emit desktopConsentClosed(m_desktopConsentId);
    m_desktopConsentId = id;
    const bool desktop = request.value(QStringLiteral("real_desktop")).toBool();
    postDesktopNotification(desktop ? tr("A bot wants to use your computer") : tr("A bot wants to use Chrome"),
                            tr("Open Cindro to allow or deny it."));
    emit desktopConsentRequested(request.toVariantMap());
#endif
}

void Bridge::respondDesktopConsent(const QString &id, bool allow, bool remember)
{
#ifdef Q_OS_WIN
    if (id.isEmpty() || id != m_desktopConsentId)
        return;
    const QDir root(qEnvironmentVariable("LOCALAPPDATA") + QStringLiteral("/Cindro/device-provider/consent"));
    QSaveFile reply(root.filePath(QStringLiteral("reply-%1.json").arg(id)));
    if (reply.open(QIODevice::WriteOnly)) {
        reply.write(QJsonDocument(QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("allow"), allow},
            {QStringLiteral("remember"), allow && remember}}).toJson(QJsonDocument::Compact));
        reply.commit();
    }
#else
    Q_UNUSED(id) Q_UNUSED(allow) Q_UNUSED(remember)
#endif
}

bool Bridge::openChromeExtensions()
{
    // chrome:// has no URL handler and Chrome ignores chrome:// command-line URLs
    // (it opens a new tab instead), so copy the address and bring Chrome up.
    copyToClipboard(QStringLiteral("chrome://extensions"));
#ifdef Q_OS_WIN
    QStringList candidates;
    for (const auto &hive : {QStringLiteral("HKEY_CURRENT_USER"), QStringLiteral("HKEY_LOCAL_MACHINE")}) {
        QSettings appPath(hive + QStringLiteral("\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe"),
                          QSettings::NativeFormat);
        candidates << appPath.value(QStringLiteral("Default")).toString();
    }
    for (const auto &base : {qEnvironmentVariable("PROGRAMFILES"), qEnvironmentVariable("PROGRAMFILES(X86)"),
                             qEnvironmentVariable("LOCALAPPDATA")})
        if (!base.isEmpty())
            candidates << base + QStringLiteral("/Google/Chrome/Application/chrome.exe");
    for (const auto &program : candidates)
        if (!program.isEmpty() && QFileInfo(program).isFile())
            return QProcess::startDetached(program, {});
#endif
    return false;
}

void Bridge::forgetServer()
{
    m_remote.forget();
    m_remoteBlocked = false;
    m_reconnectTimer->stop();
    if (m_socket->state() != QAbstractSocket::UnconnectedState)
        m_socket->abort();
    m_remoteMode = false;
    m_actions.clear();
    m_approvalOutcomes.clear();
    emit approvalsChanged();
    m_inspectedActions.clear();
    m_actionInspections.clear();
    m_actionHistoryError.clear();
    emit actionHistoryChanged();
    emit serverChanged();
    QTimer::singleShot(0, this, &Bridge::connectToDaemon);
}

// E43.03: the device-channel handshake for a remote client. Returns true when
// the frame was a handshake frame (consumed).
bool Bridge::handleRemoteHandshake(const QJsonObject &obj)
{
    if (obj.contains(QStringLiteral("challenge"))) {
        // Before signing anything, the SERVER proves it holds the key we pinned
        // at pairing (signature over our nonce + its challenge). An unpinned or
        // wrong server is refused (review fix: the fp string alone proved nothing).
        if (!m_remote.verifyServer(obj.value(QStringLiteral("server_sig")).toString(),
                                   obj.value(QStringLiteral("challenge")).toString())) {
            m_remoteBlocked = true;
            setStatus(QStringLiteral("server identity not proven — re-pair"));
            emit connectionErrorOccurred(QStringLiteral("cindro-core could not prove it is the server you paired "
                                                        "with; not connecting (re-pair in Settings → Server)"), true);
            m_socket->close();
            return true;
        }
        QJsonObject sig;
        sig.insert(QStringLiteral("sig"),
                   m_remote.signChallengeB64(obj.value(QStringLiteral("challenge")).toString()));
        m_socket->sendTextMessage(QString::fromUtf8(QJsonDocument(sig).toJson(QJsonDocument::Compact)));
        return true;
    }
    if (obj.value(QStringLiteral("paired")).toBool()) {
        const QString host = QUrl(m_pairUrl).host();
        m_remote.savePaired(m_pairUrl, obj.value(QStringLiteral("device_id")).toString(),
                            obj.value(QStringLiteral("fp")).toString(), host,
                            obj.value(QStringLiteral("server_pk")).toString());
        m_pairCode.clear();
        m_pairUrl.clear();
        emit pairingResult(true, QStringLiteral("Paired with ") + host);
        // Reconnect as a normal client (challenge/sign) on the saved URL.
        m_socket->close();
        return true;
    }
    if (obj.value(QStringLiteral("authed")).toBool()) {
        // Pin: the server identity must be the one we paired with.
        const QString fp = obj.value(QStringLiteral("fp")).toString();
        if (m_remote.pinnedFingerprint().isEmpty() || fp != m_remote.pinnedFingerprint()) {
            m_remoteBlocked = true;
            setStatus(QStringLiteral("server identity changed — re-pair"));
            emit connectionErrorOccurred(QStringLiteral("cindro-core's identity changed since pairing; "
                                                        "refusing to connect (re-pair in Settings)"), true);
            m_socket->close();
            return true;
        }
        m_remoteAuthed = true;
        onSessionReady();
#ifdef Q_OS_WIN
        // Reconcile interrupted setup and the installed catalog on reconnect.
        windowsProviderSetup({});
        if (!m_windowsProviderWatchdog) {
            m_windowsProviderWatchdog = new QTimer(this);
            m_windowsProviderWatchdog->setInterval(30000);
            connect(m_windowsProviderWatchdog, &QTimer::timeout, this, [this] {
                if (!m_remoteMode || !m_remoteAuthed || m_windowsProviderBusy || !m_remote.configured()) return;
                const auto key = QByteArray::fromBase64(m_remote.pinnedServerKey().toLatin1());
                runWindowsSharingEngine(this, {{QStringLiteral("core_url"), m_remote.url()},
                    {QStringLiteral("client_id"), m_remote.deviceId()}, {QStringLiteral("supervise"), true},
                    {QStringLiteral("fingerprint"), QString::fromLatin1(QCryptographicHash::hash(key, QCryptographicHash::Sha256).toHex())}},
                    [this](QJsonObject status, QString error) {
                        if (error.isEmpty() && status.value(QStringLiteral("pending")).toBool()) windowsProviderSetup({});
                    });
            });
            m_windowsProviderWatchdog->start();
        }
#endif
        return true;
    }
    // Only a handshake-level refusal (no request id) ends the attempt; a stray
    // reply to some request is not a pairing failure.
    if (obj.contains(QStringLiteral("error")) && obj.value(QStringLiteral("id")).toInt(0) == 0) {
        const QString code = obj.value(QStringLiteral("error")).toObject().value(QStringLiteral("code")).toString();
        if (code == QStringLiteral("not_paired") || code == QStringLiteral("bad_signature"))
            m_remoteBlocked = true; // revoked / wrong key: needs a re-pair, not a retry loop
        const QString msg = obj.value(QStringLiteral("error")).toObject()
                                .value(QStringLiteral("message")).toString(QStringLiteral("refused"));
        if (!m_pairCode.isEmpty()) {
            m_pairCode.clear();
            m_pairUrl.clear();
            emit pairingResult(false, msg);
        }
        setStatus(QStringLiteral("server refused: ") + msg);
        if (m_remoteBlocked)
            emit connectionErrorOccurred(msg, true);
        return true;
    }
    return false;
}

void Bridge::onConnected()
{
    if (m_remoteMode) {
        // E43.03: prove this machine's device key first; the session starts on
        // {"authed":true} (onSessionReady).
        setStatus(QStringLiteral("signing in to cindro-core"));
        const QJsonObject hello = m_remote.hello(m_pairCode);
        m_socket->sendTextMessage(QString::fromUtf8(QJsonDocument(hello).toJson(QJsonDocument::Compact)));
        return;
    }
    onSessionReady();
}

void Bridge::onSessionReady()
{
    ++m_sessionCreateReceiptGeneration;
    const bool resumed = m_everConnected;
    m_everConnected = true;
    if (!m_remoteMode)
        QSettings().setValue(QStringLiteral("everConnectedLocal"), true);
    m_connected = true;
    m_reconnectDelayMs = 1000;
    emit connectedChanged();
    refreshCoworkerBrowser();
    request(QStringLiteral("ui.prefs.get"), {}); // E18.01
    loadUiManifest();                             // E18.15
    if (!botFolders().isEmpty()) {                // E21.09: catch up both ways, then every 30 s
        QTimer::singleShot(1500, this, &Bridge::syncAllFolders);
        if (!m_syncTimer) {
            m_syncTimer = new QTimer(this);
            m_syncTimer->setInterval(30 * 1000);
            connect(m_syncTimer, &QTimer::timeout, this, &Bridge::syncAllFolders);
            m_syncTimer->start();
        }
    }
    request(QStringLiteral("approval.list"), {});
    request(QStringLiteral("question.list"), {}, QStringLiteral("__question__"));
    refreshActionHistory();
    setStatus(QStringLiteral("connected"));
    // Liveness check per Contract A.
    request(QStringLiteral("ping"), {});
    // Real-time phone events (jarvis#76 item 3): opt in so incoming_call /
    // call_message frames push to the overlay instead of it polling.
    request(QStringLiteral("phone.event.subscribe"),
            QVariantMap{{QStringLiteral("on"), true}});
    // Declare our (currently empty) session view so the daemon scopes event delivery
    // to us from the start — a foreign session's events are never sent here.
    // E05.05: after a drop, resume each viewed session from the last seq we
    // rendered (the daemon replays exactly the missed events), then send what
    // was held in the outbox.
    syncSubscriptions(resumed);
    for (auto it = m_widgetViewers.cbegin(); it != m_widgetViewers.cend(); ++it)
        sendWidgetViewing(it.key(), true, it.value());
    flushOutbox();
    // A first message typed offline into a fresh chat: its session.create was
    // dropped while unreachable — create it now; the reply flushes the text.
    if (!m_pendingSessionCreateApproval.isEmpty() && m_creatingSession)
        request(QStringLiteral("approval.status"), {{QStringLiteral("approval_id"), m_pendingSessionCreateApproval}},
                QStringLiteral("__session_create_receipt__:") + m_pendingSessionCreateApproval);
    else if (m_sessionId.isEmpty() && !m_pendingText.isEmpty())
        createSession(QString(), QString(), QString());
    if (m_remoteMode) {
        m_liveTicks = 0;
        request(QStringLiteral("devices.overview"), {}, QStringLiteral("__desktop_role__"));
        m_pingSentMs = QDateTime::currentMSecsSinceEpoch();
        request(QStringLiteral("ping"), {}, QStringLiteral("__latency__"));
        probeLaptopClaude();
        request(QStringLiteral("device.heartbeat"), laptopCaps(), QStringLiteral("__heartbeat__"));
        m_liveTimer->start();
    }
    emit serverChanged();
}

// E14.02 / E14.09: what THIS laptop's Claude Code can do, advertised to the
// server (it never reads the laptop's credentials itself): version, whether it
// is signed in, and the models it accepts (its own aliases resolve to the
// newest models that version supports).
void Bridge::probeLaptopClaude()
{
    auto *proc = new QProcess(this);
    connect(proc, &QProcess::finished, this, [this, proc](int code, QProcess::ExitStatus) {
        const QString out = QString::fromUtf8(proc->readAllStandardOutput()).trimmed();
        m_laptopClaudeVersion = code == 0 ? out.section(QLatin1Char(' '), 0, 0) : QString();
        if (m_connected && m_remoteAuthed)
            request(QStringLiteral("device.heartbeat"), laptopCaps(), QStringLiteral("__heartbeat__"));
        proc->deleteLater();
    });
    connect(proc, &QProcess::errorOccurred, this, [this, proc](QProcess::ProcessError error) {
        if (error != QProcess::FailedToStart)
            return;
        m_laptopClaudeVersion.clear();
        if (m_connected && m_remoteAuthed)
            request(QStringLiteral("device.heartbeat"), laptopCaps(), QStringLiteral("__heartbeat__"));
        proc->deleteLater();
    });
    QString program = QStringLiteral("claude");
    QStringList args{QStringLiteral("--version")};
    jarvis::resolveCliLaunch(program, args);
    proc->start(program, args);
}

QVariantMap Bridge::laptopCaps() const
{
    if (m_laptopClaudeVersion.isEmpty())
        return {{QStringLiteral("caps"), QVariantMap{}}};
    const QString cfg = qEnvironmentVariable("CLAUDE_CONFIG_DIR", QDir::homePath() + QStringLiteral("/.claude"));
    const bool signedIn = QFileInfo::exists(cfg + QStringLiteral("/.credentials.json"))
                          || !qEnvironmentVariable("CLAUDE_CODE_OAUTH_TOKEN").isEmpty()
                          || !qEnvironmentVariable("ANTHROPIC_API_KEY").isEmpty();
    auto read = [](const QString &path) {
        QFile file(path);
        return file.open(QIODevice::ReadOnly) ? file.read(1024 * 1024) : QByteArray();
    };
    auto account = QJsonDocument::fromJson(read(cfg + QStringLiteral("/.claude.json"))).object().value(QStringLiteral("oauthAccount")).toObject();
    if (account.isEmpty() && cfg == QDir::homePath() + QStringLiteral("/.claude"))
        account = QJsonDocument::fromJson(read(QDir::homePath() + QStringLiteral("/.claude.json"))).object().value(QStringLiteral("oauthAccount")).toObject();
    const QString accountId = account.value(QStringLiteral("accountUuid")).toString(account.value(QStringLiteral("emailAddress")).toString());
    QByteArray identity = cfg.toUtf8() + '\n' + (accountId.isEmpty() ? read(cfg + QStringLiteral("/.credentials.json")) : accountId.toUtf8());
    identity += '\n' + qEnvironmentVariable("CLAUDE_CODE_OAUTH_TOKEN").toUtf8() + '\n' + qEnvironmentVariable("ANTHROPIC_API_KEY").toUtf8();
    const QString accountFingerprint = QString::fromLatin1(QCryptographicHash::hash(identity, QCryptographicHash::Sha256).toHex());
    return QVariantMap{
        {QStringLiteral("caps"),
         QVariantMap{{QStringLiteral("claude_version"), m_laptopClaudeVersion},
                     {QStringLiteral("claude_models"), QVariantList{QStringLiteral("sonnet"), QStringLiteral("opus"), QStringLiteral("haiku")}},
                     {QStringLiteral("claude_auth"),
                      QVariantMap{{QStringLiteral("ok"), signedIn},
                                  {QStringLiteral("account_fingerprint"), accountFingerprint},
                                  {QStringLiteral("detail"), signedIn ? QStringLiteral("signed in on the laptop")
                                                                      : QStringLiteral("not signed in — run claude on the laptop")}}}}}};
}

void Bridge::flushOutbox()
{
    if (!m_connected)
        return;
    for (const jarvis::OutboxItem &it : m_outbox.items()) {
        if (std::find(m_inflightRequestIds.cbegin(), m_inflightRequestIds.cend(), it.requestId)
            != m_inflightRequestIds.cend())
            continue; // already on the wire on this connection
        const int id = nextId();
        m_pending.insert(id, it.method);
        m_inflightRequestIds.insert(id, it.requestId);
        send(it.method, it.params.toVariantMap(), id);
    }
}

void Bridge::scheduleReconnect()
{
    if (m_reconnectTimer->isActive() || (m_remoteBlocked && m_pairCode.isEmpty()))
        return;
    m_reconnectTimer->start(m_reconnectDelayMs);
    m_reconnectDelayMs = qMin(m_reconnectDelayMs * 2, 30000);
}

void Bridge::syncSubscriptions(bool resume)
{
    if (!m_connected)
        return;
    // The complete set of sessions this desktop renders: the current chat, the
    // co-worker (COMPUTER page), and the voice-mode session. Empty entries are
    // skipped, so a fresh chat with no session subscribes to nothing.
    QStringList ids;
    if (!m_sessionId.isEmpty())
        ids << m_sessionId;
    if (!m_coworkerSessionId.isEmpty() && !ids.contains(m_coworkerSessionId))
        ids << m_coworkerSessionId;
    if (!m_voiceSessionId.isEmpty() && !ids.contains(m_voiceSessionId))
        ids << m_voiceSessionId;
    if (!m_onboardingSession.isEmpty() && !ids.contains(m_onboardingSession))
        ids << m_onboardingSession;
    for (const QString &session : std::as_const(m_poppedWidgetSessions))
        if (!ids.contains(session)) ids << session;
    QVariantMap params;
    params.insert(QStringLiteral("session_ids"), ids);
    // The list is our whole view (the device channel defaults to "add").
    params.insert(QStringLiteral("mode"), QStringLiteral("replace"));
    if (resume) {
        const QJsonObject since = m_outbox.sinceSeqFor(ids);
        if (!since.isEmpty())
            params.insert(QStringLiteral("since_seq"), since.toVariantMap());
    }
    request(QStringLiteral("session.subscribe"), params);
}

void Bridge::onDisconnected()
{
    const bool was = m_connected;
    m_connected = false;
    m_chatAttachmentPreviews.clear();
    if (!m_daemonAsks.isEmpty()) {
        m_daemonAsks.clear();
        emit approvalsChanged();
    }
    m_actionInspections.clear();
    setCoworkerBrowserEndpoint(0, {});
    m_remoteAuthed = false;
    m_remoteRole.clear();
    m_mirrorRelayWatch.clear();
    m_mirrorRelaySession.clear();
    m_mirrorRelayPending = 0;
    m_mirrorRetryAfter = 0;
    if (m_remoteMode)
        clearMirrorFrame();
    for (auto desk = m_botDesks.begin(); desk != m_botDesks.end(); ++desk) {
        desk->relayWatch.clear();
        desk->relayPending = 0;
        desk->relayLastFrame = 0;
        if (m_frameProvider)
            m_frameProvider->clearSlot(QStringLiteral("bot/") + desk.key());
        if (desk->up) {
            desk->up = false;
            emit botDesktopChanged(desk.key(), false);
        }
    }
    m_voiceOpening = false;
    if (!m_voiceSessionId.isEmpty()) {
        m_voiceSessionId.clear();
        emit voiceSessionIdChanged();
    }
    // E21.09 review fix: replies to in-flight callback requests will never come;
    // fail them so a folder sync finishes (and isn't stuck "busy" forever).
    if (!m_callbacks.isEmpty()) {
        const auto pending = std::exchange(m_callbacks, {});
        for (auto it = pending.begin(); it != pending.end(); ++it) {
            m_pending.remove(it.key());
            m_pendingCtx.remove(it.key());
            it.value()(false, {}, QStringLiteral("disconnected"));
        }
    }

    m_liveTimer->stop();
    m_latencyMs = -1;
    emit serverChanged();
    // Answers for in-flight requests on the dead socket will never come; the
    // outbox still holds them and re-sends with the same request_id.
    for (auto it = m_inflightRequestIds.cbegin(); it != m_inflightRequestIds.cend(); ++it)
        m_pending.remove(it.key());
    m_inflightRequestIds.clear();
    if (was)
        emit connectedChanged();
    // E05.05: keep the cached view, say so, and keep trying.
    setStatus(m_outbox.size() > 0
                  ? QStringLiteral("server unreachable · %1 waiting to send").arg(m_outbox.size())
                  : QStringLiteral("server unreachable · showing cached view"));
    scheduleReconnect();
}

void Bridge::onSocketError()
{
    // A refused/failed connect never reached connected: keep retrying (E05.05)
    // but don't toast every attempt once we have already said it is unreachable.
    const bool quiet = m_everConnected && !m_connected;
    if (!m_connected) {
        setStatus(QStringLiteral("server unreachable · showing cached view"));
        scheduleReconnect();
    } else {
        setStatus(QStringLiteral("error"));
    }
    if (!quiet && !m_remoteBlocked)
        emit connectionErrorOccurred(m_socket->errorString(), false);
}

int Bridge::nextId()
{
    return ++m_idCounter;
}

void Bridge::send(const QString &method, const QVariantMap &params, int id)
{
    QJsonObject obj;
    obj.insert(QStringLiteral("v"), 1);
    obj.insert(QStringLiteral("id"), id);
    obj.insert(QStringLiteral("method"), method);
    obj.insert(QStringLiteral("params"), QJsonObject::fromVariantMap(params));

    const QByteArray payload = QJsonDocument(obj).toJson(QJsonDocument::Compact);
    if (m_socket->state() != QAbstractSocket::ConnectedState
        || (m_remoteMode && !m_remoteAuthed)) {   // no Contract A frames before sign-in
        // Best-effort telemetry (viewer-lease heartbeats, pins) must NEVER spam
        // the chat with "dropped" errors during a reconnect — they're fire-and-
        // forget and the next heartbeat re-establishes them. Only surface drops
        // for methods the user actually issued.
        static const QSet<QString> kQuiet = {
            QStringLiteral("widget.viewing"),
            QStringLiteral("widget.pin"),
            QStringLiteral("widget.unpin")
        };
        if (!kQuiet.contains(method))
            emit connectionErrorOccurred(QStringLiteral("not connected: dropped ") + method, m_remoteBlocked);
        return;
    }
    m_socket->sendTextMessage(QString::fromUtf8(payload));
}

int Bridge::request(const QString &method, const QVariantMap &params, const QString &ctx)
{
    const int id = nextId();
    m_pending.insert(id, method);
    if (!ctx.isEmpty())
        m_pendingCtx.insert(id, ctx);
    send(method, params, id);
    return id;
}

void Bridge::createSession(const QString &profile, const QString &brain, const QString &model)
{
    QVariantMap params;
    params.insert(QStringLiteral("profile"), profile.isEmpty() ? QStringLiteral("coder") : profile);
    // Omit brain when unspecified so the daemon applies its configured default_brain
    // (from settings / config.toml) instead of the desktop hardcoding a value.
    if (!brain.isEmpty())
        params.insert(QStringLiteral("brain"), brain);
    if (!model.isEmpty())
        params.insert(QStringLiteral("model"), model);
    m_pendingSessionCreateApproval.clear();
    m_pendingSessionCreateContext.clear();
    m_creatingSession = true;  // ignore our own session.opened echo until the reply
    request(QStringLiteral("session.create"), params);
}

void Bridge::startAgentChat(const QString &agent)
{
    if (agent.trimmed().isEmpty())
        return;
    QVariantMap params;
    // The daemon resolves the agent's brain/model/profile from its AGENT.md and
    // injects its system prompt; we pass only the agent name.
    params.insert(QStringLiteral("agent"), agent.trimmed());
    m_pendingSessionCreateApproval.clear();
    m_pendingSessionCreateContext.clear();
    m_creatingSession = true;
    request(QStringLiteral("session.create"), params);
}

void Bridge::sendMessage(const QString &text)
{
    sendMessageWithImages(text, {});
}

void Bridge::sendMessageWithImages(const QString &text, const QVariantList &images)
{
    sendMessageWithTaskScope(text, images, false);
}

void Bridge::sendMessageWithTaskScope(const QString &text, const QVariantList &images, bool replaceTaskScope)
{
    if (m_sessionId.isEmpty()) {
        // NO BUTTONS: the composer fires createSession() (async) right before this.
        // The session id hasn't arrived yet, so don't error — QUEUE the message and
        // let the session.create response flush it the moment the session is ready.
        // (Auto-creates the session + its computer-use desktop on the first turn.)
        m_pendingText = text;
        m_pendingImages = images;
        m_pendingReplaceTaskScope = replaceTaskScope;
        setStatus(QStringLiteral("starting session…"));
        return;
    }
    queueMessageFor(m_sessionId, text, images, replaceTaskScope);
}

void Bridge::queueMessageFor(const QString &sessionId, const QString &text, const QVariantList &images,
                             bool replaceTaskScope)
{
    QVariantMap params;
    params.insert(QStringLiteral("session_id"), sessionId);
    params.insert(QStringLiteral("text"), text);
    params.insert(QStringLiteral("time_zone"), QString::fromUtf8(QTimeZone::systemTimeZoneId()));
    if (replaceTaskScope)
        params.insert(QStringLiteral("replace_task_scope"), true);
    if (!images.isEmpty()) {
        // Strip the QML-only preview thumbnails — the daemon wants {mime,b64}.
        QVariantList wire;
        for (const QVariant &v : images) {
            const QVariantMap m = v.toMap();
            QVariantMap img;
            img.insert(QStringLiteral("mime"), m.value(QStringLiteral("mime")));
            img.insert(QStringLiteral("b64"), m.value(QStringLiteral("b64")));
            wire.append(img);
        }
        params.insert(QStringLiteral("images"), wire);
    }
    // E05.05: every send goes through the outbox with a request_id. Offline it is
    // held here; online it is sent now and stays queued until answered, so a
    // drop mid-flight is retried once on reconnect and deduplicated by the
    // daemon (E05.02).
    m_outbox.enqueue(QStringLiteral("session.send"), QJsonObject::fromVariantMap(params));
    emit outboxChanged();
    if (!m_connected) {
        setStatus(QStringLiteral("server unreachable · %1 waiting to send").arg(m_outbox.size()));
        scheduleReconnect();
        return;
    }
    flushOutbox();
}

bool Bridge::clipboardHasImage() const
{
    const QClipboard *cb = QGuiApplication::clipboard();
    return cb && !cb->image().isNull();
}

QVariantMap Bridge::pasteImage() const
{
    QVariantMap out;
    out.insert(QStringLiteral("ok"), false);
    const QClipboard *cb = QGuiApplication::clipboard();
    if (!cb)
        return out;
    QImage img = cb->image();
    if (img.isNull())
        return out;
    // Same budget as the Android attach path: longest edge 1600, JPEG q82 —
    // plenty for the model, small enough to ship over the control WS.
    constexpr int kMaxEdge = 1600;
    if (img.width() > kMaxEdge || img.height() > kMaxEdge)
        img = img.scaled(kMaxEdge, kMaxEdge, Qt::KeepAspectRatio,
                         Qt::SmoothTransformation);
    QByteArray bytes;
    QBuffer buf(&bytes);
    buf.open(QIODevice::WriteOnly);
    if (!img.save(&buf, "JPEG", 82))
        return out;
    const QString b64 = QString::fromLatin1(bytes.toBase64());
    out.insert(QStringLiteral("ok"), true);
    out.insert(QStringLiteral("mime"), QStringLiteral("image/jpeg"));
    out.insert(QStringLiteral("b64"), b64);
    out.insert(QStringLiteral("preview"),
               QStringLiteral("data:image/jpeg;base64,") + b64);
    return out;
}

bool Bridge::supportsVision(const QString &brain, const QString &model) const
{
    // Client-side mirror of what each brain does with attachments: codex gets
    // them as localImage turn input (all its models are multimodal), claude gets
    // them inside the message as base64 image blocks (all current claude models
    // see images; it has no Read tool in Cindro). The api brain builds a
    // vision content array for whatever model is configured, and the daemon's
    // ApiBrain never gates on model name — so most configured chat models
    // (including e.g. Ollama's llava, gpt-5.x, gemini, grok, pixtral, etc.) DO
    // accept images. Default to ALLOWING and only deny the model families we
    // KNOW are text/audio-only, so a drift here degrades to a harmless extra
    // notice (see JarvisPanel's pasteImageFromClipboard) instead of silently
    // blocking a working vision model.
    // TODO: source a real vision flag from model.list instead of this heuristic.
    if (brain == QStringLiteral("codex") || brain == QStringLiteral("claude"))
        return true;
    const QString m = model.toLower();
    const bool knownTextOnly =
        m.contains(QStringLiteral("embed")) || m.contains(QStringLiteral("whisper")) ||
        m.contains(QStringLiteral("tts")) || m.contains(QStringLiteral("dall-e")) ||
        m.contains(QStringLiteral("moderation")) ||
        m.startsWith(QStringLiteral("davinci")) || m.startsWith(QStringLiteral("babbage")) ||
        m.startsWith(QStringLiteral("gpt-3.5-turbo-instruct"));
    return !knownTextOnly;
}

void Bridge::cancelSession()
{
    // Stop means stop: drop the "Cindro is driving" state + overlay immediately
    // instead of leaving it armed (it used to linger up to 180s, the auto-arm
    // backstop, so the UI claimed Cindro was driving after the user stopped it).
    if (m_realIdleTimer)
        m_realIdleTimer->stop();
    setDriving(false);
    if (m_sessionId.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("session_id"), m_sessionId);
    request(QStringLiteral("session.cancel"), params);
}

void Bridge::respondApproval(const QString &approvalId, const QString &decision)
{
    if (m_sessionId.isEmpty()) {
        emit errorOccurred(QStringLiteral("no active session for approval response"));
        return;
    }
    QVariantMap params;
    params.insert(QStringLiteral("session_id"), m_sessionId);
    params.insert(QStringLiteral("approval_id"), approvalId);
    params.insert(QStringLiteral("decision"), decision);
    // E10.06: an allow is forwarded to the phone (approvalForwarded), never executed here.
    request(QStringLiteral("approval.respond"), params, QStringLiteral("__approve__:") + approvalId);
}

void Bridge::listModels(const QString &brain)
{
    QVariantMap params;
    // Omit brain when unspecified so the daemon applies its configured default_brain.
    if (!brain.isEmpty())
        params.insert(QStringLiteral("brain"), brain);
    request(QStringLiteral("model.list"), params);
}

void Bridge::listVoices()
{
    request(QStringLiteral("voice.list_voices"), {});
}

void Bridge::voiceConfig(const QString &action, const QString &key)
{
    QVariantMap params{{QStringLiteral("action"), action}};
    if (action == QStringLiteral("mistral"))
        params.insert(QStringLiteral("api_key"), key);
    request(QStringLiteral("voice.config"), params, action);
}

// ---- Contract A v2 ---------------------------------------------------------

void Bridge::openSession(const QString &sessionId)
{
    if (sessionId.isEmpty())
        return;
    m_pendingSessionCreateApproval.clear();
    m_pendingSessionCreateContext.clear();
    m_creatingSession = false;
    m_pendingText.clear();
    m_pendingImages.clear();
    m_pendingReplaceTaskScope = false;
    m_sessionId = sessionId;
    refreshRemoteMirror();
    emit sessionIdChanged();
    syncSubscriptions();   // start receiving THIS session's events (and only it)
    setStatus(QStringLiteral("session ready"));
    // Forget the previous chat's paging cursor + brain/model before the reply lands.
    setHistoryPaging(false, false, -1);
    setSessionMeta(QString(), QString());
    emit sessionOpened(sessionId);
    // Load this session's history so the Chat page can replay it — WINDOWED: only
    // the newest page of render-ready items (older pages stream in on scroll-up).
    m_openingSession = true;
    requestHistoryPage(sessionId, -1, sessionId);
}

// How many render items one history page holds, and the per-field char cap the
// daemon applies (the delegates display ≤6k chars of any field anyway — shipping
// multi-MB tool outputs / base64 screenshots over the socket only to cut them in
// QML was a big part of the slow open).
static constexpr int kHistoryPageItems = 60;
static constexpr int kHistoryFieldChars = 16000;

void Bridge::requestHistoryPage(const QString &sessionId, int beforeSeq, const QString &ctx)
{
    QVariantMap params;
    params.insert(QStringLiteral("session_id"), sessionId);
    params.insert(QStringLiteral("compact"), true);
    params.insert(QStringLiteral("limit"), kHistoryPageItems);
    params.insert(QStringLiteral("max_field_chars"), kHistoryFieldChars);
    if (beforeSeq >= 0)
        params.insert(QStringLiteral("before_seq"), beforeSeq);
    request(QStringLiteral("session.history"), params, ctx);
}

void Bridge::loadOlderHistory()
{
    if (m_sessionId.isEmpty() || !m_historyHasMore || m_historyLoadingOlder
        || m_historyOldestSeq <= 0)
        return;
    setHistoryPaging(m_historyHasMore, true, m_historyOldestSeq);
    requestHistoryPage(m_sessionId, m_historyOldestSeq,
                       QStringLiteral("__older__:") + m_sessionId);
}

void Bridge::setHistoryPaging(bool hasMore, bool loadingOlder, int oldestSeq)
{
    m_historyOldestSeq = oldestSeq;
    if (hasMore == m_historyHasMore && loadingOlder == m_historyLoadingOlder)
        return;
    m_historyHasMore = hasMore;
    m_historyLoadingOlder = loadingOlder;
    emit historyPagingChanged();
}

void Bridge::setSessionMeta(const QString &brain, const QString &model)
{
    if (brain == m_sessionBrain && model == m_sessionModel)
        return;
    m_sessionBrain = brain;
    m_sessionModel = model;
    emit sessionMetaChanged();
}

void Bridge::deleteSession(const QString &sessionId)
{
    if (sessionId.isEmpty())
        return;
    // If we're deleting the session that's currently loaded, drop it locally so the
    // next send starts a fresh one (don't leave a dangling current session id).
    if (sessionId == m_sessionId)
        newSession();
    QVariantMap params;
    params.insert(QStringLiteral("session_id"), sessionId);
    // Tag with the id so the response handler can emit sessionDeleted(id).
    request(QStringLiteral("session.delete"), params, sessionId);
}

void Bridge::newSession()
{
    m_pendingSessionCreateApproval.clear();
    m_pendingSessionCreateContext.clear();
    m_creatingSession = false;
    // Forget the current session WITHOUT touching the daemon: the next createSession
    // (fired by the composer on first send) will spin up a brand-new one. Also drop
    // any queued first-turn text so it can't land in a future unrelated session.
    m_pendingText.clear();
    m_pendingImages.clear();
    m_pendingReplaceTaskScope = false;
    setHistoryPaging(false, false, -1);
    setSessionMeta(QString(), QString());
    if (!m_sessionId.isEmpty()) {
        m_sessionId.clear();
        emit sessionIdChanged();
    }
    // Back to a sessionless chat: re-declare our (now empty, unless a coworker/voice
    // session is still live) view so the daemon stops fanning the old session to us.
    syncSubscriptions();
    setStatus(QStringLiteral("ready"));
}

void Bridge::loadSettings()
{
    request(QStringLiteral("settings.get"), {});
}

void Bridge::saveSettings(const QVariantMap &patch)
{
    QVariantMap params;
    params.insert(QStringLiteral("patch"), patch);
    request(QStringLiteral("settings.set"), params);
}

void Bridge::checkForUpdates()
{
    request(QStringLiteral("update.check"), {});
}

void Bridge::applyUpdate()
{
    request(QStringLiteral("update.apply"), {});
}

QString Bridge::extensionPath() const
{
#ifdef Q_OS_WIN
    // Installed next to the app: %ProgramFiles%\Jarvis\extension
    return QDir::toNativeSeparators(
        QCoreApplication::applicationDirPath() + QStringLiteral("/extension"));
#else
    // Staged by packaging/install.sh
    return jarvis::dataDir() + QStringLiteral("/extension");
#endif
}

void Bridge::openExtensionsPage()
{
    // Launch a Chromium-family browser straight at chrome://extensions (xdg-open
    // can't route a chrome:// URL, so we exec the browser with it directly).
    static const QStringList cands = {
#ifdef Q_OS_WIN
        QStringLiteral("chrome"), QStringLiteral("msedge"), QStringLiteral("brave"),
#else
        QStringLiteral("google-chrome"), QStringLiteral("google-chrome-stable"),
        QStringLiteral("chromium"), QStringLiteral("chromium-browser"),
        QStringLiteral("brave-browser"), QStringLiteral("microsoft-edge"),
        QStringLiteral("msedge"),
#endif
    };
    for (const QString &c : cands) {
        const QString exe = QStandardPaths::findExecutable(c);
        if (!exe.isEmpty()) {
            QProcess::startDetached(exe, {QStringLiteral("chrome://extensions")});
            return;
        }
    }
    // No Chromium browser found — open the folder so the user can drag it in.
    openExtensionFolder();
}

void Bridge::openExtensionFolder()
{
    QDesktopServices::openUrl(QUrl::fromLocalFile(extensionPath()));
}

void Bridge::copyToClipboard(const QString &text)
{
    if (QClipboard *cb = QGuiApplication::clipboard())
        cb->setText(text);
}

void Bridge::setAgentMode(const QString &mode)
{
    QString m = mode;
    if (m != QStringLiteral("plan") && m != QStringLiteral("build"))
        m = QStringLiteral("coworker");
    if (m != m_agentMode) {
        m_agentMode = m;
        emit agentModeChanged();
    }
    // Persist via settings.set (round-trips to config.toml; applies to the preamble
    // of the next turn).
    QVariantMap patch;
    patch.insert(QStringLiteral("agent_mode"), m);
    saveSettings(patch);
}

// --- Trust policies (jarvis#71) ---------------------------------------------

void Bridge::policyList()
{
    request(QStringLiteral("policy.list"), {});
}

void Bridge::policyAdd(const QString &tool, const QString &app,
                       const QString &action, const QString &note)
{
    QVariantMap p;
    p.insert(QStringLiteral("tool"), tool);
    p.insert(QStringLiteral("app"), app);
    p.insert(QStringLiteral("action"), action);
    p.insert(QStringLiteral("note"), note);
    request(QStringLiteral("policy.add"), p);
}

void Bridge::policyUpdate(const QString &id, const QString &action)
{
    QVariantMap p;
    p.insert(QStringLiteral("id"), id);
    p.insert(QStringLiteral("action"), action);
    request(QStringLiteral("policy.update"), p);
}

void Bridge::policyRemove(const QString &id)
{
    QVariantMap p;
    p.insert(QStringLiteral("id"), id);
    request(QStringLiteral("policy.remove"), p);
}

void Bridge::policySetDefault(const QString &action)
{
    QVariantMap p;
    p.insert(QStringLiteral("action"), action);
    request(QStringLiteral("policy.set_default"), p);
}

void Bridge::policyTest(const QString &tool, const QString &app)
{
    QVariantMap p;
    p.insert(QStringLiteral("tool"), tool);
    p.insert(QStringLiteral("app"), app);
    request(QStringLiteral("policy.test"), p);
}

void Bridge::listMcp()
{
    request(QStringLiteral("mcp.list"), {});
}

void Bridge::addMcp(const QVariantMap &server)
{
    request(QStringLiteral("mcp.add"), server);
}

void Bridge::removeMcp(const QString &id)
{
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    request(QStringLiteral("mcp.remove"), params);
}

void Bridge::setMcpEnabled(const QString &id, bool enabled)
{
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    params.insert(QStringLiteral("enabled"), enabled);
    request(QStringLiteral("mcp.set_enabled"), params);
}

void Bridge::testMcp(const QString &id)
{
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    request(QStringLiteral("mcp.test"), params, id);
}

void Bridge::mcpCliList()
{
    request(QStringLiteral("mcp.cli_list"), {});
}

void Bridge::mcpCliSetEnabled(const QString &brain, const QString &name, bool enabled)
{
    if (brain.isEmpty() || name.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("brain"), brain);
    params.insert(QStringLiteral("name"), name);
    params.insert(QStringLiteral("enabled"), enabled);
    request(QStringLiteral("mcp.cli_set_enabled"), params);
}

void Bridge::connectorsList()
{
    request(QStringLiteral("connectors.list"), {});
}

void Bridge::connectorAdd(const QString &service, const QString &clientId,
                          const QString &clientSecret, const QString &refreshToken)
{
    if (service.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("service"), service);
    params.insert(QStringLiteral("client_id"), clientId);
    params.insert(QStringLiteral("client_secret"), clientSecret);
    params.insert(QStringLiteral("refresh_token"), refreshToken);
    request(QStringLiteral("connectors.add"), params);
}

void Bridge::loadPlugins()
{
    request(QStringLiteral("plugins.catalog"), {});
}

void Bridge::installPlugin(const QString &id)
{
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    request(QStringLiteral("plugins.install"), params);
}

void Bridge::setPluginEnabled(const QString &id, bool enabled)
{
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    params.insert(QStringLiteral("enabled"), enabled);
    request(QStringLiteral("plugins.set_enabled"), params);
}

void Bridge::removePlugin(const QString &id)
{
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    request(QStringLiteral("plugins.remove"), params);
}

void Bridge::listSessions()
{
    request(QStringLiteral("session.list"), {});
}

void Bridge::onboarding(const QString &method, const QVariantMap &params)
{
    if (method.startsWith(QStringLiteral("onboarding.")))
        request(method, params, QStringLiteral("__onb__"));
}

void Bridge::watchOnboarding(const QString &sessionId)
{
    if (m_onboardingSession == sessionId)
        return;
    if (!m_onboardingSession.isEmpty() && m_onboardingSession != m_pageScope)
        removeWidgetViewer(m_onboardingSession);
    m_onboardingSession = sessionId;
    syncSubscriptions();
    if (!sessionId.isEmpty() && sessionId != m_pageScope)
        addWidgetViewer(sessionId, QStringLiteral("chat"));
}

void Bridge::onboardingHistory(int sinceSeq)
{
    if (!m_onboardingSession.isEmpty())
        request(QStringLiteral("session.history"), {{QStringLiteral("session_id"), m_onboardingSession},
            {QStringLiteral("since_seq"), sinceSeq}, {QStringLiteral("limit"), 500}},
            QStringLiteral("__onb_history__:") + m_onboardingSession);
}

void Bridge::sendOnboarding(const QString &text)
{
    if (m_onboardingSession.isEmpty() || text.trimmed().isEmpty())
        return;
    m_outbox.enqueue(QStringLiteral("session.send"), QJsonObject{
        {QStringLiteral("session_id"), m_onboardingSession}, {QStringLiteral("text"), text},
        {QStringLiteral("time_zone"), QString::fromUtf8(QTimeZone::systemTimeZoneId())}});
    emit outboxChanged();
    flushOutbox();
}

void Bridge::stopOnboarding()
{
    if (!m_onboardingSession.isEmpty())
        request(QStringLiteral("session.cancel"), {{QStringLiteral("session_id"), m_onboardingSession}},
                QStringLiteral("__onb__"));
}

void Bridge::loadSessionHistory(const QString &sessionId)
{
    requestHistoryPage(sessionId, -1, sessionId);
}

void Bridge::loadReplay(const QString &sessionId)
{
    // Mission Control Replay (jarvis#66): fetch ANY session's full timeline for
    // scrubbing. Tagged so its reply is NOT gated to the active chat (unlike
    // loadSessionHistory) and KEEPS per-event ts for the timeline.
    QVariantMap params;
    params.insert(QStringLiteral("session_id"), sessionId);
    request(QStringLiteral("session.history"), params,
            QStringLiteral("__replay__:") + sessionId);
}

// ---- Devices (pairing) -----------------------------------------------------

void Bridge::devicesPairStart()
{
    request(QStringLiteral("devices.pair_start"), {});
}

void Bridge::extensionPairStart()
{
    request(QStringLiteral("extension.pair_start"), {});
}

void Bridge::devicesList()
{
    request(QStringLiteral("devices.list"), {});
}

void Bridge::devicesRevoke(const QString &id)
{
    if (id.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    request(QStringLiteral("devices.revoke"), params);
}

// ---- 2FA + fingerprint cross-device unlock (LockGate) ----------------------

void Bridge::authRequest(const QString &origin)
{
    QVariantMap params;
    params.insert(QStringLiteral("origin"),
                  origin.isEmpty() ? QStringLiteral("desktop") : origin);
    request(QStringLiteral("auth.request"), params);
}

void Bridge::authStatus(const QString &challengeId)
{
    if (challengeId.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("challenge_id"), challengeId);
    request(QStringLiteral("auth.status"), params);
}

void Bridge::authDeny(const QString &challengeId)
{
    if (challengeId.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("challenge_id"), challengeId);
    request(QStringLiteral("auth.deny"), params);
}

void Bridge::verifyPin(const QString &challengeId, const QString &pin)
{
    QVariantMap params;
    params.insert(QStringLiteral("challenge_id"), challengeId);
    params.insert(QStringLiteral("pin"), pin);
    request(QStringLiteral("auth.verify_pin"), params, QStringLiteral("__pin__"));
}

void Bridge::approveWithRecoveryPin(const QString &approvalId, const QString &pin)
{
    const auto it = m_daemonAsks.constFind(approvalId);
    QVariantMap params;
    params.insert(QStringLiteral("session_id"), it != m_daemonAsks.constEnd() ? it->sessionId : m_sessionId);
    params.insert(QStringLiteral("approval_id"), approvalId);
    params.insert(QStringLiteral("decision"), QStringLiteral("allow"));
    params.insert(QStringLiteral("recovery_pin"), pin);
    request(QStringLiteral("approval.respond"), params, QStringLiteral("__approve__:") + approvalId);
}

void Bridge::emergencyStop(const QString &reason)
{
    request(QStringLiteral("emergency.stop"), QVariantMap{{QStringLiteral("reason"), reason}});
}

void Bridge::emergencyResume()
{
    request(QStringLiteral("emergency.resume"), {});
}

void Bridge::killSwitch(const QString &scope, const QString &id, bool stop)
{
    request(stop ? QStringLiteral("killswitch.set") : QStringLiteral("killswitch.clear"),
            QVariantMap{{QStringLiteral("scope"), scope}, {QStringLiteral("id"), id},
                        {QStringLiteral("reason"), QStringLiteral("from Policy Studio")}});
}

void Bridge::vaultList()
{
    request(QStringLiteral("vault.list"), {});
    request(QStringLiteral("browser.profile.list"), {});
}

void Bridge::vaultAdd(const QString &origin, const QString &username, const QString &password,
                      const QString &profileId, const QString &mode)
{
    // Straight to the daemon (never the offline outbox, never a chat event).
    request(QStringLiteral("vault.add"),
            QVariantMap{{QStringLiteral("origin"), origin}, {QStringLiteral("username"), username},
                        {QStringLiteral("password"), password}, {QStringLiteral("profile_id"), profileId},
                        {QStringLiteral("mode"), mode}});
}

void Bridge::vaultRemove(const QString &id)
{
    request(QStringLiteral("vault.remove"), QVariantMap{{QStringLiteral("id"), id}});
}

void Bridge::loadSecurity()
{
    request(QStringLiteral("killswitch.list"), {});
    request(QStringLiteral("incidents.list"), QVariantMap{{QStringLiteral("limit"), 100}});
}

void Bridge::loadRecoveryPinStatus()
{
    request(QStringLiteral("recovery_pin.status"), {});
}

void Bridge::setRecoveryPin(const QString &pin, const QString &currentPin)
{
    request(QStringLiteral("recovery_pin.set"),
            QVariantMap{{QStringLiteral("pin"), pin}, {QStringLiteral("current_pin"), currentPin}});
}

void Bridge::setupRecoveryPin(const QString &challengeId, const QString &pin)
{
    m_pinSetupChallenge = challengeId;
    m_pinSetupPin = pin;
    QVariantMap patch{{QStringLiteral("desktop_pin"), pin}};
    request(QStringLiteral("settings.set"), QVariantMap{{QStringLiteral("patch"), patch}},
            QStringLiteral("__pinsetup__"));
}

// ---- Memory (Contract A v3) ------------------------------------------------

void Bridge::memoryList(int limit)
{
    QVariantMap params;
    if (limit > 0)
        params.insert(QStringLiteral("limit"), limit);
    request(QStringLiteral("memory.list"), params);
}

void Bridge::memorySearch(const QString &q)
{
    const QString query = q.trimmed();
    if (query.isEmpty()) {
        // Empty query is just a full-list refresh.
        memoryList();
        return;
    }
    QVariantMap params;
    params.insert(QStringLiteral("q"), query);
    // This is the memory-browser page's own search box — a human deliberately
    // searching their memory, not automatic LLM-context injection — so opt
    // in to seeing agent-scoped facts too (matches empty-query memoryList()).
    params.insert(QStringLiteral("include_agent_scoped"), true);
    request(QStringLiteral("memory.search"), params);
}

void Bridge::memoryAdd(const QString &text, const QStringList &tags)
{
    const QString body = text.trimmed();
    if (body.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("text"), body);
    if (!tags.isEmpty())
        params.insert(QStringLiteral("tags"), tags);
    request(QStringLiteral("memory.add"), params);
}

void Bridge::memoryRemove(const QString &id)
{
    if (id.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    request(QStringLiteral("memory.remove"), params);
}

void Bridge::memoryGraph(const QString &root, int depth)
{
    QVariantMap params;
    if (!root.isEmpty())
        params.insert(QStringLiteral("root"), root);
    params.insert(QStringLiteral("depth"), depth);
    request(QStringLiteral("memory.graph"), params);
}

void Bridge::memoryEntitiesList(int limit)
{
    QVariantMap params;
    if (limit > 0)
        params.insert(QStringLiteral("limit"), limit);
    request(QStringLiteral("memory.entities.list"), params);
}

void Bridge::memoryEntityGet(const QString &id)
{
    if (id.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    request(QStringLiteral("memory.entity.get"), params);
}

void Bridge::memoryLink(const QString &fromId, const QString &toId, const QString &relation)
{
    if (fromId.isEmpty() || toId.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("from"), fromId);
    params.insert(QStringLiteral("to"), toId);
    if (!relation.isEmpty())
        params.insert(QStringLiteral("relation"), relation);
    request(QStringLiteral("memory.link"), params);
}

// ---- Skills (Contract A v3, self-authoring) --------------------------------

void Bridge::skillsList()
{
    request(QStringLiteral("skills.list"), {});
}

void Bridge::skillPin(const QString &name, bool pinned)
{
    if (name.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("name"), name);
    params.insert(QStringLiteral("pinned"), pinned);
    request(QStringLiteral("skills.pin"), params);
}

void Bridge::skillsListArchived()
{
    request(QStringLiteral("skills.list_archived"), {});
}

void Bridge::skillUnarchive(const QString &name)
{
    if (name.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("name"), name);
    request(QStringLiteral("skills.unarchive"), params);
}

void Bridge::skillGet(const QString &name)
{
    if (name.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("name"), name);
    request(QStringLiteral("skills.get"), params, name);
}

void Bridge::skillCreate(const QString &name, const QString &description,
                         const QString &body, const QString &group)
{
    const QString n = name.trimmed();
    if (n.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("name"), n);
    params.insert(QStringLiteral("description"), description.trimmed());
    params.insert(QStringLiteral("body"), body);
    if (!group.trimmed().isEmpty())
        params.insert(QStringLiteral("group"), group.trimmed());
    request(QStringLiteral("skills.create"), params);
}

void Bridge::skillInvoke(const QString &name, const QString &args)
{
    if (name.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("name"), name);
    if (!args.trimmed().isEmpty())
        params.insert(QStringLiteral("args"), args.trimmed());
    request(QStringLiteral("skills.invoke"), params, name);
}

void Bridge::skillRemove(const QString &name)
{
    if (name.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("name"), name);
    request(QStringLiteral("skills.remove"), params);
}

void Bridge::skillsToday()
{
    request(QStringLiteral("skills.today"), {});
}

// ---- Agents (custom subagents) ---------------------------------------------

void Bridge::agentsList()
{
    request(QStringLiteral("agents.list"), {});
}

void Bridge::agentGet(const QString &name)
{
    if (name.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("name"), name);
    request(QStringLiteral("agents.get"), params, name);
}

void Bridge::agentCreate(const QString &name, const QString &description,
                         const QString &whenToUse, const QString &systemPrompt,
                         const QString &brain, const QString &model,
                         const QString &profile)
{
    const QString n = name.trimmed();
    if (n.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("name"), n);
    params.insert(QStringLiteral("description"), description.trimmed());
    params.insert(QStringLiteral("when_to_use"), whenToUse.trimmed());
    params.insert(QStringLiteral("system_prompt"), systemPrompt);
    if (!brain.trimmed().isEmpty())
        params.insert(QStringLiteral("brain"), brain.trimmed());
    if (!model.trimmed().isEmpty())
        params.insert(QStringLiteral("model"), model.trimmed());
    if (!profile.trimmed().isEmpty())
        params.insert(QStringLiteral("profile"), profile.trimmed());
    request(QStringLiteral("agents.create"), params);
}

void Bridge::agentRemove(const QString &name)
{
    if (name.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("name"), name);
    request(QStringLiteral("agents.remove"), params);
}

void Bridge::agentDispatch(const QString &name, const QString &task)
{
    if (name.trimmed().isEmpty() || task.trimmed().isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("agent"), name.trimmed());
    params.insert(QStringLiteral("task"), task.trimmed());
    // Link the child to the session the user is currently viewing (if any), so
    // the SubAgentTree groups it under the right parent.
    if (!m_sessionId.isEmpty())
        params.insert(QStringLiteral("parent_session_id"), m_sessionId);
    request(QStringLiteral("agents.dispatch"), params);
}

// ---- Schedules (Contract A additions) --------------------------------------

void Bridge::scheduleList()
{
    request(QStringLiteral("schedule.list"), {});
}

QStringList Bridge::availableTimeZones() const
{
    QStringList zones;
    for (const QByteArray &zone : QTimeZone::availableTimeZoneIds())
        zones.append(QString::fromLatin1(zone));
    return zones;
}

void Bridge::scheduleCreate(const QVariantMap &spec)
{
    // Required: name + prompt + (cron | when). brain/model/profile/enabled optional.
    QVariantMap params = spec;
    if (params.value(QStringLiteral("name")).toString().trimmed().isEmpty()
        || params.value(QStringLiteral("prompt")).toString().trimmed().isEmpty()) {
        emit errorOccurred(QStringLiteral("schedule needs a name and a prompt"));
        return;
    }
    if (params.value(QStringLiteral("cron")).toString().trimmed().isEmpty()
        && params.value(QStringLiteral("when")).toString().trimmed().isEmpty()) {
        emit errorOccurred(QStringLiteral("schedule needs a cron or a 'when'"));
        return;
    }
    request(QStringLiteral("schedule.create"), params);
}

void Bridge::scheduleSetEnabled(const QString &id, bool enabled)
{
    if (id.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    params.insert(QStringLiteral("enabled"), enabled);
    request(QStringLiteral("schedule.set_enabled"), params);
}

void Bridge::scheduleRemove(const QString &id)
{
    if (id.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    request(QStringLiteral("schedule.remove"), params);
}

void Bridge::scheduleRunNow(const QString &id)
{
    if (id.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    request(QStringLiteral("schedule.run_now"), params);
}

// ---- Outpost: paired remote machines + gated exec/screenshot ---------------

void Bridge::outpostList()
{
    request(QStringLiteral("outpost.list"), {});
}

void Bridge::outpostPairStart()
{
    request(QStringLiteral("outpost.pair_start"), {});
}

void Bridge::outpostPairStatus(const QString &bootstrapId)
{
    const QString id = bootstrapId.trimmed();
    if (id.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("bootstrap_id"), id);
    request(QStringLiteral("outpost.pair_status"), params);
}

void Bridge::outpostExec(const QString &machine, const QString &cmd)
{
    const QString m = machine.trimmed();
    const QString c = cmd.trimmed();
    if (m.isEmpty() || c.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    params.insert(QStringLiteral("cmd"), c);
    // Tag the request with the machine so the response can label the output line.
    request(QStringLiteral("outpost.exec"), params, m);
}

void Bridge::outpostScreenshot(const QString &machine)
{
    const QString m = machine.trimmed();
    if (m.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    // Tag the request with the machine so the response can label the image.
    request(QStringLiteral("outpost.screenshot"), params, m);
}

void Bridge::outpostRevoke(const QString &machine)
{
    const QString m = machine.trimmed();
    if (m.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    request(QStringLiteral("outpost.revoke"), params, m);
}

void Bridge::outpostInstallWorkload(const QString &machine)
{
    const QString m = machine.trimmed();
    if (m.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    request(QStringLiteral("outpost.install_workload"), params, m);
}

// ---- Proxmox Workload Manager (per-machine, once installed) ---------------

namespace {
// Several proxmox.* requests pack "machine:id" (vmid/qid) into the request's
// ctx string so the reply can address the right row without a second
// round-trip (see proxmoxRestartVm/proxmoxVmProfile/proxmoxAnswer below) —
// one splitter shared by every dispatch site instead of six copies of the
// same lastIndexOf(':') dance.
QString splitMachineCtx(const QString &ctx, QString *rest)
{
    const int sep = ctx.lastIndexOf(QLatin1Char(':'));
    if (rest)
        *rest = sep >= 0 ? ctx.mid(sep + 1) : QString();
    return sep >= 0 ? ctx.left(sep) : ctx;
}
} // namespace

void Bridge::proxmoxStatus(const QString &machine)
{
    const QString m = machine.trimmed();
    if (m.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    request(QStringLiteral("proxmox.status"), params, m);
}

void Bridge::proxmoxReport(const QString &machine)
{
    const QString m = machine.trimmed();
    if (m.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    request(QStringLiteral("proxmox.report"), params, m);
}

void Bridge::proxmoxRestartVm(const QString &machine, int vmid)
{
    const QString m = machine.trimmed();
    if (m.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    params.insert(QStringLiteral("vmid"), vmid);
    // ctx packs both machine + vmid ("machine:vmid") so the response can
    // address the right row without a second round-trip.
    request(QStringLiteral("proxmox.restart_vm"), params,
            m + QStringLiteral(":") + QString::number(vmid));
}

void Bridge::proxmoxSetBlocklist(const QString &machine, const QVariantList &vmids)
{
    const QString m = machine.trimmed();
    if (m.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    params.insert(QStringLiteral("vmids"), vmids);
    request(QStringLiteral("proxmox.set_blocklist"), params, m);
}

void Bridge::proxmoxScout(const QString &machine)
{
    const QString m = machine.trimmed();
    if (m.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    request(QStringLiteral("proxmox.scout"), params, m);
}

void Bridge::proxmoxScoutStatus(const QString &machine)
{
    const QString m = machine.trimmed();
    if (m.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    request(QStringLiteral("proxmox.scout_status"), params, m);
}

void Bridge::proxmoxVmProfile(const QString &machine, int vmid)
{
    const QString m = machine.trimmed();
    if (m.isEmpty() || vmid <= 0)
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    params.insert(QStringLiteral("vmid"), vmid);
    // ctx packs machine + vmid (same convention as proxmoxRestartVm).
    request(QStringLiteral("proxmox.vm_profile"), params,
            m + QStringLiteral(":") + QString::number(vmid));
}

void Bridge::proxmoxQuestions(const QString &machine)
{
    const QString m = machine.trimmed();
    if (m.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    request(QStringLiteral("proxmox.questions"), params, m);
}

void Bridge::proxmoxAnswer(const QString &machine, const QString &qid,
                           const QString &answer)
{
    const QString m = machine.trimmed();
    if (m.isEmpty() || qid.trimmed().isEmpty() || answer.trimmed().isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    params.insert(QStringLiteral("qid"), qid);
    params.insert(QStringLiteral("answer"), answer);
    // ctx packs machine + qid; qids never contain ':' so lastIndexOf is safe.
    request(QStringLiteral("proxmox.answer"), params,
            m + QStringLiteral(":") + qid);
}

void Bridge::proxmoxPingedList(const QString &machine)
{
    const QString m = machine.trimmed();
    if (m.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    request(QStringLiteral("proxmox.pinged_list"), params, m);
}

void Bridge::proxmoxPingedAdd(const QString &machine, const QString &name,
                              const QString &action, int vmid,
                              const QString &condition, const QString &timeOfDay)
{
    const QString m = machine.trimmed();
    if (m.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    params.insert(QStringLiteral("name"), name);
    params.insert(QStringLiteral("action"), action);
    params.insert(QStringLiteral("vmid"), vmid);
    params.insert(QStringLiteral("condition"), condition);
    params.insert(QStringLiteral("time"), timeOfDay);
    request(QStringLiteral("proxmox.pinged_add"), params, m);
}

void Bridge::proxmoxPingedRemove(const QString &machine, const QString &ruleId)
{
    const QString m = machine.trimmed();
    if (m.isEmpty() || ruleId.trimmed().isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("machine"), m);
    params.insert(QStringLiteral("rule_id"), ruleId);
    request(QStringLiteral("proxmox.pinged_remove"), params, m);
}

// ---- Audit log -------------------------------------------------------------

void Bridge::auditList(int limit)
{
    QVariantMap params;
    if (limit > 0)
        params.insert(QStringLiteral("limit"), limit);
    request(QStringLiteral("audit.list"), params);
}

// ---- E06.10 Tasks -----------------------------------------------------------

void Bridge::taskList()
{
    request(QStringLiteral("task.list"), QVariantMap{{QStringLiteral("limit"), 200}});
}

static bool isIntelMethodName(const QString &m)
{
    return m.startsWith(QStringLiteral("profile.")) || m.startsWith(QStringLiteral("usage."))
           || m.startsWith(QStringLiteral("capacity.")) || m.startsWith(QStringLiteral("admission."))
           || m == QStringLiteral("models.overview") || m == QStringLiteral("models.capabilities") || m == QStringLiteral("auth.health")
           || m.startsWith(QStringLiteral("auth.chatgpt.")) || m.startsWith(QStringLiteral("auth.claude."))
           // E15 / E17 / E45
           || m.startsWith(QStringLiteral("briefing.")) || m.startsWith(QStringLiteral("checkin."))
           || m.startsWith(QStringLiteral("notify.")) || m.startsWith(QStringLiteral("proactive."))
           || m.startsWith(QStringLiteral("review.")) || m.startsWith(QStringLiteral("mode."))
           || m.startsWith(QStringLiteral("connector.")) || m == QStringLiteral("command.center")
           || m == QStringLiteral("events.list")
           || m == QStringLiteral("emergency.status") || m == QStringLiteral("audit.verify")
           || m == QStringLiteral("snapshot.list")
           // E16 layered memory (the legacy memory.list/search/add/remove keep their own signals)
           || m == QStringLiteral("memory.get") || m == QStringLiteral("memory.edit")
           || m == QStringLiteral("memory.supersede") || m == QStringLiteral("memory.revisions")
           || m == QStringLiteral("memory.pin") || m == QStringLiteral("memory.share")
           || m == QStringLiteral("memory.timeline") || m == QStringLiteral("memory.usage")
           || m == QStringLiteral("memory.compactions") || m == QStringLiteral("memory.expand")
           || m == QStringLiteral("memory.life") || m == QStringLiteral("memory.life.set")
           || m.startsWith(QStringLiteral("memory.settings.")) || m == QStringLiteral("memory.export")
           || m == QStringLiteral("memory.bots") || m == QStringLiteral("history.expand")
           || m == QStringLiteral("context.budget") || m == QStringLiteral("session.switch_brain");
}

// E45.07: connect Google from THIS computer for the (maybe headless) server:
// a one-shot loopback listener here catches Google's redirect; the code goes to
// the server, which exchanges it and keeps the refresh token. Nothing secret
// stays on the laptop.
void Bridge::connectGithubApp(const QUrl &keyFile, const QString &appId,
                              const QStringList &installationIds, const QStringList &repositories)
{
    const QString method = QStringLiteral("connector.github.app.set");
    QFile pem(keyFile.toLocalFile());
    if (!keyFile.isLocalFile() || !pem.open(QIODevice::ReadOnly) || pem.size() > 64 * 1024) {
        emit intelResult(method, {}, QStringLiteral("Choose the PEM private key downloaded from your GitHub App."));
        return;
    }
    intelCall(method, {{QStringLiteral("app_id"), appId},
        {QStringLiteral("private_key"), QString::fromUtf8(pem.readAll())},
        {QStringLiteral("installation_ids"), installationIds}, {QStringLiteral("watch_repos"), repositories}});
}

void Bridge::connectGoogle(const QStringList &services, const QString &clientId, const QString &clientSecret)
{
    auto *srv = new QTcpServer(this);
    if (!srv->listen(QHostAddress::LocalHost, 0)) {
        emit intelResult(QStringLiteral("connector.google.oauth.finish"), {}, QStringLiteral("could not open a local port"));
        srv->deleteLater();
        return;
    }
    const QString redirect = QStringLiteral("http://127.0.0.1:%1/cb").arg(srv->serverPort());
    m_googleOAuthServer = srv;
    QTimer::singleShot(5 * 60 * 1000, srv, [srv] { srv->close(); srv->deleteLater(); });
    connect(srv, &QTcpServer::newConnection, this, [this, srv] {
        QTcpSocket *sock = srv->nextPendingConnection();
        connect(sock, &QTcpSocket::readyRead, sock, [this, sock, srv] {
            const QByteArray line = sock->readLine();
            const QUrl u(QStringLiteral("http://127.0.0.1") + QString::fromLatin1(line.split(' ').value(1)));
            const QUrlQuery q(u);
            const QString code = q.queryItemValue(QStringLiteral("code"));
            const QString state = q.queryItemValue(QStringLiteral("state"));
            sock->write("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nConnection: close\r\n\r\n"
                        "<html><body style='font-family:sans-serif;background:#000;color:#eee'>"
                        "<h2>Cindro is connected.</h2><p>You can close this tab.</p></body></html>");
            sock->disconnectFromHost();
            if (!code.isEmpty())
                request(QStringLiteral("connector.google.oauth.finish"),
                        QVariantMap{{QStringLiteral("state"), state}, {QStringLiteral("code"), code}});
            srv->close();
            srv->deleteLater();
        });
    });
    QVariantMap p{{QStringLiteral("services"), services}, {QStringLiteral("redirect_uri"), redirect}};
    if (!clientId.isEmpty()) {
        p.insert(QStringLiteral("client_id"), clientId);
        p.insert(QStringLiteral("client_secret"), clientSecret);
    }
    request(QStringLiteral("connector.google.oauth.begin"), p);
}

void Bridge::setUiPrefs(const QVariantMap &patch)
{
    // optimistic: the UI flips at once; the server's answer (and every other
    // device's change) arrives as ui.prefs.changed / the set result.
    QVariantMap next = m_uiPrefs;
    for (auto it = patch.cbegin(); it != patch.cend(); ++it)
        next.insert(it.key(), it.value());
    applyUiPrefs(next);
    request(QStringLiteral("ui.prefs.set"), QVariantMap{{QStringLiteral("prefs"), patch}});
}

QString Bridge::detailFor(const QString &screen) const
{
    const QString o = m_uiPrefs.value(QStringLiteral("screens")).toMap().value(screen).toString();
    return o.isEmpty() ? m_uiPrefs.value(QStringLiteral("detail"), QStringLiteral("simple")).toString() : o;
}

void Bridge::applyUiPrefs(const QVariantMap &prefs)
{
    if (prefs.isEmpty() || prefs == m_uiPrefs)
        return;
    m_uiPrefs = prefs;
    emit uiPrefsChanged();
}

void Bridge::intelCall(const QString &method, const QVariantMap &params)
{
    if (!isIntelMethodName(method)) {
        emit intelResult(method, {}, QStringLiteral("not an intelligence method"));
        return;
    }
    request(method, params);
}

namespace {
bool desktopBudgetMethod(const QString &method)
{
    return method == QStringLiteral("desktop.budget.get") || method == QStringLiteral("desktop.budget.set") ||
           method == QStringLiteral("desktop.list");
}
} // namespace

void Bridge::desktopBudgetCall(const QString &method, const QVariantMap &params)
{
    if (desktopBudgetMethod(method))
        request(method, params);
}

// ---- Shared notes ----------------------------------------------------------
// Every agent (talker and job workers) reads these at the start of a task.
// The list is loaded when the Notes settings open and kept current by
// notes.changed after that.
void Bridge::loadNotes()
{
    if (!m_connected)
        return;
    request(QStringLiteral("notes.list"), {});
}

void Bridge::putNote(const QString &id, const QString &title, const QString &body)
{
    if (!m_connected) {
        emit noteSaved(id, tr("Cindro Core isn't reachable right now."));
        return;
    }
    QVariantMap params{{QStringLiteral("title"), title}, {QStringLiteral("body"), body}};
    if (!id.isEmpty())
        params.insert(QStringLiteral("id"), id);
    request(QStringLiteral("notes.put"), params, id);
}

void Bridge::removeNote(const QString &id)
{
    if (!m_connected) {
        emit noteRemoved(id, tr("Cindro Core isn't reachable right now."));
        return;
    }
    request(QStringLiteral("notes.remove"), {{QStringLiteral("id"), id}}, id);
}

void Bridge::teamCall(const QString &method, const QVariantMap &params)
{
    if (!(method.startsWith(QStringLiteral("bots.")) || method.startsWith(QStringLiteral("inbox."))
          || method.startsWith(QStringLiteral("ledger.")) || method.startsWith(QStringLiteral("team.")))) {
        emit teamResult(method, {}, QStringLiteral("not a team method"));
        return;
    }
    request(method, params);
}

static bool isJobsRpc(const QString &method)
{
    return method == QStringLiteral("jobs.list") || method == QStringLiteral("jobs.get")
        || method == QStringLiteral("jobs.cancel") || method == QStringLiteral("bots.architecture.get")
        // CLI coding workers (docs/CODING_WORKERS.md)
        || method == QStringLiteral("jobs.respond") || method == QStringLiteral("jobs.message")
        || method == QStringLiteral("coding.agents")
        // Install / Sign in on a laptop through Core (any laptop, and this PC on Windows)
        || method == QStringLiteral("coding.install") || method == QStringLiteral("coding.login");
}

void Bridge::jobsCall(const QString &method, const QVariantMap &params)
{
    if (!isJobsRpc(method)) {
        emit jobsResult(method, {}, QStringLiteral("not a jobs method"));
        return;
    }
    // An optional "_tag" is not sent; it comes back as result["_tag"] so a
    // caller can tell its own reply from another view's (all share jobsResult).
    QVariantMap p = params;
    const QString tag = p.take(QStringLiteral("_tag")).toString();
    request(method, p, tag.isEmpty() ? QStringLiteral("__jobs__") : QStringLiteral("__jobs__:") + tag);
}

QString Bridge::codingProviderPath() const
{
    const QString name = QStringLiteral("cindro-coding-provider");
    QString exe = QStandardPaths::findExecutable(name);
    if (exe.isEmpty())
        exe = QStandardPaths::findExecutable(name, {QDir::homePath() + QStringLiteral("/.local/bin")});
    return exe;
}

QString Bridge::thisHostName() const
{
    return QSysInfo::machineHostName();
}

bool Bridge::runCodingProvider(const QString &action, const QString &agent)
{
    static const QStringList actions = {QStringLiteral("install"), QStringLiteral("login")};
    static const QStringList agents = {QStringLiteral("claude_code"), QStringLiteral("codex"), QStringLiteral("cursor")};
    const QString key = action + QLatin1Char(':') + agent;
    if (!actions.contains(action) || !agents.contains(agent) || m_codingProcs.contains(key))
        return false;
    const QString exe = codingProviderPath();
    if (exe.isEmpty()) {
        // No terminal instructions: the page falls back to installing through
        // Core (coding.install), and Windows never has this Linux helper.
        emit codingProviderFinished(action, agent, false, tr("Coding agents aren't set up in this Cindro yet."));
        return false;
    }
    auto *proc = new QProcess(this);
    proc->setProcessChannelMode(QProcess::MergedChannels);
    // The provider is a Python tool: the host's Python 3.14 PYTHONPATH breaks
    // its venv (the same reason the systemd units clear it).
    QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
    env.remove(QStringLiteral("PYTHONPATH"));
    proc->setProcessEnvironment(env);
    m_codingProcs.insert(key, proc);
    auto pending = std::make_shared<QByteArray>();
    auto lastLine = std::make_shared<QString>();
    connect(proc, &QProcess::readyRead, this, [this, proc, action, agent, pending, lastLine] {
        pending->append(proc->readAll());
        qsizetype nl;
        while ((nl = pending->indexOf('\n')) >= 0) {
            const QString line = QString::fromUtf8(pending->left(nl)).trimmed();
            pending->remove(0, nl + 1);
            if (line.isEmpty())
                continue;
            *lastLine = line;
            emit codingProviderLine(action, agent, line);
        }
    });
    connect(proc, &QProcess::errorOccurred, this, [this, proc, key, action, agent](QProcess::ProcessError error) {
        if (error != QProcess::FailedToStart || !m_codingProcs.contains(key))
            return;
        m_codingProcs.remove(key);
        proc->deleteLater();
        emit codingProviderFinished(action, agent, false, tr("Couldn't start cindro-coding-provider: %1").arg(proc->errorString()));
    });
    connect(proc, &QProcess::finished, this,
            [this, proc, key, action, agent, pending, lastLine](int code, QProcess::ExitStatus status) {
        if (!m_codingProcs.contains(key))
            return;
        m_codingProcs.remove(key);
        const QString tail = QString::fromUtf8(*pending).trimmed();
        if (!tail.isEmpty()) {
            *lastLine = tail;
            emit codingProviderLine(action, agent, tail);
        }
        const bool ok = status == QProcess::NormalExit && code == 0;
        proc->deleteLater();
        emit codingProviderFinished(action, agent, ok,
                                    ok ? QString() : (lastLine->isEmpty() ? tr("Exited with code %1").arg(code) : *lastLine));
        // The laptop's agents changed: views re-read coding.agents.
        emit codingChanged(QString());
    });
    proc->start(exe, {action, agent});
    return true;
}

bool Bridge::codingProviderArgsAllowed(const QStringList &args)
{
    const QString cmd = args.value(0);
    static const QRegularExpression url(QStringLiteral(R"(\Awss?://[A-Za-z0-9.\-\[\]:]+/device/ws\z)"));
    static const QRegularExpression code(QStringLiteral(R"(\A[A-Za-z0-9\-]{4,32}\z)"));
    static const QRegularExpression fingerprint(QStringLiteral(R"(\A[0-9a-f]{64}\z)"));
    return (cmd == QStringLiteral("status") && args == QStringList{cmd, QStringLiteral("--json")}) ||
        (cmd == QStringLiteral("folders") && args.size() == 3 &&
         (args.at(1) == QStringLiteral("add") || args.at(1) == QStringLiteral("remove")) &&
         QDir::isAbsolutePath(args.at(2))) ||
        (cmd == QStringLiteral("sharing") && args.size() == 2 &&
         (args.at(1) == QStringLiteral("on") || args.at(1) == QStringLiteral("off"))) ||
        (cmd == QStringLiteral("pair") && args.size() == 7 && args.at(1) == QStringLiteral("--url") &&
         url.match(args.at(2)).hasMatch() && args.at(3) == QStringLiteral("--code") &&
         code.match(args.at(4)).hasMatch() && args.at(5) == QStringLiteral("--fingerprint") &&
         fingerprint.match(args.at(6)).hasMatch());
}

bool Bridge::codingProviderCommand(const QStringList &args)
{
    const QString cmd = args.value(0);
    const bool allowed = codingProviderArgsAllowed(args);
    const QString key = QStringLiteral("cmd:") + cmd;
    if (!allowed || m_codingProcs.contains(key))
        return false;
    const QString exe = codingProviderPath();
    if (exe.isEmpty())
        return false;
    auto *proc = new QProcess(this);
    proc->setProcessChannelMode(QProcess::MergedChannels);
    QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
    env.remove(QStringLiteral("PYTHONPATH"));
    env.insert(QStringLiteral("CINDRO_LOG"), QStringLiteral("WARNING"));
    proc->setProcessEnvironment(env);
    m_codingProcs.insert(key, proc);
    connect(proc, &QProcess::errorOccurred, this, [this, proc, key, cmd](QProcess::ProcessError error) {
        if (error != QProcess::FailedToStart || !m_codingProcs.contains(key))
            return;
        m_codingProcs.remove(key);
        proc->deleteLater();
        emit codingProviderResult(cmd, false, tr("Couldn't start cindro-coding-provider: %1").arg(proc->errorString()));
    });
    connect(proc, &QProcess::finished, this, [this, proc, key, cmd](int code, QProcess::ExitStatus status) {
        if (!m_codingProcs.contains(key))
            return;
        m_codingProcs.remove(key);
        const QString out = QString::fromUtf8(proc->readAll()).trimmed();
        proc->deleteLater();
        emit codingProviderResult(cmd, status == QProcess::NormalExit && code == 0, out);
    });
    proc->start(exe, args);
    return true;
}

void Bridge::policyCall(const QString &method, const QVariantMap &params)
{
    static const QStringList allowed = {
        QStringLiteral("policy.rules.list"), QStringLiteral("policy.rules.add"),
        QStringLiteral("policy.rules.remove"), QStringLiteral("policy.explain"),
        QStringLiteral("policy.dry_run"), QStringLiteral("policy.mode.get"),
        QStringLiteral("policy.mode.set"), QStringLiteral("policy.profile.set"),
        QStringLiteral("policy.profile.remove"), QStringLiteral("policy.rev"),
        QStringLiteral("grants.list"), QStringLiteral("grants.add"),
        QStringLiteral("grants.revoke"), QStringLiteral("grants.set_agent"),
        // E09
        QStringLiteral("policy.decisions"), QStringLiteral("judge.status"), QStringLiteral("judge.profile.set"),
        QStringLiteral("judge.check"), QStringLiteral("judge.profile.test"), QStringLiteral("judge.eval.run"),
        QStringLiteral("security.overview"), QStringLiteral("security.diagnostics"), QStringLiteral("security.activity"),
        QStringLiteral("session.workspace.get"), QStringLiteral("session.workspace.set"),
        QStringLiteral("intent.active"),
        QStringLiteral("judge.promote"), QStringLiteral("judge.demote"), QStringLiteral("constitution.list"),
        QStringLiteral("constitution.preview"), QStringLiteral("constitution.set"), QStringLiteral("constitution.remove"), QStringLiteral("constitution.rollback"),
        // E24.07 MCP Studio
        QStringLiteral("mcp.studio.matrix"), QStringLiteral("mcp.studio.native"),
        QStringLiteral("mcp.studio.devices"), QStringLiteral("mcp.provider.approve"), QStringLiteral("mcp.provider.rotate_start"),
        QStringLiteral("mcp.provider.pair_start"), QStringLiteral("mcp.provider.self.status"),
        QStringLiteral("mcp.provider.default_target"), QStringLiteral("mcp.provider.default_targets"),
        QStringLiteral("mcp.pins.approve"), QStringLiteral("mcp.pins.list")};
    if (!allowed.contains(method)) {
        emit policyResult(method, {}, QStringLiteral("not a policy method"));
        return;
    }
    request(method, params);
}

void Bridge::taskAction(const QString &action, const QString &id)
{
    static const QStringList allowed = {QStringLiteral("hold"), QStringLiteral("resume"),
                                        QStringLiteral("retry"), QStringLiteral("cancel")};
    if (!allowed.contains(action) || id.isEmpty())
        return;
    request(QStringLiteral("task.") + action, QVariantMap{{QStringLiteral("id"), id}});
}

void Bridge::taskReassign(const QString &id, const QString &affinity)
{
    request(QStringLiteral("task.reassign"),
            QVariantMap{{QStringLiteral("id"), id}, {QStringLiteral("device_affinity"), affinity}});
}

void Bridge::taskCreate(const QString &title, const QString &prompt)
{
    if (prompt.trimmed().isEmpty())
        return;
    // Placement comes from the words in the prompt (E06.11) — no target picker.
    // request_id: a double-click or a reconnect replay creates ONE task (E05.02).
    request(QStringLiteral("task.create"),
            QVariantMap{{QStringLiteral("title"), title}, {QStringLiteral("prompt"), prompt},
                        {QStringLiteral("request_id"), jarvis::ClientOutbox::newRequestId()}});
}

// ---- E04.07 Devices card ------------------------------------------------------

void Bridge::devicesOverview()
{
    request(QStringLiteral("devices.overview"), {});
}

void Bridge::lendSet(const QString &deviceId, const QVariantMap &patch)
{
    request(QStringLiteral("devices.lend.set"),
            QVariantMap{{QStringLiteral("device_id"), deviceId}, {QStringLiteral("patch"), patch}});
}

// ---- Diff review actions ---------------------------------------------------

void Bridge::diffStage(const QString &path)
{
    QVariantMap params;
    if (!m_sessionId.isEmpty())
        params.insert(QStringLiteral("session_id"), m_sessionId);
    if (!path.isEmpty())
        params.insert(QStringLiteral("path"), path);
    request(QStringLiteral("diff.stage"), params, path);
}

void Bridge::diffRevert(const QString &path)
{
    QVariantMap params;
    if (!m_sessionId.isEmpty())
        params.insert(QStringLiteral("session_id"), m_sessionId);
    if (!path.isEmpty())
        params.insert(QStringLiteral("path"), path);
    request(QStringLiteral("diff.revert"), params, path);
}

void Bridge::diffCommit(const QString &message)
{
    QVariantMap params;
    if (!m_sessionId.isEmpty())
        params.insert(QStringLiteral("session_id"), m_sessionId);
    if (!message.trimmed().isEmpty())
        params.insert(QStringLiteral("message"), message.trimmed());
    request(QStringLiteral("diff.commit"), params, QStringLiteral("__commit__"));
}

void Bridge::diffOpenPr(const QString &title)
{
    QVariantMap params;
    if (!m_sessionId.isEmpty())
        params.insert(QStringLiteral("session_id"), m_sessionId);
    if (!title.trimmed().isEmpty())
        params.insert(QStringLiteral("title"), title.trimmed());
    request(QStringLiteral("diff.open_pr"), params, QStringLiteral("__pr__"));
}

// ---- Phone (Contract A phone.mcp proxy) ------------------------------------

void Bridge::phoneMcp(const QString &callId, const QString &name,
                      const QVariantMap &arguments)
{
    if (name.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("name"), name);
    if (!arguments.isEmpty())
        params.insert(QStringLiteral("arguments"), arguments);
    // Store callId as ctx so the reply routing in handleResponse can echo it back.
    request(QStringLiteral("phone.mcp"), params, callId);
}

// ---- Phone (Contract A phone.http proxy) -----------------------------------

void Bridge::phoneHttp(const QString &callId, const QString &method,
                       const QString &path, const QVariantMap &body)
{
    if (path.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("method"), method.isEmpty() ? QStringLiteral("GET") : method);
    params.insert(QStringLiteral("path"), path);
    if (!body.isEmpty())
        params.insert(QStringLiteral("body"), body);
    // Store callId as ctx so the reply routing in handleResponse can echo it back.
    request(QStringLiteral("phone.http"), params, callId);
}

// ---- Phone calls, custom path (docs/PHONE_CALLS_PLAN.md) -------------------
static bool isPhoneCallsMethod(const QString &method)
{
    return method == QStringLiteral("phone.setup") || method == QStringLiteral("phone.calls.list")
        || method == QStringLiteral("phone.call.place") || method == QStringLiteral("phone.call.end")
        || method == QStringLiteral("phone.calls.settings");
}

void Bridge::phoneCalls(const QString &callId, const QString &method, const QVariantMap &params)
{
    if (!isPhoneCallsMethod(method))
        return;
    request(method, params, callId);
}

// ---- Phone/Twilio config (Contract A phone.config, CONTROL channel) --------
// All three actions land back in handleResponse tagged with ctx = the action, so
// the reply can be routed to the right signal without sniffing the result shape.

void Bridge::phoneConfigGet()
{
    QVariantMap params;
    params.insert(QStringLiteral("action"), QStringLiteral("get"));
    request(QStringLiteral("phone.config"), params, QStringLiteral("get"));
}

void Bridge::phoneConfigSet(const QVariantMap &patch)
{
    // Callers must only include secret keys (twilio_account_sid / twilio_auth_token
    // / admin_token / device_token / agent_token) when the user typed a NEW value,
    // so an unchanged masked secret is never wiped. The daemon writes only the keys
    // present in the patch.
    QVariantMap params;
    params.insert(QStringLiteral("action"), QStringLiteral("set"));
    params.insert(QStringLiteral("patch"), patch);
    request(QStringLiteral("phone.config"), params, QStringLiteral("set"));
}

void Bridge::phoneConfigTest()
{
    QVariantMap params;
    params.insert(QStringLiteral("action"), QStringLiteral("test"));
    request(QStringLiteral("phone.config"), params, QStringLiteral("test"));
}

// ---- Phone Permissions (Contract A phone.policy.*) -------------------------
// Each reply is routed back to QML tagged with the caller's callId (ctx), like
// phoneMcp/phoneHttp, via phonePolicyResult().

void Bridge::phonePolicyList(const QString &callId)
{
    request(QStringLiteral("phone.policy.list"), {}, callId);
}

void Bridge::phonePolicySet(const QString &callId, const QString &id,
                            const QString &value)
{
    if (id.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    params.insert(QStringLiteral("value"), value);
    request(QStringLiteral("phone.policy.set"), params, callId);
}

void Bridge::phonePolicyReset(const QString &callId)
{
    request(QStringLiteral("phone.policy.reset"), {}, callId);
}

// ---- Twilio Verified Caller ID (Contract A phone.twilio_verify_*) ----------

void Bridge::twilioVerifyStart(const QString &callId, const QString &phoneNumber,
                               const QString &friendlyName)
{
    if (phoneNumber.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("phone_number"), phoneNumber);
    if (!friendlyName.isEmpty())
        params.insert(QStringLiteral("friendly_name"), friendlyName);
    request(QStringLiteral("phone.twilio_verify_start"), params, callId);
}

void Bridge::twilioVerifyStatus(const QString &callId, const QString &phoneNumber)
{
    if (phoneNumber.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("phone_number"), phoneNumber);
    request(QStringLiteral("phone.twilio_verify_status"), params, callId);
}

void Bridge::twilioCallerIdsList(const QString &callId, const QString &phoneNumber)
{
    QVariantMap params;
    if (!phoneNumber.isEmpty())
        params.insert(QStringLiteral("phone_number"), phoneNumber);
    request(QStringLiteral("phone.twilio_caller_ids_list"), params, callId);
}

// ---- Notifications ---------------------------------------------------------

void Bridge::setNotificationsEnabled(bool enabled)
{
    if (m_notify == enabled) {
        // still emit once so an initial bind settles
        emit notificationsChanged();
        return;
    }
    m_notify = enabled;
    emit notificationsChanged();
    // Persist so the daemon's NotifyService honors the same flag.
    QVariantMap patch;
    QVariantMap n;
    n.insert(QStringLiteral("enabled"), enabled);
    patch.insert(QStringLiteral("notifications"), n);
    saveSettings(patch);
}

void Bridge::notify(const QString &title, const QString &body)
{
    postDesktopNotification(title, body);
}

bool Bridge::postDesktopNotification(const QString &title, const QString &body)
{
#ifdef Q_OS_WIN
    if (!m_notify)
        return false;
    // A real Windows toast from the Cindro app identity the installer gives its
    // Start menu shortcut. Windows PowerShell 5.1 projects the WinRT toast API;
    // the text travels in the environment, never in the command line.
    static const QString script = QStringLiteral(
        "$ErrorActionPreference='Stop';"
        "[void][Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime];"
        "[void][Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom.XmlDocument,ContentType=WindowsRuntime];"
        "$t=[Security.SecurityElement]::Escape($env:CINDRO_TOAST_TITLE);"
        "$b=[Security.SecurityElement]::Escape($env:CINDRO_TOAST_BODY);"
        "$x=New-Object Windows.Data.Xml.Dom.XmlDocument;"
        "$x.LoadXml(\"<toast><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>\");"
        "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Cindro.Desktop').Show("
        "[Windows.UI.Notifications.ToastNotification]::new($x))");
    QProcess process;
    auto env = QProcessEnvironment::systemEnvironment();
    env.insert(QStringLiteral("CINDRO_TOAST_TITLE"), (title.isEmpty() ? QStringLiteral("Cindro") : title).left(120));
    env.insert(QStringLiteral("CINDRO_TOAST_BODY"), body.left(300));
    process.setProcessEnvironment(env);
    process.setProgram(qEnvironmentVariable("SystemRoot", QStringLiteral("C:\\Windows")) +
                       QStringLiteral("\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"));
    process.setArguments({QStringLiteral("-NoProfile"), QStringLiteral("-NonInteractive"),
                          QStringLiteral("-ExecutionPolicy"), QStringLiteral("Bypass"),
                          QStringLiteral("-EncodedCommand"),
                          QString::fromLatin1(QByteArray(reinterpret_cast<const char *>(script.utf16()),
                                                         script.size() * 2).toBase64())});
    process.setCreateProcessArgumentsModifier([](QProcess::CreateProcessArguments *args) { args->flags |= CREATE_NO_WINDOW; });
    return process.startDetached();
#else
    if (!m_notify || !hasExecutable(QStringLiteral("notify-send")))
        return false;
    QStringList args;
    args << QStringLiteral("-a") << QStringLiteral("Cindro") << QStringLiteral("--")
         << (title.isEmpty() ? QStringLiteral("Cindro") : title)
         << body;
    return QProcess::startDetached(QStringLiteral("notify-send"), args);
#endif
}

// ---- Voice dictation (pw-record -> voice.stt; voice.tts -> playback) --------

bool Bridge::hasExecutable(const QString &name)
{
    return !QStandardPaths::findExecutable(name).isEmpty();
}

bool Bridge::voiceAvailable() const
{
#ifdef Q_OS_WIN
    // Windows has no pw-record; a present default input device (WASAPI via Qt
    // Multimedia) is what makes the mic usable — gating on pw-record alone hid
    // the mic button on every Windows install. defaultAudioInput() (not
    // audioInputs()) so the button only shows when the capture paths' device
    // lookup will actually succeed.
    return !QMediaDevices::defaultAudioInput().isNull();
#else
    // Linux: PipeWire is the product target — pw-record IS the probe. Don't
    // consult QMediaDevices here: this runs inside QML `visible:` bindings at
    // UI load, and initializing the multimedia backend / enumerating devices on
    // an audio-less box (the CI container's FFmpeg backend) blew gui_selftest's
    // 30s budget.
    return hasExecutable(QStringLiteral("pw-record"));
#endif
}

void Bridge::setRecordingState(const QString &s)
{
    if (m_recordingState == s)
        return;
    m_recordingState = s;
    emit recordingStateChanged();
}

QString Bridge::recordWavPath() const
{
    QString base = QStandardPaths::writableLocation(QStandardPaths::TempLocation);
    if (base.isEmpty())
        base = QDir::tempPath();
    return base + QStringLiteral("/jarvis_dictate.wav");
}

void Bridge::voiceDictate(int seconds)
{
    if (m_recProc || m_dictSource) {
        emit errorOccurred(QStringLiteral("already recording"));
        return;
    }
    if (!voiceAvailable()) {
        emit errorOccurred(QStringLiteral("no microphone found; voice dictation unavailable"));
        return;
    }
    const int secs = (seconds > 0 && seconds <= 30) ? seconds : 6;

    if (!hasExecutable(QStringLiteral("pw-record"))) {
        // Qt Multimedia capture (Windows/WASAPI & other non-PipeWire boxes):
        // accumulate s16 mono 16k PCM, wrapped via pcmToWav() on stop.
        QAudioFormat fmt;
        fmt.setSampleRate(16000);
        fmt.setChannelCount(1);
        fmt.setSampleFormat(QAudioFormat::Int16);
        const QAudioDevice dev = QMediaDevices::defaultAudioInput();
        if (dev.isNull()) {
            emit errorOccurred(QStringLiteral("no audio input device"));
            return;
        }
        m_dictSource = new QAudioSource(dev, fmt, this);
        m_dictPcm.clear();
        m_dictIo = m_dictSource->start();
        if (!m_dictIo) {
            emit errorOccurred(QStringLiteral("failed to start audio capture"));
            m_dictSource->deleteLater();
            m_dictSource = nullptr;
            return;
        }
        connect(m_dictIo, &QIODevice::readyRead, this, [this]() {
            if (m_dictIo)
                m_dictPcm.append(m_dictIo->readAll());
        });
        m_recAutoStop = true;
        setRecordingState(QStringLiteral("recording"));
        // Capture the generation so a stale timer from an earlier recording
        // (stopped early, restarted within its window) can't truncate this one.
        QTimer::singleShot(secs * 1000, this, [this, gen = ++m_dictGen]() {
            if (m_dictSource && m_recAutoStop && gen == m_dictGen)
                voiceDictateStop();
        });
        return;
    }

    m_recPath = recordWavPath();
    QFile::remove(m_recPath);

    m_recProc = new QProcess(this);
    // pw-record writes a WAV; cap the capture so a forgotten recording self-stops.
    m_recAutoStop = true;
    QStringList args;
    // Mono 16k is plenty for speech and keeps the upload small.
    args << QStringLiteral("--rate") << QStringLiteral("16000")
         << QStringLiteral("--channels") << QStringLiteral("1")
         << m_recPath;
    connect(m_recProc, QOverload<int, QProcess::ExitStatus>::of(&QProcess::finished),
            this, [this](int, QProcess::ExitStatus) { finishDictation(); });
    setRecordingState(QStringLiteral("recording"));
    m_recProc->start(QStringLiteral("pw-record"), args);
    if (!m_recProc->waitForStarted(1500)) {
        emit errorOccurred(QStringLiteral("failed to start pw-record"));
        m_recProc->deleteLater();
        m_recProc = nullptr;
        setRecordingState(QStringLiteral("idle"));
        return;
    }
    // Auto-stop after `secs`; SIGTERM lets pw-record finalize the WAV header.
    QTimer::singleShot(secs * 1000, this, [this]() {
        if (m_recProc && m_recProc->state() != QProcess::NotRunning && m_recAutoStop)
            m_recProc->terminate();
    });
}

void Bridge::voiceDictateStop()
{
    if (m_dictSource) {
        // Qt Multimedia path: drain, wrap the PCM as WAV, transcribe.
        m_recAutoStop = false;
        if (m_dictIo)
            m_dictPcm.append(m_dictIo->readAll());
        m_dictSource->stop();
        m_dictSource->deleteLater();
        m_dictSource = nullptr;
        m_dictIo = nullptr;
        const QByteArray pcm = m_dictPcm;
        m_dictPcm.clear();
        if (pcm.size() < 1024) {   // an empty/aborted capture
            setRecordingState(QStringLiteral("idle"));
            return;
        }
        finishDictationWav(pcmToWav(pcm, 16000, 1));
        return;
    }
    if (m_recProc && m_recProc->state() != QProcess::NotRunning) {
        m_recAutoStop = false;
        m_recProc->terminate();   // finished() -> finishDictation()
    }
}

void Bridge::finishDictation()
{
    if (m_recProc) {
        m_recProc->deleteLater();
        m_recProc = nullptr;
    }
    QFile f(m_recPath);
    if (!f.open(QIODevice::ReadOnly)) {
        setRecordingState(QStringLiteral("idle"));
        emit errorOccurred(QStringLiteral("no audio captured"));
        return;
    }
    const QByteArray wav = f.readAll();
    f.close();
    if (wav.size() < 256) {   // an empty/aborted capture
        setRecordingState(QStringLiteral("idle"));
        return;
    }
    finishDictationWav(wav);
}

void Bridge::finishDictationWav(const QByteArray &wav)
{
    setRecordingState(QStringLiteral("transcribing"));
    QVariantMap params;
    params.insert(QStringLiteral("audio_b64"), QString::fromLatin1(wav.toBase64()));
    params.insert(QStringLiteral("mime"), QStringLiteral("audio/wav"));
    request(QStringLiteral("voice.stt"), params);
}

// ---- Named voice library (record/upload, name, set-default) ----------------

void Bridge::setVoiceCloneState(const QString &s)
{
    if (m_voiceCloneState == s)
        return;
    m_voiceCloneState = s;
    emit voiceCloneStateChanged();
}

void Bridge::recordVoiceClone(int seconds)
{
    if (m_cloneRecProc || m_cloneSource) {
        emit errorOccurred(QStringLiteral("already recording a voice clip"));
        return;
    }
    if (!voiceAvailable()) {
        emit errorOccurred(
            QStringLiteral("no microphone found; can't record a voice clip"));
        return;
    }
    const int secs = (seconds > 0 && seconds <= 60) ? seconds : 20;

    if (!hasExecutable(QStringLiteral("pw-record"))) {
        // Qt Multimedia capture (Windows/WASAPI & other non-PipeWire boxes).
        QAudioFormat fmt;
        fmt.setSampleRate(24000);
        fmt.setChannelCount(1);
        fmt.setSampleFormat(QAudioFormat::Int16);
        const QAudioDevice dev = QMediaDevices::defaultAudioInput();
        if (dev.isNull()) {
            emit errorOccurred(QStringLiteral("no audio input device"));
            return;
        }
        m_cloneSource = new QAudioSource(dev, fmt, this);
        m_clonePcm.clear();
        m_cloneIo = m_cloneSource->start();
        if (!m_cloneIo) {
            emit errorOccurred(QStringLiteral("failed to start audio capture"));
            m_cloneSource->deleteLater();
            m_cloneSource = nullptr;
            return;
        }
        connect(m_cloneIo, &QIODevice::readyRead, this, [this]() {
            if (m_cloneIo)
                m_clonePcm.append(m_cloneIo->readAll());
        });
        m_cloneAutoStop = true;
        setVoiceCloneState(QStringLiteral("recording"));
        // Same stale-timer guard as voiceDictate().
        QTimer::singleShot(secs * 1000, this, [this, gen = ++m_cloneGen]() {
            if (m_cloneSource && m_cloneAutoStop && gen == m_cloneGen)
                stopVoiceCloneRecording();
        });
        return;
    }

    QString base = QStandardPaths::writableLocation(QStandardPaths::TempLocation);
    if (base.isEmpty())
        base = QDir::tempPath();
    m_cloneRecPath = base + QStringLiteral("/jarvis_voice_clip.wav");
    QFile::remove(m_cloneRecPath);

    m_cloneRecProc = new QProcess(this);
    m_cloneAutoStop = true;
    QStringList args;
    // Mono 24k is a clean reference for cloning (the server re-cleans on save).
    args << QStringLiteral("--rate") << QStringLiteral("24000")
         << QStringLiteral("--channels") << QStringLiteral("1") << m_cloneRecPath;
    connect(m_cloneRecProc, QOverload<int, QProcess::ExitStatus>::of(&QProcess::finished),
            this, [this](int, QProcess::ExitStatus) { finishCloneRecording(); });
    setVoiceCloneState(QStringLiteral("recording"));
    m_cloneRecProc->start(QStringLiteral("pw-record"), args);
    if (!m_cloneRecProc->waitForStarted(1500)) {
        emit errorOccurred(QStringLiteral("failed to start pw-record"));
        m_cloneRecProc->deleteLater();
        m_cloneRecProc = nullptr;
        setVoiceCloneState(QStringLiteral("idle"));
        return;
    }
    QTimer::singleShot(secs * 1000, this, [this]() {
        if (m_cloneRecProc && m_cloneRecProc->state() != QProcess::NotRunning && m_cloneAutoStop)
            m_cloneRecProc->terminate();
    });
}

void Bridge::stopVoiceCloneRecording()
{
    if (m_cloneSource) {
        // Qt Multimedia path: drain, wrap the PCM as WAV, keep as the clip.
        m_cloneAutoStop = false;
        if (m_cloneIo)
            m_clonePcm.append(m_cloneIo->readAll());
        m_cloneSource->stop();
        m_cloneSource->deleteLater();
        m_cloneSource = nullptr;
        m_cloneIo = nullptr;
        const QByteArray pcm = m_clonePcm;
        m_clonePcm.clear();
        finishCloneWav(pcmToWav(pcm, 24000, 1));
        return;
    }
    if (m_cloneRecProc && m_cloneRecProc->state() != QProcess::NotRunning) {
        m_cloneAutoStop = false;
        m_cloneRecProc->terminate(); // finished() -> finishCloneRecording()
    }
}

void Bridge::finishCloneRecording()
{
    if (m_cloneRecProc) {
        m_cloneRecProc->deleteLater();
        m_cloneRecProc = nullptr;
    }
    QFile f(m_cloneRecPath);
    if (!f.open(QIODevice::ReadOnly)) {
        setVoiceCloneState(QStringLiteral("idle"));
        emit errorOccurred(QStringLiteral("no audio captured"));
        return;
    }
    const QByteArray wav = f.readAll();
    f.close();
    finishCloneWav(wav);
}

void Bridge::finishCloneWav(const QByteArray &wav)
{
    m_voiceClipBytes = wav;
    m_voiceClipFormat = QStringLiteral("wav");
    m_voiceClipSource = QStringLiteral("record");
    setVoiceCloneState(QStringLiteral("idle"));
    if (m_voiceClipBytes.size() < 256) { // empty/aborted capture
        m_voiceClipBytes.clear();
        emit errorOccurred(QStringLiteral("recording too short"));
        return;
    }
    emit voiceClipCaptured(int(m_voiceClipBytes.size()), m_voiceClipFormat);
}

void Bridge::loadVoiceClipFromFile(const QString &fileUrl)
{
    QString path = fileUrl;
    if (path.startsWith(QStringLiteral("file://")))
        path = QUrl(fileUrl).toLocalFile();
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) {
        emit errorOccurred(QStringLiteral("can't read that audio file"));
        return;
    }
    m_voiceClipBytes = f.readAll();
    f.close();
    const QString ext = QFileInfo(path).suffix().toLower();
    m_voiceClipFormat = ext.isEmpty() ? QStringLiteral("wav") : ext;
    m_voiceClipSource = QStringLiteral("upload");
    if (m_voiceClipBytes.isEmpty()) {
        emit errorOccurred(QStringLiteral("that audio file is empty"));
        return;
    }
    emit voiceClipCaptured(int(m_voiceClipBytes.size()), m_voiceClipFormat);
}

void Bridge::saveVoiceClone(const QString &name, bool clean)
{
    if (name.trimmed().isEmpty()) {
        emit voiceCloneResult(false, QStringLiteral("Give the voice a name first."));
        return;
    }
    if (m_voiceClipBytes.isEmpty()) {
        emit voiceCloneResult(false, QStringLiteral("Record or upload a clip first."));
        return;
    }
    setVoiceCloneState(QStringLiteral("saving"));
    QVariantMap params;
    params.insert(QStringLiteral("name"), name.trimmed());
    params.insert(QStringLiteral("audio_b64"), QString::fromLatin1(m_voiceClipBytes.toBase64()));
    params.insert(QStringLiteral("format"),
                  m_voiceClipFormat.isEmpty() ? QStringLiteral("wav") : m_voiceClipFormat);
    params.insert(QStringLiteral("clean"), clean);
    params.insert(QStringLiteral("source"), m_voiceClipSource);
    request(QStringLiteral("voice.create_clone"), params);
}

void Bridge::setDefaultVoice(const QString &voiceId)
{
    if (voiceId.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("voice"), voiceId);
    request(QStringLiteral("voice.set_default"), params);
}

void Bridge::deleteVoiceClone(const QString &id)
{
    if (id.isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    request(QStringLiteral("voice.delete_clone"), params);
}

void Bridge::renameVoiceClone(const QString &id, const QString &name)
{
    if (id.isEmpty() || name.trimmed().isEmpty())
        return;
    QVariantMap params;
    params.insert(QStringLiteral("id"), id);
    params.insert(QStringLiteral("name"), name.trimmed());
    request(QStringLiteral("voice.rename_clone"), params);
}

void Bridge::previewVoice(const QString &voiceId)
{
    QVariantMap params;
    params.insert(QStringLiteral("voice"), voiceId);
    request(QStringLiteral("voice.preview_clone"), params);
}

void Bridge::voiceSpeak(const QString &text)
{
    // Chat "Speak replies" path: enqueue and let pumpTtsRequests serialize so
    // replies never overlap or jump order (one request in flight at a time).
    if (text.trimmed().isEmpty())
        return;
    m_ttsReqQueue.append(TtsReq{text.trimmed(), /*voiceMode=*/false, m_sessionId});
    pumpTtsRequests();
}

// ---- Voice MODE (QtMultimedia capture + playback, orb state) ----------------

void Bridge::setVoiceState(const QString &s)
{
    if (m_voiceState == s)
        return;
    m_voiceState = s;
    emit voiceStateChanged();
}

void Bridge::ensureVoiceSession()
{
    if (!m_connected || !m_voiceSessionId.isEmpty() || m_voiceOpening)
        return;
    m_voiceOpening = true;
    request(QStringLiteral("bots.standing"), {{QStringLiteral("id"), QStringLiteral("exec")}},
            QStringLiteral("__voice_conversation__"));
}

void Bridge::loadVoiceWidgets()
{
    if (!m_connected)
        return;
    if (m_voiceSessionId.isEmpty()) {
        ensureVoiceSession();
        return;
    }
    const QVariantMap params{{QStringLiteral("session_id"), m_voiceSessionId},
                             {QStringLiteral("latest_widget"), true},
                             {QStringLiteral("compact"), true}, {QStringLiteral("limit"), 80}};
    request(QStringLiteral("session.history"), params, QStringLiteral("__voice_widgets__:") + m_voiceSessionId);
}

void Bridge::resetVoiceSession()
{
    if (m_voiceSessionId.isEmpty()) {
        ensureVoiceSession();
        return;
    }
    request(QStringLiteral("session.switch_brain"),
            {{QStringLiteral("session_id"), m_voiceSessionId},
             {QStringLiteral("brain"), m_voiceBrain}, {QStringLiteral("model"), m_voiceModel}});
}

QByteArray Bridge::pcmToWav(const QByteArray &pcm, int sampleRate, int channels) const
{
    // Prepend a 44-byte canonical PCM WAV header (RIFF/WAVE, 16-bit, little-endian)
    // to the raw int16 sample data so the daemon's voice.stt sees a valid WAV.
    const int bitsPerSample = 16;
    const int byteRate = sampleRate * channels * (bitsPerSample / 8);
    const int blockAlign = channels * (bitsPerSample / 8);
    const quint32 dataSize = static_cast<quint32>(pcm.size());
    const quint32 chunkSize = 36 + dataSize;

    QByteArray hdr;
    QBuffer buf(&hdr);
    buf.open(QIODevice::WriteOnly);
    QDataStream ds(&buf);
    ds.setByteOrder(QDataStream::LittleEndian);

    auto wr4 = [&](const char *tag) { buf.write(tag, 4); };
    wr4("RIFF");
    ds << chunkSize;
    wr4("WAVE");
    wr4("fmt ");
    ds << quint32(16);                       // PCM fmt chunk size
    ds << quint16(1);                        // audio format = PCM
    ds << quint16(channels);
    ds << quint32(sampleRate);
    ds << quint32(byteRate);
    ds << quint16(blockAlign);
    ds << quint16(bitsPerSample);
    wr4("data");
    ds << dataSize;
    buf.close();

    QByteArray out = hdr;
    out.append(pcm);
    return out;
}

void Bridge::startListening()
{
    if (m_listening)
        return;
    // Make sure a session exists so the transcribed turn has somewhere to land.
    ensureVoiceSession();

    QAudioFormat fmt;
    fmt.setSampleRate(16000);
    fmt.setChannelCount(1);
    fmt.setSampleFormat(QAudioFormat::Int16);

    const QAudioDevice dev = QMediaDevices::defaultAudioInput();
    if (dev.isNull()) {
        emit errorOccurred(QStringLiteral("no audio input device for voice mode"));
        return;
    }
    if (m_audioSource) {
        m_audioSource->deleteLater();
        m_audioSource = nullptr;
        m_voiceIo = nullptr;
    }
    m_audioSource = new QAudioSource(dev, fmt, this);
    m_voicePcm.clear();
    // Pull mode: read available bytes on readyRead into the accumulator buffer.
    m_voiceIo = m_audioSource->start();
    if (!m_voiceIo) {
        emit errorOccurred(QStringLiteral("failed to start audio capture"));
        m_audioSource->deleteLater();
        m_audioSource = nullptr;
        return;
    }
    connect(m_voiceIo, &QIODevice::readyRead, this, [this]() {
        if (m_voiceIo)
            m_voicePcm.append(m_voiceIo->readAll());
    });
    m_listening = true;
    setVoiceState(QStringLiteral("listening"));
}

void Bridge::stopListening()
{
    if (!m_listening)
        return;
    m_listening = false;
    if (m_audioSource) {
        // Drain any final buffered samples before stopping.
        if (m_voiceIo)
            m_voicePcm.append(m_voiceIo->readAll());
        m_audioSource->stop();
        m_audioSource->deleteLater();
        m_audioSource = nullptr;
        m_voiceIo = nullptr;
    }
    if (m_voicePcm.size() < 1024) {   // too short — likely a stray tap
        setVoiceState(QStringLiteral("idle"));
        m_voicePcm.clear();
        return;
    }
    const QByteArray wav = pcmToWav(m_voicePcm, 16000, 1);
    m_voicePcm.clear();

    setVoiceState(QStringLiteral("thinking"));
    m_voiceModeStt = true;
    QVariantMap params;
    params.insert(QStringLiteral("audio_b64"), QString::fromLatin1(wav.toBase64()));
    params.insert(QStringLiteral("mime"), QStringLiteral("audio/wav"));
    request(QStringLiteral("voice.stt"), params, QStringLiteral("__voicemode__"));
}

// ---- Hands-free conversation (continuous listen, energy VAD) ----------------

void Bridge::startConversation()
{
    if (m_handsFree)
        return;
    ensureVoiceSession();

    // Capture via pw-record streaming raw s16 mono 16k to stdout — the proven
    // PipeWire path the chat mic uses (Qt's QAudioSource does not capture on this
    // PipeWire setup, which is why voice mode "heard nothing" while chat dictation
    // worked). We strip the leading 44-byte WAV header, then feed PCM to the VAD.
    // Where pw-record doesn't exist (Windows/WASAPI, non-PipeWire boxes) we
    // capture the same s16 mono 16k stream with Qt Multimedia instead — raw PCM,
    // no header to skip — and feed it to the SAME VAD.
    if (!voiceAvailable()) {
        emit errorOccurred(QStringLiteral("no microphone found; voice mode unavailable"));
        return;
    }
    if (m_voiceProc) {
        m_voiceProc->kill();
        m_voiceProc->deleteLater();
        m_voiceProc = nullptr;
    }
    m_voicePcm.clear();
    if (!hasExecutable(QStringLiteral("pw-record"))) {
        QAudioFormat fmt;
        fmt.setSampleRate(16000);
        fmt.setChannelCount(1);
        fmt.setSampleFormat(QAudioFormat::Int16);
        const QAudioDevice dev = QMediaDevices::defaultAudioInput();
        if (dev.isNull()) {
            emit errorOccurred(QStringLiteral("no audio input device for voice mode"));
            return;
        }
        if (m_audioSource) {
            m_audioSource->deleteLater();
            m_audioSource = nullptr;
            m_voiceIo = nullptr;
        }
        m_audioSource = new QAudioSource(dev, fmt, this);
        m_voiceIo = m_audioSource->start();
        if (!m_voiceIo) {
            emit errorOccurred(QStringLiteral("failed to start audio capture for voice mode"));
            m_audioSource->deleteLater();
            m_audioSource = nullptr;
            return;
        }
        connect(m_voiceIo, &QIODevice::readyRead, this, [this]() {
            if (!m_voiceIo)
                return;
            const QByteArray chunk = m_voiceIo->readAll();
            if (!chunk.isEmpty())
                handsFreeFeed(chunk);
        });
    } else {
        m_pwHeaderSkip = 44;
        m_voiceProc = new QProcess(this);
        connect(m_voiceProc, &QProcess::readyReadStandardOutput, this, [this]() {
            if (!m_voiceProc)
                return;
            QByteArray chunk = m_voiceProc->readAllStandardOutput();
            if (m_pwHeaderSkip > 0) {
                const int drop = qMin(m_pwHeaderSkip, int(chunk.size()));
                chunk.remove(0, drop);
                m_pwHeaderSkip -= drop;
            }
            if (!chunk.isEmpty())
                handsFreeFeed(chunk);
        });
        QStringList args;
        args << QStringLiteral("--rate") << QStringLiteral("16000")
             << QStringLiteral("--channels") << QStringLiteral("1")
             << QStringLiteral("--format") << QStringLiteral("s16")
             << QStringLiteral("-");  // stream to stdout
        m_voiceProc->start(QStringLiteral("pw-record"), args);
        if (!m_voiceProc->waitForStarted(1500)) {
            emit errorOccurred(QStringLiteral("failed to start pw-record for voice mode"));
            m_voiceProc->deleteLater();
            m_voiceProc = nullptr;
            return;
        }
    }
    m_handsFree = true;
    m_vadSpeech = false;
    m_vadPaused = false;
    m_vadSilenceBytes = 0;
    m_vadSpeechBytes = 0;
    if (!m_vadWatchdog) {
        m_vadWatchdog = new QTimer(this);
        m_vadWatchdog->setSingleShot(true);
        connect(m_vadWatchdog, &QTimer::timeout, this, [this]() {
            // No TTS within the window (silent / tool-only turn) — listen again.
            if (m_handsFree && m_vadPaused)
                resumeListening();
        });
    }
    emit handsFreeChanged();
    setVoiceState(QStringLiteral("listening"));
}

void Bridge::stopConversation()
{
    if (!m_handsFree)
        return;
    m_handsFree = false;
    m_vadSpeech = false;
    m_vadPaused = false;
    if (m_vadWatchdog)
        m_vadWatchdog->stop();
    if (m_voiceProc) {
        m_voiceProc->kill();
        m_voiceProc->deleteLater();
        m_voiceProc = nullptr;
    }
    if (m_audioSource) {  // Qt Multimedia capture (the no-pw-record path)
        m_audioSource->stop();
        m_audioSource->deleteLater();
        m_audioSource = nullptr;
        m_voiceIo = nullptr;
    }
    // Ending the conversation (Space / leaving the page) is a barge-in: drop any
    // queued utterances AND pending requests, and silence the player so Jarvis
    // doesn't keep talking.
    m_ttsQueue.clear();
    m_ttsReqQueue.clear();
    m_ttsReqInFlight = false;
    m_ttsPlaying = false;
    if (m_ttsPlayer)
        m_ttsPlayer->stop();
    m_voicePcm.clear();
    if (m_voiceLevel != 0.0) {
        m_voiceLevel = 0.0;
        emit voiceLevelChanged();
    }
    emit handsFreeChanged();
    setVoiceState(QStringLiteral("idle"));
}

void Bridge::resumeListening()
{
    if (!m_handsFree)
        return;
    if (m_vadWatchdog)
        m_vadWatchdog->stop();
    m_voicePcm.clear();
    m_vadSpeech = false;
    m_vadPaused = false;
    m_vadSilenceBytes = 0;
    m_vadSpeechBytes = 0;
    setVoiceState(QStringLiteral("listening"));
}

void Bridge::handsFreeFeed(const QByteArray &chunk)
{
    // Drop audio while parked (model thinking/speaking) so we never capture Jarvis's
    // own TTS — the chunk was already drained from the device by the caller.
    if (!m_handsFree || m_vadPaused || chunk.isEmpty())
        return;

    // RMS energy over the int16 mono samples — stable (a single transient spikes
    // PEAK and broke silence detection). Calibrated to the DMIC noise floor (~450
    // rms at the gain we set): speech sits well above it, so the END of a sentence
    // is detected in ~0.5s instead of waiting out the max-utterance cap (that was
    // the 30s+ "it took forever to hear me" delay).
    const qint16 *samples = reinterpret_cast<const qint16 *>(chunk.constData());
    const int n = chunk.size() / 2;
    double sumSq = 0.0;
    for (int i = 0; i < n; ++i) {
        const double a = samples[i];
        sumSq += a * a;
    }
    const int rms = n > 0 ? int(qSqrt(sumSq / n)) : 0;

    // Publish the live input level (0..1) so the orb reacts to the user's voice.
    const qreal lvl = qMin(1.0, double(rms) / 7000.0);
    if (qAbs(lvl - m_voiceLevel) > 0.04) {
        m_voiceLevel = lvl;
        emit voiceLevelChanged();
    }

    static const int kSpeechRms = 1400;             // onset (noise floor ~450)
    static const int kSilenceRms = 800;             // below this => silence
    static const qint64 kSilenceBytes = 16000;      // ~0.5s trailing silence => end
    static const qint64 kMinSpeechBytes = 6400;     // ~0.2s voiced => real utterance
    static const qint64 kPrerollBytes = 6400;       // keep ~0.2s before speech starts
    static const qint64 kMaxUtterBytes = 16000 * 2 * 15; // 15s hard cap

    m_voicePcm.append(chunk);

    if (rms >= kSpeechRms) {
        m_vadSpeech = true;
        m_vadSilenceBytes = 0;
        m_vadSpeechBytes += chunk.size();
        if (m_voiceState != QStringLiteral("listening"))
            setVoiceState(QStringLiteral("listening"));
    } else if (m_vadSpeech) {
        if (rms < kSilenceRms)
            m_vadSilenceBytes += chunk.size();   // genuine silence — counts toward end
        else
            m_vadSilenceBytes = 0;               // mid level — still talking
    } else if (m_voicePcm.size() > kPrerollBytes) {
        // Pre-speech: keep only a short pre-roll so silence doesn't bloat the buffer.
        m_voicePcm = m_voicePcm.right(kPrerollBytes);
    }

    const bool endOfUtterance = m_vadSpeech &&
        m_vadSpeechBytes >= kMinSpeechBytes && m_vadSilenceBytes >= kSilenceBytes;
    const bool tooLong = m_vadSpeech && m_voicePcm.size() >= kMaxUtterBytes;
    if (!endOfUtterance && !tooLong)
        return;

    const QByteArray wav = pcmToWav(m_voicePcm, 16000, 1);
    m_voicePcm.clear();
    m_vadSpeech = false;
    m_vadSilenceBytes = 0;
    m_vadSpeechBytes = 0;
    m_vadPaused = true;                  // park capture until the reply is spoken
    setVoiceState(QStringLiteral("thinking"));
    m_voiceModeStt = true;
    QVariantMap params;
    params.insert(QStringLiteral("audio_b64"), QString::fromLatin1(wav.toBase64()));
    params.insert(QStringLiteral("mime"), QStringLiteral("audio/wav"));
    request(QStringLiteral("voice.stt"), params, QStringLiteral("__voicemode__"));
    if (m_vadWatchdog)
        m_vadWatchdog->start(20000);     // resume if no TTS arrives within 20s
}

void Bridge::speak(const QString &text)
{
    // Voice-mode path: enqueue and serialize. One assistant turn arrives as
    // several `message` events; queuing the REQUESTS (one in flight at a time)
    // guarantees their audio is appended — and so played — in strict order, and
    // the single shared player guarantees no two clips ever overlap.
    if (text.trimmed().isEmpty())
        return;
    m_ttsReqQueue.append(TtsReq{text.trimmed(), /*voiceMode=*/true, m_sessionId});
    pumpTtsRequests();
}

void Bridge::pumpTtsRequests()
{
    // Send the next queued TTS request only when none is in flight, so responses
    // (and thus the appended audio clips) arrive in strict request order.
    if (m_ttsReqInFlight || m_ttsReqQueue.isEmpty())
        return;
    const TtsReq req = m_ttsReqQueue.takeFirst();
    m_ttsReqInFlight = true;
    m_ttsRequested = true;
    QVariantMap params;
    params.insert(QStringLiteral("text"), req.text);
    if (!req.sessionId.isEmpty())
        params.insert(QStringLiteral("session_id"), req.sessionId);
    params.insert(QStringLiteral("format"), QStringLiteral("mp3"));
    // Voice mode tags __voicemode__ so the reply drives the orb + hands-free
    // resume; the chat "Speak replies" path uses no ctx.
    request(QStringLiteral("voice.tts"), params,
            req.voiceMode ? QStringLiteral("__voicemode__") : QString());
}

// Resolve a stored output-sink id to a QAudioDevice (empty/unknown => default).
static QAudioDevice resolveTtsOutput(const QByteArray &id)
{
    if (id.isEmpty())
        return QMediaDevices::defaultAudioOutput();
    const auto devs = QMediaDevices::audioOutputs();
    for (const QAudioDevice &d : devs)
        if (d.id() == id)
            return d;
    return QMediaDevices::defaultAudioOutput();
}

QVariantList Bridge::audioOutputs() const
{
    QVariantList out;
    const QByteArray defId = QMediaDevices::defaultAudioOutput().id();
    const auto devs = QMediaDevices::audioOutputs();
    for (int i = 0; i < devs.size(); ++i) {
        QVariantMap m;
        m.insert(QStringLiteral("index"), i);
        m.insert(QStringLiteral("name"), devs[i].description());
        m.insert(QStringLiteral("isDefault"), devs[i].id() == defId);
        out.append(m);
    }
    return out;
}

void Bridge::setTtsOutput(int index)
{
    const auto devs = QMediaDevices::audioOutputs();
    m_ttsDeviceId = (index >= 0 && index < devs.size()) ? devs[index].id() : QByteArray();
    // Apply live if a player already exists; otherwise it's used on next creation.
    if (m_ttsOutput)
        m_ttsOutput->setDevice(resolveTtsOutput(m_ttsDeviceId));
}

void Bridge::ensureTtsPlayer()
{
    if (m_ttsPlayer)
        return;
    m_ttsPlayer = new QMediaPlayer(this);
    m_ttsOutput = new QAudioOutput(resolveTtsOutput(m_ttsDeviceId), this);
    m_ttsOutput->setVolume(1.0);
    m_ttsPlayer->setAudioOutput(m_ttsOutput);
    // Surface playback failures (missing codec/route) instead of silent no-sound.
    // A clip that fails to decode would never reach EndOfMedia, so the queue would
    // stall — drop the whole pending reply and recover (resume listening / idle).
    connect(m_ttsPlayer, &QMediaPlayer::errorOccurred, this,
            [this](QMediaPlayer::Error err, const QString &errStr) {
        if (err == QMediaPlayer::NoError)
            return;
        qWarning("Bridge: TTS playback error %d: %s", int(err), qPrintable(errStr));
        m_ttsQueue.clear();
        m_ttsPlaying = false;
        emit voiceSpeaking(false);
        if (m_handsFree)
            resumeListening();
        else if (m_voiceState == QStringLiteral("speaking"))
            setVoiceState(QStringLiteral("idle"));
    });
    // Advance the queue when a clip plays to its natural END. We key off
    // EndOfMedia (not StoppedState) so that swapping in the next clip's source —
    // which transiently passes through Stopped — never looks like "done speaking".
    connect(m_ttsPlayer, &QMediaPlayer::mediaStatusChanged, this,
            [this](QMediaPlayer::MediaStatus st) {
        if (st == QMediaPlayer::EndOfMedia)
            playNextTtsClip();
    });
}

void Bridge::playTtsAudio(const QByteArray &audio, const QString &mime)
{
    if (audio.isEmpty())
        return;
    // Queue, don't interrupt. One assistant turn can produce several `message`
    // events (each its own voice.tts reply), and their audio can arrive while a
    // previous clip is still playing. Append and let playNextTtsClip drain the
    // queue one utterance at a time so sentences never cut each other off / overlap.
    m_ttsQueue.append(TtsClip{audio, mime});
    if (!m_ttsPlaying)
        playNextTtsClip();
}

void Bridge::playNextTtsClip()
{
    if (m_ttsQueue.isEmpty()) {
        // Whole reply spoken. Transition out of "speaking" exactly ONCE here, after
        // the last clip — not after every clip — so hands-free doesn't resume
        // listening mid-reply (which would also let us capture our own TTS tail).
        m_ttsPlaying = false;
        emit voiceSpeaking(false);
        if (m_handsFree)
            resumeListening();
        else if (m_voiceState == QStringLiteral("speaking"))
            setVoiceState(QStringLiteral("idle"));
        return;
    }
    const TtsClip clip = m_ttsQueue.takeFirst();

    QString base = QStandardPaths::writableLocation(QStandardPaths::TempLocation);
    if (base.isEmpty())
        base = QDir::tempPath();
    const QString ext = (clip.mime.contains(QStringLiteral("mpeg"))
                         || clip.mime.contains(QStringLiteral("mp3")))
                            ? QStringLiteral(".mp3") : QStringLiteral(".wav");
    // Ping-pong two temp paths so we never rewrite the file the player may still be
    // releasing from the clip that just ended.
    m_ttsTmpSeq ^= 1;
    m_ttsTmpPath = base + QStringLiteral("/jarvis_voicemode_tts")
                   + QString::number(m_ttsTmpSeq) + ext;
    QFile out(m_ttsTmpPath);
    if (!out.open(QIODevice::WriteOnly)) {
        // Couldn't stage this clip — skip it rather than stall the rest of the reply.
        playNextTtsClip();
        return;
    }
    out.write(clip.audio);
    out.close();

    ensureTtsPlayer();
    m_ttsPlaying = true;
    m_ttsOutput->setVolume(1.0);
    setVoiceState(QStringLiteral("speaking"));
    emit voiceSpeaking(true);
    m_ttsPlayer->setSource(QUrl::fromLocalFile(m_ttsTmpPath));
    m_ttsPlayer->play();
}

// ---- In-app browser (per-session engine bridge) ----------------------------

void Bridge::setCoworkerBrowserEndpoint(int port, const QString &bearer)
{
    if (m_browserPort == port && m_browserBearer == bearer)
        return;
    m_browserPort = port;
    m_browserBearer = bearer;
    ++m_browserEndpointGeneration;
    m_browserShotPending = false;
    m_browserStatusPending = false;
    emit browserReadyChanged();
}

void Bridge::refreshCoworkerBrowser()
{
    if (!m_connected || m_remoteMode || m_coworkerSessionId.isEmpty())
        return;
    request(QStringLiteral("agent_desktop.info"),
            {{QStringLiteral("session_id"), m_coworkerSessionId},
             {QStringLiteral("viewing"), m_pageScope == m_coworkerSessionId}},
            QStringLiteral("__browserdesk__:") + m_coworkerSessionId);
}

void Bridge::engineBrowserCall(const QString &tag, const QVariantMap &body)
{
    if (!browserReady()) return;
    const bool shot = tag == QStringLiteral("screenshot");
    const bool status = tag == QStringLiteral("status");
    if ((shot && m_browserShotPending) || (status && m_browserStatusPending)) return;
    m_browserShotPending |= shot;
    m_browserStatusPending |= status;
    const QString session = m_sessionId;
    QVariantMap arguments = body;
    if (m_browserTabId >= 0 && tag != QStringLiteral("tabs") && tag != QStringLiteral("tab_new") && !arguments.contains(QStringLiteral("tab_id")))
        arguments.insert(QStringLiteral("tab_id"), m_browserTabId);
    callWith(QStringLiteral("desktop.browser"),
             {{QStringLiteral("session_id"), session}, {QStringLiteral("operation"), tag},
              {QStringLiteral("arguments"), arguments}},
             [this, session, tag, shot, status](bool ok, const QVariantMap &result, const QString &error) {
        if (session != m_sessionId) return;
        if (shot) m_browserShotPending = false;
        if (status) m_browserStatusPending = false;
        if (!ok) { emit browserRequestFailed(tag, error); return; }
        if (shot) {
            const auto image = result.value(QStringLiteral("image_b64")).toString();
            if (image.isEmpty()) emit browserRequestFailed(tag, QStringLiteral("The browser returned no image."));
            else emit browserShot(image);
        } else if (tag == QStringLiteral("tabs")) {
            emit browserTabsReady(result.value(QStringLiteral("tabs")).toList());
        } else if (tag == QStringLiteral("snapshot")) {
            emit browserSnapshotReady(result.value(QStringLiteral("nodes")).toList());
        } else {
            emit browserStatusReady(result.value(QStringLiteral("url")).toString(),
                result.value(QStringLiteral("title")).toString(),
                result.value(QStringLiteral("can_back")).toBool(), result.value(QStringLiteral("can_forward")).toBool());
            if (!status) { browserStatus(); browserScreenshot(); browserOperation(QStringLiteral("tabs")); }
        }
    });
}

void Bridge::personalDesktopCall(const QString &method, const QString &botId, const QVariantMap &arguments)
{
    if (!method.startsWith(QStringLiteral("desktop.takeover.")) && method != QStringLiteral("desktop.input") && method != QStringLiteral("desktop.apps")) return;
    QVariantMap params = arguments;
    if (!botId.isEmpty()) params.insert(QStringLiteral("bot_id"), botId);
    else if (!params.contains(QStringLiteral("session_id"))) params.insert(QStringLiteral("session_id"), m_sessionId);
    callWith(method, params, [this, method, botId](bool ok, const QVariantMap &result, const QString &error) {
        emit personalDesktopResult(botId, method, result, ok ? QString() : error);
    });
}

void Bridge::browserOperation(const QString &operation, const QVariantMap &arguments)
{
    if (operation == QStringLiteral("tab_activate"))
        m_browserTabId = arguments.value(QStringLiteral("tab_id"), -1).toInt();
    if (operation == QStringLiteral("tab_close") || operation == QStringLiteral("tab_new")) m_browserTabId = -1;
    engineBrowserCall(operation, arguments);
}

void Bridge::browserStatus()
{
    engineBrowserCall(QStringLiteral("status"), {});
}

void Bridge::browserNavigate(const QString &url)
{
    QVariantMap b;
    b.insert(QStringLiteral("url"), url.trimmed());
    engineBrowserCall(QStringLiteral("navigate"), b);
}

void Bridge::browserBack()    { engineBrowserCall(QStringLiteral("back"), {}); }
void Bridge::browserForward() { engineBrowserCall(QStringLiteral("forward"), {}); }
void Bridge::browserReload()  { engineBrowserCall(QStringLiteral("reload"), {}); }
void Bridge::browserScreenshot() { engineBrowserCall(QStringLiteral("screenshot"), {}); }
void Bridge::browserSnapshot()   { engineBrowserCall(QStringLiteral("snapshot"), {}); }

void Bridge::browserClick(const QString &ref)
{
    if (ref.isEmpty())
        return;
    QVariantMap b;
    b.insert(QStringLiteral("ref"), ref);
    engineBrowserCall(QStringLiteral("click"), b);
}

// ---- Sub-agent tree --------------------------------------------------------

void Bridge::loadSubAgentTree()
{
    // Reuse session.list; the response handler builds the tree and emits it.
    request(QStringLiteral("session.list"), {}, QStringLiteral("__subtree__"));
}

QVariantList Bridge::buildSubAgentTree(const QVariantList &sessions) const
{
    // Index sessions by id and collect children by parent_session_id.
    QHash<QString, QVariantMap> byId;
    QHash<QString, QStringList> children;
    QStringList roots;
    QStringList order;   // preserve daemon order for stable rendering

    for (const QVariant &v : sessions) {
        const QVariantMap s = v.toMap();
        const QString id = s.value(QStringLiteral("id")).toString();
        if (id.isEmpty())
            continue;
        byId.insert(id, s);
        order << id;
        const QString parent = s.value(QStringLiteral("parent_session_id")).toString();
        if (parent.isEmpty())
            roots << id;
        else
            children[parent] << id;
    }
    // A child whose parent isn't in the list is treated as a root too.
    for (const QString &id : order) {
        const QString parent = byId.value(id).value(QStringLiteral("parent_session_id")).toString();
        if (!parent.isEmpty() && !byId.contains(parent) && !roots.contains(id))
            roots << id;
    }

    QVariantList rows;
    // Depth-first walk preserving order.
    QList<QPair<QString, int>> stack;
    // Push roots in reverse so the first root is processed first.
    for (int i = roots.size() - 1; i >= 0; --i)
        stack.append(qMakePair(roots[i], 0));
    QSet<QString> seen;
    while (!stack.isEmpty()) {
        const QPair<QString, int> top = stack.takeLast();
        const QString id = top.first;
        const int depth = top.second;
        if (seen.contains(id))
            continue;
        seen.insert(id);
        const QVariantMap s = byId.value(id);
        QVariantMap row;
        row.insert(QStringLiteral("id"), id);
        row.insert(QStringLiteral("title"), s.value(QStringLiteral("title")));
        row.insert(QStringLiteral("brain"), s.value(QStringLiteral("brain")));
        row.insert(QStringLiteral("profile"), s.value(QStringLiteral("profile")));
        row.insert(QStringLiteral("agent"), s.value(QStringLiteral("agent")));
        // Session JSON carries "state" (starting/running/idle/done/error) — expose
        // it as "status" for the tree + the subagents pop-out.
        row.insert(QStringLiteral("status"), s.value(QStringLiteral("state")));
        row.insert(QStringLiteral("depth"), depth);
        row.insert(QStringLiteral("parent"), s.value(QStringLiteral("parent_session_id")));
        row.insert(QStringLiteral("updated"), s.value(QStringLiteral("updated")));
        row.insert(QStringLiteral("standing_bot_id"), s.value(QStringLiteral("standing_bot_id")));
        row.insert(QStringLiteral("parent_bot"), byId.value(s.value(QStringLiteral("parent_session_id")).toString())
                                                     .value(QStringLiteral("standing_bot_id")));
        rows << row;
        const QStringList kids = children.value(id);
        for (int i = kids.size() - 1; i >= 0; --i)
            stack.append(qMakePair(kids[i], depth + 1));
    }
    return rows;
}

// ---- COMPUTER page ---------------------------------------------------------

void Bridge::setDriving(bool d)
{
    qInfo().noquote() << "[jarvis-bridge] setDriving(" << d << ") — overlay should"
                      << (d ? "SPAWN on every monitor" : "drop");
    if (m_driving == d)
        return;
    m_driving = d;
    emit drivingChanged();
    // Keep the pointer-bus tail running always (started in the ctor) so the overlay
    // can AUTO-ARM the moment the agent touches the real screen (which="real"),
    // not only during an explicit take-over. Manual setDriving(false) clears the
    // auto-arm flag so a later real-pointer event can re-arm cleanly.
    if (!d)
        m_drivingAutoArmed = false;
    startPointerTail();
}

void Bridge::setMirroring(bool m)
{
    if (m_mirroring == m)
        return;
    m_mirroring = m;
    emit mirroringChanged();
}

void Bridge::setHasAgentDesktop(bool v)
{
    if (m_hasAgentDesktop == v)
        return;
    m_hasAgentDesktop = v;
    emit hasAgentDesktopChanged();
}

void Bridge::refreshAgentDesktop()
{
    // No session, or not connected → nothing to mirror.
    if (m_sessionId.isEmpty() || m_socket->state() != QAbstractSocket::ConnectedState) {
        setHasAgentDesktop(false);
        return;
    }
    if (m_remoteMode && m_mirroring)
        refreshRemoteMirror();
    QVariantMap params;
    params.insert(QStringLiteral("session_id"), m_sessionId);
    if (!m_remoteMode && m_pageScope == m_sessionId)
        params.insert(QStringLiteral("viewing"), true);
    // Tag the request with the session it's for, so a late/out-of-order reply
    // that lands AFTER the user switched sessions can be dropped instead of
    // repainting the peek/mirror with the WRONG session's nested desktop.
    request(QStringLiteral("agent_desktop.info"), params,
            QStringLiteral("__agentdesk__:") + m_sessionId);
}

void Bridge::setCoworkerSessionId(const QString &id)
{
    if (m_coworkerSessionId == id)
        return;
    setCoworkerBrowserEndpoint(0, {});
    m_coworkerSessionId = id;
    emit coworkerSessionIdChanged();
    refreshCoworkerBrowser();
    syncSubscriptions();   // (un)subscribe the COMPUTER page's co-worker session
}

void Bridge::startCoworker(const QString &brain, const QString &model)
{
    QVariantMap params;
    params.insert(QStringLiteral("profile"), QStringLiteral("coworker"));
    // Omit brain when unspecified so the daemon applies its configured default_brain.
    if (!brain.isEmpty())
        params.insert(QStringLiteral("brain"), brain);
    params.insert(QStringLiteral("target"), QStringLiteral("agent"));
    if (!model.isEmpty())
        params.insert(QStringLiteral("model"), model);
    // Tag the request so the response handler knows to wire up the co-worker
    // session + auto-start the agent-desktop mirror.
    m_pendingSessionCreateApproval.clear();
    m_pendingSessionCreateContext.clear();
    m_creatingSession = true;
    request(QStringLiteral("session.create"), params, QStringLiteral("coworker:agent"));
}

void Bridge::stopCoworker()
{
    mirrorStop();
    if (!m_coworkerSessionId.isEmpty()) {
        QVariantMap params;
        params.insert(QStringLiteral("session_id"), m_coworkerSessionId);
        request(QStringLiteral("session.cancel"), params);
    }
    setCoworkerSessionId(QString());
}

void Bridge::takeOver(const QString &brain, const QString &model)
{
    QVariantMap params;
    params.insert(QStringLiteral("profile"), QStringLiteral("coworker"));
    // Omit brain when unspecified so the daemon applies its configured default_brain.
    if (!brain.isEmpty())
        params.insert(QStringLiteral("brain"), brain);
    params.insert(QStringLiteral("target"), QStringLiteral("real"));
    if (!model.isEmpty())
        params.insert(QStringLiteral("model"), model);
    // target="real" is approval/biometric gated by the daemon; the driving flag
    // only flips once the daemon confirms via a driving.state event.
    m_pendingSessionCreateApproval.clear();
    m_pendingSessionCreateContext.clear();
    m_creatingSession = true;
    request(QStringLiteral("session.create"), params, QStringLiteral("coworker:real"));
}

void Bridge::releaseScreen()
{
    // Tell the daemon to end the take-over; optimistically drop the overlay so the
    // user is never left with a stuck banner if the daemon is slow to confirm.
    QVariantMap params;
    if (!m_sessionId.isEmpty())
        params.insert(QStringLiteral("session_id"), m_sessionId);
    request(QStringLiteral("session.set_target"), params);   // best-effort; daemon may ignore
    setDriving(false);
}

void Bridge::takeOverCancel()
{
    // Esc-to-cancel path (docs/TAKEOVER_UX.md). If this is the screenshot/demo
    // overlay, just stop the demo. Otherwise send control-WS `take_over.cancel`
    // best-effort and flip `driving` false locally so the overlay drops at once.
    if (m_demo) {
        stopDrivingDemo();
        return;
    }
    QVariantMap params;
    if (!m_sessionId.isEmpty())
        params.insert(QStringLiteral("session_id"), m_sessionId);
    // Daemon may not implement this until Wave 5; the unknown_method response is
    // swallowed in handleResponse() so cancelling never toasts an error.
    request(QStringLiteral("take_over.cancel"), params);
    // Esc must TRULY STOP the model acting, not just hide the banner. take_over.cancel
    // only ends the take-over routing; cancel the running turn too so the model stops
    // issuing actions (same path as the chat Stop button).
    cancelSession();
    setDriving(false);
}

// ---- Driving DEMO (screenshot / visual verification) -----------------------

void Bridge::startDrivingDemo()
{
    m_demo = true;
    if (!m_demoTimer) {
        m_demoTimer = new QTimer(this);
        m_demoTimer->setInterval(33);   // ~30 fps fake-pointer animation
        connect(m_demoTimer, &QTimer::timeout, this, &Bridge::tickDrivingDemo);
    }
    m_demoPhase = 0.0;
    m_demoStep = 0;
    m_demoTimer->start();
    // Force the overlay visible without a live take-over. setDriving() would also
    // start the file tail; for the demo we drive the pointer ourselves, so set the
    // flag directly here (the demo timer is the pointer source).
    if (!m_driving) {
        m_driving = true;
        emit drivingChanged();
    }
    tickDrivingDemo();   // emit an initial position immediately
}

void Bridge::stopDrivingDemo()
{
    if (m_demoTimer)
        m_demoTimer->stop();
    if (m_demo) {
        m_demo = false;
        if (m_driving) {
            m_driving = false;
            emit drivingChanged();
        }
    }
}

void Bridge::tickDrivingDemo()
{
    // A smooth Lissajous-style sweep across the screen so the glowing cursor
    // visibly glides and the halo pulse is easy to read in a screenshot.
    m_demoPhase += 0.045;
    const double nx = 0.5 + 0.34 * std::sin(m_demoPhase);
    const double ny = 0.5 + 0.26 * std::sin(m_demoPhase * 1.7 + 0.6);

    // Fire a "click" roughly twice per loop so the click ripple is exercised.
    QString action = QStringLiteral("move");
    if (m_demoStep > 0 && (m_demoStep % 60) == 0)
        action = QStringLiteral("click");
    ++m_demoStep;

    emit agentPointer(nx, ny, action, QStringLiteral("left"));
    // Also drive the multi-monitor overlay path: sweep the glow across the FULL
    // virtual desktop (all monitors) in global pixels so the demo exercises the
    // same per-output mapping/culling the live take-over uses.
    if (QScreen *primary = QGuiApplication::primaryScreen()) {
        const QRect vd = primary->virtualGeometry();
        const double gx = vd.x() + nx * vd.width();
        const double gy = vd.y() + ny * vd.height();
        emit agentPointerGlobal(gx, gy, action, QStringLiteral("left"));
    }
}

void Bridge::setVideoEndpoint(const QString &baseUrl)
{
    m_videoBase = baseUrl;
}

QString Bridge::videoFrameUrl() const
{
    QString base = m_videoBase;
    if (base.isEmpty())
        base = QStringLiteral("http://127.0.0.1:8810");   // per-session engine default
    if (base.endsWith(QLatin1Char('/')))
        base.chop(1);
    return base + QStringLiteral("/video/frame?which=agent");
}

void Bridge::stopDesktopRelay(const QString &watch)
{
    if (m_connected && !watch.isEmpty())
        request(QStringLiteral("desktop.unwatch"), {{QStringLiteral("watch_id"), watch}}, QStringLiteral("__heartbeat__"));
}

QString Bridge::remoteMirrorSession() const
{
    return m_pageScope == m_coworkerSessionId && !m_coworkerSessionId.isEmpty() ? m_coworkerSessionId : m_sessionId;
}

void Bridge::clearMirrorFrame()
{
    if (m_frameProvider)
        m_frameProvider->clear();
    m_mirrorLastFrame = 0;
    if (std::exchange(m_frameSeq, 0) != 0)
        emit frameReady(0);
}

void Bridge::refreshRemoteMirror()
{
    if (!m_mirroring || !m_connected)
        return;
    const auto now = QDateTime::currentMSecsSinceEpoch();
    const QString session = remoteMirrorSession();
    if (session != m_mirrorRelaySession) {
        stopDesktopRelay(m_mirrorRelayWatch);
        m_mirrorRelayWatch.clear();
        m_mirrorRelaySession = session;
        m_mirrorRelayPending = 0;
        m_mirrorRetryAfter = 0;
        clearMirrorFrame();
    }
    if (m_mirrorLastFrame > 0 && now - m_mirrorLastFrame > 6000) {
        stopDesktopRelay(m_mirrorRelayWatch);
        m_mirrorRelayWatch.clear();
        m_mirrorRetryAfter = now + 1000;
        clearMirrorFrame();
    }
    if (session.isEmpty() || !m_mirrorRelayWatch.isEmpty() || m_mirrorRelayPending || now < m_mirrorRetryAfter)
        return;
    m_mirrorRelayPending = request(QStringLiteral("desktop.watch"), {{QStringLiteral("session_id"), session},
                                                                      {QStringLiteral("width"), m_mirrorWidth},
                                                                      {QStringLiteral("mode"), QStringLiteral("live")}},
                                   QStringLiteral("__deskmirror__"));
}

void Bridge::watchMirror(QObject *viewer, bool on, int width)
{
    if (!viewer) return;
    auto it = m_mirrorViewers.find(viewer);
    if (!on) {
        if (it == m_mirrorViewers.end()) return;
        disconnect(it->destroyed);
        m_mirrorViewers.erase(it);
    } else if (it == m_mirrorViewers.end()) {
        m_mirrorViewers.insert(viewer, {qBound(320, width, 1920),
            connect(viewer, &QObject::destroyed, this, [this, viewer] { watchMirror(viewer, false); })});
    } else {
        it->width = qBound(320, width, 1920);
    }
    int wanted = 320;
    for (const auto &entry : std::as_const(m_mirrorViewers)) wanted = qMax(wanted, entry.width);
    if (wanted != m_mirrorWidth) {
        m_mirrorWidth = wanted;
        stopDesktopRelay(m_mirrorRelayWatch);
        m_mirrorRelayWatch.clear();
        m_mirrorRelayPending = 0; // Late replies release their own watch.
        m_mirrorRetryAfter = 0;
    }
    if (m_mirrorViewers.isEmpty()) mirrorStop();
    else { mirrorStart(); refreshRemoteMirror(); }
}

void Bridge::mirrorStart()
{
    if (m_mirroring)
        return;
    setMirroring(true);
    m_frameTimer->start();
    pollFrame();
}

void Bridge::mirrorStop()
{
    if (!m_mirrorViewers.isEmpty()) return;
    if (!m_mirroring && !m_frameTimer->isActive())
        return;
    m_frameTimer->stop();
    if (m_frameReply) {
        m_frameReply->abort();
        m_frameReply = nullptr;
    }
    stopDesktopRelay(m_mirrorRelayWatch);
    m_mirrorRelayWatch.clear();
    m_mirrorRelaySession.clear();
    m_mirrorRelayPending = 0;
    m_mirrorRetryAfter = 0;
    clearMirrorFrame();
    setMirroring(false);
}

void Bridge::pollFrame()
{
    refreshRemoteMirror();
}

void Bridge::watchBotDesktop(const QString &botId, bool on, bool wake)
{
    if (botId.isEmpty())
        return;
    const QString scope = QStringLiteral("desktop-bot:") + botId;
    auto it = m_botDesks.find(botId);
    if (!on) {
        if (it == m_botDesks.end())
            return;
        if (wake)
            --it->wakeRefs;
        if (--it->refs > 0) {
            it->idleTicks = 0;
            botDeskTick(botId);
            return;
        }
        if (!m_remoteMode)
            removeWidgetViewer(scope);
        if (it->timer) it->timer->deleteLater();
        if (it->reply) it->reply->abort();
        stopDesktopRelay(it->relayWatch);
        if (m_frameProvider) m_frameProvider->clearSlot(QStringLiteral("bot/") + botId);
        const bool wasUp = it->up;
        m_botDesks.erase(it);
        if (wasUp) emit botDesktopChanged(botId, false);
        return;
    }
    if (it != m_botDesks.end()) {
        ++it->refs;
        if (wake) {
            ++it->wakeRefs;
            it->idleTicks = 0;
        }
        botDeskTick(botId);
        return;
    }
    if (!m_remoteMode)
        addWidgetViewer(scope, QStringLiteral("desktop"));
    BotDesk d;
    d.refs = 1;
    d.wakeRefs = wake ? 1 : 0;
    d.timer = new QTimer(this);
    d.timer->setInterval(250);   // ~4 fps per bot: thumbnails + BigView
    connect(d.timer, &QTimer::timeout, this, [this, botId] { botDeskTick(botId); });
    m_botDesks.insert(botId, d);
    m_botDesks[botId].timer->start();
    botDeskTick(botId);
}

bool Bridge::uiVerb(const QString &verb, const QVariantMap &params, const QString &tag)
{
    // Only what the server's own manifest declares; anything else is refused here.
    if (!m_uiVerbs.contains(verb)) {
        emit uiVerbResult(tag, verb, {}, QStringLiteral("not a manifest verb"));
        return false;
    }
    request(verb, params, QStringLiteral("__uiverb__:") + tag);
    return true;
}

bool Bridge::botDesktopUp(const QString &botId) const
{
    auto it = m_botDesks.constFind(botId);
    return it != m_botDesks.constEnd() && it->up;
}

int Bridge::botDesktopSeq(const QString &botId) const
{
    const auto it = m_botDesks.constFind(botId);
    return it != m_botDesks.cend() && it->up ? it->seq : 0;
}

void Bridge::setBotDesktopQuality(const QString &botId, int width, int fps)
{
    auto desk = m_botDesks.find(botId);
    if (desk == m_botDesks.end()) return;
    width = qBound(320, width, 1920);
    fps = qBound(1, fps, 4);
    if (desk->liveWidth == width && desk->liveFps == fps) return;
    desk->liveWidth = width;
    desk->liveFps = fps;
    desk->idleTicks = 0;
    botDeskTick(botId);
}

void Bridge::botDeskTick(const QString &botId)
{
    auto it = m_botDesks.find(botId);
    if (it == m_botDesks.end() || !m_connected || it->relayPending) return;
    const bool stale = it->relayLastFrame > 0 &&
        QDateTime::currentMSecsSinceEpoch() - it->relayLastFrame > 6000;
    if (it->up && stale) {
        it->up = false;
        if (m_frameProvider) m_frameProvider->clearSlot(QStringLiteral("bot/") + botId);
        emit botDesktopChanged(botId, false);
    }
    const bool live = it->wakeRefs > 0;
    const int width = live ? it->liveWidth : 320, fps = live ? it->liveFps : 1;
    if (!it->relayWatch.isEmpty() && it->relayLive == live &&
        it->requestedWidth == width && it->requestedFps == fps && !stale) return;
    stopDesktopRelay(it->relayWatch);
    it->relayWatch.clear();
    if (it->idleTicks++ % 12 != 0) return;
    it->requestedWidth = width;
    it->requestedFps = fps;
    it->relayPending = request(QStringLiteral("desktop.watch"),
        {{QStringLiteral("bot_id"), botId},
         {QStringLiteral("mode"), live ? QStringLiteral("live") : QStringLiteral("thumb")},
         {QStringLiteral("width"), width}, {QStringLiteral("fps"), fps}},
        QStringLiteral("__deskbot__:") + botId);
}

void Bridge::handleDesktopFrame(const QByteArray &payload)
{
    if (!m_connected || !m_frameProvider)
        return;
    const auto frame = jarvis::DesktopFrame::decode(payload);
    if (frame.image.isEmpty())
        return;
    if (frame.watchId == m_mirrorRelayWatch && m_mirroring && remoteMirrorSession() == m_mirrorRelaySession) {
        if (m_frameProvider->setFrame(frame.image)) {
            m_mirrorLastFrame = QDateTime::currentMSecsSinceEpoch();
            emit frameReady(++m_frameSeq);
        }
        return;
    }
    for (auto desk = m_botDesks.begin(); desk != m_botDesks.end(); ++desk) {
        if (desk->relayWatch != frame.watchId)
            continue;
        if (m_frameProvider->setSlotFrame(QStringLiteral("bot/") + desk.key(), frame.image)) {
            desk->relayLastFrame = QDateTime::currentMSecsSinceEpoch();
            if (!desk->up) {
                desk->up = true;
                emit botDesktopChanged(desk.key(), true);
            }
            desk->seq = ++m_botFrameSeq;
            emit botFrameReady(desk.key(), desk->seq);
        }
        return;
    }
}

void Bridge::onFrameReplyFinished(QNetworkReply *reply)
{
    if (!reply)
        return;
    reply->deleteLater();
    if (reply->error() != QNetworkReply::NoError)
        return;   // transient; the timer will retry. No error toast for video.
    const QByteArray body = reply->readAll();
    if (body.isEmpty() || !m_frameProvider)
        return;
    if (m_frameProvider->setFrame(body)) {
        ++m_frameSeq;
        emit frameReady(m_frameSeq);
    }
}

// agent_pointer.jsonl fallback tail ------------------------------------------

void Bridge::startPointerTail()
{
    if (m_pointerWatcher)
        return;
    const QString path = jarvis::dataDir() + QStringLiteral("/agent_pointer.jsonl");
    // Start reading from the end so we only see new pointer events.
    QFileInfo fi(path);
    m_pointerOffset = fi.exists() ? fi.size() : 0;
    m_pointerWatcher = new QFileSystemWatcher(this);
    if (fi.exists())
        m_pointerWatcher->addPath(path);
    // Also watch the directory so we pick the file up when it is first created.
    const QString dir = fi.absolutePath();
    if (QFileInfo::exists(dir))
        m_pointerWatcher->addPath(dir);
    connect(m_pointerWatcher, &QFileSystemWatcher::fileChanged,
            this, &Bridge::readPointerTail);
    connect(m_pointerWatcher, &QFileSystemWatcher::directoryChanged, this,
            [this, path]() {
        if (QFileInfo::exists(path)
            && !m_pointerWatcher->files().contains(path)) {
            m_pointerWatcher->addPath(path);
            readPointerTail();
        }
    });
}

void Bridge::stopPointerTail()
{
    if (!m_pointerWatcher)
        return;
    m_pointerWatcher->deleteLater();
    m_pointerWatcher = nullptr;
    m_pointerOffset = 0;
}

QString Bridge::questionsDir() const
{
    // Must match the engine's ask_bus.py EXACTLY on every OS — see DataPaths.h.
    return jarvis::dataDir() + QStringLiteral("/questions");
}

void Bridge::startQuestionWatch()
{
    const QString dir = questionsDir();
    QDir().mkpath(dir);
    if (!m_questionWatcher) {
        m_questionWatcher = new QFileSystemWatcher(this);
        connect(m_questionWatcher, &QFileSystemWatcher::directoryChanged,
                this, &Bridge::scanQuestions);
    }
    if (!m_questionWatcher->directories().contains(dir))
        m_questionWatcher->addPath(dir);
    scanQuestions();
}

void Bridge::scanQuestions()
{
    const QString dir = questionsDir();
    QDir d(dir);
    const QStringList files = d.entryList({ QStringLiteral("*.json") }, QDir::Files);
    QSet<QString> present;
    for (const QString &fn : files) {
        const QString id = fn.left(fn.size() - 5); // strip ".json"
        present.insert(id);
        if (m_seenQuestions.contains(id))
            continue;
        QFile f(d.filePath(fn));
        if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
            continue;
        const QJsonDocument doc = QJsonDocument::fromJson(f.readAll());
        f.close();
        if (!doc.isObject())
            continue;
        const QJsonObject o = doc.object();
        const QString qid = o.value(QStringLiteral("id")).toString(id);
        const QString question = o.value(QStringLiteral("question")).toString();
        const QString kind = o.value(QStringLiteral("kind")).toString();
        QStringList options;
        for (const QJsonValue &v : o.value(QStringLiteral("options")).toArray())
            options << v.toString();
        m_seenQuestions.insert(id);
        emit agentQuestion(qid, question, options, kind, QString());
    }
    // Forget ids whose files are gone (answered/cleaned) so a recycled id re-fires.
    for (auto it = m_seenQuestions.begin(); it != m_seenQuestions.end();) {
        if (!present.contains(*it))
            it = m_seenQuestions.erase(it);
        else
            ++it;
    }
}

QVariantList Bridge::pendingApprovals() const
{
    QVariantList out;
    for (auto it = m_daemonAsks.cbegin(); it != m_daemonAsks.cend(); ++it) {
        if (it->kind == QStringLiteral("plan"))
            continue; // plans render in their chat
        out.append(QVariantMap{{QStringLiteral("id"), it.key()}, {QStringLiteral("session_id"), it->sessionId},
                               {QStringLiteral("kind"), it->kind}, {QStringLiteral("question"), it->question},
                               {QStringLiteral("card"), it->card}, {QStringLiteral("at"), it->at},
                               {QStringLiteral("waiting"), it->waitingFinger},
                               {QStringLiteral("chat_session_id"), it->chatSessionId},
                               {QStringLiteral("job_title"), it->jobTitle}});
    }
    std::sort(out.begin(), out.end(), [](const QVariant &a, const QVariant &b) {
        return a.toMap().value(QStringLiteral("at")).toLongLong() > b.toMap().value(QStringLiteral("at")).toLongLong();
    });
    return out;
}

QVariantList Bridge::actionHistory() const
{
    QVariantList rows;
    rows.reserve(m_actions.size());
    for (const auto &action : m_actions)
        rows.append(action);
    std::sort(rows.begin(), rows.end(), [](const QVariant &left, const QVariant &right) {
        const auto a = left.toMap(), b = right.toMap();
        const bool waitingA = a.value(QStringLiteral("status")) == QStringLiteral("awaiting_approval");
        const bool waitingB = b.value(QStringLiteral("status")) == QStringLiteral("awaiting_approval");
        if (waitingA != waitingB)
            return waitingA;
        const auto timeA = a.value(QStringLiteral("created_at")).toLongLong();
        const auto timeB = b.value(QStringLiteral("created_at")).toLongLong();
        if (timeA != timeB)
            return timeA > timeB;
        return a.value(QStringLiteral("action_id")).toString() < b.value(QStringLiteral("action_id")).toString();
    });
    return rows;
}

void Bridge::refreshActionHistory()
{
    if (m_connected)
        request(QStringLiteral("action.list"), {});
}

void Bridge::cancelAction(const QString &actionId)
{
    if (m_connected && m_actions.value(actionId).value(QStringLiteral("can_cancel")).toBool())
        request(QStringLiteral("action.cancel"), {{QStringLiteral("action_id"), actionId}});
}

QVariantMap Bridge::cachedAction(const QString &actionId) const
{
    return m_actions.value(actionId, m_inspectedActions.value(actionId));
}

void Bridge::inspectAction(const QString &actionId)
{
    if (!m_connected || actionId.isEmpty() || !cachedAction(actionId).isEmpty() || m_actionInspections.contains(actionId))
        return;
    m_actionInspections.insert(actionId);
    request(QStringLiteral("action.get"), {{QStringLiteral("action_id"), actionId}}, actionId);
}

bool Bridge::updateAction(const QVariantMap &action)
{
    const QString id = action.value(QStringLiteral("action_id")).toString();
    if (id.isEmpty() || action.value(QStringLiteral("status")).toString().isEmpty())
        return false;
    auto it = m_actions.constFind(id);
    if (it != m_actions.cend() &&
        (it.value() == action || it->value(QStringLiteral("updated_at")).toLongLong() >
         action.value(QStringLiteral("updated_at")).toLongLong()))
        return false;
    m_actions.insert(id, action);
    if (m_inspectedActions.contains(id))
        m_inspectedActions.insert(id, action);
    constexpr qsizetype kHistorySize = 200;
    if (m_actions.size() > kHistorySize) {
        const auto rows = actionHistory();
        for (qsizetype i = kHistorySize; i < rows.size(); ++i)
            m_actions.remove(rows.at(i).toMap().value(QStringLiteral("action_id")).toString());
    }
    return true;
}

void Bridge::decideApproval(const QString &approvalId, const QString &choice, const QString &note)
{
    const auto it = m_daemonAsks.find(approvalId);
    if (!m_connected || it == m_daemonAsks.end())
        return;
    const bool allow = choice != QStringLiteral("deny");
    QVariantMap params{{QStringLiteral("session_id"), it->sessionId}, {QStringLiteral("approval_id"), approvalId},
                       {QStringLiteral("decision"), allow ? QStringLiteral("allow") : QStringLiteral("deny")}};
    if (allow && choice != QStringLiteral("once"))
        params.insert(QStringLiteral("scope"), choice);
    if (!note.isEmpty())
        params.insert(QStringLiteral("note"), note);
    if (allow)
        it->waitingFinger = true;  // forwarded to the phone; resolved event removes it
    emit approvalsChanged();
    request(QStringLiteral("approval.respond"), params, QStringLiteral("__approve__:") + approvalId);
}

void Bridge::surfaceDaemonAsk(const QJsonObject &data, bool announce)
{
    const QString id = data.value(QStringLiteral("approval_id")).toString();
    if (id.isEmpty() || m_daemonAsks.contains(id))
        return;
    QStringList options;
    for (const QJsonValue &v : data.value(QStringLiteral("options")).toArray())
        options << v.toString();
    if (options.size() < 2)
        options = {QStringLiteral("Allow"), QStringLiteral("Deny")};
    const QString kind = data.value(QStringLiteral("kind")).toString();
    DaemonAsk ask{data.value(QStringLiteral("session_id")).toString(),
                  options.value(0), options.value(1), kind, {}, {}, data.value(QStringLiteral("question")).toString(),
                  [&]() { qint64 t = data.value(QStringLiteral("created_at")).toVariant().toLongLong();
                          if (t > 0 && t < 100000000000LL) t *= 1000; // seconds -> ms
                          return t > 0 ? t : QDateTime::currentMSecsSinceEpoch(); }(),
                  false};
    // E08.09: a bound policy ask carries the ONE card every surface renders;
    // its choices become the buttons (same labels on Android).
    const QJsonObject card = data.value(QStringLiteral("card")).toObject();
    if (!card.isEmpty()) {
        ask.card = card.toVariantMap();
        options.clear();
        for (const QJsonValue &c : card.value(QStringLiteral("choices")).toArray()) {
            const QString scope = c.toString();
            // A task grant covers only this job and ends within a day: say "job", as every card does.
            const QString label = scope == QStringLiteral("once") ? QStringLiteral("Allow once")
                                  : scope == QStringLiteral("task") ? QStringLiteral("Allow for this job")
                                  : scope == QStringLiteral("standing") ? QStringLiteral("Always allow")
                                                                         : QStringLiteral("Deny");
            options << label;
            ask.labelScope.insert(label, scope);
        }
        ask.allowLabel = QStringLiteral("Allow once");
        ask.denyLabel = QStringLiteral("Deny");
    }
    ask.chatSessionId = data.value(QStringLiteral("chat_session_id")).toString();
    ask.jobTitle = data.value(QStringLiteral("job_title")).toString();
    ask.transcript = data.value(QStringLiteral("chat_transcript")).toBool();
    ask.options = options;
    m_daemonAsks.insert(id, ask);
    emit approvalsChanged();
    if (!announce || ask.transcript)
        return; // transcript-backed asks arrive through session.event / history
    // A job worker's or helper's ask shows in its bot's chat only; opening that
    // chat surfaces it (surfaceQuestions).
    if (!ask.chatSessionId.isEmpty() && !askBelongsToChat(ask.sessionId, ask.chatSessionId, m_sessionId))
        return;
    emitDaemonAsk(id, ask);
}

bool Bridge::askBelongsToChat(const QString &sessionId, const QString &chatSessionId, const QString &openChat)
{
    return !openChat.isEmpty() && (openChat == sessionId || openChat == chatSessionId);
}

void Bridge::emitDaemonAsk(const QString &id, const DaemonAsk &ask)
{
    // "plan" keeps the plan card (Markdown + Request Changes note); every other
    // registry ask is an "approval" card (tap Allow/Deny; no free-text approve).
    emit agentQuestion(id, ask.question, ask.options,
                       ask.kind == QStringLiteral("plan") ? QStringLiteral("plan") : QStringLiteral("approval"),
                       ask.jobTitle);
}

void Bridge::noteOpenQuestion(const QJsonObject &q)
{
    const QString id = q.value(QStringLiteral("question_id")).toString();
    if (id.isEmpty())
        return;
    m_openQuestions.insert(id, q);
    if (q.value(QStringLiteral("session_id")).toString() == m_sessionId)
        surfaceQuestions();
}

void Bridge::surfaceQuestions()
{
    // Oldest first, so a chat with two open questions keeps their order.
    QList<QJsonObject> open;
    for (const QJsonObject &q : std::as_const(m_openQuestions))
        if (q.value(QStringLiteral("session_id")).toString() == m_sessionId &&
            !m_answeringQuestions.contains(q.value(QStringLiteral("question_id")).toString()))
            open << q;
    std::sort(open.begin(), open.end(), [](const QJsonObject &a, const QJsonObject &b) {
        return a.value(QStringLiteral("created_at")).toDouble() < b.value(QStringLiteral("created_at")).toDouble();
    });
    for (const QJsonObject &q : std::as_const(open)) {
        QStringList options;
        for (const QJsonValue &v : q.value(QStringLiteral("options")).toArray())
            options << v.toString();
        emit agentQuestion(q.value(QStringLiteral("question_id")).toString(),
                           q.value(QStringLiteral("question")).toString(), options, QString(),
                           q.value(QStringLiteral("title")).toString());
    }
    // A job worker's or helper's approval that has no transcript card in this
    // chat (an older daemon, or a provider ask): show it in its bot's chat.
    QList<QPair<QString, DaemonAsk>> asks;
    for (auto it = m_daemonAsks.cbegin(); it != m_daemonAsks.cend(); ++it)
        if (!it->transcript && !it->waitingFinger && !it->chatSessionId.isEmpty() &&
            it->chatSessionId != it->sessionId && it->chatSessionId == m_sessionId)
            asks.append({it.key(), it.value()});
    std::sort(asks.begin(), asks.end(), [](const auto &a, const auto &b) { return a.second.at < b.second.at; });
    for (const auto &[id, ask] : std::as_const(asks))
        emitDaemonAsk(id, ask);
}

void Bridge::answerQuestion(const QString &id, const QString &answer)
{
    if (id.isEmpty())
        return;
    // E44.03: a daemon registry ask is answered with a STRUCTURED decision. Only
    // the exact approve button label (options[0]) allows; anything else —
    // the decline button or typed text — is a deny (typed text travels as the
    // note, e.g. present_plan's revision feedback).
    if (const auto it = m_daemonAsks.constFind(id); it != m_daemonAsks.constEnd()) {
        const QString scope = it->labelScope.value(answer);
        const bool allow = scope.isEmpty() ? (answer == it->allowLabel) : scope != QStringLiteral("deny");
        QVariantMap params;
        if (allow && !scope.isEmpty() && scope != QStringLiteral("once"))
            params.insert(QStringLiteral("scope"), scope);
        params.insert(QStringLiteral("session_id"), it->sessionId);
        params.insert(QStringLiteral("approval_id"), id);
        params.insert(QStringLiteral("decision"),
                      allow ? QStringLiteral("allow") : QStringLiteral("deny"));
        if (!allow && answer != it->denyLabel)
            params.insert(QStringLiteral("note"), answer);
        // E10.06: an allow is FORWARDED to the phone by the daemon; keep the ask
        // so the card can wait / resend / take the recovery PIN.
        if (!allow)
            m_daemonAsks.remove(id);
        else
            m_daemonAsks[id].waitingFinger = true;
        emit approvalsChanged();
        request(QStringLiteral("approval.respond"), params, QStringLiteral("__approve__:") + id);
        return;
    }
    if (m_openQuestions.contains(id)) {
        // A talker/worker question: the daemon routes the answer to whoever asked.
        // Stays known until the daemon confirms, so a refusal can bring the card back.
        m_answeringQuestions.insert(id);
        request(QStringLiteral("question.answer"),
                QVariantMap{{QStringLiteral("question_id"), id}, {QStringLiteral("answer"), answer}},
                QStringLiteral("__question_answer__:") + id);
        return;
    }
    QDir d(questionsDir());
    QFile f(d.filePath(id + QStringLiteral(".answer")));
    if (f.open(QIODevice::WriteOnly | QIODevice::Text)) {
        QJsonObject o;
        o.insert(QStringLiteral("answer"), answer);
        f.write(QJsonDocument(o).toJson(QJsonDocument::Compact));
        f.close();
    }
    // Do NOT forget the id here. The question's <id>.json is still on disk until
    // the engine polls, reads the .answer, and unlinks it — and writing .answer
    // fires the directory watcher. If we dropped the id now, that scan would see
    // the still-present .json and re-emit the SAME question as a duplicate card.
    // The scanQuestions() cleanup forgets the id once the engine removes the file.
}

// render_widget file bus (widgets.jsonl) ------------------------------------
//
// The engine appends one compact JSON line per widget; we POLL (a watcher on an
// appended file can miss the change events) every 500ms, tracking the last byte
// offset so we only emit lines that are new since the app started.

QString Bridge::widgetsPath() const
{
    // Must match the engine's widgets_bus.py EXACTLY on every OS — see DataPaths.h.
    return jarvis::dataDir() + QStringLiteral("/widgets.jsonl");
}

void Bridge::startWidgetWatch()
{
    if (m_widgetTimer)
        return;
    // Start from the END so old widgets from a previous run don't replay; only
    // widgets the model renders while this app is open appear on the CANVAS page.
    QFileInfo fi(widgetsPath());
    m_widgetOffset = fi.exists() ? fi.size() : 0;
    m_widgetTimer = new QTimer(this);
    m_widgetTimer->setInterval(500);
    connect(m_widgetTimer, &QTimer::timeout, this, &Bridge::readWidgetTail);
    m_widgetTimer->start();

    // Re-assert active live-widget viewer leases every ~15s so the daemon's TTL
    // (45s) never expires one while a page/popout is still on screen.
    m_viewerHeartbeat = new QTimer(this);
    m_viewerHeartbeat->setInterval(15000);
    connect(m_viewerHeartbeat, &QTimer::timeout, this, [this]() {
        for (auto it = m_widgetViewers.cbegin(); it != m_widgetViewers.cend(); ++it)
            sendWidgetViewing(it.key(), true, it.value());
    });
    m_viewerHeartbeat->start();
}

void Bridge::sendWidgetViewing(const QString &scope, bool active, const QString &kind)
{
    if (scope.isEmpty() || !m_connected)
        return;
    QVariantMap params;
    params.insert(QStringLiteral("scope"), scope);
    params.insert(QStringLiteral("kind"), kind);
    params.insert(QStringLiteral("active"), active);
    request(QStringLiteral("widget.viewing"), params);
}

void Bridge::setPageViewing(const QString &scope, const QString &kind)
{
    // The single "currently visible page" lease. Swapping pages drops the old one
    // and asserts the new one (empty scope == no page lease, e.g. Settings).
    if (scope == m_pageScope) {
        if (!scope.isEmpty()) {
            m_widgetViewers.insert(scope, kind);
            sendWidgetViewing(scope, true, kind); // refresh
        }
        return;
    }
    if (!m_pageScope.isEmpty() && m_pageScope != m_onboardingSession) {
        sendWidgetViewing(m_pageScope, false, m_widgetViewers.value(m_pageScope));
        m_widgetViewers.remove(m_pageScope);
    }
    m_pageScope = scope;
    refreshRemoteMirror();
    if (!scope.isEmpty()) {
        m_widgetViewers.insert(scope, kind);
        sendWidgetViewing(scope, true, kind);
        if (scope == m_sessionId)
            refreshAgentDesktop();
        if (scope == m_coworkerSessionId)
            refreshCoworkerBrowser();
    }
}

void Bridge::addWidgetViewer(const QString &scope, const QString &kind)
{
    if (scope.isEmpty())
        return;
    m_widgetViewers.insert(scope, kind);
    sendWidgetViewing(scope, true, kind);
}

void Bridge::removeWidgetViewer(const QString &scope)
{
    if (scope.isEmpty() || !m_widgetViewers.contains(scope))
        return;
    const QString kind = m_widgetViewers.take(scope);
    sendWidgetViewing(scope, false, kind);
}

void Bridge::replayAllWidgets()
{
    // The Canvas/Widgets tab tails widgets.jsonl from EOF, so a widget rendered
    // before the page opened wouldn't show. Replay the CURRENT canvas set (apply
    // remove/clear, keep the last spec per id) so the page comes back populated.
    QFile f(widgetsPath());
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return;
    QStringList order;
    QHash<QString, QVariantMap> byId;
    while (!f.atEnd()) {
        const QByteArray line = f.readLine().trimmed();
        if (line.isEmpty())
            continue;
        const QJsonDocument d = QJsonDocument::fromJson(line);
        if (!d.isObject())
            continue;
        const QJsonObject o = d.object();
        const QString op = o.value(QStringLiteral("op")).toString();
        QString id = o.value(QStringLiteral("id")).toString();
        if (op == QStringLiteral("clear")) { order.clear(); byId.clear(); continue; }
        if (op == QStringLiteral("remove")) { order.removeAll(id); byId.remove(id); continue; }
        if (!o.contains(QStringLiteral("spec")))
            continue;
        if (id.isEmpty())
            id = o.value(QStringLiteral("ts")).toVariant().toString();
        QString target = o.value(QStringLiteral("target")).toString();
        if (target.isEmpty())
            target = QStringLiteral("canvas");
        QVariantMap widget;
        widget.insert(QStringLiteral("ts"), o.value(QStringLiteral("ts")).toVariant());
        widget.insert(QStringLiteral("title"), o.value(QStringLiteral("title")).toString());
        widget.insert(QStringLiteral("id"), id);
        widget.insert(QStringLiteral("target"), target);
        widget.insert(QStringLiteral("session_id"),
                      o.value(QStringLiteral("session_id")).toString());
        widget.insert(QStringLiteral("spec"), o.value(QStringLiteral("spec")).toVariant());
        if (!byId.contains(id))
            order.append(id);
        byId.insert(id, widget);
    }
    for (const QString &id : order)
        emit widgetRendered(byId.value(id));
}

void Bridge::readWidgetTail()
{
    const QString path = widgetsPath();
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return;
    // Truncation/rotation guard: if the file shrank, restart from the top.
    if (f.size() < m_widgetOffset)
        m_widgetOffset = 0;
    if (!f.seek(m_widgetOffset))
        return;
    const QByteArray chunk = f.readAll();
    m_widgetOffset = f.pos();

    for (const QByteArray &lineRaw : chunk.split('\n')) {
        const QByteArray line = lineRaw.trimmed();
        if (line.isEmpty())
            continue;
        QJsonParseError perr;
        const QJsonDocument d = QJsonDocument::fromJson(line, &perr);
        if (perr.error != QJsonParseError::NoError || !d.isObject())
            continue;
        const QJsonObject o = d.object();
        // Control records: {op:"remove",id} drops one canvas, {op:"clear"} drops
        // all. The bus is append-only, so deletes/clears are markers the desktop
        // replays — keeping the offset-tail poller untouched.
        const QString op = o.value(QStringLiteral("op")).toString();
        if (op == QStringLiteral("remove")) {
            emit widgetRemoved(o.value(QStringLiteral("id")).toString());
            continue;
        }
        if (op == QStringLiteral("clear")) {
            emit widgetsCleared();
            continue;
        }
        if (!o.contains(QStringLiteral("spec")))
            continue;
        // {ts, title, id, spec, target} — spec is a nested object/array; toVariant()
        // converts the whole tree to nested QVariantMap/QVariantList for the QML
        // renderer. `id` lets the CANVAS page replace a card in place on update;
        // older records without an id fall back to "<ts>" (matching the engine's
        // "w<ts>" fallback shape closely enough for dedupe). `target` gates whether
        // it also surfaces in chat/voice (default "canvas" = Canvas tab only).
        const QVariant ts = o.value(QStringLiteral("ts")).toVariant();
        QString id = o.value(QStringLiteral("id")).toString();
        if (id.isEmpty())
            id = ts.toString();
        QString target = o.value(QStringLiteral("target")).toString();
        if (target.isEmpty())
            target = QStringLiteral("canvas");
        QVariantMap widget;
        widget.insert(QStringLiteral("ts"), ts);
        widget.insert(QStringLiteral("title"),
                      o.value(QStringLiteral("title")).toString());
        widget.insert(QStringLiteral("id"), id);
        widget.insert(QStringLiteral("target"), target);
        widget.insert(QStringLiteral("session_id"),
                      o.value(QStringLiteral("session_id")).toString());
        widget.insert(QStringLiteral("spec"),
                      o.value(QStringLiteral("spec")).toVariant());
        emit widgetRendered(widget);
    }
}

void Bridge::replaySessionWidgets(const QString &sessionId)
{
    // Reopening a stored session: re-emit the widgets that session rendered so its
    // chat (and the Canvas) come back instead of staying empty. Scan the whole bus
    // (capped at a few MB), apply remove/clear, keep the LAST spec per id whose
    // session_id matches, then emit them in render order.
    if (sessionId.isEmpty())
        return;
    QFile f(widgetsPath());
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return;
    QStringList order;
    QHash<QString, QVariantMap> byId;
    // Cheap byte pre-filter before the JSON parse: the bus holds EVERY session's
    // renders (live widgets re-render constantly, so it grows large), and fully
    // parsing each line on the GUI thread stalled every session open. A line can
    // only matter if it names this session or is a remove/clear marker.
    const QByteArray sidBytes = sessionId.toUtf8();
    while (!f.atEnd()) {
        const QByteArray line = f.readLine().trimmed();
        if (line.isEmpty())
            continue;
        if (!line.contains(sidBytes) && !line.contains("\"clear\"")
            && !line.contains("\"remove\""))
            continue;
        const QJsonDocument d = QJsonDocument::fromJson(line);
        if (!d.isObject())
            continue;
        const QJsonObject o = d.object();
        const QString op = o.value(QStringLiteral("op")).toString();
        QString id = o.value(QStringLiteral("id")).toString();
        if (op == QStringLiteral("clear")) { order.clear(); byId.clear(); continue; }
        if (op == QStringLiteral("remove")) { order.removeAll(id); byId.remove(id); continue; }
        if (!o.contains(QStringLiteral("spec")))
            continue;
        if (o.value(QStringLiteral("session_id")).toString() != sessionId)
            continue;
        if (id.isEmpty())
            id = o.value(QStringLiteral("ts")).toVariant().toString();
        QString target = o.value(QStringLiteral("target")).toString();
        if (target.isEmpty())
            target = QStringLiteral("canvas");
        QVariantMap widget;
        widget.insert(QStringLiteral("ts"), o.value(QStringLiteral("ts")).toVariant());
        widget.insert(QStringLiteral("title"), o.value(QStringLiteral("title")).toString());
        widget.insert(QStringLiteral("id"), id);
        widget.insert(QStringLiteral("target"), target);
        widget.insert(QStringLiteral("session_id"), sessionId);
        widget.insert(QStringLiteral("spec"), o.value(QStringLiteral("spec")).toVariant());
        if (!byId.contains(id))
            order.append(id);
        byId.insert(id, widget);
    }
    for (const QString &id : order)
        emit widgetRendered(byId.value(id));
}

void Bridge::popOutWidget(const QString &id, const QString &title, const QVariant &spec,
                          const QString &sessionId, const QVariantMap &liveValues, const QVariantMap &draft)
{
    // Package {id,title,spec} and let QML own the standalone Window's lifetime
    // (Main.qml's Instantiator over a ListModel, mirroring the driving-overlay
    // Instantiator-of-Window precedent). The spec is passed straight through as
    // a nested QVariant tree — still DATA, rendered by the safe WidgetRenderer.
    QVariantMap widget;
    widget.insert(QStringLiteral("id"), id);
    widget.insert(QStringLiteral("title"), title);
    widget.insert(QStringLiteral("spec"), spec);
    widget.insert(QStringLiteral("sessionId"), sessionId);
    widget.insert(QStringLiteral("live"), liveValues);
    widget.insert(QStringLiteral("draft"), draft);
    emit spawnStandaloneWidget(widget);
}

void Bridge::watchPoppedWidget(const QString &widgetId, const QString &sessionId, bool watching)
{
    if (widgetId.isEmpty() || sessionId.isEmpty())
        return;
    const QString scope = QStringLiteral("widget:") + widgetId;
    if (watching) {
        m_poppedWidgetSessions.insert(widgetId, sessionId);
        syncSubscriptions(true);
        addWidgetViewer(scope, QStringLiteral("popout"));
    } else {
        m_poppedWidgetSessions.remove(widgetId);
        removeWidgetViewer(scope);
        syncSubscriptions();
    }
}

// ---- Canvas + saved-widget management (file-backed, shared with the engine) --

static QString jarvisDataDir()
{
    // Shared file bus with the engine — resolve identically on every OS (DataPaths.h).
    return jarvis::dataDir();
}

static QString savedWidgetsFile() { return jarvisDataDir() + QStringLiteral("/saved_widgets.json"); }

// Lowercase kebab slug (no QRegularExpression dependency).
static QString slugify(const QString &name)
{
    QString s;
    bool dash = false;
    for (const QChar c : name.toLower()) {
        if (c.isLetterOrNumber()) { s.append(c); dash = false; }
        else if (!dash && !s.isEmpty()) { s.append(QLatin1Char('-')); dash = true; }
    }
    while (s.endsWith(QLatin1Char('-'))) s.chop(1);
    return s.isEmpty() ? (QStringLiteral("w") + QString::number(QDateTime::currentMSecsSinceEpoch())) : s;
}

static QJsonArray readSavedWidgetsArr()
{
    QFile f(savedWidgetsFile());
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return {};
    const QJsonDocument d = QJsonDocument::fromJson(f.readAll());
    if (d.isObject())
        return d.object().value(QStringLiteral("widgets")).toArray();
    if (d.isArray())
        return d.array();
    return {};
}

static bool writeSavedWidgetsArr(const QJsonArray &arr)
{
    if (!QDir().mkpath(jarvisDataDir()))
        return false;
    QJsonObject root;
    root.insert(QStringLiteral("widgets"), arr);
    const QByteArray json = QJsonDocument(root).toJson(QJsonDocument::Indented);
    QSaveFile f(savedWidgetsFile());
    return f.open(QIODevice::WriteOnly) && f.write(json) == json.size() && f.commit();
}

void Bridge::appendWidgetBusRecord(const QJsonObject &record)
{
    const QString path = widgetsPath();
    QDir().mkpath(QFileInfo(path).absolutePath());
    QFile f(path);
    if (f.open(QIODevice::Append | QIODevice::Text)) {
        f.write(QJsonDocument(record).toJson(QJsonDocument::Compact));
        f.write("\n");
        f.close();
    }
}

void Bridge::canvasDelete(const QString &id)
{
    QJsonObject o;
    o.insert(QStringLiteral("ts"), QDateTime::currentMSecsSinceEpoch());
    o.insert(QStringLiteral("op"), QStringLiteral("remove"));
    o.insert(QStringLiteral("id"), id);
    appendWidgetBusRecord(o);
    emit widgetRemoved(id);   // immediate local effect; poller re-emit is idempotent
}

// ---- Home dashboard widget order (user drag/move + model home_move) ---------
QString Bridge::homeOrderPath() const
{
    return jarvis::dataDir() + QStringLiteral("/home_order.json");
}

void Bridge::saveHomeOrder(const QStringList &ids)
{
    const QString path = homeOrderPath();
    QDir().mkpath(QFileInfo(path).absolutePath());
    QJsonArray arr;
    for (const QString &id : ids)
        arr.append(id);
    QFile f(path);
    if (f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        f.write(QJsonDocument(arr).toJson(QJsonDocument::Compact));
        f.close();
    }
}

QStringList Bridge::homeOrder() const
{
    QStringList out;
    QFile f(homeOrderPath());
    if (f.open(QIODevice::ReadOnly)) {
        const QJsonDocument doc = QJsonDocument::fromJson(f.readAll());
        f.close();
        for (const QJsonValue &v : doc.array())
            out << v.toString();
    }
    return out;
}

void Bridge::canvasClear()
{
    QJsonObject o;
    o.insert(QStringLiteral("ts"), QDateTime::currentMSecsSinceEpoch());
    o.insert(QStringLiteral("op"), QStringLiteral("clear"));
    appendWidgetBusRecord(o);
    emit widgetsCleared();
}

void Bridge::refreshSavedWidgets()
{
    const QJsonArray arr = readSavedWidgetsArr();
    QVariantList out;
    for (const QJsonValue &v : arr)
        out.append(v.toObject().toVariantMap());
    emit savedWidgetsListed(out);
}

bool Bridge::saveWidget(const QString &name, const QVariant &spec)
{
    QJsonArray arr = readSavedWidgetsArr();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const QJsonValue specV = QJsonValue::fromVariant(spec);
    // Update an existing entry with the same name, else append a new one.
    bool updated = false;
    for (int i = 0; i < arr.size(); ++i) {
        QJsonObject w = arr[i].toObject();
        if (w.value(QStringLiteral("name")).toString() == name) {
            w.insert(QStringLiteral("spec"), specV);
            w.insert(QStringLiteral("updated"), now);
            arr[i] = w;
            updated = true;
            break;
        }
    }
    if (!updated) {
        QJsonObject w;
        w.insert(QStringLiteral("id"), slugify(name));
        w.insert(QStringLiteral("name"), name);
        w.insert(QStringLiteral("spec"), specV);
        w.insert(QStringLiteral("created"), now);
        w.insert(QStringLiteral("updated"), now);
        arr.append(w);
    }
    if (!writeSavedWidgetsArr(arr))
        return false;
    refreshSavedWidgets();
    return true;
}

void Bridge::deleteSavedWidget(const QString &id)
{
    const QJsonArray arr = readSavedWidgetsArr();
    QJsonArray kept;
    for (const QJsonValue &v : arr) {
        const QJsonObject w = v.toObject();
        if (w.value(QStringLiteral("id")).toString() != id
            && w.value(QStringLiteral("name")).toString() != id)
            kept.append(w);
    }
    writeSavedWidgetsArr(kept);
    refreshSavedWidgets();
}

void Bridge::renderSavedWidget(const QString &id, const QString &target)
{
    const QJsonArray arr = readSavedWidgetsArr();
    for (const QJsonValue &v : arr) {
        const QJsonObject w = v.toObject();
        if (w.value(QStringLiteral("id")).toString() == id
            || w.value(QStringLiteral("name")).toString() == id) {
            const QString tgt = target.isEmpty() ? QStringLiteral("canvas") : target;
            QJsonObject rec;
            rec.insert(QStringLiteral("ts"), QDateTime::currentMSecsSinceEpoch());
            rec.insert(QStringLiteral("title"), w.value(QStringLiteral("name")).toString());
            // "home" pins use a STABLE id ("home:<saved id>") so re-pinning replaces
            // in place and home_unpin / the ✕ button can remove exactly this card.
            // Other targets get a fresh canvas id each render.
            rec.insert(QStringLiteral("id"),
                       tgt == QStringLiteral("home")
                           ? (QStringLiteral("home:") + w.value(QStringLiteral("id")).toString())
                           : QString());
            rec.insert(QStringLiteral("target"), tgt);
            rec.insert(QStringLiteral("spec"), w.value(QStringLiteral("spec")));
            appendWidgetBusRecord(rec);
            return;
        }
    }
}

void Bridge::readPointerTail()
{
    const QString path = jarvis::dataDir() + QStringLiteral("/agent_pointer.jsonl");
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text))
        return;
    // Truncation/rotation guard: if the file shrank, restart from the top.
    if (f.size() < m_pointerOffset)
        m_pointerOffset = 0;
    if (!f.seek(m_pointerOffset))
        return;
    const QByteArray chunk = f.readAll();
    m_pointerOffset = f.pos();
    // Some watchers drop the path after a change event; re-add to keep watching.
    if (m_pointerWatcher && !m_pointerWatcher->files().contains(path))
        m_pointerWatcher->addPath(path);

    for (const QByteArray &lineRaw : chunk.split('\n')) {
        const QByteArray line = lineRaw.trimmed();
        if (line.isEmpty())
            continue;
        QJsonParseError perr;
        const QJsonDocument d = QJsonDocument::fromJson(line, &perr);
        if (perr.error != QJsonParseError::NoError || !d.isObject())
            continue;
        const QJsonObject o = d.object();
        // The engine writes GLOBAL desktop pixels x,y (map_to_desktop). Keep a
        // normalized nx/ny for legacy single-surface consumers (the in-app agent
        // preview), but ALSO emit the raw global pixels so the multi-monitor
        // take-over overlay can map each event to the correct output + cull it
        // when the cursor is on a different monitor.
        const double x = o.value(QStringLiteral("x")).toDouble();
        const double y = o.value(QStringLiteral("y")).toDouble();
        double nx = o.value(QStringLiteral("nx")).toDouble(-1.0);
        double ny = o.value(QStringLiteral("ny")).toDouble(-1.0);
        if (nx < 0.0 || ny < 0.0) {
            const double w = o.value(QStringLiteral("w")).toDouble(0.0);
            const double h = o.value(QStringLiteral("h")).toDouble(0.0);
            nx = (w > 0.0) ? x / w : x;
            ny = (h > 0.0) ? y / h : y;
        }
        const QString action = o.value(QStringLiteral("kind")).toString(
            o.value(QStringLiteral("action")).toString(QStringLiteral("move")));
        const QString button = o.value(QStringLiteral("button")).toString();
        emit agentPointer(nx, ny, action, button);
        emit agentPointerGlobal(x, y, action, button);

        // AUTO-ARM the "Jarvis is using this computer" overlay when the agent acts
        // on the REAL screen (engine publishes session="real"), so the user sees
        // the banner + glow during which="real" co-work, not just explicit
        // take-overs. Disarms ~6s after the last real event (unless an explicit
        // take-over set driving, which is not auto-armed so this won't drop it).
        if (o.value(QStringLiteral("session")).toString() == QStringLiteral("real")) {
            if (!m_driving) {
                m_drivingAutoArmed = true;
                setDriving(true);
            }
            if (m_drivingAutoArmed) {
                if (!m_realIdleTimer) {
                    m_realIdleTimer = new QTimer(this);
                    m_realIdleTimer->setSingleShot(true);
                    connect(m_realIdleTimer, &QTimer::timeout, this, [this]() {
                        if (m_drivingAutoArmed)
                            setDriving(false);
                    });
                }
                // Stay armed across the WHOLE turn (the model thinks between tool
                // calls). Primary disarm is the session "final" event; this is just
                // a long safety backstop if that event is missed.
                m_realIdleTimer->start(180000);
            }
        }
    }
}

bool Bridge::handleComputerEvent(const QString &sessionId, const QVariantMap &ev)
{
    const QString kind = ev.value(QStringLiteral("kind")).toString();
    if (kind == QStringLiteral("agent_pointer")) {
        // Daemon-forwarded agent pointer (preferred over the file tail). The
        // values arrive as a QVariantMap, so coerce with QVariant::toDouble()
        // (which has no default-value overload) and substitute defaults manually.
        double nx = ev.contains(QStringLiteral("nx")) ? ev.value(QStringLiteral("nx")).toDouble() : -1.0;
        double ny = ev.contains(QStringLiteral("ny")) ? ev.value(QStringLiteral("ny")).toDouble() : -1.0;
        if (nx < 0.0 || ny < 0.0) {
            const double x = ev.value(QStringLiteral("x")).toDouble();
            const double y = ev.value(QStringLiteral("y")).toDouble();
            const double w = ev.value(QStringLiteral("w")).toDouble();
            const double h = ev.value(QStringLiteral("h")).toDouble();
            nx = (w > 0.0) ? x / w : x;
            ny = (h > 0.0) ? y / h : y;
        }
        QString action = ev.value(QStringLiteral("action")).toString();
        if (action.isEmpty())
            action = QStringLiteral("move");
        const QString button = ev.value(QStringLiteral("button")).toString();
        emit agentPointer(nx, ny, action, button);
        return true;
    }
    if (kind == QStringLiteral("driving.state") || kind == QStringLiteral("driving")) {
        // Only arm/disarm the real-screen take-over overlay for OUR OWN driving
        // session (set by our own session.create) — otherwise a co-worker
        // take-over on a foreign, merely-subscribed session would spawn the
        // banner/cursor overlay on this desktop for someone else's session.
        if (sessionId == m_sessionId)
            setDriving(ev.value(QStringLiteral("active")).toBool());
        return true;
    }
    if (kind == QStringLiteral("mirror.state")) {
        // Scope the whole mirror.state handling (engine_url + start/stop) to the
        // co-worker session it belongs to, matching the mirrorStart() gate below.
        if (sessionId == m_coworkerSessionId) {
            const QString engineUrl = ev.value(QStringLiteral("engine_url")).toString();
            if (!engineUrl.isEmpty())
                setVideoEndpoint(engineUrl);
            if (ev.value(QStringLiteral("active")).toBool()) {
                if (!m_mirroring)
                    mirrorStart();
                refreshCoworkerBrowser();
            } else {
                setCoworkerBrowserEndpoint(0, {});
                mirrorStop();
            }
        }
        return true;
    }
    return false;
}

void Bridge::onTextMessageReceived(const QString &message)
{
    QJsonParseError perr;
    const QJsonDocument doc = QJsonDocument::fromJson(message.toUtf8(), &perr);
    if (perr.error != QJsonParseError::NoError || !doc.isObject()) {
        emit errorOccurred(QStringLiteral("malformed frame: ") + perr.errorString());
        return;
    }
    const QJsonObject obj = doc.object();

    // E43.03: device-channel handshake frames before the session is ready.
    if (m_remoteMode && !m_remoteAuthed && handleRemoteHandshake(obj))
        return;

    // Unsolicited 2FA unlock event: the daemon fanned out a challenge state change
    // (a paired phone approved/denied). The LockGate listens on authStateChanged
    // to unlock instantly without waiting for the next auth.status poll.
    if (obj.value(QStringLiteral("event")).toString() == QStringLiteral("auth.event")) {
        const QJsonObject data = obj.value(QStringLiteral("data")).toObject();
        emit authStateChanged(data.value(QStringLiteral("challenge_id")).toString(),
                              data.value(QStringLiteral("state")).toString());
        return;
    }

    // Real-time phone event (jarvis#76 item 3): incoming_call / call_state /
    // call_message / screening_* forwarded from the phone server. QML overlays
    // subscribe via onPhoneEvent instead of interval-polling list_active_calls.
    if (obj.value(QStringLiteral("event")).toString() == QStringLiteral("phone.event")) {
        emit phoneEvent(obj.value(QStringLiteral("data")).toObject().toVariantMap());
        return;
    }

    // E44.03: a security ask from the daemon approval registry (trust-policy
    // ask, phone permission, command scanner, TUI log path, present_plan,
    // install approval). Rendered with the same card as ask_user.
    // E09.07: cindro-core asks this laptop's Claude CLI to judge one action
    // (tool-less, one shot). Report a verdict or a bounded diagnostic to Core.
    {
        const QString evn = obj.value(QStringLiteral("event")).toString();
        if (evn == QStringLiteral("onboarding.changed")) {
            emit onboardingState(obj.value(QStringLiteral("data")).toObject().toVariantMap(), QString());
            return;
        }
        if (evn == QStringLiteral("ui.manifest.changed")) {
            loadUiManifest();
            return;
        }
        if (evn == QStringLiteral("workspace.changed")) {
            // the server side changed: sync that bot's folder soon (debounced)
            const QString bot = obj.value(QStringLiteral("data")).toObject().value(QStringLiteral("bot")).toString();
            if (botFolders().contains(bot) && m_folderSync && !m_folderSync->busy(bot))
                QTimer::singleShot(800, this, [this, bot] { syncBotFolder(bot); });
            return;
        }
        if (evn == QStringLiteral("notes.changed")) {
            if (m_notesLoaded)
                loadNotes();
            return;
        }
        if (evn == QStringLiteral("ui.prefs.changed")) {
            applyUiPrefs(obj.value(QStringLiteral("data")).toObject().toVariantMap());
            return;
        }
        if (evn == QStringLiteral("policy.changed")) {
            emit policyChanged();
            return;
        }
        if (evn == QStringLiteral("security.configuration_applied")) {
            const QJsonObject data = obj.value(QStringLiteral("data")).toObject();
            const QString approval = data.value(QStringLiteral("approval_id")).toString();
            if (data.value(QStringLiteral("method")) == QStringLiteral("session.create")
                && !approval.isEmpty() && approval == m_pendingSessionCreateApproval && m_creatingSession) {
                // Only the desktop that initiated this exact create may adopt
                // it. Reuse the normal subscription/queued-message path after
                // Core confirms the authorized operation actually applied.
                const int resumed = nextId();
                m_pending.insert(resumed, QStringLiteral("session.create"));
                m_pendingCtx.insert(resumed, m_pendingSessionCreateContext);
                m_pendingSessionCreateApproval.clear();
                m_pendingSessionCreateContext.clear();
                const bool applied = data.value(QStringLiteral("ok")).toBool();
                handleResponse(resumed, applied, data.value(QStringLiteral("result")).toObject().toVariantMap(),
                    {{QStringLiteral("code"), QStringLiteral("authorization_failed")},
                     {QStringLiteral("message"), data.value(QStringLiteral("error")).toString()}});
            }
            emit securityConfigurationApplied(data.value(QStringLiteral("method")).toString(),
                data.value(QStringLiteral("ok")).toBool(), data.value(QStringLiteral("error")).toString(), approval);
            if (data.value(QStringLiteral("ok")).toBool()) {
                emit policyChanged();
                emit teamChanged();
                emit intelChanged();
                emit devicesChanged();
                if (data.value(QStringLiteral("method")) == QStringLiteral("settings.set"))
                    loadSettings();
                listMcp();
                mcpCliList();
            }
            return;
        }
        if (evn == QStringLiteral("desktop.changed")) {
            emit teamChanged();
            return;
        }
        if (evn == QStringLiteral("phone.call.changed")) {
            emit phoneCallChanged(obj.value(QStringLiteral("data")).toObject().toVariantMap());
            return;
        }
        if (evn == QStringLiteral("proactive.changed")) {
            emit proactiveChanged(obj.value(QStringLiteral("data")).toObject().value(QStringLiteral("what")).toString());
            return;
        }
        if (evn == QStringLiteral("question.asked")) {
            noteOpenQuestion(obj.value(QStringLiteral("data")).toObject());
            return;
        }
        if (evn == QStringLiteral("question.resolved")) {
            const QString id = obj.value(QStringLiteral("data")).toObject().value(QStringLiteral("question_id")).toString();
            const bool open = m_openQuestions.remove(id);
            // Answered here: its card keeps showing the chosen option.
            if (!m_answeringQuestions.remove(id) && open)
                emit questionResolved(id);
            return;
        }
        if (evn == QStringLiteral("job.changed")) {
            emit jobChanged(obj.value(QStringLiteral("data")).toObject().toVariantMap());
            return;
        }
        if (evn == QStringLiteral("coding.changed")) {
            emit codingChanged(obj.value(QStringLiteral("data")).toObject().value(QStringLiteral("device_id")).toString());
            return;
        }
        if (evn == QStringLiteral("coding.install")) {
            emit codingInstall(obj.value(QStringLiteral("data")).toObject().toVariantMap());
            return;
        }
        if (evn == QStringLiteral("bots.changed") || evn == QStringLiteral("inbox.message")
            || evn == QStringLiteral("inbox.delivered")) {
            emit teamChanged();
            return;
        }
        if (evn == QStringLiteral("notify.event")) {
            const auto notice = obj.value(QStringLiteral("data")).toObject();
            const qint64 id = notice.value(QStringLiteral("id")).toInteger();
            if (id > 0 && notice.value(QStringLiteral("kind")) == QStringLiteral("reminder")) {
                const auto payload = notice.value(QStringLiteral("payload")).toObject();
                const QString schedule = payload.value(QStringLiteral("schedule_id")).toString();
                const QString occurrence = schedule.isEmpty() ? QString()
                    : schedule + QLatin1Char(':') + QString::number(payload.value(QStringLiteral("scheduled_at")).toInteger());
                QSettings settings;
                const QString key = QStringLiteral("reminders/shown/") +
                    (m_remoteMode ? m_remote.pinnedFingerprint() : QStringLiteral("local"));
                QStringList shown = settings.value(key).toStringList();
                const QString receipt = QStringLiteral("%1:%2").arg(id).arg(notice.value(QStringLiteral("created")).toInteger());
                const QString delivery = occurrence.isEmpty() ? receipt : occurrence;
                const bool delivered = shown.contains(delivery) || shown.contains(receipt) ||
                    (!occurrence.isEmpty() && settings.value(QStringLiteral("reminders/delivered")).toStringList().contains(occurrence));
                bool accepted = !m_notify || delivered;
                if (!accepted) {
                    const QString title = notice.value(QStringLiteral("title")).toString();
                    const QString body = notice.value(QStringLiteral("body")).toString();
                    accepted = m_reminderPresenter ? m_reminderPresenter(title, body) : postDesktopNotification(title, body);
                    if (accepted) {
                        shown.append(delivery);
                        while (shown.size() > 128)
                            shown.removeFirst();
                        settings.setValue(key, shown);
                    }
                }
                if (accepted)
                    request(QStringLiteral("notify.ack"), {{QStringLiteral("id"), id}});
            }
            emit intelChanged();
            return;
        }
        if (evn == QStringLiteral("auth.health") || evn == QStringLiteral("profile.changed")
            || evn == QStringLiteral("profile.test.result") || evn == QStringLiteral("mode.changed")
            || evn == QStringLiteral("auth.chatgpt.login") || evn == QStringLiteral("auth.claude.login")
            || evn == QStringLiteral("models.changed") || evn == QStringLiteral("usage.chatgpt.limits")) {
            if (evn == QStringLiteral("profile.test.result") || evn == QStringLiteral("auth.chatgpt.login") || evn == QStringLiteral("auth.claude.login")
                || evn == QStringLiteral("usage.chatgpt.limits"))
                emit intelResult(evn, obj.value(QStringLiteral("data")).toObject().toVariantMap(), QString());
            emit intelChanged();
            return;
        }
    }
    if (obj.value(QStringLiteral("event")).toString() == QStringLiteral("judge.request")) {
        const QJsonObject d = obj.value(QStringLiteral("data")).toObject();
        const QString rid = d.value(QStringLiteral("request_id")).toString();
        const auto report = [this, rid](const QString &text, const QString &failure) {
            const QString error = failure == QStringLiteral("startup") ? QStringLiteral("launch_failed")
                : failure == QStringLiteral("provider") ? QStringLiteral("provider_failed") : failure;
            request(QStringLiteral("judge.result"), {{QStringLiteral("request_id"), rid},
                    {QStringLiteral("text"), text.left(4000)}, {QStringLiteral("failure"), failure},
                    {QStringLiteral("error"), error}},
                    QStringLiteral("__heartbeat__"));
        };
        const QString model = d.value(QStringLiteral("model")).toString();
        static const QRegularExpression modelName(QRegularExpression::anchoredPattern(QStringLiteral("[a-zA-Z0-9_.:/-]{1,128}")));
        if (!model.isEmpty() && !modelName.match(model).hasMatch()) {
            report({}, QStringLiteral("provider"));
            return;
        }
        auto *proc = new QProcess(this);
        QString program = QStringLiteral("claude");
        // Run without tools, settings sources, MCP servers, or session persistence.
        // The empty working directory also excludes project context.
        QStringList args{QStringLiteral("-p"), QStringLiteral("--output-format"), QStringLiteral("text"),
                         QStringLiteral("--tools="), QStringLiteral("--setting-sources="),
                         QStringLiteral("--no-session-persistence"),
                         QStringLiteral("--strict-mcp-config"), QStringLiteral("--disallowedTools"),
                         QStringLiteral("Bash,Write,Edit,MultiEdit,NotebookEdit,Task,Agent,WebFetch,WebSearch,"
                                        "Read,Glob,Grep,LS,TodoWrite")};
        const QString effort = d.value(QStringLiteral("effort")).toString();
        if (!model.isEmpty() && model != QStringLiteral("claude"))
            args << QStringLiteral("--model=") + model;
        if (QStringList{QStringLiteral("low"), QStringLiteral("medium"), QStringLiteral("high"), QStringLiteral("xhigh")}.contains(effort))
            args << QStringLiteral("--effort=") + effort;
        jarvis::resolveCliLaunch(program, args);
        proc->setProgram(program);
        proc->setArguments(args);
        QProcessEnvironment judgeEnvironment = QProcessEnvironment::systemEnvironment();
        jarvis::ControlTokens::scrubChildEnvironment(judgeEnvironment);
        proc->setProcessEnvironment(judgeEnvironment);
        const auto cwd = std::make_shared<QTemporaryDir>();
        if (!cwd->isValid()) {
            proc->deleteLater();
            report({}, QStringLiteral("startup"));
            return;
        }
        proc->setWorkingDirectory(cwd->path());
        auto *timer = new QTimer(proc);
        timer->setSingleShot(true);
        const auto timedOut = std::make_shared<bool>(false);
        connect(timer, &QTimer::timeout, proc, [proc, timedOut] {
            *timedOut = true;
            jarvis::killProcessTree(proc);
        });
        connect(proc, &QProcess::errorOccurred, this, [proc, timer, report](QProcess::ProcessError error) {
            if (error != QProcess::FailedToStart)
                return;
            timer->stop();
            proc->deleteLater();
            report({}, QStringLiteral("startup"));
        });
        connect(proc, &QProcess::finished, this, [proc, timer, report, timedOut, cwd](int code, QProcess::ExitStatus st) {
            timer->stop();
            const QString out = QString::fromUtf8(proc->readAllStandardOutput());
            proc->deleteLater();
            if (!*timedOut && st == QProcess::NormalExit && code == 0 && !out.trimmed().isEmpty())
                report(out, {});
            else
                report({}, *timedOut ? QStringLiteral("timeout") : QStringLiteral("provider"));
        });
        connect(proc, &QProcess::started, proc, [proc, d] {
            proc->write((d.value(QStringLiteral("system")).toString() + QStringLiteral("\n\n")
                         + d.value(QStringLiteral("payload")).toString()).toUtf8());
            proc->closeWriteChannel();
        });
        const int configuredTimeout = qBound(1000, d.value(QStringLiteral("timeout_ms")).toInt(23000), 120000);
        timer->start(qMax(1000, configuredTimeout - 250));
        proc->start();
        return;
    }
    if (obj.value(QStringLiteral("event")).toString() == QStringLiteral("approval.requested")) {
        surfaceDaemonAsk(obj.value(QStringLiteral("data")).toObject());
        return;
    }
    if (obj.value(QStringLiteral("event")).toString() == QStringLiteral("action.updated")) {
        const QVariantMap data = obj.value(QStringLiteral("data")).toObject().toVariantMap();
        const auto action = data.value(QStringLiteral("action"), data).toMap();
        if (updateAction(action))
            emit actionHistoryChanged();
        return;
    }
    const QString approvalEvent = obj.value(QStringLiteral("event")).toString();
    if (approvalEvent == QStringLiteral("approval.resolved") || approvalEvent == QStringLiteral("approval.withdrawn")) {
        // Answered elsewhere (phone, another window) or withdrawn: forget it so
        // a late tap here is a no-op instead of an error toast.
        const auto data = obj.value(QStringLiteral("data")).toObject();
        const auto approvalId = data.value(QStringLiteral("approval_id")).toString();
        QString decision = data.value(QStringLiteral("decision")).toString();
        if (!data.value(QStringLiteral("apply_error")).toString().isEmpty())
            decision = QStringLiteral("failed");
        if (decision.isEmpty() && approvalEvent == QStringLiteral("approval.withdrawn"))
            decision = QStringLiteral("cancelled");
        if (!approvalId.isEmpty() && !decision.isEmpty()) {
            if (m_approvalOutcomes.size() >= 200 && !m_approvalOutcomes.contains(approvalId))
                m_approvalOutcomes.erase(m_approvalOutcomes.begin());
            m_approvalOutcomes.insert(approvalId, decision);
        }
        if (!approvalId.isEmpty() && approvalId == m_pendingSessionCreateApproval
            && !QStringList{QStringLiteral("allow"), QStringLiteral("approved"), QStringLiteral("completed")}.contains(decision)) {
            m_pendingSessionCreateApproval.clear();
            m_pendingSessionCreateContext.clear();
            m_creatingSession = false;
            m_pendingText.clear();
            m_pendingImages.clear();
            m_pendingReplaceTaskScope = false;
            setStatus(tr("Conversation start was not authorized"));
            emit errorOccurred(tr("The conversation was not started. Your queued message was not sent; retry when ready."));
        }
        m_daemonAsks.remove(approvalId);
        emit approvalsChanged();
        return;
    }

    // Unsolicited "a session was opened" event: the daemon fanned out a session.create
    // from SOME surface (this desktop, the phone, Chrome co-work, MCP, scheduler).
    //
    // CRITICAL — do NOT adopt it into the active chat. The daemon broadcasts this
    // event BEFORE our own session.create reply lands, so a naive "adopt when we have
    // no session" hijacks the chat: voice-mode's own new session bounced us to Chat,
    // a new chat thrashed, and a Chrome co-work session stole the app's input (saying
    // "hello" went to the Chrome agent). Sessions are SEPARATE and live in the
    // Sessions list; the user switches between them there. Here we only RAISE the
    // window so "a new session opened" still surfaces Jarvis. Our own create's echo
    // is ignored entirely via m_creatingSession.
    // E04.05/E04.07: a device came online / went offline / changed what it lends.
    if (obj.value(QStringLiteral("event")).toString() == QStringLiteral("devices.changed")) {
        emit devicesChanged();
        return;
    }

    if (obj.value(QStringLiteral("event")).toString() == QStringLiteral("session.opened")) {
        const QJsonObject data = obj.value(QStringLiteral("data")).toObject();
        const QString sid = data.value(QStringLiteral("session_id")).toString();
        qInfo("Bridge[session]: session.opened sid=%s (current=%s creating=%d) -> %s",
              qPrintable(sid), qPrintable(m_sessionId), int(m_creatingSession),
              (!sid.isEmpty() && sid != m_sessionId && !m_creatingSession) ? "focus-only" : "ignored");
        if (!sid.isEmpty() && sid != m_sessionId && !m_creatingSession)
            emit sessionFocusRequested();  // raise the window ONLY; never switch/clear
        return;
    }

    // Unsolicited event frame.
    if (obj.value(QStringLiteral("event")).toString() == QStringLiteral("session.event")) {
        const QJsonObject data = obj.value(QStringLiteral("data")).toObject();
        const QString sid = data.value(QStringLiteral("session_id")).toString();
        const QJsonObject ev = data.value(QStringLiteral("ev")).toObject();
        // E05.05: remember the newest seq rendered per session for since_seq resume.
        if (data.contains(QStringLiteral("seq")))
            m_outbox.noteSeq(sid, data.value(QStringLiteral("seq")).toInt(-1));

        QVariantMap evMap = ev.toVariantMap();
        const QString eventKind = ev.value(QStringLiteral("kind")).toString();
        const QString cardId = ev.value(QStringLiteral("card_id")).toString();
        if (!sid.isEmpty() && m_poppedWidgetSessions.value(cardId) == sid
            && (eventKind == QStringLiteral("widget_state")
                || (eventKind == QStringLiteral("chat_card")
                    && ev.value(QStringLiteral("card_type")).toString() == QStringLiteral("widget"))))
            emit poppedWidgetEvent(sid, evMap);
        if (sid == m_onboardingSession && !sid.isEmpty()) {
            evMap.insert(QStringLiteral("session_id"), sid);
            evMap.insert(QStringLiteral("seq"), data.value(QStringLiteral("seq")).toInt(-1));
            emit onboardingEvent(evMap);
            if (sid != m_sessionId && sid != m_voiceSessionId)
                return;
        }
        // A detached widget can keep a second chat subscribed. Only its widget
        // events belong in this window; the other chat must not clear an active
        // desktop overlay or produce turn notifications through this route.
        if (sid != m_sessionId && sid != m_voiceSessionId && sid != m_coworkerSessionId
            && m_poppedWidgetSessions.values().contains(sid))
            return;
        // COMPUTER-page events (agent_pointer / driving.state / mirror.state) are
        // consumed by the overlay + video poller and are NOT chat transcript rows.
        if (handleComputerEvent(sid, evMap))
            return;
        // Attention notifications (approval needed / task done). Reuse notify-send
        // via the local NotifyService path; the daemon may also push these, so the
        // toggle gates duplicates on the user's side.
        const QString kind = evMap.value(QStringLiteral("kind")).toString();
        if (kind == QStringLiteral("approval")) {
            notify(QStringLiteral("Approval needed"),
                   evMap.value(QStringLiteral("summary")).toString());
        } else if (kind == QStringLiteral("final")) {
#ifdef Q_OS_WIN
            // Windows toasts are for when the person is elsewhere.
            if (QGuiApplication::applicationState() != Qt::ApplicationActive)
#endif
            notify(QStringLiteral("Task complete"),
                   QStringLiteral("Cindro finished a turn."));
            // The model's turn ended — drop the auto-armed take-over overlay now
            // (it stays up for the WHOLE turn while the model drives the real
            // screen, then clears here). Explicit take-overs aren't auto-armed, so
            // this leaves them under the daemon's control.
            if (m_drivingAutoArmed)
                setDriving(false);
        }
        // Fold the session id in so the UI can route by session.
        evMap.insert(QStringLiteral("session_id"), sid);
        evMap.insert(QStringLiteral("seq"), data.value(QStringLiteral("seq")).toInt(-1));
        // ONLY route to the chat transcript if it belongs to THIS desktop's active
        // session (or its voice session). With the session manager the daemon already
        // scopes delivery to our subscribed ids (session.subscribe), so foreign events
        // normally never arrive; this stays as a belt-and-suspenders guard (and the
        // fallback path against an older daemon that ignores session.subscribe) so a
        // Chrome co-work / phone session can never pollute the desktop chat.
        if (sid == m_sessionId || (!m_voiceSessionId.isEmpty() && sid == m_voiceSessionId)) {
            emit sessionEvent(evMap);
        } else {
            qInfo("Bridge[session]: DROP foreign session.event sid=%s kind=%s (current=%s)",
                  qPrintable(sid), qPrintable(kind), qPrintable(m_sessionId));
        }
        return;
    }

    // Response frame (has an id).
    if (obj.contains(QStringLiteral("id")) && !obj.value(QStringLiteral("id")).isNull()) {
        const int id = obj.value(QStringLiteral("id")).toInt();
        const bool ok = obj.value(QStringLiteral("ok")).toBool();
        const QVariantMap result = obj.value(QStringLiteral("result")).toObject().toVariantMap();
        const QVariantMap error = obj.value(QStringLiteral("error")).toObject().toVariantMap();
        handleResponse(id, ok, result, error);
        return;
    }
}

void Bridge::handleResponse(int id, bool ok, const QVariantMap &result, const QVariantMap &error)
{
    const QString method = m_pending.take(id);
    const QString ctx = m_pendingCtx.take(id);
    if (qEnvironmentVariableIsSet("CINDRO_TRACE_RPC"))
        qInfo("rpc-trace: id=%d method=%s ctx=%s ok=%d", id, qPrintable(method), qPrintable(ctx), ok);
    if (ctx.startsWith(QStringLiteral("__session_create_receipt__:"))) {
        const QString approval = ctx.mid(QStringLiteral("__session_create_receipt__:").size());
        if (approval != m_pendingSessionCreateApproval || !m_creatingSession)
            return;
        const auto receipt = result.value(QStringLiteral("action_result")).toMap();
        const auto actionState = result.value(QStringLiteral("action_state")).toString();
        if (ok && receipt.value(QStringLiteral("approval_id")).toString() == approval
            && receipt.value(QStringLiteral("method")) == QStringLiteral("session.create")
            && (actionState == QStringLiteral("completed") || actionState == QStringLiteral("failed"))) {
            // A reconnect may miss the event. Core retains only this safe
            // receipt in ApprovalStore; apply the same exact-ID event path.
            onTextMessageReceived(QString::fromUtf8(QJsonDocument(QJsonObject{
                {QStringLiteral("event"), QStringLiteral("security.configuration_applied")},
                {QStringLiteral("data"), QJsonObject::fromVariantMap(receipt)}}).toJson(QJsonDocument::Compact)));
        } else if (ok && (result.value(QStringLiteral("state")) == QStringLiteral("pending")
                    || actionState == QStringLiteral("executing") || actionState == QStringLiteral("approved"))) {
            setStatus(tr("Waiting for independent authorization to start the conversation"));
            const auto generation = m_sessionCreateReceiptGeneration;
            QTimer::singleShot(1000, this, [this, approval, generation] {
                if (m_connected && m_creatingSession && generation == m_sessionCreateReceiptGeneration
                    && approval == m_pendingSessionCreateApproval)
                    request(QStringLiteral("approval.status"), {{QStringLiteral("approval_id"), approval}},
                            QStringLiteral("__session_create_receipt__:") + approval);
            });
        } else {
            m_pendingSessionCreateApproval.clear();
            m_pendingSessionCreateContext.clear();
            m_creatingSession = false;
            m_pendingText.clear();
            m_pendingImages.clear();
            m_pendingReplaceTaskScope = false;
            emit errorOccurred(tr("The pending conversation authorization could not be recovered. Current conversations were not changed; retry the request."));
        }
        return;
    }
    // E05.05: a definite answer (accepted, replayed, or refused) clears the
    // held request; only a lost connection keeps it for the next flush.
    if (const QString rid = m_inflightRequestIds.take(id); !rid.isEmpty()) {
        if (!ok && method == QStringLiteral("session.send") && !m_onboardingSession.isEmpty())
            emit onboardingState({}, error.value(QStringLiteral("message")).toString());
        m_outbox.ack(rid);
        emit outboxChanged();
    }
    if (ok && result.value(QStringLiteral("pending_approval")).toBool()
        && result.value(QStringLiteral("applied")).isValid()
        && !result.value(QStringLiteral("applied")).toBool()) {
        // A proof request is not a successful configuration write. Route all
        // authority-changing families to the same security approval surface,
        // before legacy per-method handlers could advertise success.
        if (method == QStringLiteral("session.create") && m_creatingSession) {
            m_pendingSessionCreateApproval = result.value(QStringLiteral("approval_id")).toString();
            m_pendingSessionCreateContext = ctx;
            setStatus(tr("Waiting for independent authorization to start the conversation"));
        }
        if (auto cb = m_callbacks.take(id))
            cb(false, result, tr("Waiting for independent approval. Settings have not changed."));
        emit policyResult(method, result, QString());
        return;
    }
    if (auto cb = m_callbacks.take(id)) {
        QString message = error.value(QStringLiteral("code")).toString() + QStringLiteral(": ")
                          + error.value(QStringLiteral("message")).toString();
        if (!ok && method.startsWith(QStringLiteral("workspace.")) && m_remoteMode &&
            error.value(QStringLiteral("code")) == QStringLiteral("unknown_method")) {
            message += m_remoteRole == QStringLiteral("phone")
                ? QStringLiteral(". This desktop was paired with a phone code. On Core run cindro-pair --desktop, then pair again in Settings > Server.")
                : QStringLiteral(". Check the Core version and this device's role in Settings > Devices. Workspace sync requires a desktop client pairing.");
        }
        cb(ok, result, ok ? QString() : message);
        return;
    }
    if (ctx == QStringLiteral("__desktop_role__")) {
        if (ok) {
            for (const QVariant &value : result.value(QStringLiteral("devices")).toList()) {
                const auto device = value.toMap();
                if (device.value(QStringLiteral("id")).toString() == m_remote.deviceId()) {
                    m_remoteRole = device.value(QStringLiteral("role")).toString();
                    if (m_remoteRole == QStringLiteral("phone"))
                        emit connectionErrorOccurred(QStringLiteral("This desktop is paired as a phone. On Core run cindro-pair --desktop and use that code in Settings > Server to enable desktop streaming and folder sync."), false);
                    break;
                }
            }
        }
        return;
    }
    if (method == QStringLiteral("desktop.watch")) {
        const QString watch = result.value(QStringLiteral("watch_id")).toString();
        if (ctx.startsWith(QStringLiteral("__deskbot__:"))) {
            const QString botId = ctx.mid(QStringLiteral("__deskbot__:").size());
            auto desk = m_botDesks.find(botId);
            if (desk == m_botDesks.end() || desk->relayPending != id) {
                stopDesktopRelay(watch);
            } else {
                desk->relayPending = 0;
                if (ok) {
                    const bool live = result.value(QStringLiteral("mode")).toString() == QStringLiteral("live");
                    // Compare the request with current demand. The server may
                    // negotiate a smaller rendition (e.g. an older Core's cap).
                    const bool qualityMatches = desk->requestedWidth == (live ? desk->liveWidth : 320) &&
                        desk->requestedFps == (live ? desk->liveFps : 1) && !watch.isEmpty() &&
                        result.value(QStringLiteral("width")).toInt() > 0 &&
                        result.value(QStringLiteral("width")).toInt() <= desk->requestedWidth &&
                        result.value(QStringLiteral("fps")).toInt() > 0 &&
                        result.value(QStringLiteral("fps")).toInt() <= desk->requestedFps;
                    if ((desk->wakeRefs > 0) == live && qualityMatches) {
                        stopDesktopRelay(desk->relayWatch);
                        desk->relayWatch = watch;
                        desk->relayLive = live;
                        desk->relayLastFrame = QDateTime::currentMSecsSinceEpoch();
                    } else {
                        stopDesktopRelay(watch);
                        desk->idleTicks = 0;
                    }
                }
            }
            return;
        }
        if (ctx == QStringLiteral("__deskmirror__")) {
            if (!m_mirroring || id != m_mirrorRelayPending || remoteMirrorSession() != m_mirrorRelaySession) {
                stopDesktopRelay(watch);
            } else {
                m_mirrorRelayPending = 0;
                if (ok) {
                    stopDesktopRelay(m_mirrorRelayWatch);
                    m_mirrorRelayWatch = watch;
                    m_mirrorLastFrame = QDateTime::currentMSecsSinceEpoch();
                } else {
                    m_mirrorRetryAfter = QDateTime::currentMSecsSinceEpoch() + 4000;
                }
            }
            return;
        }
    }
    if (ctx == QStringLiteral("__lendget__")) {
        if (ok)
            emit thisLendLoaded(result.value(QStringLiteral("lend")).toMap());
        return;
    }
    if (ctx == QStringLiteral("__lend__")) {
        if (ok)
            emit thisLendLoaded(result.value(QStringLiteral("lend")).toMap());
        emit lendSaved(ok, ok ? QString() : error.value(QStringLiteral("message")).toString());
        return;
    }
    if (ctx == QStringLiteral("__latency__")) {
        m_latencyMs = int(QDateTime::currentMSecsSinceEpoch() - m_pingSentMs);
        emit serverChanged();
        return;
    }
    if (ctx == QStringLiteral("__heartbeat__"))
        return;
    if (ctx.startsWith(QStringLiteral("__onb_history__:"))) {
        if (ok && ctx == QStringLiteral("__onb_history__:") + m_onboardingSession)
            emit onboardingEvents(result.value(QStringLiteral("events")).toList());
        return;
    }
    if (ctx.startsWith(QStringLiteral("__voice_widgets__:"))) {
        if (ok && !m_voiceSessionId.isEmpty() && ctx == QStringLiteral("__voice_widgets__:") + m_voiceSessionId)
            emit voiceWidgetHistory(result.value(QStringLiteral("events")).toList());
        return;
    }
    if (ctx == QStringLiteral("__onb__")) {
        emit onboardingState(ok ? result : QVariantMap(), ok ? QString() : error.value(QStringLiteral("message")).toString());
        return;
    }
    if (method == QStringLiteral("voice.config")) {
        emit voiceConfigResult(ctx, ok ? result : QVariantMap(),
                               ok ? QString() : error.value(QStringLiteral("message")).toString());
        return;
    }
    if (ctx == QStringLiteral("__manifest__")) {
        if (ok) {
            m_uiManifest = result;
            m_uiVerbs.clear();
            // collect every verb the manifest names: data.list/search, row/page/input actions
            const auto addVerb = [this](const QVariant &v) {
                const QString verb = v.toMap().value(QStringLiteral("verb")).toString();
                if (!verb.isEmpty()) m_uiVerbs.insert(verb);
            };
            for (const QVariant &pv : result.value(QStringLiteral("pages")).toList()) {
                const QVariantMap pg = pv.toMap();
                const QVariantMap data = pg.value(QStringLiteral("data")).toMap();
                for (auto it = data.cbegin(); it != data.cend(); ++it) addVerb(it.value());
                for (const char *k : {"row_actions", "page_actions", "input_actions"})
                    for (const QVariant &a : pg.value(QString::fromLatin1(k)).toList()) addVerb(a);
            }
            emit uiManifestChanged();
        }
        return;
    }
    if (ctx.startsWith(QStringLiteral("__uiverb__:"))) {
        emit uiVerbResult(ctx.mid(QStringLiteral("__uiverb__:").size()), method, ok ? result : QVariantMap(),
                          ok ? QString() : error.value(QStringLiteral("message")).toString());
        return;
    }
    if (ctx == QStringLiteral("__boot__")) {
        if (ok)
            emit bootStatusLoaded(result.value(QStringLiteral("boot")).toMap());
        return;
    }

    if (ctx == QStringLiteral("__question__")) {
        // question.list after a (re)connect: rebuild the open set, then show this chat's.
        if (ok) {
            const QSet<QString> before = QSet<QString>(m_openQuestions.keyBegin(), m_openQuestions.keyEnd());
            m_openQuestions.clear();
            for (const QVariant &v : result.value(QStringLiteral("questions")).toList())
                noteOpenQuestion(QJsonObject::fromVariantMap(v.toMap()));
            for (const QString &id : before)
                if (!m_openQuestions.contains(id))
                    emit questionResolved(id);
        }
        return;
    }
    if (ctx.startsWith(QStringLiteral("__question_answer__:"))) {
        const QString qid = ctx.mid(QStringLiteral("__question_answer__:").size());
        m_answeringQuestions.remove(qid);
        if (ok) {
            m_openQuestions.remove(qid);
            return;
        }
        // The daemon refused: the card must not stay stuck on the chosen option.
        const QString code = error.value(QStringLiteral("code")).toString();
        if (code == QStringLiteral("stale") || code == QStringLiteral("job_ended") || code == QStringLiteral("not_found"))
            m_openQuestions.remove(qid); // gone for good (answered elsewhere, or its asker ended)
        else
            emit errorOccurred(error.value(QStringLiteral("message")).toString());
        emit questionResolved(qid);
        surfaceQuestions(); // a question the daemon still has open comes back as a fresh card
        return;
    }
    if (method == QStringLiteral("approval.list") && ok) {
        for (const QVariant &v : result.value(QStringLiteral("approvals")).toList())
            surfaceDaemonAsk(QJsonObject::fromVariantMap(v.toMap()), false);
        return;
    }
    if (method == QStringLiteral("action.list") || method == QStringLiteral("action.cancel")) {
        QString message;
        if (ok) {
            if (method == QStringLiteral("action.list")) {
                // The snapshot is produced synchronously on the server and
                // ordered with its pushed updates on this socket.
                m_actions.clear();
                for (const QVariant &item : result.value(QStringLiteral("actions")).toList())
                    updateAction(item.toMap());
            } else {
                updateAction(result.value(QStringLiteral("action")).toMap());
            }
        } else {
            message = error.value(QStringLiteral("code")) == QStringLiteral("unknown_method")
                ? tr("Action history requires a newer version of Cindro Core.")
                : error.value(QStringLiteral("message")).toString();
            if (message.isEmpty())
                message = tr("Cindro Core could not load or change this action.");
        }
        m_actionHistoryError = message;
        emit actionHistoryChanged();
        return;
    }
    if (method == QStringLiteral("action.get")) {
        m_actionInspections.remove(ctx);
        const auto action = result.value(QStringLiteral("action")).toMap();
        if (ok && action.value(QStringLiteral("action_id")).toString() == ctx) {
            if (m_inspectedActions.size() >= 200)
                m_inspectedActions.erase(m_inspectedActions.begin());
            m_inspectedActions.insert(ctx, action);
            emit actionHistoryChanged();
        }
        return;
    }
    if (method == QStringLiteral("notes.list") || method == QStringLiteral("notes.put")
        || method == QStringLiteral("notes.remove")) {
        QString err;
        if (!ok) {
            const QString code = error.value(QStringLiteral("code")).toString();
            err = error.value(QStringLiteral("message")).toString();
            if (code == QStringLiteral("unknown_method"))
                err = tr("This Cindro Core doesn't have shared notes yet.");
            else if (err.isEmpty())
                err = tr("Cindro Core couldn't change the notes. Try again.");
            else
                err[0] = err.at(0).toUpper();
            if (!err.endsWith(QLatin1Char('.')))
                err += QLatin1Char('.');
        }
        if (method == QStringLiteral("notes.list")) {
            m_notesError = err;
            if (ok) {
                m_notes = result.value(QStringLiteral("notes")).toList();
                m_notesSize = result.value(QStringLiteral("size")).toInt();
                m_notesMax = result.value(QStringLiteral("max")).toInt();
                m_notesLoaded = true;
            }
            emit notesChanged();
        } else if (method == QStringLiteral("notes.put")) {
            emit noteSaved(ok ? result.value(QStringLiteral("id")).toString() : ctx, err);
        } else {
            emit noteRemoved(ctx, err);
        }
        // notes.changed reloads the list for every client; reload here too in
        // case this connection missed it.
        if (ok && method != QStringLiteral("notes.list"))
            loadNotes();
        return;
    }
    if (method == QStringLiteral("ui.prefs.get") || method == QStringLiteral("ui.prefs.set")) {
        if (ok)
            applyUiPrefs(result);
        else if (method == QStringLiteral("ui.prefs.set"))
            request(QStringLiteral("ui.prefs.get"), {}); // undo the optimistic flip
        return;
    }
    if (!ok) {
        const QString msg = error.value(QStringLiteral("message")).toString();
        const QString code = error.value(QStringLiteral("code")).toString();
        if (isIntelMethodName(method)) {
            emit intelResult(method, {}, code == QStringLiteral("unknown_method")
                                             ? QStringLiteral("This server does not support this action yet.")
                                             : msg);
            return;
        }
        if (ctx == QStringLiteral("__voice_conversation__")) {
            m_voiceOpening = false;
            setVoiceState(QStringLiteral("idle"));
            emit errorOccurred(msg);
            return;
        }
        if (desktopBudgetMethod(method)) {
            emit desktopBudgetResult(method, {}, msg);
            return;
        }
        if (ctx == QStringLiteral("__jobs__") || ctx.startsWith(QStringLiteral("__jobs__:"))) {
            QVariantMap tagged;
            if (ctx.size() > 9)
                tagged.insert(QStringLiteral("_tag"), ctx.mid(9));
            emit jobsResult(method, tagged, msg);
            return;
        }
        if (method.startsWith(QStringLiteral("bots.")) || method.startsWith(QStringLiteral("inbox."))
            || method.startsWith(QStringLiteral("ledger.")) || method.startsWith(QStringLiteral("team."))) {
            emit teamResult(method, {}, code == QStringLiteral("unknown_method")
                                            ? QStringLiteral("This server has no team support yet.")
                                            : msg);
            return;
        }
        // E08.10: Policy Studio errors show on the page, never as a chat toast.
        if (method.startsWith(QStringLiteral("policy.")) || method.startsWith(QStringLiteral("grants."))
            || method.startsWith(QStringLiteral("judge.")) || method.startsWith(QStringLiteral("constitution."))
            || method.startsWith(QStringLiteral("security."))
            || method.startsWith(QStringLiteral("session.workspace."))
            || method == QStringLiteral("intent.active")
            || method.startsWith(QStringLiteral("mcp.studio.")) || method.startsWith(QStringLiteral("mcp.pins."))
            || method.startsWith(QStringLiteral("mcp.provider."))) {
            QString message = msg;
            if (code == QStringLiteral("unknown_method")) {
                message = method.startsWith(QStringLiteral("mcp."))
                    ? tr("This Core connection does not offer this Tool Studio view.")
                    : tr("This Core connection does not offer this security setting.");
            }
            emit policyResult(method, {}, message);
            return;
        }
        // E06.10: a refused task action (bad_state, an older daemon) shows on the
        // Tasks page and the list re-syncs; never a chat error toast.
        if (method.startsWith(QStringLiteral("task."))) {
            emit taskActionFailed(code == QStringLiteral("unknown_method")
                                      ? QStringLiteral("This server has no task fabric yet.")
                                      : msg);
            if (method != QStringLiteral("task.list"))
                taskList();
            return;
        }
        if (method == QStringLiteral("session.history")) {
            if (ctx.startsWith(QStringLiteral("__older__:")))
                setHistoryPaging(m_historyHasMore, false, m_historyOldestSeq);
            else if (!ctx.startsWith(QStringLiteral("__replay__:")))
                m_openingSession = false;
        }
        // session.subscribe against an OLDER daemon that predates the session manager:
        // swallow unknown_method. We keep the existing client-side session filter, so
        // delivery is just unscoped (the pre-fix behavior) rather than an error toast.
        if (method == QStringLiteral("session.subscribe"))
            return;
        // Older device servers may push call events without a subscription RPC.
        if (method == QStringLiteral("phone.event.subscribe") &&
            code == QStringLiteral("unknown_method"))
            return;
        // approval.list against a pre-E44 daemon (no registry): nothing to replay.
        if (method == QStringLiteral("approval.list") &&
            code == QStringLiteral("unknown_method"))
            return;
        // agent_desktop.info "no_agent_desktop" just means this session isn't
        // driving a nested desktop — clear the flag quietly (no error toast) and
        // revert the video bearer to the global engine's.
        if (method == QStringLiteral("agent_desktop.info")
            && ctx.startsWith(QStringLiteral("__browserdesk__:"))) {
            if (ctx.mid(QStringLiteral("__browserdesk__:").size()) == m_coworkerSessionId)
                setCoworkerBrowserEndpoint(0, {});
            return;
        }
        if (method == QStringLiteral("agent_desktop.info")
            && ctx.startsWith(QStringLiteral("__botdesk__:"))) {
            const QString bid = ctx.mid(QStringLiteral("__botdesk__:").size());
            auto it = m_botDesks.find(bid);
            if (it != m_botDesks.end() && it->up) {
                it->up = false; it->url.clear();
                if (m_frameProvider) m_frameProvider->clearSlot(QStringLiteral("bot/") + bid);
                emit botDesktopChanged(bid, false);
            }
            return;
        }
        if (method == QStringLiteral("agent_desktop.info")) {
            // Same stale-reply guard as the success branch: ignore a
            // no_agent_desktop that arrives for a session we already left.
            if (ctx.startsWith(QStringLiteral("__agentdesk__:"))
                && ctx.mid(QStringLiteral("__agentdesk__:").size()) != m_sessionId)
                return;
            m_videoBearer = computeUseBearer();
            setHasAgentDesktop(false);
            return;
        }
        // Wrong PIN → tell the LockGate to shake/clear the field (no error toast).
        if (method == QStringLiteral("auth.verify_pin")) {
            emit pinRejected(code == QStringLiteral("locked_out") ? msg : QString());
            return;
        }
        if (method.startsWith(QStringLiteral("vault.")) || method.startsWith(QStringLiteral("browser.profile."))) {
            emit vaultListed(m_vaultEntries, m_vaultProfiles, msg);
            return;
        }
        if (method == QStringLiteral("recovery_pin.set") || method == QStringLiteral("recovery_pin.status")) {
            emit recoveryPinResult(false, msg);
            return;
        }
        // E10.06: Approve from the desktop goes to the phone — not an error toast.
        if (method == QStringLiteral("approval.respond") && ctx.startsWith(QStringLiteral("__approve__:"))) {
            const QString approvalId = ctx.mid(12);
            auto ask = m_daemonAsks.find(approvalId);
            if (ask != m_daemonAsks.end() && code != QStringLiteral("forwarded_to_phone") && ask->waitingFinger) {
                ask->waitingFinger = false;
                emit approvalsChanged();
            }
            emit approvalForwarded(approvalId, code, msg);
            return;
        }
        if (method == QStringLiteral("settings.set") && ctx == QStringLiteral("__pinsetup__")) {
            m_pinSetupPin.clear();
            emit pinRejected(msg);
            return;
        }
        // mcp.test failures surface through mcpTested, not a generic error toast.
        if (method == QStringLiteral("mcp.test")) {
            emit mcpTested(ctx, false, 0, msg.isEmpty() ? code : msg);
            return;
        }
        // 2FA unlock against an OLDER daemon that lacks auth.*: FAIL-OPEN so the
        // user is never locked out — treat unknown_method as "approved".
        if (code == QStringLiteral("unknown_method")
            && (method == QStringLiteral("auth.request")
                || method == QStringLiteral("auth.status"))) {
            if (method == QStringLiteral("auth.request"))
                emit authChallengeStarted(QString(), QStringLiteral("approved"), false);
            else
                emit authStateChanged(QString(), QStringLiteral("approved"));
            return;
        }
        if (code == QStringLiteral("unknown_method")
            && method == QStringLiteral("auth.deny"))
            return;
        // Forward-compatible COMPUTER-page control methods: the daemon may not
        // implement these yet (Wave 5 lands them). Swallow "unknown_method" so the
        // desktop preview/overlay degrade gracefully instead of toasting an error.
        if (code == QStringLiteral("unknown_method")
            && (method == QStringLiteral("mirror.start")
                || method == QStringLiteral("mirror.stop")
                || method == QStringLiteral("session.set_target")
                || method == QStringLiteral("take_over.cancel"))) {
            return;
        }
        // session.delete may not exist on an older daemon. Degrade quietly: still
        // emit sessionDeleted so the Sessions page drops the row optimistically
        // (a refresh will restore it if the daemon truly couldn't delete it).
        if (code == QStringLiteral("unknown_method")
            && method == QStringLiteral("session.delete")) {
            emit sessionDeleted(ctx);
            return;
        }
        // CLI MCP server toggles land on newer daemons only; on an older one degrade
        // to a clean empty CLI section instead of an error toast.
        if (code == QStringLiteral("unknown_method")
            && (method == QStringLiteral("mcp.cli_list")
                || method == QStringLiteral("mcp.cli_set_enabled"))) {
            if (method == QStringLiteral("mcp.cli_list"))
                emit mcpCliListed(QVariantList());
            return;
        }
        // Memory + skills (Contract A v3) land daemon-side in Wave 6. Until then
        // the daemon answers unknown_method; degrade the pages to a clean empty
        // state instead of a generic error toast.
        if (code == QStringLiteral("unknown_method")
            && (method.startsWith(QStringLiteral("memory."))
                || method.startsWith(QStringLiteral("skills.")))) {
            if (method == QStringLiteral("memory.list"))
                emit memoriesListed(QVariantList(), false);
            else if (method == QStringLiteral("memory.search"))
                emit memoriesListed(QVariantList(), true);
            else if (method == QStringLiteral("memory.graph"))
                emit memoryGraphLoaded(QVariantMap());
            else if (method == QStringLiteral("memory.entities.list"))
                emit memoryEntitiesListed(QVariantList());
            else if (method == QStringLiteral("skills.list"))
                emit skillsListed(QVariantList());
            else if (method == QStringLiteral("skills.today"))
                emit todayDigest(QString());
            return;
        }
        // Schedules / audit / diff-review land daemon-side later (these are
        // owned by other agents). Until then degrade to clean empty states /
        // best-effort results instead of an error toast.
        if (code == QStringLiteral("unknown_method")) {
            if (method == QStringLiteral("schedule.list")) {
                emit schedulesListed(QVariantList());
                return;
            }
            if (method.startsWith(QStringLiteral("schedule.")))
                return;
            if (method == QStringLiteral("audit.list")) {
                emit auditListed(QVariantList());
                return;
            }

            if (method.startsWith(QStringLiteral("diff."))) {
                emit diffActionResult(method.mid(5), ctx, false,
                                      QStringLiteral("not available yet"));
                return;
            }
        }
        if (isPhoneCallsMethod(method)) {
            emit phoneCallsResult(ctx, false, {}, msg.isEmpty() ? code : msg);
            return;
        }
        // phone.mcp errors: surface through phoneResult (never a generic toast).
        if (method == QStringLiteral("phone.mcp")) {
            QVariantMap r;
            r.insert(QStringLiteral("error"), error);
            emit phoneResult(ctx, r);
            return;
        }
        // phone.http errors: surface through phoneHttpResult (never a generic toast).
        if (method == QStringLiteral("phone.http")) {
            QVariantMap r;
            r.insert(QStringLiteral("error"), error);
            emit phoneHttpResult(ctx, r);
            return;
        }
        // phone.config errors: surface through the config signals so the panel
        // shows the reason inline (a failed test -> reachable:false; a set
        // write_error -> its note; a get -> an empty config = "not set up"). Also
        // degrades an older daemon that predates phone.config (unknown_method).
        if (method == QStringLiteral("phone.config")) {
            if (ctx == QStringLiteral("set"))
                emit phoneConfigSaved(false, false, msg.isEmpty() ? code : msg);
            else if (ctx == QStringLiteral("test"))
                emit phoneConfigTested(false, false);
            else
                emit phoneConfigLoaded(QVariantMap());
            return;
        }
        // phone.policy.* / phone.twilio_verify_* errors: surface through their
        // generic result signals (never a toast) so the Permissions / verify UI
        // shows the reason inline (e.g. twilio_not_configured, bad_request).
        if (method.startsWith(QStringLiteral("phone.policy."))) {
            QVariantMap r;
            r.insert(QStringLiteral("error"), error);
            emit phonePolicyResult(ctx, r);
            return;
        }
        if (method.startsWith(QStringLiteral("phone.twilio_"))) {
            QVariantMap r;
            r.insert(QStringLiteral("error"), error);
            emit twilioVerifyResult(ctx, r);
            return;
        }
        // Outpost exec/screenshot can fail with the daemon's pairing / gating
        // tier errors; route those to the console/card rather than a toast so
        // the user sees the reason.
        if (method == QStringLiteral("outpost.exec")) {
            emit outpostExecResult(ctx, false, msg.isEmpty() ? code : (code + QStringLiteral(": ") + msg));
            return;
        }
        if (method == QStringLiteral("outpost.screenshot")) {
            emit outpostScreenshotResult(ctx, false, QString(),
                                         msg.isEmpty() ? code : (code + QStringLiteral(": ") + msg));
            return;
        }
        // Proxmox Workload Manager install/status/report/restart/blocklist errors
        // (not_a_proxmox_host, no_mistral_key, outpost_unreachable, ...) route to
        // their own result signals so the page can show the human message inline
        // instead of a generic toast.
        if (method == QStringLiteral("outpost.install_workload")) {
            emit outpostWorkloadInstalled(ctx, false, msg, code, QString(), QString());
            return;
        }
        if (method == QStringLiteral("proxmox.status")) {
            emit proxmoxStatusResult(ctx, false, QVariantList(), msg.isEmpty() ? code : msg);
            return;
        }
        if (method == QStringLiteral("proxmox.report")) {
            emit proxmoxReportResult(ctx, false, QVariantList(), msg.isEmpty() ? code : msg);
            return;
        }
        if (method == QStringLiteral("proxmox.restart_vm")) {
            QString rest;
            const QString machine = splitMachineCtx(ctx, &rest);
            emit proxmoxVmRestarted(machine, rest.toInt(), false, msg.isEmpty() ? code : msg);
            return;
        }
        if (method == QStringLiteral("proxmox.set_blocklist")) {
            emit proxmoxBlocklistSet(ctx, false, QVariantList(), msg.isEmpty() ? code : msg);
            return;
        }
        if (method == QStringLiteral("proxmox.scout")) {
            emit proxmoxScoutStarted(ctx, false, msg.isEmpty() ? code : msg);
            return;
        }
        if (method == QStringLiteral("proxmox.scout_status")) {
            emit proxmoxScoutStatusResult(ctx, false, QVariantMap(), msg.isEmpty() ? code : msg);
            return;
        }
        if (method == QStringLiteral("proxmox.vm_profile")) {
            QString rest;
            const QString machine = splitMachineCtx(ctx, &rest);
            emit proxmoxVmProfileResult(machine, rest.toInt(), false, QString(),
                                        msg.isEmpty() ? code : msg);
            return;
        }
        if (method == QStringLiteral("proxmox.questions")) {
            emit proxmoxQuestionsResult(ctx, false, QVariantList(), msg.isEmpty() ? code : msg);
            return;
        }
        if (method == QStringLiteral("proxmox.answer")) {
            QString qid;
            const QString machine = splitMachineCtx(ctx, &qid);
            emit proxmoxAnswerResult(machine, qid, false, msg.isEmpty() ? code : msg);
            return;
        }
        if (method == QStringLiteral("proxmox.pinged_list")) {
            emit proxmoxPingedListResult(ctx, false, QVariantList(), QVariantList(),
                                         msg.isEmpty() ? code : msg);
            return;
        }
        if (method == QStringLiteral("proxmox.pinged_add")) {
            emit proxmoxPingedAddResult(ctx, false, msg.isEmpty() ? code : msg);
            return;
        }
        if (method == QStringLiteral("proxmox.pinged_remove")) {
            emit proxmoxPingedRemoveResult(ctx, false, msg.isEmpty() ? code : msg);
            return;
        }
        // Voice STT failed (no key / network): clear the indicator quietly-ish.
        if (method == QStringLiteral("voice.stt")) {
            setRecordingState(QStringLiteral("idle"));
            if (ctx == QStringLiteral("__voicemode__")) {
                m_voiceModeStt = false;
                setVoiceState(QStringLiteral("idle"));
            }
        }
        if (method == QStringLiteral("voice.tts")) {
            m_ttsRequested = false;
            // A failed request still frees the in-flight slot; send the next so one
            // bad segment doesn't stall the rest of the queued replies.
            m_ttsReqInFlight = false;
            pumpTtsRequests();
            // Don't drop the orb to idle if an earlier clip is still speaking or
            // queued, or more requests are pending — one failed segment shouldn't
            // interrupt the rest of the reply.
            if (ctx == QStringLiteral("__voicemode__") && !m_ttsPlaying &&
                m_ttsQueue.isEmpty() && m_ttsReqQueue.isEmpty() && !m_ttsReqInFlight)
                setVoiceState(QStringLiteral("idle"));
        }
        // Named voice library actions: surface the reason in the card, no toast.
        if (method == QStringLiteral("voice.create_clone") ||
            method == QStringLiteral("voice.delete_clone") ||
            method == QStringLiteral("voice.set_default") ||
            method == QStringLiteral("voice.rename_clone") ||
            method == QStringLiteral("voice.preview_clone")) {
            if (method == QStringLiteral("voice.create_clone"))
                setVoiceCloneState(QStringLiteral("idle"));
            emit voiceCloneResult(false, msg.isEmpty() ? code : msg);
            return;
        }
        // If creating the session failed, drop any queued first message so it can't
        // later land in an unrelated session.
        if (method == QStringLiteral("session.create")) {
            m_pendingText.clear();
            m_pendingImages.clear();
            m_pendingReplaceTaskScope = false;
            m_creatingSession = false;
        }
        emit errorOccurred(QStringLiteral("%1 failed: [%2] %3")
                               .arg(method.isEmpty() ? QStringLiteral("request") : method, code, msg));
        return;
    }

    // agent_desktop.info: the current session HAS a nested agent desktop — point
    // the live preview at its per-session engine and flag it so the in-chat peek
    // (and Home/Computer) can mirror it even for a plain chat (not just explicit
    // co-work). This is what makes "watch it live" work for ordinary sessions.
    if (method == QStringLiteral("agent_desktop.info")
        && ctx.startsWith(QStringLiteral("__browserdesk__:"))) {
        if (m_connected && !m_remoteMode && !m_coworkerSessionId.isEmpty()
            && ctx.mid(QStringLiteral("__browserdesk__:").size()) == m_coworkerSessionId
            && result.value(QStringLiteral("session_id")).toString() == m_coworkerSessionId)
            setCoworkerBrowserEndpoint(result.value(QStringLiteral("port")).toInt(),
                                      result.value(QStringLiteral("bearer")).toString());
        return;
    }
    if (method == QStringLiteral("agent_desktop.info")
        && ctx.startsWith(QStringLiteral("__botdesk__:"))) {
        const QString bid = ctx.mid(QStringLiteral("__botdesk__:").size());
        auto it = m_botDesks.find(bid);
        if (it == m_botDesks.end())
            return;   // nobody watches it any more
        const QString url = result.value(QStringLiteral("video_frame")).toString();
        it->url = url;
        it->bearer = result.value(QStringLiteral("bearer")).toString();
        const bool was = it->up;
        it->up = !url.isEmpty();
        if (was != it->up)
            emit botDesktopChanged(bid, it->up);
        return;
    }
    if (method == QStringLiteral("agent_desktop.info")) {
        // Drop a stale/out-of-order reply: if the user switched sessions while
        // this query was in flight, applying it would point the peek/mirror at
        // the OLD session's nested desktop. The ctx was tagged with the session
        // the query was issued for (refreshAgentDesktop).
        if (ctx.startsWith(QStringLiteral("__agentdesk__:"))
            && ctx.mid(QStringLiteral("__agentdesk__:").size()) != m_sessionId)
            return;
        const int port = result.value(QStringLiteral("port")).toInt();
        if (port > 0)
            setVideoEndpoint(QStringLiteral("http://127.0.0.1:") + QString::number(port));
        // The per-session engine uses its OWN bearer; the global one gets 401 on
        // /video/frame. Use the session bearer for the preview poll while this
        // session is active.
        const QString bearer = result.value(QStringLiteral("bearer")).toString();
        if (!bearer.isEmpty())
            m_videoBearer = bearer;
        setHasAgentDesktop(true);
        return;
    }

    if (method == QStringLiteral("session.create")) {
        if (!m_creatingSession)
            return; // the user switched away or canceled this pending create
        m_creatingSession = false;
        m_pendingSessionCreateApproval.clear();
        m_pendingSessionCreateContext.clear();
        const QString sid = result.value(QStringLiteral("session_id")).toString();
        if (!sid.isEmpty()) {
            m_sessionId = sid;
            emit sessionIdChanged();
            syncSubscriptions();   // subscribe to the session we just created
            setStatus(QStringLiteral("session ready"));

            // Flush a message the user typed BEFORE any session existed (the
            // no-buttons auto-create flow queued it in sendMessage()). This makes
            // "type and hit send on a fresh chat" just work.
            if (!m_pendingText.isEmpty() || !m_pendingImages.isEmpty()) {
                const QString pending = m_pendingText;
                const QVariantList pendingImgs = m_pendingImages;
                const bool replaceScope = m_pendingReplaceTaskScope;
                m_pendingText.clear();
                m_pendingImages.clear();
                m_pendingReplaceTaskScope = false;
                sendMessageWithTaskScope(pending, pendingImgs, replaceScope);
            }

            // The engine url for this session's per-session computer-use engine,
            // if the daemon reports it (else the per-session-port default is used).
            const QString engineUrl = result.value(QStringLiteral("engine_url")).toString();
            if (!engineUrl.isEmpty())
                setVideoEndpoint(engineUrl);

            if (ctx == QStringLiteral("coworker:agent")) {
                // Co-worker on the NESTED agent desktop: wire it up + start the
                // local mirror preview immediately (the user keeps their screen).
                setCoworkerSessionId(sid);
                emit coworkerStarted(sid);
                mirrorStart();
            } else if (ctx == QStringLiteral("coworker:real")) {
                // REAL-screen take-over: the daemon now runs its approval flow;
                // `driving` stays false until it confirms via a driving.state
                // event. Surface the pending request so the UI can show it.
                emit takeOverRequested(sid);
                // If the daemon reports the take-over is already active (auto-
                // approved tier), honor it.
                if (result.value(QStringLiteral("driving")).toBool())
                    setDriving(true);
            }
        }
    } else if (method == QStringLiteral("model.list")) {
        QStringList models;
        const QVariant raw = result.value(QStringLiteral("models"));
        for (const QVariant &v : raw.toList())
            models << v.toString();
        const QString brain = result.value(QStringLiteral("brain")).toString();
        emit modelsListed(brain, models);
    } else if (method == QStringLiteral("voice.list_voices")) {
        emit voicesListed(result.value(QStringLiteral("voices")).toList());
        // Forward the per-provider extras so the picker has both provider lists
        // and a {provider: [voices]} map without a second round-trip.
        emit voiceProvidersListed(
            result.value(QStringLiteral("stt_providers")).toList(),
            result.value(QStringLiteral("tts_providers")).toList(),
            result.value(QStringLiteral("voices_by_provider")).toMap());
    } else if (method == QStringLiteral("settings.get")) {
        // Cache the agent mode (plan|build|coworker) for the live HUD chip.
        {
            const QString am = result.contains(QStringLiteral("agent_mode"))
                                   ? result.value(QStringLiteral("agent_mode")).toString()
                                   : QStringLiteral("coworker");
            if (am != m_agentMode) {
                m_agentMode = am;
                emit agentModeChanged();
            }
        }
        // Sync the desktop notifications toggle from persisted settings.
        const QVariantMap n = result.value(QStringLiteral("notifications")).toMap();
        if (n.contains(QStringLiteral("enabled"))) {
            const bool en = n.value(QStringLiteral("enabled")).toBool();
            if (en != m_notify) {
                m_notify = en;
                emit notificationsChanged();
            }
        }
        emit settingsLoaded(result);
    } else if (method == QStringLiteral("settings.set") && ctx == QStringLiteral("__pinsetup__")) {
        const QString pin = m_pinSetupPin;
        m_pinSetupPin.clear();
        if (!pin.isEmpty())
            verifyPin(m_pinSetupChallenge, pin); // unlock with the PIN just set
    } else if (method == QStringLiteral("settings.set")) {
        emit settingsSaved();
    } else if (method == QStringLiteral("update.check")) {
        emit updateChecked(result.value(QStringLiteral("current")).toString(),
                           result.value(QStringLiteral("latest")).toString(),
                           result.value(QStringLiteral("behind")).toBool(),
                           result.value(QStringLiteral("version")).toString(),
                           result.value(QStringLiteral("reason")).toString());
    } else if (method == QStringLiteral("update.apply")) {
        emit updateApplied(result.value(QStringLiteral("updated")).toBool(),
                           result.value(QStringLiteral("to")).toString(),
                           result.value(QStringLiteral("reason")).toString());
    } else if (method == QStringLiteral("auth.request")) {
        // FAIL-OPEN is folded into the result: paired=false + state="approved"
        // means no phone is paired, so the LockGate unlocks immediately.
        emit authChallengeStarted(result.value(QStringLiteral("challenge_id")).toString(),
                                  result.value(QStringLiteral("state")).toString(),
                                  result.value(QStringLiteral("paired")).toBool());
    } else if (method == QStringLiteral("auth.status")) {
        emit authStateChanged(result.value(QStringLiteral("challenge_id")).toString(),
                              result.value(QStringLiteral("state")).toString());
    } else if (method == QStringLiteral("auth.verify_pin")) {
        // Correct PIN: the daemon already broadcast the unlock, but emit locally
        // too so the LockGate clears instantly.
        emit authStateChanged(result.value(QStringLiteral("challenge_id")).toString(),
                              QStringLiteral("approved"));
    } else if (method == QStringLiteral("policy.list")) {
        emit policyListed(result);
    } else if (method == QStringLiteral("policy.add")
               || method == QStringLiteral("policy.update")
               || method == QStringLiteral("policy.remove")
               || method == QStringLiteral("policy.set_default")) {
        if (result.value(QStringLiteral("pending_approval")).toBool()
            && !result.value(QStringLiteral("applied")).toBool()) {
            emit policyResult(method, result, QString());
            return;
        }
        emit policyChanged();
        policyList(); // refresh the Settings card after a mutation
    } else if (method == QStringLiteral("policy.test")) {
        emit policyTested(result.value(QStringLiteral("action")).toString(),
                          result.value(QStringLiteral("rule_id")).toString(),
                          result.value(QStringLiteral("note")).toString());
    } else if (method == QStringLiteral("mcp.list")) {
        emit mcpListed(result.value(QStringLiteral("servers")).toList());
    } else if (method == QStringLiteral("mcp.add")
               || method == QStringLiteral("mcp.remove")
               || method == QStringLiteral("mcp.set_enabled")) {
        emit mcpChanged();
        listMcp(); // refresh the list after a mutation
    } else if (method == QStringLiteral("mcp.test")) {
        emit mcpTested(ctx,
                       result.value(QStringLiteral("ok")).toBool(),
                       result.value(QStringLiteral("tools_count")).toInt(),
                       result.value(QStringLiteral("error")).toString());
    } else if (method == QStringLiteral("mcp.cli_list")) {
        emit mcpCliListed(result.value(QStringLiteral("servers")).toList());
    } else if (method == QStringLiteral("mcp.cli_set_enabled")) {
        // Importing/removing a CLI server changed the registry; the page re-queries
        // the CLI list (and may also refresh the Jarvis list) on mcpCliChanged.
        emit mcpCliChanged();
    } else if (method == QStringLiteral("connectors.list")) {
        emit connectorsListed(result.value(QStringLiteral("connectors")).toList());
    } else if (method == QStringLiteral("connectors.add")) {
        emit connectorsChanged();
        connectorsList(); // refresh the list after a mutation
    } else if (method == QStringLiteral("approval.list")) {
        // E44.03: re-surface pending registry asks after a (re)connect.
        for (const QVariant &v : result.value(QStringLiteral("approvals")).toList())
            surfaceDaemonAsk(QJsonObject::fromVariantMap(v.toMap()));
    } else if (method == QStringLiteral("plugins.catalog")) {
        emit pluginsListed(result.value(QStringLiteral("plugins")).toList());
    } else if (method == QStringLiteral("plugins.install")
               || method == QStringLiteral("plugins.set_enabled")
               || method == QStringLiteral("plugins.remove")) {
        emit pluginsChanged();
        loadPlugins(); // refresh the catalog after a mutation
    } else if (method == QStringLiteral("session.list")) {
        const QVariantList sessions = result.value(QStringLiteral("sessions")).toList();
        if (ctx == QStringLiteral("__subtree__"))
            emit subAgentTree(buildSubAgentTree(sessions));
        else
            emit sessionsListed(sessions);
    } else if (method == QStringLiteral("session.delete")) {
        // ctx carries the deleted session id; the Sessions page refreshes on it.
        emit sessionDeleted(ctx);
    } else if (method == QStringLiteral("session.history")
               && ctx.startsWith(QStringLiteral("__replay__:"))) {
        // Mission Control Replay (jarvis#66): ungated (any session) + keeps ts.
        QVariantList events;
        for (const QVariant &v : result.value(QStringLiteral("events")).toList()) {
            const QVariantMap row = v.toMap();
            QVariantMap evm = row.value(QStringLiteral("ev")).toMap();
            evm.insert(QStringLiteral("seq"), row.value(QStringLiteral("seq")));
            evm.insert(QStringLiteral("ts"), row.value(QStringLiteral("ts")));
            events << evm;
        }
        emit replayLoaded(result.value(QStringLiteral("session")).toMap(), events);
    } else if (method == QStringLiteral("session.history")
               && ctx.startsWith(QStringLiteral("__older__:"))) {
        // An OLDER page of the open chat ("load earlier" / scrolled to the top).
        const QString sid = ctx.mid(QStringLiteral("__older__:").size());
        if (sid != m_sessionId)
            return; // user moved on; the new chat has its own cursor
        QVariantList events;
        for (const QVariant &v : result.value(QStringLiteral("events")).toList()) {
            const QVariantMap row = v.toMap();
            QVariantMap evm = row.value(QStringLiteral("ev")).toMap();
            evm.insert(QStringLiteral("seq"), row.value(QStringLiteral("seq")));
            evm.insert(QStringLiteral("ts"), row.value(QStringLiteral("ts")));
            events << evm;
        }
        setHistoryPaging(result.value(QStringLiteral("has_more")).toBool(), false,
                         result.value(QStringLiteral("oldest_seq"), -1).toInt());
        emit sessionHistoryOlder(sid, events);
    } else if (method == QStringLiteral("session.history")) {
        // events: [{seq,ts,ev:{kind,...}}] — fold the inner ev out for QML.
        QVariantList events;
        for (const QVariant &v : result.value(QStringLiteral("events")).toList()) {
            const QVariantMap row = v.toMap();
            QVariantMap evm = row.value(QStringLiteral("ev")).toMap();
            evm.insert(QStringLiteral("seq"), row.value(QStringLiteral("seq")));
            evm.insert(QStringLiteral("ts"), row.value(QStringLiteral("ts")));
            events << evm;
        }
        const QString sid = ctx.isEmpty()
                                ? result.value(QStringLiteral("session")).toMap()
                                      .value(QStringLiteral("id")).toString()
                                : ctx;
        m_openingSession = false;
        // Drop a stale history reply: if the user already moved on (+ New cleared
        // m_sessionId, or opened a different session) while this async fetch was in
        // flight, replaying it would paint the old session's content into a chat
        // that no longer belongs to it. Only replay history for the CURRENT session.
        if (sid != m_sessionId) {
            qInfo("Bridge[session]: DROP stale session.history for %s (current=%s)",
                  qPrintable(sid), qPrintable(m_sessionId));
            return;
        }
        // Paging cursor for "load earlier" (an older daemon without the windowed
        // mode returns the whole log and no has_more -> no paging, still correct).
        setHistoryPaging(result.value(QStringLiteral("has_more")).toBool(), false,
                         result.value(QStringLiteral("oldest_seq"), -1).toInt());
        // The session's own brain/model so the composer pickers show what THIS chat
        // runs on (a reopened Sonnet chat used to show the default brain's gpt-5.5).
        const QVariantMap sess = result.value(QStringLiteral("session")).toMap();
        setSessionMeta(sess.value(QStringLiteral("brain")).toString(),
                       sess.value(QStringLiteral("model")).toString());
        // E05.05: the history we just painted is the resume cursor for this chat.
        for (const QVariant &v : events)
            m_outbox.noteSeq(sid, v.toMap().value(QStringLiteral("seq"), -1).toInt());
        emit sessionHistory(sid, events);
    } else if (method == QStringLiteral("memory.list")) {
        emit memoriesListed(result.value(QStringLiteral("memories")).toList(), false);
    } else if (method == QStringLiteral("memory.search")) {
        emit memoriesListed(result.value(QStringLiteral("memories")).toList(), true);
    } else if (method == QStringLiteral("memory.add")
               || method == QStringLiteral("memory.remove")) {
        emit memoryChanged();
        memoryList(); // refresh the list after a mutation
    } else if (method == QStringLiteral("memory.graph")) {
        emit memoryGraphLoaded(result);
    } else if (method == QStringLiteral("memory.entities.list")) {
        emit memoryEntitiesListed(result.value(QStringLiteral("entities")).toList());
    } else if (method == QStringLiteral("memory.entity.get")) {
        emit memoryEntityLoaded(result);
    } else if (method == QStringLiteral("memory.link")) {
        emit memoryChanged();
        memoryGraph(); // refresh the graph after a manual edge edit
    } else if (method == QStringLiteral("skills.list")) {
        emit skillsListed(result.value(QStringLiteral("skills")).toList());
    } else if (method == QStringLiteral("skills.get")) {
        emit skillLoaded(ctx,
                         result.value(QStringLiteral("frontmatter")).toMap(),
                         result.value(QStringLiteral("body")).toString(),
                         result.value(QStringLiteral("path")).toString());
    } else if (method == QStringLiteral("skills.create")
               || method == QStringLiteral("skills.remove")) {
        emit skillsChanged();
        skillsList(); // re-index after a self-authoring write / removal
    } else if (method == QStringLiteral("skills.list_archived")) {
        emit skillsArchivedListed(result.value(QStringLiteral("skills")).toList());
    } else if (method == QStringLiteral("skills.pin")) {
        skillsList(); // refresh the pinned badges
    } else if (method == QStringLiteral("skills.unarchive")) {
        emit skillsChanged();
        skillsList();         // restored skill joins the live list...
        skillsListArchived(); // ...and leaves the archive section
    } else if (method == QStringLiteral("skills.invoke")) {
        emit skillInvoked(ctx, result.value(QStringLiteral("message")).toString());
    } else if (method == QStringLiteral("skills.today")) {
        emit todayDigest(result.value(QStringLiteral("digest")).toString());
    } else if (method == QStringLiteral("agents.list")) {
        emit agentsListed(result.value(QStringLiteral("agents")).toList());
    } else if (method == QStringLiteral("agents.get")) {
        emit agentLoaded(ctx,
                         result.value(QStringLiteral("frontmatter")).toMap(),
                         result.value(QStringLiteral("system_prompt")).toString(),
                         result.value(QStringLiteral("path")).toString());
    } else if (method == QStringLiteral("agents.create")
               || method == QStringLiteral("agents.remove")) {
        emit agentsChanged();
        agentsList(); // re-index after a write / removal
    } else if (method == QStringLiteral("agents.dispatch")) {
        emit agentDispatched(result.value(QStringLiteral("session_id")).toString(),
                             result.value(QStringLiteral("agent")).toString());
    } else if (method == QStringLiteral("schedule.list")) {
        emit schedulesListed(result.value(QStringLiteral("schedules")).toList());
    } else if (method == QStringLiteral("schedule.create")
               || method == QStringLiteral("schedule.remove")
               || method == QStringLiteral("schedule.set_enabled")
               || method == QStringLiteral("schedule.run_now")) {
        emit schedulesChanged();
        scheduleList();   // refresh after a mutation
    } else if (method == QStringLiteral("outpost.list")) {
        emit outpostMachinesListed(result.value(QStringLiteral("machines")).toList());
    } else if (method == QStringLiteral("outpost.pair_start")) {
        emit outpostPairStarted(result);
    } else if (method == QStringLiteral("outpost.pair_status")) {
        emit outpostPairStatusResult(result);
    } else if (method == QStringLiteral("outpost.exec")) {
        const bool ook = result.contains(QStringLiteral("ok"))
                             ? result.value(QStringLiteral("ok")).toBool() : true;
        QString outText = result.value(QStringLiteral("output")).toString();
        if (!ook && outText.isEmpty()) {
            outText = result.value(QStringLiteral("error")).toString();
        }
        emit outpostExecResult(ctx, ook, outText);
    } else if (method == QStringLiteral("outpost.screenshot")) {
        const bool ook = result.contains(QStringLiteral("ok"))
                             ? result.value(QStringLiteral("ok")).toBool() : true;
        emit outpostScreenshotResult(ctx, ook,
                                     result.value(QStringLiteral("image_base64")).toString(),
                                     result.value(QStringLiteral("error")).toString());
    } else if (method == QStringLiteral("outpost.revoke")) {
        const bool ook = result.contains(QStringLiteral("ok"))
                             ? result.value(QStringLiteral("ok")).toBool() : true;
        emit outpostRevoked(ctx, ook);
        if (ook)
            outpostList();   // refresh the list after a successful revoke
    } else if (method == QStringLiteral("outpost.install_workload")) {
        emit outpostWorkloadInstalled(ctx, true, result.value(QStringLiteral("note")).toString(),
                                      QString(), result.value(QStringLiteral("session_id")).toString(),
                                      result.value(QStringLiteral("session_title")).toString());
    } else if (method == QStringLiteral("proxmox.status")) {
        emit proxmoxStatusResult(ctx, true, result.value(QStringLiteral("vms")).toList(), QString());
    } else if (method == QStringLiteral("proxmox.report")) {
        emit proxmoxReportResult(ctx, true, result.value(QStringLiteral("memories")).toList(),
                                 QString());
    } else if (method == QStringLiteral("proxmox.restart_vm")) {
        QString rest;
        const QString machine = splitMachineCtx(ctx, &rest);
        const int vmid = rest.isEmpty() ? result.value(QStringLiteral("vmid")).toInt()
                                        : rest.toInt();
        emit proxmoxVmRestarted(machine, vmid, true, QString());
    } else if (method == QStringLiteral("proxmox.set_blocklist")) {
        emit proxmoxBlocklistSet(ctx, true, result.value(QStringLiteral("vmids")).toList(), QString());
    } else if (method == QStringLiteral("proxmox.scout")) {
        emit proxmoxScoutStarted(ctx, true, QString());
    } else if (method == QStringLiteral("proxmox.scout_status")) {
        emit proxmoxScoutStatusResult(ctx, true,
                                      result.value(QStringLiteral("scout")).toMap(), QString());
    } else if (method == QStringLiteral("proxmox.vm_profile")) {
        QString rest;
        const QString machine = splitMachineCtx(ctx, &rest);
        const int vmid = rest.isEmpty() ? result.value(QStringLiteral("vmid")).toInt()
                                        : rest.toInt();
        emit proxmoxVmProfileResult(machine, vmid, true,
                                    result.value(QStringLiteral("profile")).toString(),
                                    QString());
    } else if (method == QStringLiteral("proxmox.questions")) {
        emit proxmoxQuestionsResult(ctx, true,
                                    result.value(QStringLiteral("questions")).toList(), QString());
    } else if (method == QStringLiteral("proxmox.answer")) {
        QString rest;
        const QString machine = splitMachineCtx(ctx, &rest);
        const QString qid = rest.isEmpty() ? result.value(QStringLiteral("qid")).toString() : rest;
        emit proxmoxAnswerResult(machine, qid, true, QString());
    } else if (method == QStringLiteral("proxmox.pinged_list")) {
        emit proxmoxPingedListResult(ctx, true,
                                     result.value(QStringLiteral("rules")).toList(),
                                     result.value(QStringLiteral("events")).toList(), QString());
    } else if (method == QStringLiteral("proxmox.pinged_add")) {
        emit proxmoxPingedAddResult(ctx, true, QString());
    } else if (method == QStringLiteral("proxmox.pinged_remove")) {
        emit proxmoxPingedRemoveResult(ctx, true, QString());
    } else if (method == QStringLiteral("audit.list")) {
        emit auditListed(result.value(QStringLiteral("entries")).toList());
    } else if (method == QStringLiteral("emergency.stop") || method == QStringLiteral("emergency.resume")) {
        QVariantMap rep = result.value(QStringLiteral("report")).toMap();
        if (rep.isEmpty())
            rep = result.value(QStringLiteral("last_report")).toMap();
        emit emergencyReport(rep, result.value(QStringLiteral("engaged")).toBool());
    } else if (method == QStringLiteral("vault.list")) {
        m_vaultEntries = result.value(QStringLiteral("entries")).toList();
        emit vaultListed(m_vaultEntries, m_vaultProfiles, QString());
    } else if (method == QStringLiteral("browser.profile.list")) {
        m_vaultProfiles = result.value(QStringLiteral("profiles")).toList();
        emit vaultListed(m_vaultEntries, m_vaultProfiles, QString());
    } else if (method == QStringLiteral("vault.add") || method == QStringLiteral("vault.remove")) {
        vaultList();
    } else if (method == QStringLiteral("killswitch.list")) {
        m_lastSwitches = result.value(QStringLiteral("switches")).toList();
        m_lastGlobalStop = result.value(QStringLiteral("global")).toBool();
        emit securityLoaded(m_lastSwitches, m_lastIncidents, m_lastGlobalStop);
    } else if (method == QStringLiteral("incidents.list")) {
        m_lastIncidents = result.value(QStringLiteral("incidents")).toList();
        emit securityLoaded(m_lastSwitches, m_lastIncidents, m_lastGlobalStop);
    } else if (method == QStringLiteral("killswitch.set") || method == QStringLiteral("killswitch.clear")) {
        loadSecurity();
    } else if (method == QStringLiteral("recovery_pin.status")) {
        emit recoveryPinStatus(result);
    } else if (method == QStringLiteral("recovery_pin.set")) {
        emit recoveryPinResult(true, QStringLiteral("Recovery PIN saved"));
        loadRecoveryPinStatus();
    } else if (method == QStringLiteral("task.list")) {
        emit tasksListed(result.value(QStringLiteral("tasks")).toList());
    } else if (desktopBudgetMethod(method)) {
        emit desktopBudgetResult(method, result, QString());
    } else if (ctx == QStringLiteral("__jobs__") || ctx.startsWith(QStringLiteral("__jobs__:"))) {
        QVariantMap tagged = result;
        if (ctx.size() > 9)
            tagged.insert(QStringLiteral("_tag"), ctx.mid(9));
        emit jobsResult(method, tagged, QString());
    } else if (method.startsWith(QStringLiteral("bots.")) || method.startsWith(QStringLiteral("inbox."))
               || method.startsWith(QStringLiteral("ledger.")) || method.startsWith(QStringLiteral("team."))) {
        if (ctx == QStringLiteral("__voice_conversation__")) {
            m_voiceOpening = false;
            m_voiceSessionId = result.value(QStringLiteral("session_id")).toString();
            syncSubscriptions();
            if (!m_voiceSessionId.isEmpty())
                emit voiceSessionIdChanged();
            const QString text = std::exchange(m_pendingVoiceText, {});
            if (!text.isEmpty() && !m_voiceSessionId.isEmpty())
                queueMessageFor(m_voiceSessionId, text, {});
        } else {
            emit teamResult(method, result, QString());
        }
    } else if (isIntelMethodName(method)) {
        if (method == QStringLiteral("connector.google.oauth.begin"))
            QDesktopServices::openUrl(QUrl(result.value(QStringLiteral("auth_url")).toString()));
        emit intelResult(method, result, QString());
    } else if (method.startsWith(QStringLiteral("policy.")) || method.startsWith(QStringLiteral("grants."))
               || method.startsWith(QStringLiteral("judge.")) || method.startsWith(QStringLiteral("constitution."))
            || method.startsWith(QStringLiteral("security."))
            || method.startsWith(QStringLiteral("session.workspace."))
               || method == QStringLiteral("intent.active")
               || method.startsWith(QStringLiteral("mcp.studio.")) || method.startsWith(QStringLiteral("mcp.pins."))
            || method.startsWith(QStringLiteral("mcp.provider."))) {
        emit policyResult(method, result, QString());
    } else if (method == QStringLiteral("devices.overview")) {
        emit devicesOverviewLoaded(result);
    } else if (method == QStringLiteral("devices.lend.set")) {
        devicesOverview();
    } else if (method.startsWith(QStringLiteral("task."))) {
        taskList(); // any task mutation: show the new state

    } else if (method == QStringLiteral("diff.stage")
               || method == QStringLiteral("diff.revert")
               || method == QStringLiteral("diff.commit")
               || method == QStringLiteral("diff.open_pr")) {
        const QString action = method.mid(5);   // strip "diff."
        const bool dok = result.contains(QStringLiteral("ok"))
                             ? result.value(QStringLiteral("ok")).toBool() : true;
        QString detail = result.value(QStringLiteral("message")).toString();
        if (detail.isEmpty())
            detail = result.value(QStringLiteral("url")).toString();
        emit diffActionResult(action, ctx, dok, detail);
        if (m_notify && action == QStringLiteral("open_pr")) {
            const QString url = result.value(QStringLiteral("url")).toString();
            if (!url.isEmpty())
                notify(QStringLiteral("Pull request opened"), url);
        }
    } else if (method == QStringLiteral("voice.stt")) {
        const QString text = result.value(QStringLiteral("text")).toString();
        if (ctx == QStringLiteral("__voicemode__")) {
            // Voice MODE round-trip: surface the transcript on the orb AND auto-send
            // it to the voice session so the model answers. Stay in "thinking" until
            // the assistant replies (the page speaks the reply -> "speaking").
            m_voiceModeStt = false;
            emit sttText(text);
            if (!text.trimmed().isEmpty()) {
                if (m_voiceSessionId.isEmpty()) {
                    m_pendingVoiceText = text.trimmed();
                    ensureVoiceSession();
                } else {
                    queueMessageFor(m_voiceSessionId, text.trimmed(), {});
                }
            } else if (m_handsFree) {
                resumeListening();
            } else {
                setVoiceState(QStringLiteral("idle"));
            }
            return;
        }
        setRecordingState(QStringLiteral("idle"));
        emit voiceTranscribed(text);
    } else if (method == QStringLiteral("voice.tts")) {
        m_ttsRequested = false;
        // This request is done — free the slot and send the next queued TTS so the
        // audio keeps arriving in strict request order.
        m_ttsReqInFlight = false;
        const QByteArray audio = QByteArray::fromBase64(
            result.value(QStringLiteral("audio_b64")).toString().toLatin1());
        if (!audio.isEmpty()) {
            // BOTH voice mode AND the chat "Speak replies" toggle now play through
            // the SAME single shared QMediaPlayer + FIFO queue (playTtsAudio). This
            // is the fix for clips talking over each other ACROSS messages: the old
            // chat path wrote one fixed temp file and spawned a NEW external player
            // per reply with no queue, so a second reply overwrote the file mid-read
            // and a second player ran at once. Now every clip — every segment AND
            // every separate message — is appended to one queue and drained one at a
            // time, so message 1 finishes completely before message 2 begins.
            playTtsAudio(audio, result.value(QStringLiteral("mime")).toString());
        }
        pumpTtsRequests();   // kick off the next queued request, if any
        if (audio.isEmpty()) {
            // Empty audio for one segment must NOT cut the conversation back to
            // listening while an earlier clip is still speaking or queued, or while
            // more requests are pending — only the queue draining ends the turn.
            if (ctx == QStringLiteral("__voicemode__") && !m_ttsPlaying &&
                m_ttsQueue.isEmpty() && m_ttsReqQueue.isEmpty() && !m_ttsReqInFlight) {
                if (m_handsFree)
                    resumeListening();
                else
                    setVoiceState(QStringLiteral("idle"));
            }
        }
        return;
    } else if (method == QStringLiteral("voice.preview_clone")) {
        // Synthesized sample for the picker's "▶ Preview" — play it like any TTS.
        const QByteArray audio = QByteArray::fromBase64(
            result.value(QStringLiteral("audio_b64")).toString().toLatin1());
        if (!audio.isEmpty())
            playTtsAudio(audio, result.value(QStringLiteral("mime")).toString());
        return;
    } else if (method == QStringLiteral("voice.create_clone") ||
               method == QStringLiteral("voice.delete_clone") ||
               method == QStringLiteral("voice.set_default") ||
               method == QStringLiteral("voice.rename_clone")) {
        if (method == QStringLiteral("voice.create_clone")) {
            setVoiceCloneState(QStringLiteral("idle"));
            m_voiceClipBytes.clear(); // consumed
        }
        emit voiceLibraryChanged(result.value(QStringLiteral("voices")).toList(),
                                 result.value(QStringLiteral("default")).toString());
        emit voiceCloneResult(true, QString());
        return;
    } else if (method == QStringLiteral("devices.pair_start")) {
        // { code, payload, qr_svg, expires_at }
        const QString qrSvg = result.value(QStringLiteral("qr_svg")).toString();
        const QString code = result.value(QStringLiteral("code")).toString();
        const QString payload = result.value(QStringLiteral("payload")).toString();
        // expires_at may arrive as epoch seconds (number) or an ISO string; the UI
        // only needs a numeric epoch for the countdown, so coerce defensively.
        const QVariant exp = result.value(QStringLiteral("expires_at"));
        emit pairingStarted(qrSvg, code, payload, exp.toDouble());
    } else if (method == QStringLiteral("extension.pair_start")) {
        // { code, expires_at, control_port } — one-paste extension pairing code.
        emit extensionPairingStarted(
            result.value(QStringLiteral("code")).toString(),
            result.value(QStringLiteral("expires_at")).toDouble());
    } else if (method == QStringLiteral("devices.list")) {
        emit devicesListed(result.value(QStringLiteral("devices")).toList());
    } else if (method == QStringLiteral("devices.revoke")) {
        emit devicesChanged();
        devicesList(); // refresh the paired-device list after a revoke
    } else if (isPhoneCallsMethod(method)) {
        emit phoneCallsResult(ctx, true, result, QString());
    } else if (method == QStringLiteral("phone.mcp")) {
        // Echo the result back to QML tagged with the caller's callId (ctx).
        // result is already the parsed { tool, data, text, error? } payload.
        emit phoneResult(ctx, result);
    } else if (method == QStringLiteral("phone.http")) {
        // Echo the result back to QML tagged with the caller's callId (ctx).
        // result shape: {status:int, data:<obj|array>, text?}.
        emit phoneHttpResult(ctx, result);
    } else if (method == QStringLiteral("phone.config")) {
        // ctx is the action ("get"|"set"|"test") we tagged the request with.
        if (ctx == QStringLiteral("set")) {
            emit phoneConfigSaved(result.value(QStringLiteral("ok")).toBool(),
                                  result.value(QStringLiteral("restarted")).toBool(),
                                  result.value(QStringLiteral("note")).toString());
        } else if (ctx == QStringLiteral("test")) {
            emit phoneConfigTested(result.value(QStringLiteral("reachable")).toBool(),
                                   result.value(QStringLiteral("twilio_configured")).toBool());
        } else {
            emit phoneConfigLoaded(result);
        }
    } else if (method == QStringLiteral("phone.policy.list")
               || method == QStringLiteral("phone.policy.set")
               || method == QStringLiteral("phone.policy.reset")
               || method == QStringLiteral("phone.policy.test")) {
        // list/set/reset all return the enriched capability map; echo it back
        // tagged with the caller's callId (ctx).
        emit phonePolicyResult(ctx, result);
    } else if (method == QStringLiteral("phone.twilio_verify_start")
               || method == QStringLiteral("phone.twilio_verify_status")
               || method == QStringLiteral("phone.twilio_caller_ids_list")) {
        emit twilioVerifyResult(ctx, result);
    }
    // ping / session.send / session.cancel / approval.respond: ack only.
}

// ---- E21.09: bot folders on this laptop <-> the bot's server workspace -------

int Bridge::callWith(const QString &method, const QVariantMap &params, FolderSync::Reply reply)
{
    if (!m_connected) { // never registered => can't wedge waiting for a reply that won't come
        reply(false, {}, QStringLiteral("not connected"));
        return -1;
    }
    const int id = request(method, params, QStringLiteral("__cb__"));
    m_callbacks.insert(id, std::move(reply));
    return id;
}

static FolderSync *ensureFolderSync(Bridge *b, FolderSync *&fs, QVariantMap &status,
                                    std::function<int(const QString &, const QVariantMap &, FolderSync::Reply)> call)
{
    if (fs)
        return fs;
    fs = new FolderSync(b);
    if (!qEnvironmentVariableIsEmpty("JARVIS_DATA_DIR"))
        fs->setStateDir(jarvis::dataDir() + QStringLiteral("/sync"));
    fs->setRpc([call](const QString &m, const QVariantMap &p, FolderSync::Reply r) { call(m, p, std::move(r)); });
    QObject::connect(fs, &FolderSync::status, b, [b, &status](const QString &bot, const QString &text, bool ok) {
        status.insert(bot, QVariantMap{{QStringLiteral("text"), text}, {QStringLiteral("ok"), ok},
                                       {QStringLiteral("at"), QDateTime::currentMSecsSinceEpoch()}});
        emit b->syncStatusChanged();
    });
    return fs;
}

QVariantMap Bridge::botFolders() const
{
    QSettings s;
    s.beginGroup(QStringLiteral("botFolders"));
    QVariantMap out;
    for (const QString &k : s.childKeys())
        out.insert(k, s.value(k));
    return out;
}

QString Bridge::defaultBotFolder(const QString &botName) const
{
    QString n = botName.trimmed();
    n.replace(QRegularExpression(QStringLiteral("[\\\\/:*?\"<>|]")), QStringLiteral("_"));
    return QDir::homePath() + QStringLiteral("/Cindro/") + (n.isEmpty() ? QStringLiteral("Bot") : n);
}

void Bridge::setBotFolder(const QString &bot, const QString &path)
{
    if (bot.isEmpty())
        return;
    QString local = path;
    if (local.startsWith(QStringLiteral("file://")))
        local = QUrl(local).toLocalFile();
    QSettings s;
    s.beginGroup(QStringLiteral("botFolders"));
    if (local.isEmpty())
        s.remove(bot);
    else
        s.setValue(bot, QDir::cleanPath(local));
    s.endGroup();
    s.sync();
    emit botFoldersChanged();
    // Tell the server which folder on which machine (per OS) mirrors the bot.
    request(QStringLiteral("workspace.folder.set"),
            QVariantMap{{QStringLiteral("bot"), bot}, {QStringLiteral("host"), QSysInfo::machineHostName()},
                        {QStringLiteral("os"), QSysInfo::productType()}, {QStringLiteral("path"), local}},
            QStringLiteral("__heartbeat__"));
    if (!local.isEmpty())
        syncBotFolder(bot);
    if (!m_syncTimer) {
        m_syncTimer = new QTimer(this);
        m_syncTimer->setInterval(30 * 1000);
        connect(m_syncTimer, &QTimer::timeout, this, &Bridge::syncAllFolders);
        m_syncTimer->start();
    }
}

void Bridge::syncBotFolder(const QString &bot)
{
    const QString dir = botFolders().value(bot).toString();
    if (dir.isEmpty() || !m_connected)
        return;
    syncFolderNow(bot, dir, {});
}

void Bridge::workspaceReviewCall(const QString &method, const QVariantMap &params, const QString &tag)
{
    static const QSet<QString> allowed{QStringLiteral("workspace.list"), QStringLiteral("workspace.sync_status"),
                                      QStringLiteral("workspace.conflicts"), QStringLiteral("workspace.conflict.inspect"),
                                      QStringLiteral("workspace.resolve_conflict"), QStringLiteral("workspace.request_root"),
                                      QStringLiteral("workspace.grant.request")};
    if (allowed.contains(method))
        callWith(method, params, [this, tag](bool, const QVariantMap &result, const QString &error) {
            emit workspaceReviewResult(tag, result, error);
        });
}

void Bridge::syncFolderNow(const QString &bot, const QString &dir, FolderSync::Done done)
{
    ensureFolderSync(this, m_folderSync, m_syncStatus,
                     [this](const QString &m, const QVariantMap &p, FolderSync::Reply r) { return callWith(m, p, std::move(r)); })
        ->sync(bot, dir, std::move(done));
}

void Bridge::syncAllFolders()
{
    if (!m_connected)
        return;
    const QVariantMap f = botFolders();
    for (auto it = f.begin(); it != f.end(); ++it)
        if (!m_folderSync || !m_folderSync->busy(it.key()))
            syncBotFolder(it.key());
}

// ---- E21.06: laptop / PC setup ------------------------------------------------

// Find cindro-core on the tailnet: every online peer from `tailscale status
// --json`, probed on the device port (8796). Reachable ones first.
void Bridge::discoverServers()
{
    auto *proc = new QProcess(this);
    connect(proc, &QProcess::finished, this, [this, proc](int code, QProcess::ExitStatus) {
        const QJsonObject st = QJsonDocument::fromJson(proc->readAllStandardOutput()).object();
        proc->deleteLater();
        if (code != 0 || st.isEmpty()) {
            emit serversFound({}, QStringLiteral("Tailscale isn't running or signed in on this computer. Sign in, or type the server's address."));
            return;
        }
        struct Peer { QString name, dns, ip, os; bool online; };
        QList<Peer> peers;
        const QJsonObject pm = st.value(QStringLiteral("Peer")).toObject();
        for (auto it = pm.begin(); it != pm.end(); ++it) {
            const QJsonObject p = it.value().toObject();
            const QJsonArray ips = p.value(QStringLiteral("TailscaleIPs")).toArray();
            if (ips.isEmpty())
                continue;
            QString dns = p.value(QStringLiteral("DNSName")).toString();
            if (dns.endsWith(QLatin1Char('.')))
                dns.chop(1);
            peers.append({p.value(QStringLiteral("HostName")).toString(), dns, ips.first().toString(),
                          p.value(QStringLiteral("OS")).toString(), p.value(QStringLiteral("Online")).toBool()});
        }
        if (peers.isEmpty()) {
            emit serversFound({}, QStringLiteral("No other computers on your tailnet yet."));
            return;
        }
        auto rows = std::make_shared<QVariantList>();
        auto left = std::make_shared<int>(int(peers.size()));
        for (const Peer &p : std::as_const(peers)) {
            auto *sock = new QTcpSocket(this);
            auto *timer = new QTimer(sock);
            timer->setSingleShot(true);
            auto finish = [this, sock, rows, left, p](bool reachable) {
                if (!sock->property("done").toBool()) {
                    sock->setProperty("done", true);
                    rows->append(QVariantMap{{QStringLiteral("name"), p.name}, {QStringLiteral("dns"), p.dns},
                                             {QStringLiteral("ip"), p.ip}, {QStringLiteral("os"), p.os},
                                             {QStringLiteral("online"), p.online}, {QStringLiteral("reachable"), reachable},
                                             {QStringLiteral("url"), (p.dns.isEmpty() ? p.ip : p.dns) + QStringLiteral(":8796")}});
                    sock->deleteLater();
                    if (--*left == 0) {
                        std::sort(rows->begin(), rows->end(), [](const QVariant &a, const QVariant &b) {
                            return a.toMap().value(QStringLiteral("reachable")).toBool() > b.toMap().value(QStringLiteral("reachable")).toBool();
                        });
                        emit serversFound(*rows, QString());
                    }
                }
            };
            connect(sock, &QTcpSocket::connected, sock, [finish] { finish(true); });
            connect(sock, &QTcpSocket::errorOccurred, sock, [finish] { finish(false); });
            connect(timer, &QTimer::timeout, sock, [finish] { finish(false); });
            timer->start(1500);
            if (p.online)
                sock->connectToHost(p.ip, 8796);
            else
                QTimer::singleShot(0, sock, [finish] { finish(false); });
        }
    });
    connect(proc, &QProcess::errorOccurred, this, [this, proc](QProcess::ProcessError e) {
        if (e == QProcess::FailedToStart) {
            emit serversFound({}, QStringLiteral("Tailscale isn't installed on this computer. Install it and sign in, or type the server's address."));
            proc->deleteLater();
        }
    });
    proc->start(QStringLiteral("tailscale"), {QStringLiteral("status"), QStringLiteral("--json")});
}

// What this computer lends (files, apps in an isolated desktop, Claude Code,
// the real screen: ask | never) — the device's OWN lend settings on the server.
void Bridge::setThisLend(const QVariantMap &patch)
{
    const QString id = m_remote.deviceId();
    if (id.isEmpty()) {
        emit lendSaved(false, QStringLiteral("Pair with your server first."));
        return;
    }
    request(QStringLiteral("devices.lend.set"), QVariantMap{{QStringLiteral("device_id"), id}, {QStringLiteral("patch"), patch}},
            QStringLiteral("__lend__"));
}

void Bridge::loadThisLend()
{
    const QString id = m_remote.deviceId();
    if (!id.isEmpty())
        request(QStringLiteral("devices.lend.get"), QVariantMap{{QStringLiteral("device_id"), id}}, QStringLiteral("__lendget__"));
}

// The installer's answers to "what may bots use here?" (Windows: the Inno page
// writes %APPDATA%\Cindro\lend-defaults.ini; Linux: ~/.config/Cindro/...).
QVariantMap Bridge::lendDefaults() const
{
#ifdef Q_OS_WIN
    const QString base = qEnvironmentVariable("APPDATA");
#else
    const QString base = QStandardPaths::writableLocation(QStandardPaths::GenericConfigLocation);
#endif
    QSettings ini(base + QStringLiteral("/Cindro/lend-defaults.ini"), QSettings::IniFormat);
    ini.beginGroup(QStringLiteral("lend"));
    QVariantMap out{{QStringLiteral("files"), true}, {QStringLiteral("desktop"), true},
                    {QStringLiteral("claude"), true}, {QStringLiteral("real"), QStringLiteral("ask")}};
    for (const char *k : {"files", "desktop", "claude"})
        if (ini.contains(QLatin1String(k)))
            out.insert(QLatin1String(k), ini.value(QLatin1String(k)).toString() == QStringLiteral("true"));
    if (ini.contains(QStringLiteral("real")))
        out.insert(QStringLiteral("real"), ini.value(QStringLiteral("real")).toString() == QStringLiteral("never")
                                               ? QStringLiteral("never") : QStringLiteral("ask"));
    return out;
}

bool Bridge::everConnected() const
{
    return m_everConnected || QSettings().value(QStringLiteral("everConnectedLocal")).toBool();
}
