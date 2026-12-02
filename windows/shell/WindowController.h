#pragma once

// windows/shell/WindowController.h — the Windows window controller.
//
// The Windows controller implements the shared QML window interface. It owns
// floating placement, the optional dock, the tray icon and global voice hotkey.

#include <QAbstractNativeEventFilter>
#include <QObject>
#include <QPointer>
#include <QRect>
#include <QString>
#include <QTimer>
#include <QtQml/qqmlregistration.h>

class QQuickWindow;

class WindowController : public QObject, public QAbstractNativeEventFilter
{
    Q_OBJECT
    QML_ELEMENT
    QML_SINGLETON

    // "float" | "dock"  (the persisted/current mode). "hidden" is transient.
    Q_PROPERTY(QString mode READ mode NOTIFY modeChanged)
    Q_PROPERTY(bool docked READ docked NOTIFY modeChanged)
    Q_PROPERTY(QString initialMode READ initialMode CONSTANT)
    Q_PROPERTY(int dockWidth READ dockWidth CONSTANT)

public:
    explicit WindowController(QObject *parent = nullptr, bool persistPlacement = true);
    ~WindowController() override;

    QString mode() const { return m_mode; }
    bool docked() const { return m_mode == QStringLiteral("dock"); }
    QString initialMode() const { return m_initialMode; }
    int dockWidth() const { return m_dockWidth; }

    // Register the two QML windows (called once from QML Component.onCompleted).
    Q_INVOKABLE void registerWindows(QObject *floatWin, QObject *dockWin);

    // ---- driving overlay (transparent, click-through, top-most) -------------
    // screenName/screenIndex pin the surface to a monitor (matched by name first,
    // then index) so the multi-monitor call sites in the shared QML work as-is.
    Q_INVOKABLE void configureOverlay(QObject *overlayWin,
                                      const QString &screenName = QString(),
                                      int screenIndex = -1);
    Q_INVOKABLE void showOverlay();
    Q_INVOKABLE void hideOverlay();

    // Present the current surface in response to an explicit user action.
    Q_INVOKABLE void present();

    // Switch to the right-anchored sidebar / back to the floating window / hide it.
    Q_INVOKABLE void dock();
    Q_INVOKABLE void undock();
    Q_INVOKABLE void hideDock();
    void toggleVisibility();
    void openVoice();
    bool showNotification(const QString &title, const QString &body);

    // E22.06: the global hotkey is configurable (QSettings "hotkey", or
    // cindro-sidebar.exe --hotkey "Ctrl+Alt+Space"); default Win+Space. Pressing
    // it opens Cindro straight on Voice Mode (the voice overlay); again hides.
    // If Windows refuses the combination (taken / reserved) it falls back to
    // Ctrl+Alt+J and `hotkey` says which one is active.
    Q_PROPERTY(QString hotkey READ hotkey NOTIFY hotkeyChanged)
    QString hotkey() const { return m_hotkeyActive; }
    Q_INVOKABLE bool setHotkey(const QString &spec);
    // "Win+Space" -> (MOD_WIN, VK_SPACE). False if it doesn't parse. (Unit-testable.)
    static bool parseHotkey(const QString &spec, unsigned *mods, unsigned *vk);

    // QAbstractNativeEventFilter: services the global hotkey (WM_HOTKEY) and the
    // tray-icon callback message on the GUI thread.
    bool nativeEventFilter(const QByteArray &eventType, void *message,
                           qintptr *result) override;

signals:
    void modeChanged();
    void hotkeyChanged();

private:
    bool eventFilter(QObject *watched, QEvent *event) override;
    void applyMode(const QString &mode, bool persist);
    QQuickWindow *activeWindow() const;
    bool needsPresentation() const;
    void anchorDockToRight(QQuickWindow *win);
    void restoreFloatPlacement();
    void updateFloatPlacement();
    void saveFloatPlacement();

    // Tray + global hotkey (Win32). installTray() needs a mapped window's HWND as
    // the callback target, so it is wired after registerWindows().
    void installTray();
    void removeTray();
    void installHotkey();
    void removeHotkey();

    QPointer<QQuickWindow> m_float;
    QPointer<QQuickWindow> m_dock;
    QPointer<QQuickWindow> m_overlay;

    QString m_mode;
    QString m_resumeMode;
    QString m_initialMode;
    const int m_dockWidth = 540;
    const bool m_persistPlacement;
    QTimer m_placementTimer;
    QRect m_normalPlacement;
    QString m_placementScreen;
    bool m_floatMaximized = false;

    quintptr m_trayWindowId = 0;
    bool m_hotkeyInstalled = false;
    QString m_hotkeyActive;      // the combination actually registered
};
