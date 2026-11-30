import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import QtQuick.Dialogs
import "ModelSettings.js" as Models

// M4 / E21.01: the first-run conversation, the prototype Onboarding() — no form
// screens, just the main bot talking: look first (body + colour, live preview),
// then its name and yours, its personality, what's on your plate (→ a proposed
// team, E21.03), pairing the phone with a QR (E21.04), and the briefing time
// last (creates the schedule, E21.08). Every answer goes to the server
// (onboarding.answer), so the chat resumes after a restart or on the phone.
Rectangle {
    id: onb
    color: "#000000"
    signal finished()
    property var st: ({})
    property string err: ""
    readonly property string stage: st.done ? "done" : (st.stage || "look")
    readonly property var ex: st.executive || ({ name: "Cindro", face: { body: "blob", colour: "#f4f4f5" } })
    readonly property var answers: st.answers || ({})
    property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected

    // look: a live preview before it's saved
    property string pickBody: (ex.face || {}).body || "blob"
    property string pickColour: (ex.face || {}).colour || "#f4f4f5"
    // names: two answers in the composer, then one onboarding.answer
    property string botName: ""
    // life: multi-select
    property var life: []
    // brief: team first (proposals from life), then the times
    property bool teamDecided: false
    property var proposalModels: ({})
    property var hireQueue: []
    property bool hiring: false
    property string hireError: ""
    property string proposalName: ""
    property var savedProposalModels: ({})

    function hireNext() {
        if (!hireQueue.length) {
            hiring = false
            teamDecided = true
            return
        }
        var proposed = hireQueue[0]
        var name = (proposed.identity || proposed).name
        var existing = hired.find(b => b.name === name)
        if (existing && proposalModels[name])
            bridge.intelCall("profile.set", { profile: Object.assign({}, proposalModels[name], { role_key: "agent:" + existing.id }) })
        else
            bridge.teamCall("bots.hire", { bot: proposed.identity ? Object.assign({}, proposed, proposed.identity) : proposed })
    }
    function finishHire() {
        hireQueue = hireQueue.slice(1)
        hireNext()
    }

    ModelProfileSheet { id: executiveModel }
    ModelProfileSheet {
        id: proposedModel
        onDraftAccepted: function(profile) {
            onb.proposalModels = Object.assign({}, onb.proposalModels, { [onb.proposalName]: profile })
        }
    }
    property string qrSvg: ""
    // E21.04: the pair card notices the phone itself (devices.changed -> overview)
    property var phonesBefore: null   // phone ids when the QR appeared
    property bool phonePaired: false
    function phoneIds(ov) { return (ov.devices || []).filter(function (d) { return d.kind === "phone" }).map(function (d) { return d.id }) }
    // E21.03 connector cards: what's connected (connector.list), which provider's
    // consent is open, and the scopes the user reviewed for the main bot.
    property var conns: []
    property string consent: ""
    property var reviewed: ["calendar.read", "github.read", "canvas.read"]
    property string connMsg: ""
    property bool needGoogleClient: false
    // E21.08 fact review (candidates from the server; you keep / edit / add) + voice
    property var factEdits: []      // [{text, keep}]
    property var voices: []
    property string voiceError: ""
    // E21.09: each bot's folder on this laptop, picked at the end of the chat
    property var hired: []          // [{id, name}] hired from this chat
    property var folderPick: ({})   // bot id -> path chosen here
    property string folderFor: ""
    function folderOf(id, name) { return folderPick[id] || bridge.botFolders[id] || bridge.defaultBotFolder(name) }
    property string pickVoice: ""
    function seedFacts() {
        factEdits = (st.fact_candidates || []).map(function (f) { return { text: f.text, source: f.source, keep: true } })
    }
    readonly property var providers: [
        { id: "google", name: "Google", logo: "G", colour: "#4285f4",
          scopes: [["calendar.read", "Calendar (read)"], ["calendar.write", "Calendar events (asks before changes)"],
                   ["gmail.read", "Gmail (read)"], ["drive.read", "Drive files you pick"]] },
        { id: "github", name: "GitHub", logo: "GH", colour: "#ededef",
          scopes: [["github.read", "Repos, Actions logs and pull requests"], ["github.write", "Comment and merge (asks first)"]] },
        { id: "canvas", name: "Canvas", logo: "C", colour: "#e4572e",
          scopes: [["canvas.read", "Courses, assignments & due dates"]] }]
    function connOf(id) { for (var i = 0; i < conns.length; ++i) if (conns[i].id === id && conns[i].status === "connected") return conns[i]; return null }
    function toggleScope(sc) { var r = reviewed.slice(), i = r.indexOf(sc); if (i >= 0) r.splice(i, 1); else r.push(sc); reviewed = r }
    function connectedGrants() {
        return reviewed.filter(function (sc) { var pv = sc.split(".")[0]; if (pv === "calendar" || pv === "gmail" || pv === "drive") pv = "google"; return connOf(pv) !== null })
    }
    function loadConns() { if (!demo) bridge.intelCall("connector.list", {}) }

    readonly property var shapes: ["blob", "cloud", "star", "clover", "flower", "drop", "circle"]
    readonly property var colours: ["#f4f4f5", "#ff9f1c", "#3b82f6", "#a855f7", "#22c55e", "#2dd4bf", "#c0763a", "#ef4444", "#facc15", "#f472b6"]
    readonly property var vibes: ["Calm & direct", "Warm & encouraging", "Dry & funny", "Strict coach", "Shy & careful", "Big & dramatic", "Curious"]
    readonly property var lifeOpts: ["College classes", "Math", "Mock trial", "Cyber competition", "Family business", "Coding projects", "Minecraft server", "Fitness"]
    readonly property var lines: ({
        look: "Hey. I just woke up on cindro-core. 👋 Before anything else: what should I look like?",
        names: "Love it. What should I call myself?",
        personality: "Nice to meet you. Pick my personality. It changes how I talk and how I move.",
        life: "What’s on your plate right now? Pick everything that applies.",
        facts: "Here’s what I picked up so far. Keep what’s right, fix what isn’t. Only what you keep goes into my memory.",
        voice: "Want me to listen and talk out loud? We can set up Mistral speech and try a few voices.",
        connect: "Got it. Connect the accounts I should look at. You sign in with your own account and choose exactly what I can see.",
        pair: "Your server is running. Let’s pair your phone so I can reach you and you can approve things with your fingerprint.",
        brief: "Last thing: when should I brief you each morning? I’ll send it to your phone even if the laptop is off.",
        done: "All set. I’ll keep an eye on everything. Say hi anytime."
    })
    function said(stage) {
        var a = answers[stage] || {}
        if (stage === "look") return "That’s me."
        if (stage === "names") return (a.bot_name || "") + " · " + (a.user_name || "")
        if (stage === "personality") return a.vibe || ""
        if (stage === "life") return (a.areas || []).join(", ")
        if (stage === "facts") return (a.keep || []).length ? "Keep " + a.keep.length + (a.keep.length === 1 ? " fact." : " facts.") : "Nothing yet."
        if (stage === "voice") return a.voice ? "That voice." : "No voice for now."
        if (stage === "connect") return (a.grants || []).length ? "Done connecting · " + a.grants.length + " scopes" : "Later."
        if (stage === "pair") return "Paired."
        if (stage === "brief") return a.time || ""
        return ""
    }
    function answer(stage, a) { err = ""; if (demo) { demoAdvance(stage, a); return } bridge.onboarding("onboarding.answer", { "stage": stage, "answer": a }) }
    function demoAdvance(stage, a) {
        var order = ["look", "names", "personality", "life", "connect", "facts", "pair", "voice", "brief"], i = order.indexOf(stage)
        var ans = Object.assign({}, answers); ans[stage] = a
        var ex2 = Object.assign({}, ex)
        if (stage === "look") ex2.face = { body: a.body, colour: a.colour }
        if (stage === "names") ex2.name = a.bot_name
        st = Object.assign({}, st, { answers: ans, executive: ex2, stage: order[Math.min(i + 1, 8)], done: i === 8,
                                     team_proposals: stage === "life" ? [{ identity: { name: "Scholar", body: "flower", colour: "#8AB4F8", personality: "Patient tutor" } },
                                                                          { identity: { name: "Forge", body: "cloud", colour: "#ff9f1c", personality: "Builds and ships code" } }] : st.team_proposals })
    }
    Component.onCompleted: {
        if (demo) {
            var args = Qt.application.arguments, k = args.indexOf("--onb-stage")
            var at = k >= 0 && k + 1 < args.length ? args[k + 1] : "look"
            var order = ["look", "names", "personality", "life", "connect", "facts", "pair", "voice", "brief"], ans = {}
            var seed = { look: {}, names: { bot_name: "Cindro", user_name: "Sam" }, personality: { vibe: "Calm & direct" },
                         life: { areas: ["College classes", "Coding projects"] }, connect: { grants: [] },
                         facts: { keep: [] }, pair: {}, voice: {} }
            seed.brief = { time: "06:58" }
            var upto = at === "done" ? order.length : order.indexOf(at)
            for (var i = 0; i < upto; ++i) ans[order[i]] = seed[order[i]]
            st = { stage: at === "done" ? "brief" : at, done: at === "done", answers: ans, executive: { name: "Cindro", face: { body: "blob", colour: "#f4f4f5" } },
                   fact_candidates: [{ text: "The user's name is Sam.", source: "you" }, { text: "Sam is busy with: College classes.", source: "you" },
                                     { text: "Sam is busy with: Coding projects.", source: "you" }, { text: "GitHub account: sam.", source: "github" },
                                     { text: "Has \"Calc II lecture\" regularly.", source: "calendar" }] }
            voices = [{ id: "en_paul_neutral", label: "Paul · neutral" }, { id: "en_amy_warm", label: "Amy · warm" }, { id: "jarvice", label: "Jarvice" }]
            if (at === "facts") seedFacts()
            return
        }
        bridge.onboarding("onboarding.get")
    }
    Connections {
        target: bridge
        function onOnboardingState(s, e) { if (e) onb.err = e; else if (s && s.stage !== undefined) onb.st = s }
        function onPairingStarted(svg, code, payload, exp) { onb.qrSvg = svg }
        function onVoicesListed(rows) { onb.voices = rows.slice(0, 8) }
        function onVoiceCloneResult(ok, error) { if (onb.stage === "voice") onb.voiceError = ok ? "" : error }
        function onDevicesChanged() { if (onb.stage === "pair") bridge.devicesOverview() }
        function onDevicesOverviewLoaded(ov) {
            if (onb.stage !== "pair") return
            var ids = onb.phoneIds(ov)
            if (onb.phonesBefore === null) { onb.phonesBefore = ids; return }
            if (ids.some(function (id) { return onb.phonesBefore.indexOf(id) < 0 })) onb.phonePaired = true
        }
        function onTeamResult(method, result, error) {
            if (method !== "bots.hire" || !onb.hiring) return
            if (error || !result.bot || !result.bot.id) {
                onb.hireError = error || "Could not hire this specialist."
                onb.hiring = false
                return
            }
            var name = result.bot.name || (result.bot.identity || {}).name || "Bot"
            if (!onb.hired.some(bot => bot.id === result.bot.id))
                onb.hired = onb.hired.concat([{ id: result.bot.id, name: name }])
            var chosen = onb.proposalModels[name]
            if (chosen)
                bridge.intelCall("profile.set", { profile: Object.assign({}, chosen, { role_key: "agent:" + result.bot.id }) })
            else onb.finishHire()
        }
        function onIntelChanged() {
            if (!onb.demo && onb.stage === "look") bridge.onboarding("onboarding.get")
        }
        function onIntelResult(method, result, error) {
            if (method === "profile.set" && onb.hiring) {
                if (error) {
                    onb.hireError = "The specialist was hired. Model settings were not saved: " + error
                    onb.hiring = false
                } else {
                    var current = onb.hireQueue[0]
                    var name = (current.identity || current).name
                    onb.savedProposalModels = Object.assign({}, onb.savedProposalModels, { [name]: onb.proposalModels[name] })
                    onb.finishHire()
                }
                return
            }
            if (method.indexOf("connector.") !== 0 || onb.stage !== "connect") return
            if (method === "connector.list") { if (!error) onb.conns = result.connections || []; return }
            if (error) {
                onb.connMsg = error
                if (method === "connector.google.oauth.begin" && error.indexOf("client") >= 0) onb.needGoogleClient = true
                return
            }
            if (method === "connector.google.oauth.begin" && result.auth_url) { Qt.openUrlExternally(result.auth_url); onb.connMsg = "Finish signing in in your browser…"; return }
            onb.connMsg = method === "connector.google.oauth.finish" ? "Google connected: " + (result.account || "") : ""
            onb.consent = ""
            onb.loadConns()
        }
    }
    onStageChanged: { botName = ""; if (stage === "pair" && !demo) { phonesBefore = null; phonePaired = false; bridge.devicesOverview(); bridge.devicesPairStart() } if (stage === "connect") loadConns(); if (stage === "facts") seedFacts(); if (stage === "voice" && !demo) bridge.listVoices() }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        // header
        Rectangle {
            Layout.fillWidth: true
            implicitHeight: 72
            color: "#000000"
            Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Tokens.line }
            RowLayout {
                anchors.fill: parent; anchors.leftMargin: 24; anchors.rightMargin: 24; spacing: 12
                BotFace { size: 40; Layout.preferredWidth: 40; Layout.maximumWidth: 40; bodyName: onb.stage === "look" ? onb.pickBody : ((onb.ex.face || {}).body || "blob")
                          color: onb.stage === "look" ? onb.pickColour : ((onb.ex.face || {}).colour || "#f4f4f5") }
                ColumnLayout {
                    Layout.fillWidth: true; spacing: 0
                    Text { Layout.fillWidth: true; text: onb.ex.name || "Cindro"; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold }
                    Text { Layout.fillWidth: true; text: "first-time setup · on cindro-core"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                }
                Btn { small: true; variant: "ghost"; text: "Finish later"; onClicked: onb.finished() }
            }
        }

        // thread
        Flickable {
            id: thread
            Layout.fillWidth: true
            Layout.fillHeight: true
            contentHeight: tcol.implicitHeight + 40
            clip: true
            // The faces animate with rotations, which scissor clipping doesn't always
            // contain (they drew over the header and composer); a layer is bounded by
            // the viewport whatever the renderer.
            layer.enabled: true
            boundsBehavior: Flickable.StopAtBounds
            onContentHeightChanged: if (contentHeight > height) contentY = contentHeight - height
            Behavior on contentY { NumberAnimation { duration: Theme.reducedMotion ? 0 : 320; easing.type: Easing.OutCubic } }
            ColumnLayout {
                id: tcol
                x: Math.max(24, (parent.width - 860) / 2)
                width: Math.min(860, parent.width - 48)
                y: 18
                spacing: 16

                // .onb-hero
                BotFace {
                    Layout.alignment: Qt.AlignHCenter
                    size: 120
                    track: true
                    bodyName: onb.stage === "look" ? onb.pickBody : ((onb.ex.face || {}).body || "blob")
                    color: onb.stage === "look" ? onb.pickColour : ((onb.ex.face || {}).colour || "#f4f4f5")
                    state: onb.stage === "done" ? "happy" : "idle"
                }

                // answered stages: the bot's line, then you
                Repeater {
                    model: ["look", "names", "personality", "life", "connect", "facts", "pair", "voice", "brief"].filter(function (s) { return onb.answers[s] !== undefined && s !== onb.stage })
                    delegate: ColumnLayout {
                        required property string modelData
                        Layout.fillWidth: true
                        spacing: 10
                        BotLine { text: onb.lines[modelData] }
                        YouLine { text: onb.said(modelData) }
                    }
                }

                // the current question
                BotLine { text: onb.stage === "personality" && (onb.answers.names || {}).user_name
                                ? "Nice to meet you, " + onb.answers.names.user_name + ". Pick my personality. It changes how I talk and how I move."
                                : (onb.stage === "names" && onb.botName.length ? onb.botName + " it is. And what should I call you?" : onb.lines[onb.stage]) }

                // ---- the card for this stage (.onb-card: rises in) ----
                Item {
                    id: cardHost
                    Layout.fillWidth: true
                    Layout.leftMargin: 42
                    implicitHeight: cardLoader.implicitHeight
                    property real t: 0
                    opacity: t
                    transform: Translate { y: (1 - cardHost.t) * 12 }
                    NumberAnimation on t { id: rise; from: 0; to: 1; duration: Theme.reducedMotion ? 0 : 450; easing.type: Easing.BezierSpline; easing.bezierCurve: [0.2, 0.8, 0.2, 1, 1, 1] }
                    Connections { target: onb; function onStageChanged() { cardHost.t = 0; rise.restart() } }
                    Loader {
                        id: cardLoader
                        width: parent.width
                        sourceComponent: ({ look: lookCard, personality: vibeCard, life: lifeCard, connect: connectCard, facts: factsCard, pair: pairCard, voice: voiceCard, brief: briefCard, done: doneCard })[onb.stage] || null
                    }
                }
                Text { visible: onb.err.length > 0; text: onb.err; color: Tokens.red; font.family: Theme.fontSans; font.pixelSize: 12; Layout.leftMargin: 42 }
            }
        }

        // composer (names)
        Item {
            Layout.fillWidth: true
            implicitHeight: 80
            Rectangle {
                x: Math.max(24, (parent.width - 860) / 2); y: 12
                width: Math.min(860, parent.width - 48); height: 52
                radius: 20; color: Tokens.s1; border.width: 1; border.color: field.activeFocus ? Tokens.faint : Tokens.line2
                RowLayout {
                    anchors.fill: parent; anchors.leftMargin: 16; anchors.rightMargin: 8; spacing: 8
                    TextField {
                        id: field
                        Layout.fillWidth: true
                        enabled: onb.stage === "names"
                        placeholderText: onb.stage === "names" ? (onb.botName.length ? "Type your name…" : "Type a name for me…") : "Use the buttons above"
                        color: Tokens.fg; placeholderTextColor: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 15
                        background: null
                        onAccepted: send.clicked()
                        Component.onCompleted: forceActiveFocus()
                    }
                    Btn {
                        id: send
                        small: true; variant: "pri"; text: "Send"
                        onClicked: {
                            var v = field.text.trim(); if (!v.length || onb.stage !== "names") return
                            field.text = ""
                            if (!onb.botName.length) onb.botName = v
                            else onb.answer("names", { "bot_name": onb.botName, "user_name": v })
                        }
                    }
                }
            }
        }
    }

    // ---- pieces ----
    component BotLine: RowLayout {
        property alias text: lineText.text
        Layout.fillWidth: true
        spacing: 12
        BotFace { Layout.alignment: Qt.AlignTop; size: 30; Layout.preferredWidth: 30; Layout.maximumWidth: 30; bodyName: (onb.ex.face || {}).body || "blob"; color: (onb.ex.face || {}).colour || "#f4f4f5" }
        Text { id: lineText; Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15; lineHeight: 1.45 }
    }
    component YouLine: Item {
        property alias text: youText.text
        Layout.fillWidth: true
        implicitHeight: youBubble.height
        Rectangle {
            id: youBubble
            anchors.right: parent.right
            width: Math.min(parent.width * 0.72, youText.implicitWidth + 28)
            height: youText.implicitHeight + 18
            color: Tokens.s3; border.width: 1; border.color: Tokens.line2
            topLeftRadius: 18; topRightRadius: 18; bottomLeftRadius: 18; bottomRightRadius: 4
            Text { id: youText; x: 14; y: 9; width: parent.width - 28; wrapMode: Text.Wrap; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14 }
        }
    }

    Component {
        id: lookCard
        ColumnLayout {
            spacing: 10
            Flow {
                Layout.fillWidth: true; spacing: 6
                Repeater {
                    model: onb.shapes
                    delegate: Rectangle {
                        required property string modelData
                        width: 62; height: 66; radius: 12
                        color: onb.pickBody === modelData ? Tokens.s3 : (pm.containsMouse ? Tokens.s2 : "transparent")
                        border.width: onb.pickBody === modelData ? 1 : 0; border.color: Tokens.line2
                        Column {
                            anchors.centerIn: parent; spacing: 2
                            BotFace { anchors.horizontalCenter: parent.horizontalCenter; size: 40; bodyName: modelData; color: onb.pickColour }
                            Text { anchors.horizontalCenter: parent.horizontalCenter; text: modelData; color: Tokens.faint; font.pixelSize: 10; font.family: Theme.fontSans }
                        }
                        MouseArea { id: pm; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: onb.pickBody = modelData }
                    }
                }
            }
            Flow {
                Layout.fillWidth: true; spacing: 8
                Repeater {
                    model: onb.colours
                    delegate: Rectangle {
                        required property string modelData
                        width: 28; height: 28; radius: 14; color: modelData
                        border.width: onb.pickColour === modelData ? 2 : 0; border.color: Tokens.fg
                        scale: cm.containsMouse ? 1.12 : 1
                        Behavior on scale { NumberAnimation { duration: 160; easing.type: Easing.OutBack } }
                        MouseArea { id: cm; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: onb.pickColour = modelData }
                    }
                }
            }
            Flow {
                Layout.fillWidth: true; spacing: 8
                Btn { variant: "pri"; small: true; text: "This is me"; onClicked: onb.answer("look", { "body": onb.pickBody, "colour": onb.pickColour }) }
                Btn {
                    visible: !onb.demo; small: true; text: "Choose model"
                    onClicked: executiveModel.openFor("agent:exec", onb.ex.name || "Executive", {},
                                                     { body: onb.pickBody, colour: onb.pickColour }, false, false)
                }
            }
        }
    }
    Component {
        id: vibeCard
        Flow {
            spacing: 6
            Repeater { model: onb.vibes; delegate: Btn { required property string modelData; small: true; text: modelData; onClicked: onb.answer("personality", { "vibe": modelData }) } }
        }
    }
    Component {
        id: lifeCard
        ColumnLayout {
            spacing: 8
            Flow {
                Layout.fillWidth: true; spacing: 6
                Repeater {
                    model: onb.lifeOpts
                    delegate: Btn {
                        required property string modelData
                        small: true; text: modelData
                        variant: onb.life.indexOf(modelData) >= 0 ? "pri" : ""
                        onClicked: { var l = onb.life.slice(), i = l.indexOf(modelData); if (i >= 0) l.splice(i, 1); else l.push(modelData); onb.life = l }
                    }
                }
            }
            Btn { small: true; text: "That’s everything"; enabled: onb.life.length > 0; onClicked: onb.answer("life", { "areas": onb.life }) }
        }
    }
    Component {
        id: connectCard
        ColumnLayout {
            spacing: 8
            Repeater {
                model: onb.providers
                delegate: Rectangle {
                    id: pv
                    required property var modelData
                    readonly property var conn: onb.connOf(modelData.id)
                    readonly property bool open: onb.consent === modelData.id
                    Layout.fillWidth: true; Layout.maximumWidth: 560
                    implicitHeight: pvCol.implicitHeight + 20
                    radius: 14; color: Tokens.s1; border.width: 1; border.color: open ? Tokens.line2 : Tokens.line
                    Behavior on implicitHeight { NumberAnimation { duration: 220; easing.type: Easing.OutCubic } }
                    clip: true
                    ColumnLayout {
                        id: pvCol
                        anchors { left: parent.left; right: parent.right; top: parent.top; margins: 10 }
                        spacing: 8
                        RowLayout {
                            spacing: 10
                            Rectangle { width: 34; height: 34; radius: 9; color: Qt.alpha(pv.modelData.colour, 0.14)
                                Text { anchors.centerIn: parent; text: pv.modelData.logo; color: pv.modelData.colour; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Bold } }
                            ColumnLayout { Layout.fillWidth: true; spacing: 1
                                Text { text: pv.modelData.name; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold }
                                Text { Layout.fillWidth: true; elide: Text.ElideRight; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                                       text: pv.conn ? "Connected · " + (pv.conn.account || "your account")
                                                     : pv.modelData.scopes.slice(0, 2).map(function (x) { return x[1] }).join(" · ") } }
                            Chip { visible: pv.conn !== null; text: "connected"; kind: "ok" }
                            Btn { visible: pv.conn === null && !pv.open; small: true; text: "Connect"; onClicked: { onb.connMsg = ""; onb.consent = pv.modelData.id } }
                        }
                        // the consent: your own sign-in + exactly what the main bot may use
                        ColumnLayout {
                            visible: pv.open || pv.conn !== null
                            Layout.fillWidth: true; spacing: 4
                            Text { visible: pv.open; text: pv.modelData.name + " · sign in with your own account"; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.DemiBold }
                            Text { visible: pv.open; Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                                   text: pv.modelData.id === "google" ? "Google’s own consent screen opens in your browser. Cindro never sees your password; the server keeps the token."
                                                                      : "Paste a token you created. It stays on the server; bots only get the data." }
                            Repeater {
                                model: pv.modelData.scopes
                                delegate: RowLayout {
                                    required property var modelData
                                    readonly property bool on: onb.reviewed.indexOf(modelData[0]) >= 0
                                    spacing: 8
                                    Rectangle { width: 16; height: 16; radius: 4; color: parent.on ? Tokens.fg : "transparent"; border.width: 1; border.color: parent.on ? Tokens.fg : Tokens.line2
                                        Text { anchors.centerIn: parent; visible: parent.parent.on; text: "✓"; color: "#000"; font.pixelSize: 11; font.weight: Font.Bold }
                                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: onb.toggleScope(parent.parent.modelData[0]) } }
                                    Text { text: modelData[1]; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13
                                           MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: onb.toggleScope(parent.parent.modelData[0]) } }
                                }
                            }
                            RowLayout {
                                visible: pv.open && (pv.modelData.id !== "google" || onb.needGoogleClient)
                                spacing: 6
                                TextField { id: f1; Layout.fillWidth: true; color: Tokens.fg; font.pixelSize: 12
                                    placeholderText: pv.modelData.id === "google" ? "Google OAuth client id (first time)" : pv.modelData.id === "canvas" ? "https://your-school.instructure.com" : "GitHub token"
                                    echoMode: pv.modelData.id === "github" ? TextInput.Password : TextInput.Normal
                                    background: Rectangle { radius: 8; color: Tokens.s2; border.width: 1; border.color: Tokens.line } }
                                TextField { id: f2; visible: pv.modelData.id !== "github"; Layout.preferredWidth: 170; color: Tokens.fg; font.pixelSize: 12; echoMode: TextInput.Password
                                    placeholderText: pv.modelData.id === "google" ? "client secret" : "Canvas token"
                                    background: Rectangle { radius: 8; color: Tokens.s2; border.width: 1; border.color: Tokens.line } }
                            }
                            RowLayout {
                                visible: pv.open
                                spacing: 6
                                Btn { variant: "pri"; small: true
                                      text: pv.modelData.id === "google" ? "Sign in with Google" : "Allow"
                                      onClicked: {
                                          onb.connMsg = ""
                                          if (onb.demo) { onb.conns = onb.conns.concat([{ id: pv.modelData.id, status: "connected", account: "you" }]); onb.consent = ""; return }
                                          if (pv.modelData.id === "google") {
                                              var sv = []
                                              if (onb.reviewed.indexOf("calendar.read") >= 0 || onb.reviewed.indexOf("calendar.write") >= 0) sv.push("calendar")
                                              if (onb.reviewed.indexOf("gmail.read") >= 0) sv.push("gmail")
                                              if (onb.reviewed.indexOf("drive.read") >= 0) sv.push("drive")
                                              bridge.connectGoogle(sv, onb.needGoogleClient ? f1.text : "", onb.needGoogleClient ? f2.text : "")
                                          } else if (pv.modelData.id === "github") {
                                              if (f1.text.length) bridge.intelCall("connector.github.token.set", { "token": f1.text })
                                          } else if (f1.text.length && f2.text.length) {
                                              bridge.intelCall("connector.canvas.set", { "base_url": f1.text, "token": f2.text })
                                          }
                                          f1.text = ""; f2.text = ""
                                      } }
                                Btn { small: true; variant: "ghost"; text: "Cancel"; onClicked: onb.consent = "" }
                            }
                        }
                    }
                }
            }
            Text { visible: onb.connMsg.length > 0; text: onb.connMsg; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12; Layout.fillWidth: true; wrapMode: Text.Wrap }
            RowLayout {
                spacing: 6
                Btn { small: true; variant: onb.connectedGrants().length ? "pri" : ""; text: "Done connecting"
                      enabled: onb.conns.some(function (c) { return c.status === "connected" })
                      onClicked: onb.answer("connect", { "grants": onb.connectedGrants() }) }
                Btn { small: true; variant: "ghost"; text: "Skip for now"; onClicked: onb.answer("connect", { "grants": [] }) }
            }
        }
    }
    Component {
        id: factsCard
        ColumnLayout {
            spacing: 6
            Repeater {
                model: onb.factEdits
                delegate: Rectangle {
                    id: fr
                    required property var modelData
                    required property int index
                    Layout.fillWidth: true; Layout.maximumWidth: 560
                    implicitHeight: 40; radius: 12
                    color: modelData.keep ? Tokens.s1 : "transparent"; border.width: 1; border.color: modelData.keep ? Tokens.line2 : Tokens.line
                    opacity: modelData.keep ? 1 : 0.55
                    Behavior on opacity { NumberAnimation { duration: 160 } }
                    RowLayout {
                        anchors.fill: parent; anchors.leftMargin: 10; anchors.rightMargin: 10; spacing: 10
                        Rectangle { width: 18; height: 18; radius: 5; color: fr.modelData.keep ? Tokens.fg : "transparent"; border.width: 1; border.color: fr.modelData.keep ? Tokens.fg : Tokens.line2
                            Text { anchors.centerIn: parent; visible: fr.modelData.keep; text: "✓"; color: "#000"; font.pixelSize: 12; font.weight: Font.Bold }
                            MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor
                                onClicked: { var f = onb.factEdits.slice(); f[fr.index] = Object.assign({}, f[fr.index], { keep: !f[fr.index].keep }); onb.factEdits = f } } }
                        TextInput { Layout.fillWidth: true; text: fr.modelData.text; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13
                            clip: true; selectByMouse: true; font.strikeout: !fr.modelData.keep
                            onEditingFinished: { if (text === fr.modelData.text) return; var f = onb.factEdits.slice(); f[fr.index] = Object.assign({}, f[fr.index], { text: text }); onb.factEdits = f } }
                        Text { text: fr.modelData.source || ""; color: Tokens.faint; font.family: Theme.fontMono; font.pixelSize: 10 }
                    }
                }
            }
            RowLayout {
                Layout.maximumWidth: 560; spacing: 6
                TextField { id: addFact; Layout.fillWidth: true; color: Tokens.fg; font.pixelSize: 13; placeholderText: "Add something I should know…"
                    background: Rectangle { radius: 10; color: Tokens.s2; border.width: 1; border.color: Tokens.line }
                    onAccepted: { if (!text.trim().length) return; onb.factEdits = onb.factEdits.concat([{ text: text.trim(), source: "you", keep: true }]); text = "" } }
            }
            RowLayout {
                spacing: 6
                Btn { variant: "pri"; small: true
                      readonly property int n: onb.factEdits.filter(function (f) { return f.keep }).length
                      text: n ? "Remember " + n + (n === 1 ? " fact" : " facts") : "Remember nothing"
                      onClicked: onb.answer("facts", { "keep": onb.factEdits.filter(function (f) { return f.keep }).map(function (f) { return f.text }) }) }
            }
        }
    }
    Component {
        id: voiceCard
        ColumnLayout {
            spacing: 8
            SpeechSetupCard {
                Layout.fillWidth: true
                visible: !onb.demo
                onConfigured: { onb.pickVoice = ""; bridge.listVoices() }
            }
            Flow {
                Layout.fillWidth: true; Layout.maximumWidth: 600; spacing: 6
                Repeater {
                    model: onb.voices
                    delegate: Btn {
                        required property var modelData
                        small: true; text: modelData.label || modelData.id
                        variant: onb.pickVoice === modelData.id ? "pri" : ""
                        onClicked: { onb.pickVoice = modelData.id; onb.voiceError = ""; if (!onb.demo) bridge.previewVoice(modelData.id) }
                    }
                }
            }
            Text { visible: !onb.voices.length; text: "Loading voices…"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
            Text { Layout.fillWidth: true; visible: onb.voiceError.length > 0; text: onb.voiceError; color: Theme.danger; wrapMode: Text.WordWrap }
            RowLayout {
                spacing: 6
                Btn { variant: "pri"; small: true; enabled: onb.pickVoice.length > 0; text: "Use this voice"; onClicked: onb.answer("voice", { "voice": onb.pickVoice }) }
                Btn { small: true; variant: "ghost"; text: "Skip"; onClicked: onb.answer("voice", {}) }
            }
        }
    }
    Component {
        id: pairCard
        RowLayout {
            spacing: 14
            Rectangle {
                width: 130; height: 130; radius: 10; color: "#ffffff"
                Image { anchors.fill: parent; anchors.margins: 8; visible: onb.qrSvg.length > 0
                        source: onb.qrSvg.length ? "data:image/svg+xml;utf8," + encodeURIComponent(onb.qrSvg) : ""; sourceSize.width: 228; sourceSize.height: 228; smooth: false }
                Text { anchors.centerIn: parent; visible: !onb.qrSvg.length; text: onb.demo ? "QR" : "…"; color: "#000"; font.pixelSize: 14 }
            }
            ColumnLayout {
                Layout.fillWidth: true; spacing: 6
                Text { Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13
                       text: "Open the Cindro app on your phone and scan this. Your laptop is already connected." }
                Text {
                    Layout.fillWidth: true
                    visible: !onb.demo
                    wrapMode: Text.Wrap
                    color: Tokens.faint
                    font.family: Theme.fontSans
                    font.pixelSize: 12
                    readonly property var phone: onb.st.native_phone || ({})
                    readonly property string executive: (phone.bot_extensions || {}).exec || ""
                    text: phone.user_extension && executive
                          ? "Native phone service reached. Your extension is " + phone.user_extension
                            + " and mine is " + executive + "."
                          : phone.reachable ? "Looking up native phone extensions…" : "Native phone service unavailable."
                }
                RowLayout { spacing: 6; Chip { text: "laptop paired"; kind: "ok" } Chip { text: onb.phonePaired ? "phone paired" : "waiting for phone…"; kind: onb.phonePaired ? "ok" : "" } }
                // the phone paired: move on by itself (its own setup continues there)
                Timer { running: onb.phonePaired; interval: 1400; onTriggered: onb.answer("pair", { "device": "phone" }) }
                RowLayout {
                    spacing: 6
                    Btn { small: true; text: onb.phonePaired ? "Continue" : "My phone scanned it"; variant: onb.phonePaired ? "pri" : ""; onClicked: onb.answer("pair", {}) }
                    Btn { small: true; variant: "ghost"; text: "Pair later"; onClicked: onb.answer("pair", { "later": true }) }
                }
            }
        }
    }
    Component {
        id: briefCard
        ColumnLayout {
            spacing: 10
            // E21.03: the team proposed from the life interview — hire before the last question
            ColumnLayout {
                visible: !onb.teamDecided && (onb.st.team_proposals || []).length > 0
                spacing: 8
                Text { text: "Based on what you told me, here’s the team I’d hire. Each gets its own inbox, memory, workspace and desktop on the server."
                       Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13 }
                Flow {
                    Layout.fillWidth: true; spacing: 10
                    Repeater {
                        model: onb.st.team_proposals || []
                        delegate: Rectangle {
                            required property var modelData
                            readonly property var idn: modelData.identity || modelData
                            readonly property var modelProfile: onb.proposalModels[idn.name]
                            width: tRow.implicitWidth + 24; height: tRow.implicitHeight + 20; radius: 14; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                            RowLayout { id: tRow; anchors.centerIn: parent; spacing: 10
                                BotFace { size: 40; bodyName: idn.body || "blob"; color: idn.colour || "#f4f4f5"; state: "happy" }
                                ColumnLayout { spacing: 0
                                    Text { text: idn.name || ""; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.DemiBold }
                                    Text { text: idn.personality || ""; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 11; elide: Text.ElideRight; Layout.maximumWidth: 180 }
                                    Text {
                                        visible: !!modelProfile; text: modelProfile ? Models.name(modelProfile.provider) + " · " + Models.modelLabel(modelProfile.model) : ""
                                        color: Tokens.fg; font.pixelSize: 11; elide: Text.ElideRight; Layout.maximumWidth: 180
                                    }
                                    Btn {
                                        visible: !onb.demo; small: true; text: "Choose model"; variant: "ghost"
                                        enabledBtn: !onb.hiring
                                        onClicked: {
                                            onb.proposalName = idn.name
                                            proposedModel.openFor("draft:" + idn.name, idn.name,
                                                { profile: modelProfile || ({}) }, { body: idn.body, colour: idn.colour }, false, true)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                RowLayout {
                    spacing: 6
                    Btn {
                        variant: "pri"; small: true; text: onb.hiring ? "Hiring…" : "Hire them"; enabledBtn: !onb.hiring
                        onClicked: {
                            if (onb.demo) { onb.teamDecided = true; return }
                            onb.hireError = ""
                            onb.hireQueue = (onb.st.team_proposals || []).filter(p => {
                                var name = (p.identity || p).name
                                return !onb.hired.some(b => b.name === name)
                                    || (onb.proposalModels[name] && onb.proposalModels[name] !== onb.savedProposalModels[name])
                            })
                            onb.hiring = true
                            onb.hireNext()
                        }
                    }
                    Btn { small: true; variant: "ghost"; text: "Not now"; enabledBtn: !onb.hiring; onClicked: onb.teamDecided = true }
                }
                Text { visible: !!onb.hireError; text: onb.hireError; color: Tokens.amber; Layout.fillWidth: true; wrapMode: Text.Wrap }
            }
            Flow {
                visible: onb.teamDecided || (onb.st.team_proposals || []).length === 0
                spacing: 6
                Repeater { model: ["06:30", "06:58", "07:30"]; delegate: Btn { required property string modelData; small: true; text: modelData; onClicked: onb.answer("brief", { "time": modelData }) } }
            }
        }
    }
    Component {
        id: doneCard
        ColumnLayout {
            spacing: 8
            FolderDialog {
                id: doneFolder
                title: "Pick a folder on this laptop"
                onAccepted: { var f = Object.assign({}, onb.folderPick); f[onb.folderFor] = bridge.localPath(selectedFolder.toString()); onb.folderPick = f }
            }
            Text { text: "Each of us gets a folder on this laptop. It syncs both ways with our workspace on the server."
                   color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13; Layout.fillWidth: true; wrapMode: Text.Wrap }
            Repeater {
                model: [{ id: "exec", name: onb.ex.name || "Cindro" }].concat(onb.hired)
                delegate: Rectangle {
                    required property var modelData
                    Layout.fillWidth: true; Layout.maximumWidth: 560; implicitHeight: 44; radius: 12
                    color: Tokens.s1; border.width: 1; border.color: Tokens.line
                    RowLayout {
                        anchors.fill: parent; anchors.leftMargin: 12; anchors.rightMargin: 8; spacing: 10
                        Text { text: modelData.name; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.DemiBold; Layout.preferredWidth: 80; elide: Text.ElideRight }
                        Text { Layout.fillWidth: true; elide: Text.ElideMiddle; color: Tokens.mut; font.family: Theme.fontMono; font.pixelSize: 12
                               text: onb.folderOf(modelData.id, modelData.name) }
                        Btn { small: true; variant: "ghost"; text: "Change"; onClicked: { onb.folderFor = modelData.id; doneFolder.open() } }
                    }
                }
            }
            Btn { variant: "pri"; small: true; text: "Start working"
                  onClicked: {
                      if (!onb.demo) [{ id: "exec", name: onb.ex.name || "Cindro" }].concat(onb.hired).forEach(function (b) {
                          if (!bridge.botFolders[b.id] || onb.folderPick[b.id]) bridge.setBotFolder(b.id, onb.folderOf(b.id, b.name))
                      })
                      onb.finished()
                  } }
        }
    }
}
