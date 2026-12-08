#include "WindowController.h"

#include <QByteArray>
#include <QEvent>
#include <QGuiApplication>
#include <QMargins>
#include <QQuickWindow>
#include <QRect>
#include <QScreen>
#include <QSettings>
#include <QSize>
#include <QWindow>

// <windows.h> (with NOMINMAX/WIN32_LEAN_AND_MEAN) is force-included via
// windows/shell/posix_compat.h for every Windows target; include it explicitly too
// so this file is self-describing and also compiles if the /FI is ever dropped.
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN 1
#endif
#ifndef NOMINMAX
#define NOMINMAX 1
#endif
#include <windows.h>
#include <shellapi.h>

namespace {
// Global hotkey id (RegisterHotKey) + the tray callback / tray icon ids.
constexpr int kHotkeyId = 0xB0B1;
constexpr UINT kTrayCallbackMsg = WM_APP + 0x20;
constexpr UINT kTrayIconId = 1;

HWND hwndOf(QQuickWindow *win)
{
    if (!win)
        return nullptr;
    return reinterpret_cast<HWND>(win->winId()); // forces native creation
}
} // namespace

WindowController::WindowController(QObject *parent, bool persistPlacement)
    : QObject(parent), m_persistPlacement(persistPlacement)
{
    // Cindro always opens as a normal window. Docking to the screen edge is a
    // choice for the current session only: a remembered dock made every launch
    // open stuck to the side after one click of "Dock to edge". The normal
    // window's own size, screen and maximized state are still remembered.
    m_initialMode = QStringLiteral("float");
    m_mode = m_resumeMode = m_initialMode;

    m_placementTimer.setSingleShot(true);
    m_placementTimer.setInterval(250);
    connect(&m_placementTimer, &QTimer::timeout, this, &WindowController::saveFloatPlacement);

    if (m_persistPlacement) {
        qApp->installNativeEventFilter(this);
        installHotkey();
    }
}

WindowController::~WindowController()
{
    removeTray();
    removeHotkey();
    if (qApp)
        qApp->removeNativeEventFilter(this);
}

void WindowController::registerWindows(QObject *floatWin, QObject *dockWin)
{
    m_float = qobject_cast<QQuickWindow *>(floatWin);
    m_dock = qobject_cast<QQuickWindow *>(dockWin);
    if (m_dock) {
        m_dock->setFlags(Qt::Window | Qt::FramelessWindowHint);
        m_dock->setTransientParent(nullptr);
    }
    if (m_persistPlacement) {
        restoreFloatPlacement();
        if (m_float) {
            m_float->installEventFilter(this);
            connect(m_float, &QWindow::screenChanged, this, [this] {
                updateFloatPlacement();
                m_placementTimer.start();
            });
        }
        installTray();
    }
}

// Right-edge "sidebar" geometry — the Windows analogue of the layer-shell dock.
void WindowController::anchorDockToRight(QQuickWindow *win)
{
    if (!win)
        return;
    QScreen *scr = win->screen() ? win->screen() : QGuiApplication::primaryScreen();
    if (!scr)
        return;
    const QRect avail = scr->availableGeometry();
    const int w = qMin(m_dockWidth, avail.width());
    win->setMinimumSize(QSize(qMin(380, w), 480));
    win->setMaximumSize(QSize(16777215, 16777215));
    win->setGeometry(QRect(avail.right() - w + 1, avail.top(), w, avail.height()));
}

void WindowController::restoreFloatPlacement()
{
    if (!m_float)
        return;
    QSettings settings;
    const QRect saved = settings.value(QStringLiteral("window/floatPlacement")).toRect();
    const QString screenName = settings.value(QStringLiteral("window/floatScreen")).toString();
    QScreen *savedScreen = nullptr;
    for (QScreen *screen : QGuiApplication::screens()) {
        if (screen->name() == screenName) {
            savedScreen = screen;
            break;
        }
    }
    QScreen *screen = savedScreen ? savedScreen : QGuiApplication::primaryScreen();
    if (!screen)
        return;

    m_float->setScreen(screen);
    m_float->create();
    const QMargins margins = m_float->frameMargins();
    const QSize frameInsets(margins.left() + margins.right(), margins.top() + margins.bottom());
    const QRect workArea = screen->availableGeometry();
    const QSize maxClient = (workArea.size() - frameInsets).expandedTo(m_float->minimumSize());
    const QSize wanted = saved.isValid() ? saved.size() : m_float->size();
    const QSize client = wanted.expandedTo(m_float->minimumSize()).boundedTo(maxClient);
    const QSize room = workArea.size() - client - frameInsets;
    QPoint offset = saved.isValid() && savedScreen ? saved.topLeft() : QPoint(room.width() / 2, room.height() / 2);
    offset.setX(qBound(0, offset.x(), qMax(0, room.width())));
    offset.setY(qBound(0, offset.y(), qMax(0, room.height())));
    m_float->resize(client);
    m_float->setFramePosition(workArea.topLeft() + offset);
    m_normalPlacement = QRect(offset, client);
    m_placementScreen = screen->name();
    m_floatMaximized = settings.value(QStringLiteral("window/floatMaximized"), false).toBool();
    if (m_floatMaximized)
        m_float->setWindowState(Qt::WindowMaximized);
}

void WindowController::updateFloatPlacement()
{
    if (!m_float || !m_float->isVisible())
        return;
    const HWND hwnd = hwndOf(m_float);
    if (!hwnd || ::IsIconic(hwnd))
        return;

    // Qt reports the current client geometry even during a maximize. Keep the
    // last normal size and position for the next launch, in logical pixels.
    m_floatMaximized = ::IsZoomed(hwnd);
    if (QScreen *screen = m_float->screen()) {
        m_placementScreen = screen->name();
        if (!m_floatMaximized) {
            m_normalPlacement = QRect(m_float->framePosition() - screen->availableGeometry().topLeft(),
                                      m_float->size());
        }
    }
}

void WindowController::saveFloatPlacement()
{
    if (!m_persistPlacement || !m_normalPlacement.isValid())
        return;
    m_placementTimer.stop();
    QSettings settings;
    settings.setValue(QStringLiteral("window/floatPlacement"), m_normalPlacement);
    settings.setValue(QStringLiteral("window/floatScreen"), m_placementScreen);
    settings.setValue(QStringLiteral("window/floatMaximized"), m_floatMaximized);
}

bool WindowController::eventFilter(QObject *watched, QEvent *event)
{
    if (watched == m_float.data()) {
        switch (event->type()) {
        case QEvent::Move:
        case QEvent::Resize:
        case QEvent::WindowStateChange:
            updateFloatPlacement();
            m_placementTimer.start();
            break;
        case QEvent::Close:
            updateFloatPlacement();
            saveFloatPlacement();
            break;
        default:
            break;
        }
    }
    return false;
}

QQuickWindow *WindowController::activeWindow() const
{
    return m_resumeMode == QStringLiteral("dock") ? m_dock.data() : m_float.data();
}

bool WindowController::needsPresentation() const
{
    const auto *win = activeWindow();
    return win && (!win->isVisible() || win->windowStates().testFlag(Qt::WindowMinimized));
}

void WindowController::applyMode(const QString &mode, bool persist)
{
    Q_UNUSED(persist) // the mode is per session; see the constructor
    if (mode == QStringLiteral("hidden")) {
        if (auto *win = activeWindow())
            win->hide();
        m_mode = mode;
        emit modeChanged();
        return;
    }

    if (mode == QStringLiteral("dock")) {
        if (m_float) {
            updateFloatPlacement();
            saveFloatPlacement();
            m_float->hide();
        }
        if (m_dock && !m_dock->isVisible()) {
            if (m_resumeMode != mode && m_float)
                m_dock->setScreen(m_float->screen());
            anchorDockToRight(m_dock);
        }
    } else if (m_dock) {
        m_dock->hide();
    }

    m_mode = m_resumeMode = mode;

    emit modeChanged();
    present();
}

void WindowController::present()
{
    if (m_mode == QStringLiteral("hidden")) {
        applyMode(m_resumeMode, /*persist=*/false);
        return;
    }
    QQuickWindow *win = activeWindow();
    if (!win)
        return;
    const bool showing = !win->isVisible();
    const auto state = win->windowStates();
    if (showing)
        win->show();
    const HWND hwnd = hwndOf(win);
    if (!hwnd)
        return;
    if (::IsIconic(hwnd))
        ::ShowWindow(hwnd, SW_RESTORE);
    else if (showing && state.testFlag(Qt::WindowMaximized) && !::IsZoomed(hwnd))
        // A launcher's STARTUPINFO can override the first native show command.
        ::ShowWindow(hwnd, SW_MAXIMIZE);
    if (::GetForegroundWindow() != hwnd)
        ::SetForegroundWindow(hwnd);
}

void WindowController::dock()
{
    applyMode(QStringLiteral("dock"), /*persist=*/true);
}

void WindowController::undock()
{
    applyMode(QStringLiteral("float"), /*persist=*/true);
}

void WindowController::hideDock()
{
    applyMode(QStringLiteral("hidden"), /*persist=*/false);
}

void WindowController::toggleVisibility()
{
    if (needsPresentation())
        present();
    else
        applyMode(QStringLiteral("hidden"), /*persist=*/false);
}

// ---- driving overlay -------------------------------------------------------
// Transparent, click-through, always-on-top layered window pinned to one monitor.
// Minimal compiling implementation: the shared DrivingOverlay.qml draws the agent
// cursor + banner; here we only make the native window non-interactive and topmost.
void WindowController::configureOverlay(QObject *overlayWin,
                                        const QString &screenName, int screenIndex)
{
    auto *win = qobject_cast<QQuickWindow *>(overlayWin);
    if (!win)
        return;
    m_overlay = win;

    // Resolve + pin the target monitor (name first, then index) before create().
    const QList<QScreen *> screens = QGuiApplication::screens();
    QScreen *target = nullptr;
    if (!screenName.isEmpty()) {
        for (QScreen *sc : screens) {
            if (sc->name() == screenName) { target = sc; break; }
        }
    }
    if (!target && screenIndex >= 0 && screenIndex < screens.size())
        target = screens.at(screenIndex);
    if (target)
        win->setScreen(target);

    win->setFlags(Qt::FramelessWindowHint | Qt::WindowStaysOnTopHint | Qt::Tool |
                  Qt::WindowDoesNotAcceptFocus);
    win->setColor(Qt::transparent);
    // Qt's own click-through hint (empty input region at the platform level).
    win->setFlag(Qt::WindowTransparentForInput, true);

    const QRect geo = target ? target->geometry() : win->geometry();
    win->setGeometry(geo);
    win->show();

    // Belt-and-suspenders at the Win32 level: layered + transparent (mouse passes
    // through) + topmost + no-activate, so the overlay never steals input.
    if (HWND hwnd = hwndOf(win)) {
        LONG_PTR ex = ::GetWindowLongPtr(hwnd, GWL_EXSTYLE);
        ex |= WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
        ::SetWindowLongPtr(hwnd, GWL_EXSTYLE, ex);
        ::SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0,
                       SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
}

void WindowController::showOverlay()
{
    if (!m_overlay)
        return;
    configureOverlay(m_overlay);
    m_overlay->show();
    m_overlay->raise();
}

void WindowController::hideOverlay()
{
    if (m_overlay)
        m_overlay->hide();
}

// ---- tray icon (Shell_NotifyIcon) ------------------------------------------
void WindowController::installTray()
{
    if (m_trayWindowId)
        return;
    HWND hwnd = hwndOf(m_float ? m_float.data() : m_dock.data());
    if (!hwnd)
        return;

    NOTIFYICONDATAW nid{};
    nid.cbSize = sizeof(nid);
    nid.hWnd = hwnd;
    nid.uID = kTrayIconId;
    nid.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
    nid.uCallbackMessage = kTrayCallbackMsg;
    nid.hIcon = ::LoadIconW(::GetModuleHandleW(nullptr), MAKEINTRESOURCEW(1));
    const wchar_t tip[] = L"Cindro";
    wcsncpy_s(nid.szTip, tip, _TRUNCATE);
    if (::Shell_NotifyIconW(NIM_ADD, &nid))
        m_trayWindowId = reinterpret_cast<quintptr>(hwnd);
}

void WindowController::removeTray()
{
    if (!m_trayWindowId)
        return;
    NOTIFYICONDATAW nid{};
    nid.cbSize = sizeof(nid);
    nid.hWnd = reinterpret_cast<HWND>(m_trayWindowId);
    nid.uID = kTrayIconId;
    ::Shell_NotifyIconW(NIM_DELETE, &nid);
    m_trayWindowId = 0;
}

bool WindowController::showNotification(const QString &title, const QString &body)
{
    installTray();
    if (!m_trayWindowId)
        return false;
    NOTIFYICONDATAW nid{};
    nid.cbSize = sizeof(nid);
    nid.hWnd = reinterpret_cast<HWND>(m_trayWindowId);
    nid.uID = kTrayIconId;
    nid.uFlags = NIF_INFO;
    nid.dwInfoFlags = NIIF_INFO;
    wcsncpy_s(nid.szInfoTitle, qUtf16Printable(title), _TRUNCATE);
    wcsncpy_s(nid.szInfo, qUtf16Printable(body), _TRUNCATE);
    if (::Shell_NotifyIconW(NIM_MODIFY, &nid)) {
        qInfo("WindowController: Windows shell accepted a reminder notification");
        if (QCoreApplication::arguments().contains(QStringLiteral("--log-ui")))
            qInfo("uistate:reminder-delivered");
        return true;
    }
    qWarning("WindowController: Windows shell rejected a reminder notification");
    return false;
}

// ---- global hotkey (configurable, default Win+Space) -------------------------
bool WindowController::parseHotkey(const QString &spec, unsigned *mods, unsigned *vk)
{
    unsigned m = 0, k = 0;
    const QStringList parts = spec.split(QLatin1Char('+'), Qt::SkipEmptyParts);
    if (parts.isEmpty())
        return false;
    for (int i = 0; i < parts.size(); ++i) {
        const QString t = parts.at(i).trimmed().toLower();
        const bool last = i == parts.size() - 1;
        if (t == QStringLiteral("win") || t == QStringLiteral("meta") || t == QStringLiteral("super"))
            m |= MOD_WIN;
        else if (t == QStringLiteral("ctrl") || t == QStringLiteral("control"))
            m |= MOD_CONTROL;
        else if (t == QStringLiteral("alt"))
            m |= MOD_ALT;
        else if (t == QStringLiteral("shift"))
            m |= MOD_SHIFT;
        else if (!last)
            return false; // only the last part is the key
        else if (t == QStringLiteral("space"))
            k = VK_SPACE;
        else if (t == QStringLiteral("enter") || t == QStringLiteral("return"))
            k = VK_RETURN;
        else if (t.size() == 1 && t.at(0).isLetterOrNumber() && t.at(0).unicode() < 128)
            k = t.at(0).toUpper().unicode();
        else if (t.startsWith(QLatin1Char('f')) && t.mid(1).toInt() >= 1 && t.mid(1).toInt() <= 24)
            k = VK_F1 + unsigned(t.mid(1).toInt() - 1);
        else
            return false;
    }
    if (!k || !m)
        return false; // a bare key would steal it from every app
    *mods = m;
    *vk = k;
    return true;
}

void WindowController::installHotkey()
{
    if (m_hotkeyInstalled)
        return;
    // hwnd == NULL => WM_HOTKEY is posted to THIS (GUI) thread's message queue,
    // delivered through Qt's event dispatcher to our nativeEventFilter().
    QSettings s;
    const QString wanted = s.value(QStringLiteral("hotkey"), QStringLiteral("Win+Space")).toString();
    for (const QString &spec : {wanted, QStringLiteral("Ctrl+Alt+J")}) {
        unsigned mods = 0, vk = 0;
        if (!parseHotkey(spec, &mods, &vk))
            continue;
        if (::RegisterHotKey(nullptr, kHotkeyId, mods | MOD_NOREPEAT, vk)) {
            m_hotkeyInstalled = true;
            if (m_hotkeyActive != spec) {
                m_hotkeyActive = spec;
                emit hotkeyChanged();
            }
            return;
        }
    }
    if (!m_hotkeyActive.isEmpty()) {
        m_hotkeyActive.clear();
        emit hotkeyChanged();
    }
}

bool WindowController::setHotkey(const QString &spec)
{
    unsigned mods = 0, vk = 0;
    if (!parseHotkey(spec, &mods, &vk))
        return false;
    QSettings().setValue(QStringLiteral("hotkey"), spec);
    removeHotkey();
    installHotkey();
    return m_hotkeyActive == spec;
}

void WindowController::removeHotkey()
{
    if (!m_hotkeyInstalled)
        return;
    ::UnregisterHotKey(nullptr, kHotkeyId);
    m_hotkeyInstalled = false;
}

// The hotkey opens Cindro straight on Voice Mode (the shared QML's float window
// exposes `panel` with `voiceIndex`, the same jump --voice makes at launch).
void WindowController::openVoice()
{
    if (!m_float)
        return;
    QObject *panel = m_float->property("panel").value<QObject *>();
    if (panel && panel->property("voiceIndex").isValid())
        panel->setProperty("currentIndex", panel->property("voiceIndex"));
}

bool WindowController::nativeEventFilter(const QByteArray &eventType, void *message,
                                         qintptr *result)
{
    Q_UNUSED(result);
    if (eventType != QByteArrayLiteral("windows_generic_MSG")
        && eventType != QByteArrayLiteral("windows_dispatcher_MSG"))
        return false;
    auto *msg = static_cast<MSG *>(message);
    if (!msg)
        return false;

    if (msg->message == WM_HOTKEY && static_cast<int>(msg->wParam) == kHotkeyId) {
        const bool open = needsPresentation();
        toggleVisibility();
        if (open)
            openVoice();
        return true;
    }
    if (msg->message == kTrayCallbackMsg) {
        const UINT mouse = LOWORD(msg->lParam);
        if (mouse == WM_LBUTTONUP)
            toggleVisibility();
        else if (mouse == WM_RBUTTONUP || mouse == WM_LBUTTONDBLCLK || mouse == NIN_BALLOONUSERCLICK)
            present();
        return true;
    }
    return false;
}
