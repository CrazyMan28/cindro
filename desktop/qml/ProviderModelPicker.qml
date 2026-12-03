import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import "ModelSettings.js" as Models
import "Configuration.js" as Configuration

// The same catalog-backed choices serve bot profiles and the tool-less reviewer.
// Authentication stays in the existing Models provider manager.
ColumnLayout {
    id: picker
    property var snapshot: ({})
    property string selectedProvider: ""
    property string selectedModel: ""
    property string selectedEffort: ""
    property string objectPrefix: "model"
    property bool allowProviderDefault: true
    property bool showConnection: false
    property bool loading: false
    property string errorText: ""
    signal providerPicked(string value)
    signal modelPicked(string value)
    signal effortPicked(string value)
    signal refreshRequested()
    signal manageConnectionRequested(string provider)

    readonly property var catalog: Models.models(snapshot, selectedProvider)
    readonly property var capability: catalog.find(m => m.id === selectedModel)
    readonly property var efforts: Models.efforts(snapshot, selectedProvider, selectedModel)
    readonly property var discovery: (snapshot.discovery || {})[selectedProvider] || ({})
    readonly property var connection: Models.status(selectedProvider, snapshot)
    readonly property var providerOptions: [{ key: "", label: qsTr("Choose a provider") }]
        .concat(Models.selectableProviders(snapshot, selectedProvider).map(p => ({ key: p, label: (snapshot.provider_labels || {})[p] || Models.name(p) })))
    readonly property var modelOptions: [{ key: "", label: allowProviderDefault ? qsTr("Provider default") : qsTr("Choose a model") }]
        .concat(catalog.map(m => ({ key: m.id, label: m.label || m.display_name || m.name || m.id })))
        .concat(selectedModel && !capability ? [{ key: selectedModel, label: selectedModel + qsTr(" · outside catalog") }] : [])
    readonly property var effortOptions: [{ key: "", label: qsTr("Provider default") }]
        .concat(efforts.map(e => ({ key: e, label: Configuration.reasoningLabel(e) })))
        .concat(selectedEffort && !efforts.includes(selectedEffort) ? [{ key: selectedEffort, label: selectedEffort + qsTr(" · saved selection") }] : [])
    readonly property bool validSelection: !!selectedProvider && (allowProviderDefault || !!selectedModel)
    Layout.fillWidth: true
    spacing: 12

    GridLayout {
        Layout.fillWidth: true
        columns: picker.width >= 560 ? 2 : 1
        columnSpacing: 12
        rowSpacing: 12
        ModelChoice {
            objectName: picker.objectPrefix + "Provider"
            label: qsTr("Provider")
            key: picker.selectedProvider
            options: picker.providerOptions
            onPicked: value => picker.providerPicked(value)
        }
        ModelChoice {
            objectName: picker.objectPrefix + "Model"
            label: qsTr("Model")
            key: picker.selectedModel
            options: picker.modelOptions
            searchable: true
            enabled: !!picker.selectedProvider
            onPicked: value => picker.modelPicked(value)
        }
    }
    ModelChoice {
        objectName: picker.objectPrefix + "Effort"
        visible: picker.efforts.length > 0 || !!picker.selectedEffort
        label: qsTr("Reasoning effort")
        key: picker.selectedEffort
        options: picker.effortOptions
        onPicked: value => picker.effortPicked(value)
    }
    Text {
        Layout.fillWidth: true
        visible: !!picker.capability && picker.capability.efforts_verified === false && (!!picker.selectedEffort || picker.efforts.length > 0)
        text: qsTr("The catalog could not verify reasoning support for this model. The saved setting is preserved; test the connection before relying on it.")
        color: Tokens.mut
        font.family: Tokens.fontSans
        font.pixelSize: 12
        wrapMode: Text.Wrap
    }
    Text {
        objectName: picker.objectPrefix + "DiscoveryStatus"
        Layout.fillWidth: true
        visible: !!text
        text: picker.errorText || (picker.loading || picker.discovery.state === "loading" ? qsTr("Refreshing available models…")
              : picker.discovery.detail || (picker.selectedProvider && !picker.catalog.length ? qsTr("No models are available for this connection. Refresh or manage its connection below.") : ""))
        textFormat: Text.PlainText
        color: picker.errorText || ["error", "unavailable"].includes(picker.discovery.state) ? Tokens.amber : Tokens.mut
        font.family: Tokens.fontSans
        font.pixelSize: 12
        wrapMode: Text.Wrap
    }
    ColumnLayout {
        visible: picker.showConnection && !!picker.selectedProvider
        Layout.fillWidth: true
        spacing: 4
        Text {
            objectName: picker.objectPrefix + "ConnectionStatus"
            Layout.fillWidth: true
            text: picker.connection.label + (picker.connection.detail ? " · " + picker.connection.detail : "")
            textFormat: Text.PlainText
            color: picker.connection.tone === "good" ? Tokens.green : picker.connection.tone === "warn" ? Tokens.amber : Tokens.mut
            font.family: Tokens.fontSans
            font.pixelSize: 12
            wrapMode: Text.Wrap
        }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Btn {
                objectName: picker.objectPrefix + "ManageConnection"
                text: qsTr("Manage connection")
                variant: "ghost"
                small: true
                onClicked: picker.manageConnectionRequested(picker.selectedProvider)
            }
            Btn {
                objectName: picker.objectPrefix + "RefreshModels"
                text: picker.loading ? qsTr("Refreshing…") : qsTr("Refresh models")
                variant: "ghost"
                small: true
                enabledBtn: !picker.loading
                onClicked: picker.refreshRequested()
            }
        }
    }
    Btn {
        visible: !picker.selectedProvider && (picker.showConnection || !!picker.errorText)
        text: qsTr("Refresh models")
        variant: "ghost"
        small: true
        enabledBtn: !picker.loading
        onClicked: picker.refreshRequested()
    }
}
