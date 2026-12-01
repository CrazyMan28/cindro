import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import "ModelSettings.js" as Models
import "Configuration.js" as Configuration

CindroPopup {
    id: panel
    property var snapshot: ({})
    property var settings: ({})
    property var face: ({})
    property string title
    property string roleKey
    property bool technical: false
    property bool draftOnly: false
    property bool loading: false
    property bool requested: false
    property bool saving: false
    property bool dirty: false
    property string feedback: ""
    property bool failed: false
    property string chosenProvider: ""
    property string chosenModel: ""
    property string effort: ""
    property bool chatOnly: false
    property var fallback: []
    property var baseProfile: ({})
    property bool executionLimits: false
    signal draftAccepted(var profile)

    readonly property var currentSettings: {
        var bot = (snapshot.bots || []).find(entry => (entry.brain_settings || {}).key === roleKey)
        return bot ? bot.brain_settings : settings
    }
    readonly property var catalog: Models.models(snapshot, chosenProvider)
    readonly property var capability: catalog.find(m => m.id === chosenModel)
    readonly property var effortOptions: capability ? (capability.efforts || []) : ((snapshot.efforts || {})[chosenProvider] || [])
    readonly property bool chatRequired: chosenProvider === "api:anthropic" || chosenProvider === "api:gemini"
                                         || (!!capability && capability.tools === false)
    readonly property bool fingerprint: roleKey === "classifier" || roleKey === "escalation"
    readonly property bool hasOverride: !!Models.own(snapshot, roleKey)
    readonly property bool usable: !!chosenProvider && (!chatRequired || chatOnly) && !saving
    readonly property var providerOptions: [{ key: "", label: "Select a provider" }]
        .concat(Models.selectableProviders(snapshot, chosenProvider).map(p => ({ key: p, label: Models.name(p) })))
    readonly property var modelOptions: [{ key: "", label: "Provider default" }]
        .concat(catalog.map(m => ({ key: m.id, label: m.label || m.display_name || m.name || m.id })))
        .concat(chosenModel && !capability ? [{ key: chosenModel, label: chosenModel + " · outside catalog" }] : [])
    readonly property var availableFallbacks: (snapshot.profiles || []).filter(p =>
        p.role_key !== roleKey && !p.unsupported && !fallback.includes(p.role_key))

    parent: Overlay.overlay
    x: Math.round((parent.width - width) / 2)
    y: Math.round((parent.height - height) / 2)
    width: Math.max(240, Math.min(540, parent.width - 28))
    height: Math.max(180, Math.min(parent.height - 28, form.implicitHeight + padding * 2))
    padding: 20
    modal: true
    focus: true
    closePolicy: Popup.CloseOnEscape
    background: Rectangle { color: Tokens.s1; border.color: Tokens.line2; radius: Tokens.radiusR3 }
    Overlay.modal: Rectangle { color: "#b0000000" }
    enter: Transition {
        ParallelAnimation {
            NumberAnimation { property: "opacity"; from: 0; to: 1; duration: Theme.reducedMotion ? 0 : Tokens.motionFast }
            NumberAnimation { property: "scale"; from: Theme.reducedMotion ? 1 : 0.975; to: 1; duration: Theme.reducedMotion ? 0 : Tokens.motionFast }
        }
    }

    function openFor(key, name, brainSettings, botFace, isTechnical, draft) {
        roleKey = key
        title = name
        settings = brainSettings || ({})
        face = botFace || ({})
        technical = !!isTechnical
        draftOnly = !!draft
        requested = false
        dirty = false
        executionLimits = false
        saving = false
        failed = false
        feedback = ""
        setDraft(settings)
        if (!snapshot.providers) {
            loading = true
            requested = true
            bridge.intelCall("models.overview", { "refresh": true })
        }
        open()
    }

    function setDraft(brainSettings) {
        baseProfile = Models.own(snapshot, roleKey) || brainSettings.profile || ({})
        chosenProvider = baseProfile.provider || brainSettings.provider || ""
        chosenModel = baseProfile.model !== undefined ? baseProfile.model : (brainSettings.model || "")
        effort = baseProfile.effort || ""
        chatOnly = baseProfile.chat_only === true
        fallback = (baseProfile.fallback || []).filter(key => key !== roleKey)
        contextBudget.text = baseProfile.ctx_budget ? String(baseProfile.ctx_budget) : ""
        concurrency.text = baseProfile.concurrency ? String(baseProfile.concurrency) : ""
    }

    function chooseProvider(value) {
        if (chosenProvider === value)
            return
        dirty = true
        chosenProvider = value
        chosenModel = ""
        effort = ""
        chatOnly = false
    }

    function save() {
        var next = Object.assign({}, baseProfile, { role_key: roleKey, provider: chosenProvider, model: chosenModel,
                                     effort: effort, chat_only: chatOnly, fallback: fallback })
        if (!draftOnly) {
            next.ctx_budget = Number(contextBudget.text || 0)
            if (roleKey.indexOf("agent:") === 0)
                next.concurrency = Number(concurrency.text || 0)
        }
        if (draftOnly) {
            draftAccepted(next)
            close()
        } else {
            saving = true
            failed = false
            bridge.intelCall("profile.set", { profile: next })
        }
    }

    Connections {
        target: bridge
        enabled: panel.visible
        function onIntelResult(method, result, error) {
            if (method === "models.overview" && panel.requested) {
                panel.loading = false
                if (error) {
                    panel.failed = true
                    panel.feedback = error
                    return
                }
                panel.snapshot = result
                var bot = (result.bots || []).find(b => (b.brain_settings || {}).key === panel.roleKey)
                if (bot) panel.settings = bot.brain_settings
                if (!panel.dirty) panel.setDraft(panel.settings)
            } else if ((method === "profile.set" || method === "profile.remove") && panel.saving) {
                panel.saving = false
                panel.failed = !!error
                if (error) panel.feedback = error
                else if (result.state === "needs_approval") panel.feedback = "Approve the change with your fingerprint."
                else {
                    panel.feedback = "Saved"
                    panel.dirty = false
                    savedAnimation.restart()
                    if (method === "profile.remove")
                        panel.close()
                }
            } else if (method === "profile.test.result" && result.provider === panel.chosenProvider && result.model === panel.chosenModel) {
                panel.failed = !result.ok
                panel.feedback = result.ok ? (result.detail || "Provider test passed") : (result.detail || "Provider test failed")
            } else if (method === "profile.test" && error) {
                panel.failed = true
                panel.feedback = error
            }
        }
        function onIntelChanged() {
            if (panel.requested && !panel.loading)
                bridge.intelCall("models.overview", {})
        }
    }

    ScrollView {
        anchors.fill: parent
        contentWidth: availableWidth
        clip: true
        ColumnLayout {
            id: form
            width: parent.width
            spacing: 16

            RowLayout {
                Layout.fillWidth: true
                spacing: 12
                BotFace {
                    visible: !!panel.face.body
                    size: 44
                    bodyName: panel.face.body || "blob"
                    color: panel.face.colour || Tokens.fg
                    state: panel.face.state || "idle"
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 4
                    Text { Layout.fillWidth: true; text: panel.title; color: Tokens.fg; font.pixelSize: 23; font.family: Tokens.fontSans; font.weight: Font.DemiBold; wrapMode: Text.Wrap }
                    Text {
                        Layout.fillWidth: true; color: Tokens.mut; font.pixelSize: 13; font.family: Tokens.fontSans; wrapMode: Text.Wrap
                        text: panel.fingerprint ? "Changes require fingerprint approval"
                              : panel.technical ? "Role profile"
                              : panel.draftOnly ? "Model for this proposed specialist"
                              : Models.sourceLabel(panel.currentSettings)
                    }
                }
                CindroToolButton {
                    id: closeModel
                    text: "×"; Accessible.name: "Close model settings"
                    onClicked: panel.close(); palette.buttonText: Tokens.fg; font.pixelSize: 20
                    background: Rectangle { color: closeModel.hovered ? Tokens.s3 : Tokens.s2; radius: Tokens.radiusR1 }
                }
            }

            Text {
                Layout.fillWidth: true
                visible: panel.loading
                text: "Loading the model catalog…"
                color: Tokens.mut
            }
            ColumnLayout {
                Layout.fillWidth: true
                visible: !panel.loading && !!panel.snapshot.providers
                spacing: 14
                ModelChoice { label: "Provider"; key: panel.chosenProvider; options: panel.providerOptions; onPicked: value => panel.chooseProvider(value) }
                ModelChoice {
                    visible: !!panel.chosenProvider
                    label: "Model"; key: panel.chosenModel; options: panel.modelOptions; searchable: true
                    onPicked: value => { panel.dirty = true; panel.chosenModel = value; if (!panel.effortOptions.includes(panel.effort)) panel.effort = "" }
                }
                CindroTextField {
                    Layout.fillWidth: true
                    visible: panel.chosenProvider.indexOf("api:") === 0 && (panel.technical || panel.executionLimits)
                    placeholderText: "Custom model ID"
                    text: panel.chosenModel
                    onTextEdited: { panel.dirty = true; panel.chosenModel = text }
                    Accessible.name: "Custom model ID"
                }
                ModelChoice {
                    visible: panel.effortOptions.length > 0
                    label: "Reasoning effort"; key: panel.effort
                    options: [{ key: "", label: "Provider default" }].concat(panel.effortOptions.map(e => ({ key: e, label: Configuration.reasoningLabel(e) })))
                    onPicked: value => { panel.dirty = true; panel.effort = value }
                }
                Text {
                    visible: !!panel.capability || panel.chatRequired
                    Layout.fillWidth: true; color: Tokens.mut; font.pixelSize: 13; font.family: Tokens.fontSans; wrapMode: Text.Wrap
                    text: panel.chatRequired ? "This model can chat without access to Cindro tools."
                          : (panel.capability ? ["Tools supported", panel.capability.vision ? "Image input supported" : ""].filter(Boolean).join(" · ") : "")
                }
                CindroCheckBox {
                    visible: panel.chatRequired || panel.chatOnly
                    checked: panel.chatOnly
                    text: "Allow chat-only mode"
                    palette.windowText: Tokens.fg
                    onToggled: { panel.dirty = true; panel.chatOnly = checked }
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: !!panel.chosenProvider && !panel.fingerprint
                    spacing: 6
                    Repeater {
                        model: panel.fallback
                        delegate: RowLayout {
                            required property string modelData
                            required property int index
                            Layout.fillWidth: true
                            Text {
                                Layout.fillWidth: true
                                readonly property var saved: Models.own(panel.snapshot, parent.modelData)
                                text: (index + 1) + ". " + (saved ? Models.name(saved.provider) + " · " + Models.modelLabel(saved.model)
                                                                : Models.roleTitle(parent.modelData, panel.snapshot.bots) + " · missing profile")
                                color: Tokens.fg; font.pixelSize: 13; font.family: Tokens.fontSans; wrapMode: Text.Wrap
                            }
                            CindroToolButton {
                                text: "Remove"
                                palette.buttonText: Tokens.mut
                                onClicked: { panel.dirty = true; panel.fallback = panel.fallback.filter((_, i) => i !== index) }
                            }
                        }
                    }
                    ModelChoice {
                        label: "Fallback provider and model"
                        key: ""
                        options: [{ key: "", label: panel.fallback.length ? "Add another fallback" : "No fallback" }]
                            .concat(panel.availableFallbacks.map(p => ({ key: p.role_key,
                                label: Models.name(p.provider) + " · " + Models.modelLabel(p.model) + " · " + Models.roleTitle(p.role_key, panel.snapshot.bots) })))
                        onPicked: value => { if (value) { panel.dirty = true; panel.fallback = panel.fallback.concat([value]) } }
                    }
                    Text {
                        Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.mut; font.pixelSize: 12
                        text: "Choose from saved profiles. Set up a dedicated fallback in Advanced."
                    }
                }
                Btn {
                    visible: !panel.draftOnly && !!panel.chosenProvider
                    text: panel.executionLimits ? "Hide advanced options" : "Advanced options"
                    variant: "ghost"; icon: "sliders"
                    onClicked: panel.executionLimits = !panel.executionLimits
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: panel.executionLimits
                    spacing: 6
                    Text { text: "Memory context budget · tokens"; color: Tokens.mut }
                    CindroTextField { id: contextBudget; Layout.fillWidth: true; placeholderText: "Model default"; validator: IntValidator { bottom: 0 } onTextEdited: panel.dirty = true }
                    Text { visible: concurrency.visible; text: "Parallel background turns"; color: Tokens.mut }
                    CindroTextField { id: concurrency; visible: panel.roleKey.indexOf("agent:") === 0; Layout.fillWidth: true; placeholderText: "Provider default"; validator: IntValidator { bottom: 0 } onTextEdited: panel.dirty = true }
                }
            }

            Text {
                id: feedbackText
                Layout.fillWidth: true
                visible: text.length > 0
                text: panel.feedback || (panel.currentSettings.unsupported || "")
                color: panel.failed || (!panel.feedback && panel.currentSettings.unsupported) ? Tokens.amber : Tokens.green
                font.family: Tokens.fontSans; font.pixelSize: 13; wrapMode: Text.Wrap
                Accessible.ignored: !visible
                NumberAnimation on opacity { id: savedAnimation; from: 0.35; to: 1; duration: Theme.reducedMotion ? 0 : Tokens.motionBase; running: false }
            }

            Flow {
                Layout.fillWidth: true; spacing: 8
                visible: !panel.loading && !!panel.snapshot.providers
                Btn { text: panel.draftOnly ? "Use this model" : panel.saving ? "Saving…" : "Save model"; variant: "pri"; enabledBtn: panel.usable; onClicked: panel.save() }
                Btn {
                    visible: !panel.draftOnly
                    text: "Test connection"; enabledBtn: panel.usable
                    onClicked: {
                        panel.feedback = "Testing connection…"; panel.failed = false
                        bridge.intelCall("profile.test", { provider: panel.chosenProvider, model: panel.chosenModel })
                    }
                }
                Btn {
                    visible: !panel.draftOnly && panel.hasOverride
                    text: panel.technical ? "Reset profile" : "Use inherited model"; variant: "ghost"; enabledBtn: !panel.saving
                    onClicked: { panel.saving = true; bridge.intelCall("profile.remove", { role_key: panel.roleKey }) }
                }
            }
        }
    }
}
