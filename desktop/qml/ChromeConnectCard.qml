import QtQuick
import QtQuick.Layouts

// Connect the user's own Chrome profile ("Cindro — Personal Browser") to this
// computer's sharing provider. Reusable in sharing, onboarding and Settings.
// While visible it polls the provider's local status every 2 s; "connected"
// is the provider's verified hello + ready, not Core's tool availability.
Card {
    id: card
    objectName: "chromeConnectCard"
    title: qsTr("Connect Chrome")
    property string extensionPath: ""   // optional; otherwise from the local status
    property var status: ({})
    property bool polled: false
    property bool chromeOpened: false
    property bool pathCopied: false
    readonly property string path: extensionPath || status.extension_path || ""
    readonly property bool connected: status.chrome_connected === true
    readonly property string chromeState: status.chrome_state || ""
    readonly property string stateText: connected ? qsTr("✓ Extension connected")
        : chromeState === "profile_mismatch" ? qsTr("Another Chrome profile is connected. Choose Reset profile, then click Connect this profile in the Chrome profile you want.")
        : chromeState === "version_mismatch" ? qsTr("The extension is updating to this version of Cindro. If it does not reconnect, click Reload on it in chrome://extensions.")
        : chromeState === "invalid_hello" ? qsTr("The extension could not identify its profile. Reload it in chrome://extensions.")
        : chromeState === "handshake" ? qsTr("Extension found. Finishing the connection…")
        : chromeState === "provider_offline" ? qsTr("Cindro's sharing service is not running. Save sharing to start it.")
        : !path ? qsTr("Turn on Chrome in sharing and save to prepare the extension.")
        : qsTr("Not connected yet. Follow the steps below.")

    function poll() {
        card.status = bridge.windowsChromeStatus()
        card.polled = true
    }
    Timer {
        interval: 2000; repeat: true; triggeredOnStart: true
        running: card.visible
        onTriggered: card.poll()
    }

    Text {
        objectName: "chromeConnectState"
        Layout.fillWidth: true; wrapMode: Text.WordWrap; textFormat: Text.PlainText
        text: card.stateText
        color: card.connected ? Tokens.green : card.chromeState === "profile_mismatch" ? Tokens.amber : Tokens.fg
        font.bold: card.connected
    }
    ColumnLayout {
        Layout.fillWidth: true; spacing: 6
        visible: !card.connected && card.path.length > 0
        RowLayout {
            Layout.fillWidth: true
            Text { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Tokens.mut
                   text: card.chromeOpened ? qsTr("1. In the Chrome profile you want to share, paste the copied chrome://extensions into the address bar.")
                                           : qsTr("1. In the Chrome profile you want to share, open chrome://extensions.") }
            Btn { objectName: "openChromeExtensions"; small: true; text: qsTr("Open Chrome")
                  onClicked: { bridge.openChromeExtensions(); card.chromeOpened = true } }
        }
        Text { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Tokens.mut
               text: qsTr("2. Turn on Developer mode (top right) and leave it on. Chrome turns unpacked extensions off without it.") }
        RowLayout {
            Layout.fillWidth: true
            Text { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Tokens.mut
                   text: qsTr("3. Click Load unpacked and paste this folder:") }
            Btn { objectName: "copyExtensionPath"; small: true; text: card.pathCopied ? qsTr("Copied") : qsTr("Copy path")
                  onClicked: { bridge.copyToClipboard(card.path); card.pathCopied = true } }
        }
        Text { Layout.fillWidth: true; text: card.path; textFormat: Text.PlainText; color: Tokens.faint; elide: Text.ElideMiddle }
        Text { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Tokens.mut
               text: qsTr("4. Click the Cindro — Personal Browser icon in Chrome's toolbar, then Connect this profile.") }
    }
    Flow {
        Layout.fillWidth: true; spacing: 8
        Btn { small: true; text: qsTr("Open extension folder"); visible: card.path.length > 0
              onClicked: Qt.openUrlExternally(bridge.folderUrl(card.path)) }
        Btn { objectName: "resetChromeProfile"; small: true; text: qsTr("Reset profile")
              visible: card.status.chrome_profile_pinned === true || card.chromeState === "profile_mismatch"
              onClicked: bridge.windowsProviderSetup({chrome_reset_profile: true}) }
    }
    Text { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Tokens.faint
           visible: card.status.chrome_profile_pinned === true
           text: qsTr("Reset profile lets a different Chrome profile connect. The next profile that connects is the one Cindro can use.") }
}
