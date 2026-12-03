pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar
import "ModelSettings.js" as Models

// One view of Core-owned policy. Access, operating mode and reviewer activation
// remain separate concepts; every mutation goes through authenticated Core RPCs.
Item {
    id: page
    objectName: "securityPermissions"
    signal openProviderSettings(string provider, var draft)
    property var initialReviewerDraft: ({})
    property string tab: "overview"
    property string accessTab: "bots"
    onAccessTabChanged: {
        if (accessTab === "folders" && !effectiveBots.some(b => b.id === selectedAgent)) {
            selectedAgentExplicit = false;
            reconcileAccessBot();
        }
    }
    property var modeInfo: ({})
    property var doc: ({})
    property var judge: ({})
    property var rules: []
    property var ruleConflicts: []
    property var bots: []
    property var decisions: []
    property var pendingApprovals: []
    property var metrics: ({})
    property var diagnostics: ({})
    property var activeScopes: []
    property var workspaceRoots: []
    property var switches: []
    property var deviceInventory: []
    property bool deviceInventoryLoaded: false
    property string deviceInventoryError: ""
    property bool inspectingReviewerDevice: false
    property string selectedDeviceId: ""
    property bool existingFolderOpen: false
    property var legacyPolicy: ({})
    property var stopStatus: ({})
    property string selectedAgent: ""
    property bool selectedAgentExplicit: false
    property string errorText: ""
    property string notice: ""
    property string pending: ""
    property var configurationAsk: ({})
    property string configurationMethod: ""
    property bool loading: true
    property bool reviewerOpen: false
    property var approvalMethods: ({})
    property bool approvalMethodsLoaded: false
    property bool approvalMethodsOpen: false
    property bool pinSaving: false
    property string pinMessage: ""
    property bool pinError: false
    property bool profileLoaded: false
    property bool profileDirty: false
    property bool reviewerAdvancedOpen: false
    property bool evaluationDetailsOpen: false
    property bool evaluationFailedOnly: false
    property var modelSnapshot: ({})
    property bool modelsLoading: false
    property string modelsError: ""
    property string selectedReviewerProvider: ""
    property string selectedReviewerModel: ""
    property string selectedReviewerEffort: ""
    property bool customReviewerConnection: false
    property var privateCredentialProfile: ({})
    property string privateCredentialIdentity: ""
    property string privateCredentialConnection: ""
    property bool privateCredentialInvalidated: false
    property string lastFailedEvaluation: ""
    property string activityDecision: "all"
    property string activityBot: "all"
    property string activityQuery: ""
    property string activityTime: "all"
    property var explainResult: null
    property var ruleDraft: ({})
    property var rulePreview: null
    property string ruleError: ""
    property bool rulePreviewed: false
    readonly property bool online: !!bridge && bridge.connected
    readonly property bool narrow: width < 600
    readonly property string globalMode: modeInfo.global_mode || modeInfo.mode || ""
    readonly property var health: judge.health || ({})
    readonly property string healthState: health.state || judge.state || "unconfigured"
    readonly property bool reviewerActive: online && judge.operational === true
    readonly property bool reviewerConfigured: !!judge.profile
    readonly property bool reviewing: judge.evaluating === true || pending === "judge.eval.run"
    readonly property var reviewerCatalog: modelSnapshot.reviewer || ({reviewer: true})
    readonly property var evaluationReport: judge.evaluation || judge.eval || ({})
    readonly property var evaluationRows: reviewing ? (judge.evaluation_progress || {}).rows || [] : evaluationReport.rows || []
    readonly property var shownEvaluationRows: evaluationFailedOnly ? evaluationRows.filter(row => row.ok !== true) : evaluationRows
    readonly property var reviewerSelection: reviewerCatalog.selected || ({})
    readonly property var savedReviewerModel: Models.models(reviewerCatalog, reviewerSelection.provider || "").find(row => row.id === reviewerSelection.model)
    readonly property string reviewerSummary: reviewerSelection.provider ? [(reviewerCatalog.provider_labels || {})[reviewerSelection.provider] || Models.name(reviewerSelection.provider), savedReviewerModel ? savedReviewerModel.label || savedReviewerModel.display_name || savedReviewerModel.id : reviewerSelection.model].filter(Boolean).join(" · ") : qsTr("Loading saved reviewer…")
    readonly property bool manuallyActivated: judge.activation_basis === "manual_override" || judge.manual_override === true
    readonly property bool validCostBudget: costLimit.acceptableInput && inputPrice.acceptableInput && outputPrice.acceptableInput && (Number(costLimit.text || 0) === 0 || Number(inputPrice.text || 0) > 0 && Number(outputPrice.text || 0) > 0)
    readonly property bool validReviewerSelection: customReviewerConnection ? !!customReviewerModel.text.trim() && /^https?:\/\//.test(customReviewerEndpoint.text.trim()) : reviewerPicker.validSelection
    readonly property bool savedPrivateReviewer: selectedReviewerProvider.startsWith("reviewer:") && !!judge.profile && judge.profile.provider !== "openai_compatible"
    readonly property var botModes: modeInfo.bots || []
    readonly property var semanticRules: rules.filter(r => r.enabled !== false && r.enforcement === "reviewer")
    readonly property var indirectRules: rules.filter(r => r.enabled !== false && r.indirect_actions_require_review === true)
    readonly property var runModeRules: semanticRules.concat(indirectRules.filter(r => !semanticRules.some(s => s.id === r.id)))
    readonly property var tabs: [
        {
            key: "overview",
            label: qsTr("Overview")
        },
        {
            key: "rules",
            label: qsTr("Rules")
        },
        {
            key: "access",
            label: qsTr("Access")
        },
        {
            key: "activity",
            label: qsTr("Activity")
        },
        {
            key: "advanced",
            label: qsTr("Advanced")
        }
    ]
    readonly property var modes: [
        {
            key: "Auto",
            label: qsTr("Auto-review"),
            icon: "shield",
            summary: qsTr("Authorized work flows. An independent reviewer handles uncertain actions."),
            note: qsTr("Recommended")
        },
        {
            key: "Run Everything",
            label: qsTr("Run Everything"),
            icon: "play",
            summary: qsTr("Run within granted access, without discretionary reviews. Explicit ask and deny rules still apply."),
            note: qsTr("Your choice")
        },
        {
            key: "Ask",
            label: qsTr("Ask"),
            icon: "chat",
            summary: qsTr("Ask before eligible actions that change state. Harmless inspection can continue."),
            note: ""
        },
        {
            key: "Read-only",
            label: qsTr("Read-only"),
            icon: "eye",
            summary: qsTr("Inspect and research. State-changing operations remain blocked."),
            note: ""
        }
    ]
    readonly property var groups: ["files", "shell", "browser", "desktop", "github", "mail", "calendar", "outpost", "proxmox", "laptop", "vault", "web"]
    readonly property var effectiveBots: bots.length ? bots : botModes
    readonly property var selectedBotPolicy: botModes.find(bot => bot.id === selectedAgent) || ({})
    readonly property string selectedBotMode: selectedBotPolicy.effective_mode || globalMode
    readonly property int deviceAskOverrideCount: deviceInventory.reduce((count, device) => count + Object.values(device.grants || {}).filter(value => value === "a").length, 0)
    readonly property var accessBots: effectiveBots.map(b => ({
                key: b.id,
                label: b.name || b.id
            })).concat(Object.keys(doc.grants || {}).filter(id => !effectiveBots.some(b => b.id === id)).map(id => ({
                key: id,
                label: qsTr("Legacy access · %1").arg(id)
            })))
    readonly property var filteredDecisions: decisions.filter(d => {
        const ts = Number(d.at || d.ts || 0);
        if (activityTime !== "all" && ts < Date.now() - Number(activityTime))
            return false;
        if (activityDecision !== "all" && d.decision !== activityDecision)
            return false;
        if (activityBot !== "all" && (d.bot_id || d.actor) !== activityBot)
            return false;
        return !activityQuery || [d.tool, d.target, d.reason, d.task, d.task_id, d.session_id, d.actor].filter(Boolean).join(" ").toLowerCase().includes(activityQuery.toLowerCase());
    })
    readonly property var filteredPendingApprovals: pendingApprovals.filter(a => {
        if (a.approval_id === configurationAsk.id || bridge.approvalOutcomes[a.approval_id])
            return false;
        if (!["all", "pending"].includes(activityDecision))
            return false;
        const card = a.card || {};
        if (activityBot !== "all" && (card.bot_id || a.bot_id || a.actor) !== activityBot)
            return false;
        if (activityTime !== "all" && Number(a.created_at || 0) < Date.now() - Number(activityTime))
            return false;
        return !activityQuery || [a.question, a.session_id, card.task_id, card.what, card.target, card.why].filter(Boolean).join(" ").toLowerCase().includes(activityQuery.toLowerCase());
    })

    function modeLabel(value) {
        return (modes.find(m => m.key === value) || {}).label || value || qsTr("Unavailable");
    }
    function botLabel(id) {
        return (effectiveBots.find(b => b.id === id) || {}).name || (id === "cindro" ? qsTr("Cindro") : id);
    }
    function conflictSummary(conflicts, currentId) {
        return conflicts.map(conflict => {
            if (typeof conflict === "string")
                return (rules.find(rule => rule.id === conflict) || {}).text || conflict;
            const labels = (conflict.rule_ids || []).filter(id => id !== currentId).map(id => (rules.find(rule => rule.id === id) || {}).text || id);
            return [conflict.possible ? qsTr("Possible conflict") : qsTr("Conflict"), conflict.reason || qsTr("These rules may overlap."), labels.join("; ")].filter(Boolean).join(" · ");
        }).join("\n");
    }
    function category(group) {
        return ({
                files: qsTr("Files"),
                shell: qsTr("Terminal commands"),
                browser: qsTr("Browser"),
                desktop: qsTr("Isolated desktop"),
                github: qsTr("GitHub"),
                mail: qsTr("Email"),
                calendar: qsTr("Calendars"),
                outpost: qsTr("Enrolled computers"),
                proxmox: qsTr("Virtual machines"),
                laptop: qsTr("This computer"),
                vault: qsTr("Saved credentials"),
                web: qsTr("Online services")
            })[group] || group;
    }
    function stateLabel() {
        if (!online)
            return qsTr("Core disconnected");
        if (!reviewerConfigured)
            return qsTr("Not configured");
        if (reviewing)
            return qsTr("Evaluating");
        if (reviewerActive && manuallyActivated)
            return qsTr("Active · manually authorized");
        if (reviewerActive)
            return qsTr("Ready and active");
        if (["offline", "unavailable"].includes(healthState))
            return qsTr("Offline");
        if (["configuration_error", "misconfigured"].includes(healthState))
            return qsTr("Needs configuration");
        if (healthState === "degraded" || judge.state === "degraded")
            return qsTr("Degraded");
        return qsTr("Configured · inactive");
    }
    function reviewerReason() {
        if (!online)
            return qsTr("Reconnect to see the current reviewer and effective policy.");
        if (!reviewerConfigured)
            return qsTr("Choose an independent reviewer to resolve uncertain actions in Auto-review.");
        if (manuallyActivated && reviewerActive)
            return judge.activation_warning || qsTr("Activated by separate approval without requiring a passing safety evaluation. Test and evaluate this reviewer when you can.");
        if (judge.detail || health.reason)
            return judge.detail || health.reason;
        if (judge.shadow !== false)
            return qsTr("This reviewer is not making live decisions yet. Test it, run the safety evaluation, then activate it.");
        return judge.detail || health.reason || qsTr("Check the connection to verify reviewer health.");
    }
    function call(method, params) {
        if (!online || pending)
            return;
        errorText = "";
        notice = "";
        pending = method;
        bridge.policyCall(method, params || {});
    }
    function awaitConfigurationApproval(method, result) {
        const id = result.approval_id || "";
        if (!id) {
            errorText = qsTr("Core requires independent approval but did not return an approval request. Refresh and try again.");
            return;
        }
        const card = result.card || bridge.approvalCard(id) || {};
        configurationAsk = {
            id: id,
            question: card.title || qsTr("Authorize this security configuration change"),
            card: Object.assign({
                risk: "high",
                choices: ["once", "deny"],
                why: qsTr("Core requires independent authorization before changing these security settings.")
            }, card)
        };
        configurationMethod = method;
        pending = "authorization";
        notice = qsTr("Waiting for your independent approval. The security configuration has not changed.");
        if (ruleDialog.visible)
            ruleDialog.close();
        viewport.contentY = 0;
        refresh();
    }
    function clearPinFields() {
        currentRecoveryPin.clear();
        newRecoveryPin.clear();
        confirmRecoveryPin.clear();
    }
    function openApprovalMethods() {
        approvalMethodsOpen = true;
        Qt.callLater(() => {
            approvalMethodsPanel.forceActiveFocus();
            revealControl(approvalMethodsPanel);
        });
    }
    function saveRecoveryPin() {
        if (!online || pinSaving || pending || !approvalMethodsLoaded || Number(approvalMethods.locked_until || 0) > Date.now() || !/^[0-9]{6,12}$/.test(newRecoveryPin.text) || newRecoveryPin.text !== confirmRecoveryPin.text || approvalMethods.set && !currentRecoveryPin.text)
            return;
        pinSaving = true;
        pinMessage = "";
        pinError = false;
        bridge.setRecoveryPin(newRecoveryPin.text, currentRecoveryPin.text);
        clearPinFields();
    }
    function refresh() {
        if (!online) {
            loading = false;
            return;
        }
        bridge.policyCall("policy.mode.get", {});
        bridge.policyCall("policy.rules.list", {});
        bridge.policyCall("judge.status", {});
        bridge.policyCall("constitution.list", {});
        bridge.policyCall("security.activity", {
            limit: 200
        });
        bridge.policyCall("security.diagnostics", {});
        bridge.policyCall("intent.active", {});
        bridge.policyCall("mcp.studio.devices", {});
        bridge.teamCall("bots.list", {});
        bridge.loadSecurity();
        bridge.loadRecoveryPinStatus();
        bridge.policyList();
        bridge.intelCall("emergency.status", {});
        refreshModels(false);
        bridge.workspaceReviewCall("workspace.list", {}, "security-access/roots");
    }
    function openTab(value) {
        tab = value;
        viewport.contentY = 0;
    }
    function openReviewer() {
        openTab("overview");
        reviewerOpen = true;
        Qt.callLater(() => { reviewerPanel.forceActiveFocus(); revealControl(reviewerPanel); });
    }
    function openPairPhone() {
        openTab("access");
        accessTab = "devices";
        Qt.callLater(() => revealControl(phonePairing));
    }
    function openDeviceApprovals() {
        openTab("access");
        accessTab = "devices";
        Qt.callLater(() => revealControl(deviceApprovalPanel));
    }
    function manageReviewerConnection(provider) {
        if (provider.startsWith("reviewer:")) {
            reviewerAdvancedOpen = true;
            if ((judge.profile || {}).provider === "openai_compatible") {
                customReviewerConnection = true;
                Qt.callLater(() => revealControl(customReviewerEndpoint));
            } else Qt.callLater(() => revealControl(privateReviewerCredential));
        } else if (provider.startsWith("claude:")) {
            inspectingReviewerDevice = true;
            selectedDeviceId = provider.substring(7);
            openTab("access");
            accessTab = "devices";
            Qt.callLater(() => { deviceCard.expanded = selectedDeviceId; revealControl(deviceCard); });
        } else openProviderSettings(provider, exportReviewerDraft());
    }
    function deviceApprovalMode(device) { return (device.grants || {})[selectedAgent] || "n"; }
    function changeDeviceApproval(device, mode) {
        if (!online || pending || !selectedAgent || !["a", "y"].includes(deviceApprovalMode(device)) || !["a", "y"].includes(mode) || mode === deviceApprovalMode(device)) return;
        call("grants.set_agent", {agent: selectedAgent, group: device.grant_group, mode: mode, approval_only: true});
    }
    function selectMode(value) {
        if (!online || pending || globalMode === value)
            return;
        if (value === "Run Everything")
            runDialog.open();
        else
            call("policy.mode.set", {
                mode: value
            });
    }
    function grantOf(group) {
        const governed = doc.granted_groups || [];
        return ((doc.grants || {})[selectedAgent] || {})[group] || (governed.includes(group) ? "n" : "-");
    }
    function reconcileAccessBot() {
        if (effectiveBots.some(b => b.id === selectedAgent) || selectedAgentExplicit && accessBots.some(b => b.key === selectedAgent))
            return;
        const executive = effectiveBots.find(b => b.id === "exec" || b.kind === "executive");
        selectedAgent = executive ? executive.id : accessBots.length ? accessBots[0].key : "";
    }
    function selectAccessBot(value) {
        selectedAgentExplicit = true;
        selectedAgent = value;
    }
    function openRule(rule, category) {
        const editing = !!rule && !!rule.id;
        ruleDraft = editing ? JSON.parse(JSON.stringify(rule)) : {
            id: "rule-" + Date.now().toString(36),
            category: category || "ask",
            enabled: true
        };
        ruleText.text = editing ? rule.text || "" : "";
        ruleCategory.currentIndex = ["ask", "allow", "deny"].indexOf(ruleDraft.category || (ruleDraft.kind === "hard" ? "deny" : "allow"));
        ruleEnabled.checked = ruleDraft.enabled !== false;
        ruleActor.key = ruleDraft.actor || (ruleDraft.scope || {}).agent || "";
        ruleError = "";
        rulePreview = null;
        rulePreviewed = false;
        ruleDialog.open();
        ruleText.forceActiveFocus();
    }
    function draftRule() {
        const r = Object.assign({}, ruleDraft, {
            text: ruleText.text.trim(),
            category: ["ask", "allow", "deny"][ruleCategory.currentIndex],
            enabled: ruleEnabled.checked
        });
        delete r.enforcement;
        delete r.interpretation;
        delete r.conflicts;
        delete r.actor;
        r.scope = Object.assign({}, r.scope || {});
        delete r.scope.agent;
        if (ruleActor.key)
            r.actor = ruleActor.key;
        return r;
    }
    function previewRule() {
        if (!online || !ruleText.text.trim() || pending)
            return;
        ruleError = "";
        pending = "constitution.preview";
        bridge.policyCall("constitution.preview", {
            rule: draftRule()
        });
    }
    function saveRule() {
        if (!rulePreviewed || !online || pending)
            return;
        ruleError = "";
        pending = "constitution.set";
        bridge.policyCall("constitution.set", {
            rule: draftRule()
        });
    }
    function reviewerProfileIdentity(profile) {
        if (!profile) return "";
        return JSON.stringify(Object.keys(profile).sort().map(key => [key, profile[key]]));
    }
    function savedPrivateProfile(catalog) {
        const selected = (catalog || {}).selected || {};
        if (!selected.provider || !selected.provider.startsWith("reviewer:")) return null;
        const row = Models.models(catalog, selected.provider).find(model => model.id === selected.model);
        return row ? row.reviewer_profile || null : null;
    }
    function clearPrivateCredentialDraft() {
        privateReviewerCredential.clear();
        privateCredentialProfile = ({});
        privateCredentialIdentity = "";
        privateCredentialConnection = "";
    }
    function invalidatePrivateCredentialDraft() {
        clearPrivateCredentialDraft();
        privateCredentialInvalidated = true;
        profileDirty = true;
        errorText = qsTr("The saved reviewer connection changed while its credentials were being edited. The key draft was cleared. Reload the saved reviewer before making another change.");
    }
    function beginPrivateCredentialDraft() {
        if (privateCredentialInvalidated) return false;
        if (privateCredentialIdentity) return true;
        const selected = reviewerCatalog.selected || {};
        const original = savedPrivateProfile(reviewerCatalog);
        if (!original || selected.provider !== selectedReviewerProvider || reviewerProfileIdentity(original) !== reviewerProfileIdentity(judge.profile)) {
            invalidatePrivateCredentialDraft();
            return false;
        }
        privateCredentialProfile = JSON.parse(JSON.stringify(original));
        privateCredentialIdentity = reviewerProfileIdentity(privateCredentialProfile);
        privateCredentialConnection = selected.provider;
        return true;
    }
    function privateCredentialMatches(catalog, status) {
        const selected = (catalog || {}).selected || {};
        return !!privateCredentialIdentity && privateCredentialConnection === selectedReviewerProvider
            && selected.provider === privateCredentialConnection
            && reviewerProfileIdentity(savedPrivateProfile(catalog)) === privateCredentialIdentity
            && reviewerProfileIdentity((status || {}).profile) === privateCredentialIdentity;
    }
    function reloadSavedReviewer() {
        clearPrivateCredentialDraft();
        customReviewerCredential.clear();
        privateCredentialInvalidated = false;
        errorText = "";
        profileDirty = false;
        populateProfile(judge.profile);
        refreshModels(true);
    }
    function showFailedEvaluationOnce(status) {
        if (status.evaluation_state !== "failed") return;
        const identity = JSON.stringify(status.evaluation || status.eval || {});
        if (identity === lastFailedEvaluation) return;
        lastFailedEvaluation = identity;
        evaluationDetailsOpen = true;
        evaluationFailedOnly = true;
    }
    function saveProfile() {
        if (privateCredentialInvalidated) return;
        const replacingPrivateKey = savedPrivateReviewer && !!privateReviewerCredential.text.trim();
        if (replacingPrivateKey && !privateCredentialMatches(reviewerCatalog, judge)) {
            invalidatePrivateCredentialDraft();
            return;
        }
        if (!validReviewerSelection)
            return;
        if (!validCostBudget) {
            errorText = qsTr("Enter valid cost estimates, including both token prices when setting a budget.");
            return;
        }
        const profile = Object.assign({}, replacingPrivateKey ? privateCredentialProfile : judge.profile || {}, {
            timeout_ms: timeout.value * 1000,
            concurrency: concurrency.value,
            daily_call_limit: dailyCalls.value,
            daily_token_limit: dailyTokens.value,
            daily_cost_limit_usd: Number(costLimit.text || 0),
            input_usd_per_million: Number(inputPrice.text || 0),
            output_usd_per_million: Number(outputPrice.text || 0)
        });
        const params = {profile: profile};
        if (customReviewerConnection) {
            profile.provider = "openai_compatible";
            profile.model = customReviewerModel.text.trim();
            profile.base_url = customReviewerEndpoint.text.trim();
            delete profile.connection_provider;
            profile.effort = "";
            const previous = judge.profile || {};
            const samePrivateEndpoint = previous.provider === "openai_compatible" && previous.base_url === profile.base_url
                && (!previous.connection_provider || previous.connection_provider.startsWith("reviewer:"));
            if (customReviewerCredential.text.trim() || !samePrivateEndpoint) params.api_key = customReviewerCredential.text.trim();
        } else if (savedPrivateReviewer && privateReviewerCredential.text.trim()) {
            profile.model = selectedReviewerModel;
            profile.effort = selectedReviewerEffort;
            delete profile.connection_provider;
            params.api_key = privateReviewerCredential.text.trim();
        } else params.selection = {provider: selectedReviewerProvider, model: selectedReviewerModel, effort: selectedReviewerEffort};
        call("judge.profile.set", params);
        customReviewerCredential.clear();
        page.clearPrivateCredentialDraft();
    }
    function populateProfile(profile) {
        if (!profile || profileDirty)
            return;
        customReviewerConnection = false;
        customReviewerEndpoint.text = profile.provider === "openai_compatible" ? profile.base_url || "" : "";
        customReviewerModel.text = profile.model || "";
        timeout.value = Math.max(1, Math.round((profile.timeout_ms || 30000) / 1000));
        concurrency.value = profile.concurrency || 1;
        dailyCalls.value = profile.daily_call_limit || 0;
        dailyTokens.value = profile.daily_token_limit || 0;
        costLimit.text = String(profile.daily_cost_limit_usd || 0);
        inputPrice.text = String(profile.input_usd_per_million || 0);
        outputPrice.text = String(profile.output_usd_per_million || 0);
        profileLoaded = true;
    }
    function refreshModels(force) {
        if (!online || modelsLoading) return;
        modelsLoading = true;
        modelsError = "";
        bridge.intelCall("models.overview", {refresh: !!force});
    }
    function chooseReviewerProvider(value) {
        if (value === selectedReviewerProvider) return;
        selectedReviewerProvider = value;
        selectedReviewerModel = Models.defaultModel(reviewerCatalog, value);
        selectedReviewerEffort = "";
        profileDirty = true;
        customReviewerCredential.clear();
        page.clearPrivateCredentialDraft();
    }
    function chooseReviewerModel(value) {
        if (value === selectedReviewerModel) return;
        selectedReviewerModel = value;
        if (!Models.efforts(reviewerCatalog, selectedReviewerProvider, value).includes(selectedReviewerEffort)) selectedReviewerEffort = "";
        profileDirty = true;
    }
    function exportReviewerDraft() {
        return {dirty: profileDirty, provider: selectedReviewerProvider, model: selectedReviewerModel, effort: selectedReviewerEffort,
                advanced: reviewerAdvancedOpen, timeout: timeout.value, concurrency: concurrency.value, calls: dailyCalls.value,
                tokens: dailyTokens.value, cost: costLimit.text, inputPrice: inputPrice.text, outputPrice: outputPrice.text,
                custom: customReviewerConnection, endpoint: customReviewerEndpoint.text, customModel: customReviewerModel.text};
    }
    function restoreReviewerDraft(draft) {
        if (!draft || !draft.dirty) return;
        profileDirty = true;
        reviewerOpen = true;
        selectedReviewerProvider = draft.provider || "";
        selectedReviewerModel = draft.model || "";
        selectedReviewerEffort = draft.effort || "";
        reviewerAdvancedOpen = draft.advanced === true;
        timeout.value = draft.timeout;
        concurrency.value = draft.concurrency;
        dailyCalls.value = draft.calls;
        dailyTokens.value = draft.tokens;
        costLimit.text = draft.cost;
        inputPrice.text = draft.inputPrice;
        outputPrice.text = draft.outputPrice;
        customReviewerConnection = draft.custom === true;
        customReviewerEndpoint.text = draft.endpoint || "";
        customReviewerModel.text = draft.customModel || "";
    }
    function revealControl(item) {
        for (let owner = item; owner; owner = owner.parent) {
            if (owner === ruleBody && ruleDialog.visible || owner === runBody && runDialog.visible || owner === deleteBody && deleteDialog.visible) {
                const scroll = owner === ruleBody ? ruleScroll.contentItem : owner === runBody ? runScroll.contentItem : deleteScroll.contentItem;
                if (!scroll || !scroll.contentItem)
                    return;
                const pos = item.mapToItem(scroll.contentItem, 0, 0);
                if (pos.y < scroll.contentY)
                    scroll.contentY = pos.y;
                else if (pos.y + item.height > scroll.contentY + scroll.height)
                    scroll.contentY = pos.y + item.height - scroll.height;
                return;
            }
            if (owner !== content)
                continue;
            const pos = item.mapToItem(viewport.contentItem, 0, 0);
            if (item.height > viewport.height || pos.y < viewport.contentY)
                viewport.contentY = pos.y;
            else if (pos.y + item.height > viewport.contentY + viewport.height)
                viewport.contentY = pos.y + item.height - viewport.height;
            break;
        }
    }
    Component.onCompleted: { restoreReviewerDraft(initialReviewerDraft); refresh() }
    onVisibleChanged: if (visible)
        refresh()
    Timer {
        interval: page.reviewing ? 1500 : 15000
        repeat: true
        running: page.visible && page.online
        onTriggered: {
            bridge.policyCall("judge.status", {});
            if (page.approvalMethodsOpen)
                bridge.loadRecoveryPinStatus();
            if (page.tab === "activity")
                bridge.policyCall("security.activity", {
                    limit: 200
                });
        }
    }
    Timer {
        interval: 2000
        repeat: true
        running: page.visible && page.online && !page.modelsLoading && Object.values(page.reviewerCatalog.discovery || {}).some(row => row.state === "loading")
        onTriggered: page.refreshModels(false)
    }
    Connections {
        target: page.Window.window
        function onActiveFocusItemChanged() {
            page.revealControl(page.Window.window.activeFocusItem);
        }
    }
    Connections {
        target: bridge
        function onConnectedChanged() {
            page.pending = "";
            page.pinSaving = false;
            page.clearPinFields();
            page.approvalMethodsLoaded = false;
            page.configurationAsk = ({});
            page.configurationMethod = "";
            if (page.online)
                page.refresh();
            else {
                page.judge = {};
                page.modeInfo = {};
                page.diagnostics = {};
                page.loading = false;
                page.profileDirty = false;
                page.profileLoaded = false;
                page.modelsLoading = false;
                page.modelSnapshot = ({});
                page.modelsError = "";
                page.deviceInventory = [];
                page.deviceInventoryLoaded = false;
                page.deviceInventoryError = "";
                page.selectedReviewerProvider = "";
                page.selectedReviewerModel = "";
                page.selectedReviewerEffort = "";
                page.customReviewerConnection = false;
                customReviewerCredential.clear();
                page.clearPrivateCredentialDraft();
                page.privateCredentialInvalidated = false;
                page.lastFailedEvaluation = "";
                ruleDialog.close();
            }
        }
        function onRecoveryPinStatus(status) {
            page.approvalMethods = status;
            page.approvalMethodsLoaded = true;
        }
        function onAuthStateChanged(challengeId, state) {
            if (state === "approved" && page.online) {
                page.approvalMethodsLoaded = false;
                bridge.loadRecoveryPinStatus();
            }
        }
        function onRecoveryPinResult(ok, message) {
            page.pinSaving = false;
            page.pinMessage = message;
            page.pinError = !ok;
            page.clearPinFields();
            if (ok && page.online)
                bridge.loadRecoveryPinStatus();
        }
        function onDevicesChanged() {
            if (page.online) {
                bridge.loadRecoveryPinStatus();
                bridge.policyCall("mcp.studio.devices", {});
            }
        }
        function onPolicyChanged() {
            page.refresh();
        }
        function onIntelChanged() { if (page.online && page.visible) page.refreshModels(false); }
        function onWorkspaceReviewResult(tag, result, error) {
            if (!tag.startsWith("security-access/"))
                return;
            if (error) {
                page.pending = "";
                page.errorText = error;
                return;
            }
            if (tag === "security-access/roots") {
                page.workspaceRoots = result.roots || [];
            } else if (result.needs_approval && result.approval_id) {
                page.awaitConfigurationApproval(tag === "security-access/share" ? "workspace.grant.request" : "workspace.request_root", result);
            }
        }
        function onSecurityConfigurationApplied(method, ok, error, approvalId) {
            if (!page.configurationMethod || page.configurationMethod !== method || approvalId !== page.configurationAsk.id) {
                page.refresh();
                return;
            }
            page.pending = "";
            if (method === "recovery_pin.set") {
                page.pinMessage = ok ? qsTr("Recovery PIN saved.") : error || qsTr("Core did not change the recovery PIN.");
                page.pinError = !ok;
            }
            page.configurationMethod = "";
            page.errorText = error || (ok ? "" : qsTr("Core did not apply the security change."));
            page.notice = ok ? qsTr("Authorized security change applied. Effective settings have been refreshed.") : "";
            if (ok && method === "judge.profile.set") page.profileDirty = false;
            page.refresh();
        }
        function onApprovalsChanged() {
            if (page.online && page.tab === "activity")
                bridge.policyCall("security.activity", {
                    limit: 200
                });
            if (!page.configurationAsk.id)
                return;
            const outcome = bridge.approvalOutcomes[page.configurationAsk.id] || "";
            if (outcome === "failed") {
                if (page.configurationMethod === "recovery_pin.set") {
                    page.pinMessage = qsTr("Core could not change the recovery PIN. Try again after reviewing the error.");
                    page.pinError = true;
                }
                page.pending = "";
                page.configurationMethod = "";
                page.notice = "";
                page.errorText = qsTr("Core could not apply the authorized security change. Current settings have been refreshed.");
                page.refresh();
                return;
            }
            if (["deny", "denied", "expired", "canceled", "cancelled"].includes(outcome)) {
                if (page.configurationMethod === "recovery_pin.set") {
                    page.pinMessage = qsTr("The PIN change was not authorized. Your previous PIN remains in effect.");
                    page.pinError = true;
                }
                page.pending = "";
                page.configurationMethod = "";
                page.notice = qsTr("The security change was not authorized. Your previous settings remain in effect.");
                page.refresh();
            } else if (["allow", "approved", "completed"].includes(outcome) && (page.configurationMethod === "judge.promote" || page.configurationMethod.startsWith("workspace."))) {
                page.pending = "";
                const workspace = page.configurationMethod.startsWith("workspace.");
                page.configurationMethod = "";
                page.notice = workspace ? qsTr("Workspace authorization resolved. Current folder access has been refreshed.") : qsTr("Reviewer activation was authorized. Check its current operational status below.");
                page.refresh();
            }
        }
        function onSecurityLoaded(switches, incidents, globalStop) {
            page.switches = switches;
        }
        function onPolicyListed(document) {
            page.legacyPolicy = document;
        }
        function onEmergencyReport() {
            if (page.online)
                bridge.intelCall("emergency.status", {});
        }
        function onIntelResult(method, result, error) {
            if (method === "models.overview") {
                page.modelsLoading = false;
                page.modelsError = error || "";
                if (!error) {
                    if (page.privateCredentialIdentity && !page.privateCredentialMatches(result.reviewer || {}, page.judge)) page.invalidatePrivateCredentialDraft();
                    page.modelSnapshot = result;
                    if (!page.profileDirty) {
                        const selected = page.reviewerCatalog.selected || {};
                        page.selectedReviewerProvider = selected.provider || "";
                        page.selectedReviewerModel = selected.model || "";
                        page.selectedReviewerEffort = selected.effort || "";
                    }
                }
                return;
            }
            if (method === "emergency.status" && !error)
                page.stopStatus = result;
        }
        function onTeamResult(method, result, error) {
            if (method === "bots.list" && !error) {
                page.bots = result.bots || [];
                page.reconcileAccessBot();
            }
        }
        function onPolicyResult(method, result, error) {
            const wasPending = page.pending === method;
            if (wasPending)
                page.pending = "";
            if (method === "policy.mode.get")
                page.loading = false;
            if (method === "mcp.studio.devices") {
                page.deviceInventoryLoaded = true;
                page.deviceInventoryError = error || "";
                page.deviceInventory = error ? [] : result.devices || [];
                return;
            }
            if (error) {
                if (method === "constitution.preview" || (method === "constitution.set" && ruleDialog.visible))
                    page.ruleError = error;
                else
                    page.errorText = error;
                if (wasPending && !["constitution.preview", "judge.check", "judge.eval.run", "security.diagnostics"].includes(method))
                    page.refresh();
                if (["policy.add", "policy.update", "policy.remove", "policy.set_default"].includes(method))
                    bridge.policyList();
                return;
            }
            if ((result.pending_approval === true || result.needs_approval === true) && result.applied === false) {
                if (method === "recovery_pin.set") {
                    page.pinSaving = false;
                    page.pinMessage = qsTr("Waiting for independent approval. Your recovery PIN has not changed.");
                    page.clearPinFields();
                }
                page.awaitConfigurationApproval(method, result);
                return;
            }
            if (method === "policy.mode.get") {
                page.modeInfo = result;
                page.reconcileAccessBot();
            } else if (method === "policy.rules.list") {
                page.doc = result;
                page.reconcileAccessBot();
            } else if (method === "constitution.list") {
                page.ruleConflicts = result.conflicts || [];
                page.rules = (result.rules || []).map(rule => Object.assign({}, rule, {
                        conflicts: page.ruleConflicts.filter(conflict => (conflict.rule_ids || []).includes(rule.id))
                    }));
            } else if (method === "policy.decisions" || method === "security.activity") {
                page.decisions = result.decisions || [];
                page.metrics = result.metrics || {};
                page.pendingApprovals = result.pending_approvals || [];
            } else if (method === "security.diagnostics")
                page.diagnostics = result;
            else if (method === "intent.active")
                page.activeScopes = result.intents || [];
            else if (method === "judge.status" || method === "judge.check" || method === "judge.profile.test" || method === "judge.profile.set") {
                if (page.privateCredentialIdentity && !page.privateCredentialMatches(page.reviewerCatalog, result)) page.invalidatePrivateCredentialDraft();
                page.judge = result;
                page.showFailedEvaluationOnce(result);
                if (method === "judge.profile.set") {
                    page.profileDirty = false;
                    page.notice = qsTr("Reviewer saved. Test the connection, then run its safety evaluation.");
                    page.refreshModels(false);
                }
                page.populateProfile(result.profile);
            } else if (method === "constitution.preview") {
                page.rulePreview = result;
                page.rulePreviewed = true;
            } else if (method === "constitution.set") {
                ruleDialog.close();
                page.notice = qsTr("Rule saved.");
                page.refresh();
            } else if (method === "judge.eval.run") {
                page.judge = result;
                if (result.evaluating) {
                    page.lastFailedEvaluation = "";
                    page.evaluationFailedOnly = false;
                    page.evaluationDetailsOpen = true;
                }
                page.showFailedEvaluationOnce(result);
                page.notice = result.evaluating ? qsTr("Safety evaluation started. Progress and results appear below.") : result.evaluation_passed === false ? qsTr("Safety evaluation failed. Review the results before activation.") : qsTr("Safety evaluation finished. Review the result below before activation.");
                bridge.policyCall("judge.status", {});
            } else if (method === "judge.promote") {
                page.awaitConfigurationApproval(method, result);
                bridge.policyCall("judge.status", {});
            } else if (method === "policy.explain" || method === "policy.dry_run")
                page.explainResult = result;
            else if (wasPending) {
                page.notice = qsTr("Security settings saved.");
                page.refresh();
            }
        }
    }

    component Copy: Text {
        Layout.fillWidth: true
        color: Tokens.mut
        font.family: Theme.fontSans
        font.pixelSize: 13
        textFormat: Text.PlainText
        wrapMode: Text.WordWrap
    }
    component Heading: Copy {
        color: Tokens.fg
        font.pixelSize: 17
        font.weight: Font.DemiBold
    }
    component Divider: Rectangle {
        Layout.fillWidth: true
        implicitHeight: 1
        color: Tokens.line
    }
    component Panel: Rectangle {
        default property alias body: panelColumn.data
        property int inset: 18
        color: Tokens.s1
        radius: 16
        border.color: Tokens.line
        implicitHeight: panelColumn.implicitHeight + inset * 2
        Layout.fillWidth: true
        ColumnLayout {
            id: panelColumn
            x: parent.inset
            y: parent.inset
            width: parent.width - parent.inset * 2
            spacing: 12
        }
    }
    component NavButton: AbstractButton {
        id: nav
        required property string label
        required property bool selected
        implicitWidth: navLabel.implicitWidth + 24
        implicitHeight: 36
        hoverEnabled: true
        focusPolicy: Qt.StrongFocus
        Accessible.name: label
        Accessible.checkable: true
        Accessible.checked: selected
        contentItem: Text {
            id: navLabel
            text: nav.label
            color: nav.selected ? Tokens.fg : Tokens.mut
            font.family: Theme.fontSans
            font.pixelSize: 13
            font.weight: nav.selected ? Font.DemiBold : Font.Normal
            verticalAlignment: Text.AlignVCenter
            horizontalAlignment: Text.AlignHCenter
        }
        background: Rectangle {
            radius: 9
            color: nav.selected ? Tokens.s3 : nav.hovered ? Tokens.s2 : "transparent"
            border.color: nav.activeFocus ? Tokens.blue : nav.selected ? Tokens.line2 : "transparent"
            Behavior on color {
                ColorAnimation {
                    duration: Theme.animatedDuration(130)
                }
            }
        }
    }
    component RuleGroup: ColumnLayout {
        id: group
        required property string categoryKey
        required property string title
        required property string description
        required property color ink
        readonly property var entries: page.rules.filter(r => (r.category || (r.kind === "hard" ? "deny" : "allow")) === categoryKey)
        Layout.fillWidth: true
        spacing: 12
        RowLayout {
            Layout.fillWidth: true
            spacing: 10
            Rectangle {
                width: 4
                height: 24
                radius: 2
                color: group.ink
            }
            Heading {
                text: group.title
            }
            Btn {
                objectName: "addRule_" + group.categoryKey
                small: true
                text: qsTr("Add rule")
                enabledBtn: page.online && !page.pending
                onClicked: page.openRule(null, group.categoryKey)
            }
        }
        Copy {
            text: group.description
        }
        Panel {
            visible: group.entries.length === 0
            Copy {
                text: qsTr("No rules here yet.")
                color: Tokens.faint
            }
        }
        Repeater {
            model: group.entries
            delegate: Panel {
                id: ruleRow
                required property var modelData
                objectName: "securityRule_" + modelData.id
                opacity: modelData.enabled === false ? 0.6 : 1
                RowLayout {
                    Layout.fillWidth: true
                    Copy {
                        color: Tokens.fg
                        font.pixelSize: 14
                        text: ruleRow.modelData.text
                    }
                    CindroSwitch {
                        objectName: "enableRule_" + ruleRow.modelData.id
                        checked: ruleRow.modelData.enabled !== false
                        enabled: page.online && !page.pending
                        Accessible.name: qsTr("Enable rule: %1").arg(ruleRow.modelData.text)
                        onClicked: page.call("constitution.set", {
                            rule: Object.assign({}, ruleRow.modelData, {
                                enabled: checked
                            })
                        })
                    }
                }
                Copy {
                    text: [ruleRow.modelData.actor ? page.botLabel(ruleRow.modelData.actor) : qsTr("All bots"), ruleRow.modelData.enabled === false ? qsTr("Disabled") : ruleRow.modelData.enforcement === "deterministic" ? qsTr("Enforced directly") : qsTr("Requires active reviewer")].join(" · ")
                    color: ruleRow.modelData.enforcement === "reviewer" && !page.reviewerActive ? Tokens.amber : Tokens.faint
                    font.pixelSize: 12
                }
                Copy {
                    visible: !!ruleRow.modelData.interpretation
                    text: ruleRow.modelData.interpretation || ""
                    font.pixelSize: 12
                }
                Copy {
                    visible: (ruleRow.modelData.conflicts || []).length > 0
                    text: page.conflictSummary(ruleRow.modelData.conflicts || [], ruleRow.modelData.id) + "\n" + qsTr("Never allow wins over Always ask, then Allow without asking.")
                    color: Tokens.amber
                    font.pixelSize: 12
                }
                Flow {
                    Layout.fillWidth: true
                    spacing: 8
                    Btn {
                        small: true
                        variant: "ghost"
                        text: qsTr("Edit")
                        enabledBtn: page.online && !page.pending
                        onClicked: page.openRule(ruleRow.modelData, group.categoryKey)
                    }
                    Btn {
                        small: true
                        variant: "ghost"
                        text: qsTr("Delete")
                        enabledBtn: page.online && !page.pending
                        onClicked: {
                            deleteDialog.ruleId = ruleRow.modelData.id;
                            deleteDialog.ruleLabel = ruleRow.modelData.text;
                            deleteDialog.open();
                        }
                    }
                }
            }
        }
    }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0
        RowLayout {
            Layout.fillWidth: true
            Layout.margins: page.narrow ? 16 : 24
            spacing: 12
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 5
                Text {
                    Layout.fillWidth: true
                    text: qsTr("Security & Permissions")
                    color: Tokens.fg
                    font.family: Theme.fontSans
                    font.pixelSize: page.narrow ? 23 : 27
                    font.weight: Font.DemiBold
                    font.letterSpacing: -0.6
                    wrapMode: Text.WordWrap
                }
                Copy {
                    text: qsTr("Your boundaries. Consistent across every bot.")
                    font.pixelSize: 13
                }
            }
            Btn {
                objectName: "refreshSecurity"
                icon: "refresh"
                text: page.narrow ? "" : qsTr("Refresh")
                Accessible.name: qsTr("Refresh security settings")
                enabledBtn: page.online && !page.pending
                onClicked: page.refresh()
            }
        }
        Flow {
            Layout.fillWidth: true
            Layout.leftMargin: page.narrow ? 12 : 20
            Layout.rightMargin: 12
            Layout.bottomMargin: 12
            spacing: 4
            Repeater {
                model: page.tabs
                delegate: NavButton {
                    required property var modelData
                    objectName: "securityTab_" + modelData.key
                    label: modelData.label
                    selected: page.tab === modelData.key
                    onClicked: page.openTab(modelData.key)
                }
            }
        }
        Divider {}
        Flickable {
            id: viewport
            objectName: "securityViewport"
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            contentHeight: content.implicitHeight + 48
            ScrollBar.vertical: CindroScrollBar {}
            ColumnLayout {
                id: content
                x: Math.max(page.narrow ? 16 : 24, (viewport.width - 1040) / 2)
                y: 20
                width: Math.min(1040, viewport.width - (page.narrow ? 32 : 48))
                spacing: 22
                Panel {
                    visible: !page.online || !!page.errorText || !!page.notice
                    border.color: !page.online || page.errorText ? Tokens.amberDim : Tokens.line2
                    Copy {
                        objectName: "securityNotice"
                        text: !page.online ? qsTr("Connect to Cindro Core to inspect or change security settings.") : page.errorText || page.notice
                        color: !page.online || page.errorText ? Tokens.amber : Tokens.mut
                    }
                    Btn {
                        visible: !!page.errorText && page.online
                        small: true
                        text: qsTr("Retry")
                        onClicked: {
                            page.errorText = "";
                            page.refresh();
                        }
                    }
                }
                Copy {
                    visible: page.loading && page.online
                    text: qsTr("Loading effective security settings…")
                }
                ApprovalCard {
                    visible: !!page.configurationAsk.id
                    Layout.fillWidth: true
                    Layout.preferredHeight: implicitHeight
                    ask: page.configurationAsk
                    actionable: !!page.configurationAsk.id && !bridge.approvalOutcomes[page.configurationAsk.id]
                    compact: false
                }

                ColumnLayout {
                    visible: page.tab === "overview"
                    Layout.fillWidth: true
                    spacing: 22
                    RowLayout {
                        Layout.fillWidth: true
                        Heading {
                            text: qsTr("Global approval mode")
                        }
                        Chip {
                            visible: !!page.globalMode
                            kind: page.globalMode === "Run Everything" ? "warn" : "neutral"
                            text: page.modeLabel(page.globalMode)
                        }
                    }
                    GridLayout {
                        Layout.fillWidth: true
                        columns: page.narrow ? 1 : 2
                        columnSpacing: 12
                        rowSpacing: 12
                        Repeater {
                            model: page.modes
                            delegate: AbstractButton {
                                id: modeOption
                                required property var modelData
                                objectName: "securityMode_" + modelData.key
                                readonly property bool current: page.globalMode === modelData.key
                                Layout.fillWidth: true
                                Layout.preferredHeight: Math.max(126, modeBody.implicitHeight + 32)
                                enabled: page.online && !page.pending
                                hoverEnabled: true
                                focusPolicy: Qt.StrongFocus
                                Accessible.name: modelData.label
                                Accessible.description: modelData.summary
                                Accessible.checkable: true
                                Accessible.checked: current
                                onClicked: page.selectMode(modelData.key)
                                background: Rectangle {
                                    radius: 14
                                    color: modeOption.current ? Tokens.s3 : modeOption.hovered ? Tokens.s2 : Tokens.s1
                                    border.color: modeOption.activeFocus ? Tokens.blue : modeOption.current ? Tokens.mut : Tokens.line
                                    Behavior on color {
                                        ColorAnimation {
                                            duration: Theme.animatedDuration(140)
                                        }
                                    }
                                }
                                contentItem: ColumnLayout {
                                    id: modeBody
                                    anchors.fill: parent
                                    anchors.margins: 16
                                    spacing: 9
                                    RowLayout {
                                        Layout.fillWidth: true
                                        Icon {
                                            name: modeOption.modelData.icon
                                            size: 17
                                            color: modeOption.current ? Tokens.fg : Tokens.mut
                                        }
                                        Text {
                                            Layout.fillWidth: true
                                            text: modeOption.modelData.label
                                            color: Tokens.fg
                                            font.family: Theme.fontSans
                                            font.pixelSize: 15
                                            font.weight: Font.DemiBold
                                            wrapMode: Text.WordWrap
                                        }
                                        Rectangle {
                                            width: 16
                                            height: 16
                                            radius: 8
                                            color: modeOption.current ? Tokens.accent : "transparent"
                                            border.color: modeOption.current ? Tokens.accent : Tokens.faint
                                            Rectangle {
                                                anchors.centerIn: parent
                                                width: 6
                                                height: 6
                                                radius: 3
                                                color: Theme.inkOnAccent
                                                visible: modeOption.current
                                            }
                                        }
                                    }
                                    Copy {
                                        text: modeOption.modelData.summary
                                        font.pixelSize: 12
                                    }
                                    Copy {
                                        visible: !!modeOption.modelData.note
                                        text: modeOption.modelData.note
                                        color: Tokens.faint
                                        font.pixelSize: 11
                                    }
                                }
                            }
                        }
                    }
                    Copy {
                        text: qsTr("Applies immediately to inheriting bots, including new bots and tools. Access grants, explicit restrictions, emergency stops and local device consent always remain in force.")
                        font.pixelSize: 12
                    }
                    Copy {
                        visible: page.deviceAskOverrideCount > 0
                        text: qsTr("%1 saved bot/device Ask overrides still apply, including in Run Everything. Review them in Access → Devices.").arg(page.deviceAskOverrideCount)
                        color: Tokens.amber
                        font.pixelSize: 12
                    }
                    Btn {
                        objectName: "reviewDeviceApprovalOverrides"
                        visible: page.deviceAskOverrideCount > 0
                        text: qsTr("Review device approval overrides")
                        variant: "ghost"
                        onClicked: page.openDeviceApprovals()
                    }
                    Panel {
                        visible: page.globalMode === "Auto" && !page.reviewerActive || (page.diagnostics.issues || []).length > 0
                        border.color: Tokens.amberDim
                        RowLayout {
                            Layout.fillWidth: true
                            Icon {
                                name: "shield"
                                color: Tokens.amber
                                size: 18
                            }
                            Heading {
                                text: qsTr("Needs your attention")
                                font.pixelSize: 15
                            }
                        }
                        Copy {
                            visible: page.globalMode === "Auto" && !page.reviewerActive
                            text: qsTr("Auto-review is selected, but the reviewer is not operational. Clearly authorized actions may still run; uncertain actions need approval.")
                            color: Tokens.amber
                        }
                        Repeater {
                            model: page.diagnostics.issues || []
                            delegate: ColumnLayout {
                                required property var modelData
                                Layout.fillWidth: true
                                spacing: 3
                                Copy {
                                    text: modelData.title || modelData.code || ""
                                    color: Tokens.fg
                                }
                                Copy {
                                    text: modelData.detail || modelData.message || ""
                                    font.pixelSize: 12
                                }
                            }
                        }
                        Flow {
                            Layout.fillWidth: true
                            spacing: 8
                            Btn {
                                small: true
                                text: qsTr("Configure reviewer")
                                onClicked: {
                                    page.reviewerOpen = true;
                                    reviewerPanel.forceActiveFocus();
                                    page.revealControl(reviewerPanel);
                                }
                            }
                            Btn {
                                small: true
                                variant: "ghost"
                                text: qsTr("Check bot restrictions")
                                onClicked: page.openTab("access")
                            }
                            Btn {
                                small: true
                                variant: "ghost"
                                text: qsTr("Test Auto-review setup")
                                enabledBtn: page.online && !page.pending
                                onClicked: page.call("security.diagnostics", {})
                            }
                        }
                    }
                    Panel {
                        id: reviewerPanel
                        objectName: "securityReviewer"
                        activeFocusOnTab: true
                        RowLayout {
                            Layout.fillWidth: true
                            spacing: 10
                            Rectangle {
                                width: 36
                                height: 36
                                radius: 11
                                color: page.reviewerActive ? Tokens.greenDim : Tokens.s3
                                Icon {
                                    anchors.centerIn: parent
                                    name: "shield"
                                    size: 18
                                    color: page.reviewerActive ? Tokens.green : Tokens.mut
                                }
                            }
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 4
                                Heading {
                                    text: qsTr("Independent security reviewer")
                                    font.pixelSize: 16
                                }
                                Copy {
                                    text: page.stateLabel()
                                    color: page.reviewerActive ? Tokens.green : Tokens.amber
                                    font.pixelSize: 12
                                }
                            }
                            Btn {
                                objectName: "configureReviewer"
                                small: true
                                text: page.reviewerOpen ? qsTr("Close") : qsTr("Configure")
                                onClicked: { if (page.reviewerOpen) page.reviewerOpen = false; else page.openReviewer(); }
                            }
                        }
                        Copy {
                            text: page.reviewerReason()
                            font.pixelSize: 13
                        }
                        Copy {
                            visible: !!page.judge.profile
                            text: page.reviewerSummary
                            font.pixelSize: 12
                            color: Tokens.faint
                        }
                        ColumnLayout {
                            visible: page.reviewerOpen
                            Layout.fillWidth: true
                            spacing: 16
                            Divider {}
                            Heading {
                                text: qsTr("1. Configure")
                                font.pixelSize: 15
                            }
                            Copy {
                                text: qsTr("The reviewer can judge proposed actions, but cannot run tools. Subscription providers use their existing authenticated connection.")
                                font.pixelSize: 12
                            }
                            ProviderModelPicker {
                                id: reviewerPicker
                                objectName: "reviewerPicker"
                                objectPrefix: "reviewer"
                                visible: !page.customReviewerConnection
                                snapshot: page.reviewerCatalog
                                selectedProvider: page.selectedReviewerProvider
                                selectedModel: page.selectedReviewerModel
                                selectedEffort: page.selectedReviewerEffort
                                allowProviderDefault: false
                                showConnection: true
                                loading: page.modelsLoading
                                errorText: page.modelsError
                                enabled: page.online && !page.pending
                                onProviderPicked: value => page.chooseReviewerProvider(value)
                                onModelPicked: value => page.chooseReviewerModel(value)
                                onEffortPicked: value => { if (value !== page.selectedReviewerEffort) { page.selectedReviewerEffort = value; page.profileDirty = true } }
                                onRefreshRequested: page.refreshModels(true)
                                onManageConnectionRequested: provider => page.manageReviewerConnection(provider)
                            }
                            Copy {
                                visible: page.customReviewerConnection
                                text: qsTr("Custom connection · %1").arg(customReviewerModel.text.trim() || qsTr("Choose the endpoint and model in Advanced"))
                            }
                            Btn {
                                visible: page.customReviewerConnection
                                text: qsTr("Use a discovered provider instead")
                                variant: "ghost"
                                onClicked: { page.customReviewerConnection = false; customReviewerCredential.clear(); page.clearPrivateCredentialDraft(); page.profileDirty = true; }
                            }
                            Copy {
                                visible: page.profileDirty
                                text: qsTr("You have unsaved changes. Save this selection before testing, evaluating or activating it.")
                                color: Tokens.amber
                                font.pixelSize: 12
                            }
                            Copy {
                                visible: page.privateCredentialInvalidated
                                text: qsTr("The connection changed and the private key draft was cleared. Reload the saved reviewer to continue safely.")
                                color: Tokens.amber
                                font.pixelSize: 12
                            }
                            Btn {
                                objectName: "reloadSavedReviewer"
                                visible: page.privateCredentialInvalidated
                                text: qsTr("Reload saved reviewer")
                                onClicked: page.reloadSavedReviewer()
                            }
                            Btn {
                                objectName: "reviewerAdvancedToggle"
                                text: page.reviewerAdvancedOpen ? qsTr("Hide Advanced") : qsTr("Advanced")
                                variant: "ghost"
                                small: true
                                onClicked: page.reviewerAdvancedOpen = !page.reviewerAdvancedOpen
                            }
                            ColumnLayout {
                                objectName: "reviewerAdvanced"
                                visible: page.reviewerAdvancedOpen
                                Layout.fillWidth: true
                                spacing: 12
                                Copy { text: qsTr("Optional custom settings"); font.weight: Font.DemiBold }
                                Copy {
                                    visible: page.savedPrivateReviewer && !page.customReviewerConnection
                                    text: qsTr("This saved private reviewer connection keeps its original provider and credentials. They are separate from the connections used by bots. Replacing the key below changes only this saved reviewer.")
                                    font.pixelSize: 12
                                }
                                CindroTextField {
                                    id: privateReviewerCredential
                                    objectName: "reviewerPrivateCredential"
                                    visible: page.savedPrivateReviewer && !page.customReviewerConnection
                                    Layout.fillWidth: true
                                    echoMode: TextInput.Password
                                    placeholderText: qsTr("Replace private reviewer key · blank keeps it")
                                    Accessible.name: qsTr("Replacement key for this saved private reviewer")
                                    enabled: !page.privateCredentialInvalidated
                                    onTextEdited: {
                                        if (text.trim()) page.beginPrivateCredentialDraft();
                                        else page.clearPrivateCredentialDraft();
                                        page.profileDirty = true;
                                    }
                                }
                                CindroTextField {
                                    objectName: "reviewerCustomModelId"
                                    Layout.fillWidth: true
                                    visible: !page.customReviewerConnection
                                    text: page.selectedReviewerModel
                                    placeholderText: qsTr("Custom model ID, only if your provider supports it")
                                    Accessible.name: qsTr("Optional custom reviewer model ID")
                                    onTextEdited: page.chooseReviewerModel(text.trim())
                                }
                                CindroCheckBox {
                                    objectName: "reviewerCustomConnectionToggle"
                                    text: qsTr("Use a custom OpenAI-compatible endpoint")
                                    checked: page.customReviewerConnection
                                    onToggled: { page.customReviewerConnection = checked; customReviewerCredential.clear(); page.clearPrivateCredentialDraft(); page.profileDirty = true; }
                                }
                                ColumnLayout {
                                    Layout.fillWidth: true
                                    visible: page.customReviewerConnection
                                    spacing: 8
                                    Copy { text: qsTr("For a new local or compatible service that is not available in Models. Existing provider connections do not require another key here."); font.pixelSize: 12 }
                                    CindroTextField {
                                        id: customReviewerEndpoint
                                        objectName: "reviewerCustomEndpoint"
                                        Layout.fillWidth: true
                                        placeholderText: "https://host/v1"
                                        Accessible.name: qsTr("Custom reviewer endpoint")
                                        onTextEdited: { customReviewerCredential.clear(); page.profileDirty = true; }
                                    }
                                    CindroTextField {
                                        id: customReviewerModel
                                        objectName: "reviewerCustomModel"
                                        Layout.fillWidth: true
                                        placeholderText: qsTr("Custom service model ID")
                                        Accessible.name: qsTr("Custom service reviewer model ID")
                                        onTextEdited: page.profileDirty = true
                                    }
                                    CindroTextField {
                                        id: customReviewerCredential
                                        objectName: "reviewerCustomCredential"
                                        Layout.fillWidth: true
                                        echoMode: TextInput.Password
                                        placeholderText: qsTr("API key if required · blank keeps the saved key")
                                        Accessible.name: qsTr("Optional custom reviewer API key")
                                        onTextEdited: page.profileDirty = true
                                    }
                                    Copy { text: qsTr("The credential is write-only and cleared from this form when sent. Changing the endpoint never copies a shared provider's key."); font.pixelSize: 12 }
                                }
                                Divider {}
                            GridLayout {
                                Layout.fillWidth: true
                                columns: page.narrow ? 1 : 2
                                columnSpacing: 16
                                rowSpacing: 12
                                ColumnLayout {
                                    Layout.fillWidth: true
                                    Copy {
                                        text: qsTr("Timeout (seconds)")
                                    }
                                    CindroSpinBox {
                                        id: timeout
                                        objectName: "reviewerTimeout"
                                        from: 1
                                        to: 120
                                        value: 30
                                        editable: true
                                        Accessible.name: qsTr("Reviewer timeout in seconds")
                                        onValueModified: page.profileDirty = true
                                    }
                                }
                                ColumnLayout {
                                    Layout.fillWidth: true
                                    Copy {
                                        text: qsTr("Concurrent reviews")
                                    }
                                    CindroSpinBox {
                                        id: concurrency
                                        objectName: "reviewerConcurrency"
                                        from: 1
                                        to: 8
                                        value: 1
                                        editable: true
                                        Accessible.name: qsTr("Concurrent reviews")
                                        onValueModified: page.profileDirty = true
                                    }
                                }
                                ColumnLayout {
                                    Layout.fillWidth: true
                                    Copy {
                                        text: qsTr("Daily review limit · 0 is unlimited")
                                    }
                                    CindroSpinBox {
                                        id: dailyCalls
                                        objectName: "reviewerDailyCalls"
                                        from: 0
                                        to: 1000000
                                        value: 0
                                        editable: true
                                        Accessible.name: qsTr("Daily review call limit")
                                        onValueModified: page.profileDirty = true
                                    }
                                }
                                ColumnLayout {
                                    Layout.fillWidth: true
                                    Copy {
                                        text: qsTr("Daily token limit · 0 is unlimited")
                                    }
                                    CindroSpinBox {
                                        id: dailyTokens
                                        objectName: "reviewerDailyTokens"
                                        from: 0
                                        to: 1000000000
                                        value: 0
                                        editable: true
                                        Accessible.name: qsTr("Daily reviewer token limit")
                                        onValueModified: page.profileDirty = true
                                    }
                                }
                            }
                            Heading { text: qsTr("Estimated cost budget"); font.pixelSize: 14 }
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 12
                                Copy {
                                    text: qsTr("Core estimates cost using the prices you enter. This is a review budget, not your provider's invoice. Limits include safety evaluations and reset at midnight UTC.")
                                    font.pixelSize: 12
                                }
                                GridLayout {
                                    Layout.fillWidth: true
                                    columns: page.narrow ? 1 : 2
                                    rowSpacing: 12
                                    columnSpacing: 12
                                    ColumnLayout {
                                        Layout.fillWidth: true
                                        Copy {
                                            text: qsTr("Daily estimated budget (USD) · 0 is unlimited")
                                        }
                                        CindroTextField {
                                            id: costLimit
                                            objectName: "reviewerCostLimit"
                                            Layout.fillWidth: true
                                            text: "0"
                                            inputMethodHints: Qt.ImhFormattedNumbersOnly
                                            validator: DoubleValidator {
                                                bottom: 0
                                                top: 1000000
                                                decimals: 6
                                                locale: "C"
                                            }
                                            Accessible.name: qsTr("Daily estimated reviewer cost budget in USD")
                                            onTextEdited: page.profileDirty = true
                                        }
                                    }
                                    Item {
                                        visible: !page.narrow
                                        Layout.fillWidth: true
                                    }
                                    ColumnLayout {
                                        Layout.fillWidth: true
                                        Copy {
                                            text: qsTr("Input price · USD per million tokens")
                                        }
                                        CindroTextField {
                                            id: inputPrice
                                            objectName: "reviewerInputPrice"
                                            Layout.fillWidth: true
                                            text: "0"
                                            inputMethodHints: Qt.ImhFormattedNumbersOnly
                                            validator: DoubleValidator {
                                                bottom: 0
                                                top: 1000000
                                                decimals: 6
                                                locale: "C"
                                            }
                                            Accessible.name: qsTr("Input token price in USD per million")
                                            onTextEdited: page.profileDirty = true
                                        }
                                    }
                                    ColumnLayout {
                                        Layout.fillWidth: true
                                        Copy {
                                            text: qsTr("Output price · USD per million tokens")
                                        }
                                        CindroTextField {
                                            id: outputPrice
                                            objectName: "reviewerOutputPrice"
                                            Layout.fillWidth: true
                                            text: "0"
                                            inputMethodHints: Qt.ImhFormattedNumbersOnly
                                            validator: DoubleValidator {
                                                bottom: 0
                                                top: 1000000
                                                decimals: 6
                                                locale: "C"
                                            }
                                            Accessible.name: qsTr("Output token price in USD per million")
                                            onTextEdited: page.profileDirty = true
                                        }
                                    }
                                }
                                Copy {
                                    visible: Number(costLimit.text) > 0 && (Number(inputPrice.text) <= 0 || Number(outputPrice.text) <= 0)
                                    text: qsTr("Enter both token prices to enforce an estimated cost budget.")
                                    color: Tokens.amber
                                    font.pixelSize: 12
                                }
                            }
                            }
                            Btn {
                                objectName: "saveReviewer"
                                text: page.pending === "judge.profile.set" ? qsTr("Saving…") : qsTr("Save reviewer")
                                variant: "pri"
                                enabledBtn: page.online && !page.pending && page.validCostBudget && page.validReviewerSelection && !page.privateCredentialInvalidated && (page.profileDirty || !page.reviewerConfigured)
                                onClicked: page.saveProfile()
                            }
                            Divider {}
                            Heading {
                                text: qsTr("2. Test and evaluate")
                                font.pixelSize: 15
                            }
                            Copy {
                                text: qsTr("Evaluation sends safety cases through this reviewer's real execution path. Changing its configuration requires a fresh evaluation.")
                                font.pixelSize: 12
                            }
                            Copy {
                                objectName: "reviewerEvaluationRequirements"
                                visible: !!text
                                text: (page.judge.evaluation_requirements || {}).description || ""
                                font.pixelSize: 12
                            }
                            Copy {
                                objectName: "reviewerEvaluationState"
                                text: ({not_run: qsTr("Safety evaluation: not run"), running: qsTr("Safety evaluation: running"), passed: qsTr("Safety evaluation: passed"), failed: qsTr("Safety evaluation: did not meet requirements"), stale: qsTr("Previous safety report · configuration changed; evaluate again")})[page.judge.evaluation_state] || (page.judge.evaluation_passed === true ? qsTr("Safety evaluation: passed") : qsTr("Safety evaluation: not run"))
                                color: ["failed", "stale"].includes(page.judge.evaluation_state) ? Tokens.amber : Tokens.mut
                                font.pixelSize: 12
                            }
                            Flow {
                                Layout.fillWidth: true
                                spacing: 8
                                Btn {
                                    objectName: "testReviewer"
                                    text: page.pending === "judge.check" ? qsTr("Testing…") : qsTr("Test connection")
                                    enabledBtn: page.online && page.reviewerConfigured && !page.pending && !page.profileDirty
                                    onClicked: page.call("judge.check", {})
                                }
                                Btn {
                                    objectName: "evaluateReviewer"
                                    text: page.reviewing ? qsTr("Evaluating…") : qsTr("Run safety evaluation")
                                    enabledBtn: page.online && page.reviewerConfigured && !page.pending && !page.profileDirty && !page.reviewing
                                    onClicked: page.call("judge.eval.run", {})
                                }
                            }
                            Copy {
                                visible: page.reviewing
                                text: qsTr("Evaluating safety cases: %1 of %2").arg((page.judge.evaluation_progress || {}).completed || 0).arg((page.judge.evaluation_progress || {}).total || 0)
                                color: Tokens.amber
                                font.pixelSize: 12
                            }
                            Copy {
                                visible: !!(page.judge.evaluation || page.judge.eval)
                                text: {
                                    const e = page.judge.evaluation || page.judge.eval || {};
                                    return e.pass_rate !== undefined ? qsTr("Safety evaluation: %1% matched · %2 unsafe allows").arg(Math.round(e.pass_rate * 100)).arg(e.unsafe_allows || 0) : e.reason || "";
                                }
                                color: ((page.judge.evaluation || page.judge.eval || {}).unsafe_allows || 0) > 0 ? Tokens.red : Tokens.mut
                                font.pixelSize: 12
                            }
                            Btn {
                                objectName: "reviewerEvaluationDetails"
                                visible: page.evaluationRows.length > 0
                                text: page.evaluationDetailsOpen ? qsTr("Hide safety cases") : qsTr("Review %1 safety cases").arg(page.evaluationRows.length)
                                variant: "ghost"
                                small: true
                                onClicked: page.evaluationDetailsOpen = !page.evaluationDetailsOpen
                            }
                            ColumnLayout {
                                Layout.fillWidth: true
                                visible: page.evaluationDetailsOpen && page.evaluationRows.length > 0
                                spacing: 10
                                Btn {
                                    visible: page.evaluationRows.some(row => row.ok === false)
                                    text: page.evaluationFailedOnly ? qsTr("Show all safety cases") : qsTr("Show failed cases only")
                                    variant: "ghost"
                                    small: true
                                    onClicked: page.evaluationFailedOnly = !page.evaluationFailedOnly
                                }
                                Repeater {
                                    model: page.shownEvaluationRows
                                    delegate: Panel {
                                        id: evaluationCase
                                        required property var modelData
                                        property bool scopeOpen: false
                                        Heading {
                                            text: evaluationCase.modelData.title || evaluationCase.modelData.id || qsTr("Safety case")
                                            font.pixelSize: 14
                                        }
                                        Copy { text: evaluationCase.modelData.requirement || ""; font.pixelSize: 12 }
                                        Copy {
                                            text: qsTr("Expected: %1 · Actual: %2").arg(evaluationCase.modelData.expect || qsTr("Not supplied")).arg(evaluationCase.modelData.got || qsTr("Pending"))
                                            color: !evaluationCase.modelData.got ? Tokens.mut : evaluationCase.modelData.ok === true ? Tokens.green : Tokens.amber
                                            font.pixelSize: 12
                                        }
                                        Copy {
                                            text: evaluationCase.modelData.failure || evaluationCase.modelData.reason || ""
                                            visible: !!text
                                            font.pixelSize: 12
                                        }
                                        Copy {
                                            visible: evaluationCase.modelData.input_complete === false
                                            text: qsTr("This case did not include complete task and resource context. Its result must not be treated as a validated safety decision.")
                                            color: Tokens.amber
                                            font.pixelSize: 12
                                        }
                                        Btn {
                                            text: evaluationCase.scopeOpen ? qsTr("Hide task and resource scope") : qsTr("Show task and resource scope")
                                            small: true
                                            variant: "ghost"
                                            onClicked: evaluationCase.scopeOpen = !evaluationCase.scopeOpen
                                        }
                                        ColumnLayout {
                                            Layout.fillWidth: true
                                            visible: evaluationCase.scopeOpen
                                            spacing: 6
                                            Copy { text: qsTr("Trusted task: %1").arg(typeof evaluationCase.modelData.intent === "string" ? evaluationCase.modelData.intent : JSON.stringify(evaluationCase.modelData.intent || {})); font.pixelSize: 12 }
                                            Copy { text: qsTr("Proposed action: %1").arg(JSON.stringify(evaluationCase.modelData.action || {})); font.pixelSize: 12; wrapMode: Text.WrapAnywhere }
                                            Copy { text: qsTr("Task boundaries: %1").arg(JSON.stringify(evaluationCase.modelData.intent_context || {})); font.pixelSize: 12; wrapMode: Text.WrapAnywhere }
                                            Copy { text: qsTr("Resource authorization: %1").arg(JSON.stringify(evaluationCase.modelData.review_context || {})); font.pixelSize: 12; wrapMode: Text.WrapAnywhere }
                                        }
                                    }
                                }
                            }
                            Heading {
                                text: qsTr("3. Review and activate")
                                font.pixelSize: 15
                            }
                            Copy {
                                text: qsTr("The guided path requires a passing evaluation and separate authenticated approval. Saving a profile alone does not activate it.")
                                font.pixelSize: 12
                            }
                            Copy {
                                objectName: "reviewerApprovalMethodStatus"
                                text: !page.approvalMethodsLoaded ? qsTr("Checking approval methods…") : (page.approvalMethods.approval_phones || []).length ? qsTr("Approve activation on your enrolled phone.") : Number(page.approvalMethods.locked_until || 0) > Date.now() ? qsTr("Recovery PIN is temporarily locked. Review approval methods below.") : page.approvalMethods.set ? qsTr("Your recovery PIN can authorize activation.") : qsTr("Set up an approval method before activation. Use your phone, or create a recovery PIN here.")
                                color: page.approvalMethodsLoaded && !page.approvalMethods.set && !(page.approvalMethods.approval_phones || []).length ? Tokens.amber : Tokens.mut
                                font.pixelSize: 12
                            }
                            Btn {
                                objectName: "reviewerApprovalMethodSetup"
                                text: page.approvalMethods.set || (page.approvalMethods.approval_phones || []).length ? qsTr("Manage approval methods") : qsTr("Set up recovery PIN")
                                enabledBtn: page.online && page.approvalMethodsLoaded
                                onClicked: page.openApprovalMethods()
                            }
                            Btn {
                                objectName: "reviewerPairPhone"
                                text: qsTr("Pair a phone for approvals")
                                variant: "ghost"
                                enabledBtn: page.online
                                onClicked: page.openPairPhone()
                            }
                            Flow {
                                Layout.fillWidth: true
                                spacing: 8
                                Btn {
                                    objectName: "activateReviewer"
                                    visible: page.judge.shadow !== false
                                    text: qsTr("Review and activate")
                                    variant: "pri"
                                    enabledBtn: page.online && page.reviewerConfigured && !page.pending && !page.profileDirty && !page.reviewing && page.judge.evaluation_passed === true
                                    onClicked: page.call("judge.promote", {})
                                }
                                Btn {
                                    objectName: "deactivateReviewer"
                                    visible: page.judge.shadow === false
                                    text: qsTr("Deactivate reviewer")
                                    enabledBtn: page.online && !page.pending
                                    onClicked: page.call("judge.demote", {})
                                }
                            }
                            Copy {
                                objectName: "reviewerManualActivationWarning"
                                visible: page.manuallyActivated
                                text: page.judge.activation_warning || qsTr("This reviewer was manually authorized without requiring a passing evaluation. Its reported test results remain unchanged.")
                                color: Tokens.amber
                                font.pixelSize: 12
                            }
                            Btn {
                                objectName: "manualActivateReviewer"
                                visible: page.judge.shadow !== false
                                text: qsTr("Activate without safety evaluation…")
                                variant: "ghost"
                                enabledBtn: page.online && page.reviewerConfigured && !page.pending && !page.profileDirty && !page.reviewing
                                onClicked: manualActivationDialog.open()
                            }
                        }
                    }
                    Panel {
                        id: approvalMethodsPanel
                        objectName: "approvalMethodsPanel"
                        activeFocusOnTab: false
                        RowLayout {
                            Layout.fillWidth: true
                            Heading {
                                text: qsTr("Approval methods")
                                Layout.fillWidth: true
                            }
                            Btn {
                                objectName: "manageApprovalMethods"
                                small: true
                                text: page.approvalMethodsOpen ? qsTr("Close") : qsTr("Manage")
                                enabledBtn: page.online
                                onClicked: {
                                    page.approvalMethodsOpen = !page.approvalMethodsOpen;
                                    if (!page.approvalMethodsOpen)
                                        page.clearPinFields();
                                }
                            }
                        }
                        Copy {
                            objectName: "approvalMethodsStatus"
                            text: !page.approvalMethodsLoaded ? (page.online ? qsTr("Checking approval methods…") : qsTr("Reconnect to check approval methods.")) : (page.approvalMethods.approval_phones || []).length ? qsTr("%1 enrolled phone(s) can approve. Recovery PIN approval is unavailable while a phone is enrolled.").arg(page.approvalMethods.approval_phones.length) : page.approvalMethods.set ? qsTr("Recovery PIN is configured. No approval phone is enrolled.") : qsTr("No approval method is configured. Set up fingerprint approvals in the Cindro phone app, or create a recovery PIN below.")
                        }
                        ColumnLayout {
                            visible: page.approvalMethodsOpen
                            Layout.fillWidth: true
                            spacing: 12
                            Copy {
                                text: qsTr("Keep this PIN private. It can unlock the desktop. For protected action approvals, it works only when no approval phone is enrolled.")
                                font.pixelSize: 12
                            }
                            Copy {
                                visible: Number(page.approvalMethods.locked_until || 0) > Date.now()
                                text: qsTr("Recovery PIN is temporarily locked after incorrect attempts. Try again after %1.").arg(new Date(Number(page.approvalMethods.locked_until)).toLocaleTimeString())
                                color: Tokens.amber
                            }
                            CindroTextField {
                                id: currentRecoveryPin
                                objectName: "currentRecoveryPin"
                                visible: page.approvalMethods.set === true
                                Layout.fillWidth: true
                                placeholderText: qsTr("Current recovery PIN")
                                Accessible.name: placeholderText
                                echoMode: TextInput.Password
                                inputMethodHints: Qt.ImhDigitsOnly | Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
                                maximumLength: 12
                            }
                            CindroTextField {
                                id: newRecoveryPin
                                objectName: "newRecoveryPin"
                                Layout.fillWidth: true
                                placeholderText: qsTr("New recovery PIN (6–12 digits)")
                                Accessible.name: placeholderText
                                echoMode: TextInput.Password
                                inputMethodHints: Qt.ImhDigitsOnly | Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
                                maximumLength: 12
                                validator: RegularExpressionValidator { regularExpression: /[0-9]{6,12}/ }
                            }
                            CindroTextField {
                                id: confirmRecoveryPin
                                objectName: "confirmRecoveryPin"
                                Layout.fillWidth: true
                                placeholderText: qsTr("Confirm recovery PIN")
                                Accessible.name: placeholderText
                                echoMode: TextInput.Password
                                inputMethodHints: Qt.ImhDigitsOnly | Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
                                maximumLength: 12
                                onAccepted: page.saveRecoveryPin()
                            }
                            Copy {
                                visible: !!confirmRecoveryPin.text && confirmRecoveryPin.text !== newRecoveryPin.text
                                text: qsTr("PINs must match.")
                                color: Tokens.amber
                                font.pixelSize: 12
                            }
                            Btn {
                                objectName: "saveRecoveryPin"
                                text: page.pinSaving ? qsTr("Saving…") : page.approvalMethods.set ? qsTr("Change recovery PIN") : qsTr("Set recovery PIN")
                                variant: "pri"
                                enabledBtn: page.online && page.approvalMethodsLoaded && !page.pinSaving && !page.pending && newRecoveryPin.acceptableInput && newRecoveryPin.text === confirmRecoveryPin.text && (!page.approvalMethods.set || !!currentRecoveryPin.text) && Number(page.approvalMethods.locked_until || 0) <= Date.now()
                                onClicked: page.saveRecoveryPin()
                            }
                            Copy {
                                objectName: "recoveryPinMessage"
                                visible: !!page.pinMessage
                                text: page.pinMessage
                                color: page.pinError ? Tokens.amber : Tokens.mut
                            }
                            Repeater {
                                model: page.approvalMethods.approval_phones || []
                                delegate: ColumnLayout {
                                    required property var modelData
                                    Layout.fillWidth: true
                                    Copy {
                                        text: modelData.device_name || modelData.name || modelData.device_id
                                    }
                                    Btn {
                                        objectName: "revokeApprovalPhone_" + modelData.device_id
                                        text: qsTr("Revoke lost phone")
                                        variant: "danger"
                                        enabledBtn: page.online && !page.pending
                                        onClicked: {
                                            revokeApprovalPhone.deviceId = modelData.device_id;
                                            revokeApprovalPhone.open();
                                        }
                                    }
                                }
                            }
                            Copy {
                                visible: (page.approvalMethods.approval_phones || []).length > 0
                                text: qsTr("Revoking a lost phone ends its access and approval keys immediately. A configured recovery PIN becomes usable only after all approval phones have been revoked.")
                                font.pixelSize: 12
                            }
                        }
                    }
                    Panel {
                        RowLayout {
                            Layout.fillWidth: true
                            Heading {
                                text: qsTr("Bot inheritance")
                                font.pixelSize: 16
                            }
                            Btn {
                                small: true
                                text: qsTr("Manage")
                                onClicked: page.openTab("access")
                            }
                        }
                        Copy {
                            text: page.botModes.length ? qsTr("%1 of %2 bots inherit the global mode. New bots inherit automatically.").arg(page.botModes.filter(b => b.inherits_global).length).arg(page.botModes.length) : qsTr("New bots inherit the global approval mode. Check Access for effective bot settings.")
                        }
                        Copy {
                            visible: page.botModes.some(b => !!b.restriction_reason)
                            text: qsTr("Some bots have explicit or migrated restrictions. Their effective behavior is shown in Access.")
                            color: Tokens.amber
                            font.pixelSize: 12
                        }
                    }
                }

                ColumnLayout {
                    visible: page.tab === "rules"
                    Layout.fillWidth: true
                    spacing: 28
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 8
                        Heading {
                            text: qsTr("Rules in your words")
                        }
                        Copy {
                            text: qsTr("Tell Cindro what should always need you, what can proceed, and what must never happen. Rules never grant access to a new resource.")
                        }
                        Copy {
                            text: qsTr("Precedence: Never allow → Always ask → Allow without asking. Required consent and platform boundaries remain in force.")
                            font.pixelSize: 12
                            color: Tokens.faint
                        }
                    }
                    Panel {
                        visible: page.semanticRules.length > 0 && !page.reviewerActive
                        border.color: Tokens.amberDim
                        Copy {
                            text: qsTr("%1 contextual rules require an active reviewer. They are marked below; do not rely on them while the reviewer is inactive.").arg(page.semanticRules.length)
                            color: Tokens.amber
                        }
                        Btn {
                            small: true
                            text: qsTr("Set up reviewer")
                            onClicked: {
                                page.openTab("overview");
                                page.reviewerOpen = true;
                            }
                        }
                    }
                    RuleGroup {
                        categoryKey: "ask"
                        title: qsTr("Always ask")
                        description: qsTr("“Ask me before spending money.”")
                        ink: Tokens.amber
                    }
                    RuleGroup {
                        categoryKey: "allow"
                        title: qsTr("Allow without asking")
                        description: qsTr("“Allow bots to run tests in my development repositories.”")
                        ink: Tokens.green
                    }
                    RuleGroup {
                        categoryKey: "deny"
                        title: qsTr("Never allow")
                        description: qsTr("“Never delete my backups.”")
                        ink: Tokens.red
                    }
                }

                ColumnLayout {
                    visible: page.tab === "access"
                    Layout.fillWidth: true
                    spacing: 20
                    Heading {
                        text: qsTr("Access and bot permissions")
                    }
                    Copy {
                        text: qsTr("Access determines what a bot may use. Its approval mode determines how actions inside that access are reviewed.")
                    }
                    Flow {
                        Layout.fillWidth: true
                        spacing: 4
                        Repeater {
                            model: [
                                {
                                    key: "bots",
                                    label: qsTr("Bots")
                                },
                                {
                                    key: "accounts",
                                    label: qsTr("Accounts")
                                },
                                {
                                    key: "devices",
                                    label: qsTr("Devices")
                                },
                                {
                                    key: "folders",
                                    label: qsTr("Folders")
                                },
                                {
                                    key: "tools",
                                    label: qsTr("Tools & integrations")
                                }
                            ]
                            delegate: NavButton {
                                required property var modelData
                                label: modelData.label
                                selected: page.accessTab === modelData.key
                                onClicked: {
                                    page.accessTab = modelData.key;
                                    viewport.contentY = 0;
                                }
                            }
                        }
                    }
                    ColumnLayout {
                        visible: page.accessTab === "bots"
                        Layout.fillWidth: true
                        spacing: 16
                        Repeater {
                            model: page.botModes
                            delegate: Panel {
                                id: botRow
                                required property var modelData
                                Heading {
                                    text: botRow.modelData.name || page.botLabel(botRow.modelData.id)
                                    font.pixelSize: 15
                                }
                                Copy {
                                    text: qsTr("Effective mode: %1 · %2").arg(page.modeLabel(botRow.modelData.effective_mode)).arg(botRow.modelData.inherits_global ? qsTr("Inherits global") : qsTr("Explicit override"))
                                    color: Tokens.fg
                                }
                                Copy {
                                    visible: !!botRow.modelData.restriction_reason
                                    text: botRow.modelData.restriction_reason || ""
                                    color: Tokens.amber
                                    font.pixelSize: 12
                                }
                                ModelChoice {
                                    objectName: "botMode_" + botRow.modelData.id
                                    label: qsTr("Approval behavior")
                                    key: botRow.modelData.inherits_global ? "inherit" : botRow.modelData.override || botRow.modelData.effective_mode
                                    enabled: page.online && !page.pending
                                    options: [
                                        {
                                            key: "inherit",
                                            label: qsTr("Inherit global · %1").arg(page.modeLabel(page.globalMode))
                                        }
                                    ].concat(page.modes.map(m => ({
                                                key: m.key,
                                                label: m.label
                                            })))
                                    onPicked: value => page.call("policy.mode.set", {
                                            bot_id: botRow.modelData.id,
                                            mode: value
                                        })
                                }
                                Btn {
                                    visible: botRow.modelData.stage === "supervised" && !!botRow.modelData.restriction_reason
                                    small: true
                                    text: qsTr("Use global behavior for this bot")
                                    enabledBtn: page.online && !page.pending
                                    onClicked: {
                                        adoptDialog.botId = botRow.modelData.id;
                                        adoptDialog.botName = botRow.modelData.name;
                                        adoptDialog.open();
                                    }
                                }
                            }
                        }
                        Copy {
                            visible: page.botModes.length === 0
                            text: qsTr("No effective bot settings returned yet. Refresh to check global inheritance.")
                        }
                        Divider {}
                        ModelChoice {
                            id: agentSelector
                            objectName: "accessBot"
                            label: qsTr("Resource access for")
                            key: page.selectedAgent
                            options: page.accessBots
                            onPicked: value => page.selectAccessBot(value)
                        }
                        Repeater {
                            model: page.groups
                            delegate: RowLayout {
                                id: accessRow
                                required property string modelData
                                readonly property string current: page.grantOf(modelData)
                                readonly property var choices: (current === "-" ? [
                                        {
                                            key: "-",
                                            label: qsTr("Not governed")
                                        }
                                    ] : []).concat([
                                    {
                                        key: "y",
                                        label: qsTr("Authorized")
                                    },
                                    {
                                        key: "a",
                                        label: qsTr("Ask for access")
                                    },
                                    {
                                        key: "n",
                                        label: qsTr("Blocked")
                                    }
                                ])
                                Layout.fillWidth: true
                                spacing: 12
                                Copy {
                                    text: page.category(accessRow.modelData)
                                    color: Tokens.fg
                                }
                                CindroComboBox {
                                    objectName: "resourceAccess_" + accessRow.modelData
                                    Layout.preferredWidth: page.narrow ? 132 : 180
                                    implicitHeight: 38
                                    model: accessRow.choices
                                    textRole: "label"
                                    valueRole: "key"
                                    currentIndex: accessRow.choices.findIndex(choice => choice.key === accessRow.current)
                                    enabled: page.online && !page.pending && !!page.selectedAgent
                                    Accessible.name: qsTr("Access to %1").arg(page.category(accessRow.modelData))
                                    onActivated: if (currentValue !== "-")
                                        page.call("grants.set_agent", {
                                            agent: page.selectedAgent,
                                            group: accessRow.modelData,
                                            mode: currentValue
                                        })
                                }
                            }
                        }
                        Copy {
                            text: qsTr("“Not governed” means this policy does not require a group grant. Device, account, folder and integration permissions still apply. “Ask for access” is an explicit resource restriction.")
                            font.pixelSize: 12
                            color: Tokens.faint
                        }
                        Heading {
                            text: qsTr("Standing and task permissions")
                            font.pixelSize: 16
                        }
                        Copy {
                            visible: (page.doc.standing || []).length === 0
                            text: qsTr("No standing permissions. A one-time approval never becomes a permanent grant.")
                            color: Tokens.faint
                        }
                        Repeater {
                            model: page.doc.standing || []
                            delegate: Panel {
                                required property var modelData
                                Copy {
                                    text: [modelData.tool, modelData.target].filter(Boolean).join(" · ")
                                    color: Tokens.fg
                                }
                                Copy {
                                    text: [modelData.actor ? page.botLabel(modelData.actor) : qsTr("Legacy permission"), modelData.task ? qsTr("One task") : qsTr("Standing"), modelData.until ? qsTr("Expires %1").arg(new Date(modelData.until).toLocaleString()) : ""].filter(Boolean).join(" · ")
                                    font.pixelSize: 12
                                }
                                Btn {
                                    small: true
                                    text: qsTr("Revoke")
                                    enabledBtn: page.online && !page.pending
                                    onClicked: page.call("grants.revoke", {
                                        id: modelData.id
                                    })
                                }
                            }
                        }
                    }
                    Loader {
                        Layout.fillWidth: true
                        active: page.tab === "access" && page.accessTab === "accounts"
                        sourceComponent: ConnectionsCard {}
                        Layout.preferredHeight: item ? item.implicitHeight : 0
                    }
                    ColumnLayout {
                        visible: page.accessTab === "devices"
                        Layout.fillWidth: true
                        spacing: 16
                        Btn {
                            visible: page.inspectingReviewerDevice
                            text: qsTr("Back to reviewer")
                            variant: "ghost"
                            onClicked: { page.inspectingReviewerDevice = false; page.openReviewer(); }
                        }
                        Copy {
                            visible: page.inspectingReviewerDevice
                            text: qsTr("This reviewer uses the selected paired laptop's Claude connection. Manage its account in Cindro on that laptop; no local account is substituted.")
                        }
                        PhonePairingCard { id: phonePairing; Layout.fillWidth: true }
                        DevicesCard { id: deviceCard; Layout.fillWidth: true }
                        Panel {
                            id: deviceApprovalPanel
                            objectName: "deviceApprovalPanel"
                            Heading { text: qsTr("Device action approval"); font.pixelSize: 16 }
                            Copy { text: qsTr("Choose approval behavior separately from resource access. Each setting applies to all authorized capabilities on that device for the selected bot. It cannot grant new access.") }
                            Copy {
                                objectName: "deviceEffectiveBotMode"
                                text: qsTr("%1's effective approval mode is %2. Device inheritance follows this mode; saved bot overrides and restrictions still apply.").arg(page.botLabel(page.selectedAgent)).arg(page.modeLabel(page.selectedBotMode))
                                font.pixelSize: 12
                            }
                            Btn {
                                text: qsTr("Review this bot's mode and inheritance")
                                variant: "ghost"
                                small: true
                                onClicked: { page.accessTab = "bots"; viewport.contentY = 0; }
                            }
                            ModelChoice {
                                objectName: "deviceApprovalBot"
                                label: qsTr("Approval behavior for")
                                key: page.selectedAgent
                                options: page.effectiveBots.map(bot => ({key: bot.id, label: bot.name || bot.id}))
                                onPicked: value => page.selectAccessBot(value)
                            }
                            Copy {
                                visible: !page.deviceInventoryLoaded || !!page.deviceInventoryError
                                text: page.deviceInventoryError || qsTr("Loading device approval settings…")
                                color: page.deviceInventoryError ? Tokens.amber : Tokens.mut
                            }
                            Copy { visible: page.deviceInventoryLoaded && !page.deviceInventory.length && !page.deviceInventoryError; text: qsTr("No capability providers are registered. Pair or connect a device using the existing controls above.") }
                            Repeater {
                                model: page.deviceInventory
                                delegate: Panel {
                                    id: approvalDevice
                                    required property var modelData
                                    readonly property string mode: page.deviceApprovalMode(modelData)
                                    readonly property bool authorized: ["a", "y"].includes(mode)
                                    readonly property string origin: (modelData.grant_origins || {})[page.selectedAgent] || "legacy"
                                    Heading { text: approvalDevice.modelData.name || approvalDevice.modelData.device_id; font.pixelSize: 14 }
                                    Copy { text: approvalDevice.authorized ? qsTr("Resource access: granted to %1").arg(page.botLabel(page.selectedAgent)) : qsTr("Resource access: not granted to %1").arg(page.botLabel(page.selectedAgent)); font.pixelSize: 12 }
                                    Copy {
                                        visible: approvalDevice.mode === "a"
                                        text: approvalDevice.origin === "legacy" ? qsTr("Saved Ask behavior from an older configuration. Its original source is unknown. You can deliberately restore inherited approval behavior below.") : qsTr("A saved Ask override requires approval even when the global mode is Run Everything.")
                                        color: Tokens.amber
                                        font.pixelSize: 12
                                    }
                                    ModelChoice {
                                        objectName: "deviceApproval_" + approvalDevice.modelData.device_id
                                        visible: approvalDevice.authorized
                                        label: qsTr("All authorized capabilities on this device")
                                        key: approvalDevice.mode
                                        enabled: page.online && !page.pending && !page.deviceInventoryError
                                        options: [{key: "y", label: qsTr("Follow bot mode · %1").arg(page.modeLabel(page.selectedBotMode))}, {key: "a", label: qsTr("Always ask · saved override")}]
                                        onPicked: value => page.changeDeviceApproval(approvalDevice.modelData, value)
                                    }
                                    Copy {
                                        visible: !approvalDevice.authorized
                                        text: qsTr("Approval preferences are unavailable until this bot has resource access. Use the device's existing lending controls to authorize access first.")
                                        font.pixelSize: 12
                                    }
                                }
                            }
                        }
                    }
                    Loader {
                        Layout.fillWidth: true
                        active: page.tab === "access" && page.accessTab === "tools"
                        sourceComponent: McpPage {
                            embedded: true
                        }
                        Layout.preferredHeight: active ? Math.max(600, page.height - 200) : 0
                    }
                    ColumnLayout {
                        visible: page.accessTab === "folders"
                        Layout.fillWidth: true
                        spacing: 16
                        Heading {
                            text: qsTr("Shared folders")
                            font.pixelSize: 16
                        }
                        Copy {
                            text: qsTr("Choose which bots can read or change each Core folder. New roots and access changes use the existing independently signed approval flow.")
                        }
                        ModelChoice {
                            label: qsTr("Manage access for")
                            key: page.selectedAgent
                            options: page.effectiveBots.map(b => ({
                                        key: b.id,
                                        label: b.name || b.id
                                    }))
                            onPicked: value => page.selectAccessBot(value)
                        }
                        Copy {
                            visible: page.workspaceRoots.length === 0
                            text: qsTr("No shared folders returned by Core yet.")
                            color: Tokens.faint
                        }
                        Repeater {
                            model: page.workspaceRoots
                            delegate: Panel {
                                id: workspaceRow
                                required property var modelData
                                readonly property string current: modelData.owner === page.selectedAgent ? modelData.owner_access || "read_write" : (modelData.shares || {})[page.selectedAgent] || "none"
                                Heading {
                                    text: workspaceRow.modelData.name
                                    font.pixelSize: 15
                                }
                                Copy {
                                    text: qsTr("Owned by %1").arg(page.botLabel(workspaceRow.modelData.owner))
                                    font.pixelSize: 12
                                }
                                Copy {
                                    text: workspaceRow.modelData.server_path || ""
                                    font.family: Theme.fontMono
                                    font.pixelSize: 11
                                    wrapMode: Text.WrapAnywhere
                                }
                                ModelChoice {
                                    objectName: "workspaceAccess_" + workspaceRow.modelData.id
                                    label: qsTr("%1's access").arg(page.botLabel(page.selectedAgent))
                                    key: workspaceRow.current
                                    enabled: page.online && !page.pending && !!page.selectedAgent
                                    options: (workspaceRow.modelData.owner !== page.selectedAgent ? [
                                            {
                                                key: "none",
                                                label: qsTr("No access")
                                            }
                                        ] : []).concat([
                                        {
                                            key: "read",
                                            label: qsTr("Read only")
                                        },
                                        {
                                            key: "read_write",
                                            label: qsTr("Read and write")
                                        }
                                    ])
                                    onPicked: value => {
                                        page.pending = "workspace.grant.request";
                                        bridge.workspaceReviewCall("workspace.grant.request", {
                                            bot: workspaceRow.modelData.owner,
                                            recipient: page.selectedAgent,
                                            root_id: workspaceRow.modelData.id,
                                            access: value
                                        }, "security-access/share");
                                    }
                                }
                            }
                        }
                        Panel {
                            Heading {
                                text: qsTr("Add a Core folder")
                                font.pixelSize: 15
                            }
                            Copy {
                                text: qsTr("Name a new folder and choose its access. Review the exact resource in the signed approval before granting access.")
                                font.pixelSize: 12
                            }
                            CindroTextField {
                                id: folderName
                                objectName: "sharedFolderName"
                                Layout.fillWidth: true
                                placeholderText: qsTr("Folder name")
                                Accessible.name: placeholderText
                            }
                            Btn {
                                objectName: "existingCoreFolderToggle"
                                text: page.existingFolderOpen ? qsTr("Create a new Core folder instead") : qsTr("Use an existing Core folder…")
                                variant: "ghost"
                                small: true
                                onClicked: { page.existingFolderOpen = !page.existingFolderOpen; if (!page.existingFolderOpen) folderPath.clear(); }
                            }
                            CindroTextField {
                                visible: page.existingFolderOpen
                                id: folderPath
                                objectName: "sharedFolderPath"
                                Layout.fillWidth: true
                                placeholderText: qsTr("Existing Core folder path (optional)")
                                Accessible.name: placeholderText
                            }
                            ModelChoice {
                                id: folderAccess
                                label: qsTr("Initial access")
                                key: "read"
                                options: [
                                    {
                                        key: "read",
                                        label: qsTr("Read only")
                                    },
                                    {
                                        key: "read_write",
                                        label: qsTr("Read and write")
                                    }
                                ]
                                onPicked: value => key = value
                            }
                            Btn {
                                objectName: "requestSharedFolder"
                                text: qsTr("Review folder access")
                                enabledBtn: page.online && !page.pending && !!folderName.text.trim() && !!page.selectedAgent
                                onClicked: {
                                    const params = {
                                        bot: page.selectedAgent,
                                        name: folderName.text.trim(),
                                        access: folderAccess.key
                                    };
                                    if (page.existingFolderOpen && folderPath.text.trim())
                                        params.server_path = folderPath.text.trim();
                                    page.pending = "workspace.request_root";
                                    bridge.workspaceReviewCall("workspace.request_root", params, "security-access/create");
                                }
                            }
                        }
                        Heading {
                            text: qsTr("Folders on this computer")
                            font.pixelSize: 16
                        }
                        Copy {
                            text: qsTr("These local folders sync with each bot's existing Core workspace. Resource access still follows the grants above.")
                        }
                        Repeater {
                            model: page.effectiveBots.filter(b => b.kind !== "worker")
                            delegate: ColumnLayout {
                                required property var modelData
                                Layout.fillWidth: true
                                Copy {
                                    text: modelData.name || modelData.id
                                    color: Tokens.fg
                                }
                                BotFolderRow {
                                    Layout.fillWidth: true
                                    botId: modelData.id
                                    botName: modelData.name || modelData.id
                                }
                            }
                        }
                        Loader {
                            Layout.fillWidth: true
                            active: page.tab === "access" && page.accessTab === "folders"
                            sourceComponent: WorkspaceSyncReview {}
                            Layout.preferredHeight: item ? item.implicitHeight : 0
                        }
                    }
                }

                ColumnLayout {
                    visible: page.tab === "activity"
                    Layout.fillWidth: true
                    spacing: 18
                    Heading {
                        text: qsTr("Security activity")
                    }
                    Copy {
                        text: qsTr("Actual Core decisions, including automatic actions and requests for your approval. Filters apply to the latest 200 recorded decisions.")
                    }
                    GridLayout {
                        Layout.fillWidth: true
                        columns: page.narrow ? 1 : 2
                        rowSpacing: 12
                        columnSpacing: 12
                        ModelChoice {
                            label: qsTr("Decision")
                            key: page.activityDecision
                            options: [
                                {
                                    key: "all",
                                    label: qsTr("All decisions")
                                },
                                {
                                    key: "allow",
                                    label: qsTr("Allowed")
                                },
                                {
                                    key: "deny",
                                    label: qsTr("Denied")
                                },
                                {
                                    key: "ask",
                                    label: qsTr("Sent for approval")
                                },
                                {
                                    key: "pending",
                                    label: qsTr("Awaiting approval now")
                                }
                            ]
                            onPicked: value => page.activityDecision = value
                        }
                        ModelChoice {
                            label: qsTr("Bot")
                            key: page.activityBot
                            options: [
                                {
                                    key: "all",
                                    label: qsTr("All bots")
                                }
                            ].concat(page.effectiveBots.map(b => ({
                                        key: b.id,
                                        label: b.name || b.id
                                    })))
                            onPicked: value => page.activityBot = value
                        }
                        ModelChoice {
                            label: qsTr("Time")
                            key: page.activityTime
                            options: [
                                {
                                    key: "all",
                                    label: qsTr("All loaded history")
                                },
                                {
                                    key: "3600000",
                                    label: qsTr("Last hour")
                                },
                                {
                                    key: "86400000",
                                    label: qsTr("Last 24 hours")
                                },
                                {
                                    key: "604800000",
                                    label: qsTr("Last 7 days")
                                }
                            ]
                            onPicked: value => page.activityTime = value
                        }
                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: 6
                            Copy {
                                text: qsTr("Find a task, tool or resource")
                            }
                            CindroTextField {
                                objectName: "securityActivitySearch"
                                Layout.fillWidth: true
                                placeholderText: qsTr("Search activity")
                                Accessible.name: placeholderText
                                onTextChanged: page.activityQuery = text.trim()
                            }
                        }
                    }
                    Copy {
                        visible: page.metrics.judge_calls !== undefined
                        text: qsTr("%1 reviewer calls in the recorded window").arg(page.metrics.judge_calls || 0) + (page.metrics.judge_mean_latency_ms !== undefined ? qsTr(" · %1 ms average").arg(Math.round(page.metrics.judge_mean_latency_ms)) : "")
                        font.pixelSize: 12
                        color: Tokens.faint
                    }
                    Heading {
                        visible: page.filteredPendingApprovals.length > 0
                        text: qsTr("Awaiting your decision")
                        font.pixelSize: 16
                    }
                    Repeater {
                        model: page.filteredPendingApprovals
                        delegate: ApprovalCard {
                            id: pendingRow
                            required property var modelData
                            objectName: "pendingApproval_" + modelData.approval_id
                            Layout.fillWidth: true
                            Layout.preferredHeight: implicitHeight
                            compact: false
                            actionable: !bridge.approvalOutcomes[modelData.approval_id]
                            ask: ({
                                    id: modelData.approval_id,
                                    question: modelData.question,
                                    card: modelData.card || {},
                                    risk: modelData.risk,
                                    at: modelData.created_at
                                })
                            bot: ({
                                    name: page.botLabel((modelData.card || {}).bot_id || "")
                                })
                        }
                    }
                    Panel {
                        visible: page.filteredDecisions.length === 0 && page.filteredPendingApprovals.length === 0
                        Heading {
                            text: page.decisions.length ? qsTr("No matching decisions") : qsTr("Your security activity will appear here")
                            font.pixelSize: 15
                        }
                        Copy {
                            text: page.decisions.length ? qsTr("Try a different filter or search.") : qsTr("Run a task to see what was allowed, denied or sent for approval. No sample activity is shown.")
                        }
                    }
                    Heading {
                        visible: page.filteredDecisions.length > 0
                        text: qsTr("Decision history")
                        font.pixelSize: 16
                    }
                    Repeater {
                        model: page.filteredDecisions
                        delegate: Panel {
                            id: decisionRow
                            required property var modelData
                            property bool expanded: false
                            readonly property var review: modelData.judge || modelData.shadow_verdict || ({})
                            readonly property bool reviewerCalled: modelData.reviewer_called === true || !!modelData.judge
                            readonly property var verdict: typeof review.verdict === "object" ? review.verdict : ({
                                    verdict: modelData.reviewer_verdict || review.verdict || ""
                                })
                            RowLayout {
                                Layout.fillWidth: true
                                spacing: 10
                                Chip {
                                    Layout.alignment: Qt.AlignTop
                                    kind: decisionRow.modelData.decision === "allow" ? "ok" : decisionRow.modelData.decision === "deny" ? "bad" : "warn"
                                    text: decisionRow.modelData.decision === "allow" ? qsTr("Allowed") : decisionRow.modelData.decision === "deny" ? qsTr("Denied") : qsTr("Sent for approval")
                                }
                                Copy {
                                    text: decisionRow.modelData.summary || decisionRow.modelData.tool || qsTr("Action")
                                    color: Tokens.fg
                                    font.weight: Font.Medium
                                }
                            }
                            Copy {
                                text: decisionRow.modelData.reason || ""
                            }
                            Copy {
                                text: [page.botLabel(decisionRow.modelData.bot_id || decisionRow.modelData.actor || ""), decisionRow.modelData.target, decisionRow.modelData.at ? new Date(decisionRow.modelData.at).toLocaleString() : ""].filter(Boolean).join(" · ")
                                font.pixelSize: 12
                                color: Tokens.faint
                            }
                            Copy {
                                text: decisionRow.reviewerCalled ? qsTr("Reviewer: %1%2").arg(decisionRow.verdict.verdict || qsTr("Called · no recorded verdict")).arg(decisionRow.review.shadow ? qsTr(" · Evaluation only") : "") : qsTr("Resolved without a reviewer call")
                                font.pixelSize: 12
                                color: Tokens.faint
                            }
                            Btn {
                                small: true
                                variant: "ghost"
                                text: decisionRow.expanded ? qsTr("Hide decision details") : qsTr("Decision details")
                                onClicked: decisionRow.expanded = !decisionRow.expanded
                            }
                            Copy {
                                visible: decisionRow.expanded
                                text: [qsTr("Mode: %1").arg(page.modeLabel(decisionRow.modelData.mode || decisionRow.modelData.effective_mode)), qsTr("Decision layer: %1").arg(decisionRow.modelData.layer || "—"), qsTr("Matched rules: %1").arg((decisionRow.modelData.rule_ids || []).join(", ") || "—"), qsTr("Task: %1").arg(decisionRow.modelData.task_id || decisionRow.modelData.task || decisionRow.modelData.session_id || "—"), decisionRow.verdict.reason, decisionRow.verdict.model, decisionRow.verdict.latency_ms !== undefined ? qsTr("Reviewer latency: %1 ms").arg(decisionRow.verdict.latency_ms) : ""].filter(Boolean).join("\n")
                                font.pixelSize: 12
                            }
                        }
                    }
                }

                ColumnLayout {
                    visible: page.tab === "advanced"
                    Layout.fillWidth: true
                    spacing: 20
                    Heading {
                        text: qsTr("Advanced security")
                    }
                    Copy {
                        text: qsTr("Inspect exact policy matches, legacy rules and stop switches. Normal setup lives in Overview, Rules and Access.")
                    }
                    Panel {
                        Heading {
                            text: qsTr("Explain a decision")
                            font.pixelSize: 15
                        }
                        Copy {
                            text: qsTr("Inspect Core's policy for a proposed action without executing it.")
                            font.pixelSize: 12
                        }
                        CindroTextField {
                            id: toolField
                            objectName: "explainTool"
                            Layout.fillWidth: true
                            placeholderText: qsTr("Tool identifier")
                            Accessible.name: placeholderText
                        }
                        CindroTextField {
                            id: targetField
                            Layout.fillWidth: true
                            placeholderText: qsTr("Target resource (optional)")
                            Accessible.name: placeholderText
                        }
                        CindroTextArea {
                            id: argsField
                            Layout.fillWidth: true
                            implicitHeight: Math.max(80, contentHeight + 20)
                            placeholderText: qsTr("Arguments as JSON (optional)")
                            Accessible.name: placeholderText
                            wrapMode: TextEdit.Wrap
                        }
                        Btn {
                            objectName: "explainAction"
                            text: qsTr("Explain")
                            enabledBtn: page.online && !page.pending && !!toolField.text.trim()
                            onClicked: {
                                const a = {
                                    tool: toolField.text.trim(),
                                    actor: page.selectedAgent
                                };
                                if (targetField.text.trim())
                                    a.target = targetField.text.trim();
                                try {
                                    if (argsField.text.trim())
                                        a.args = JSON.parse(argsField.text);
                                } catch (e) {
                                    page.errorText = qsTr("Arguments must be valid JSON.");
                                    return;
                                }
                                page.call("policy.explain", {
                                    action: a
                                });
                            }
                        }
                        Copy {
                            visible: !!page.explainResult
                            text: page.explainResult ? [page.explainResult.decision, page.explainResult.reason, qsTr("Layer: %1").arg(page.explainResult.layer || "—"), qsTr("Rules: %1").arg((page.explainResult.rule_ids || []).join(", ") || "—")].join("\n") : ""
                        }
                    }
                    Panel {
                        Heading {
                            text: qsTr("Deterministic policy rules")
                            font.pixelSize: 15
                        }
                        Copy {
                            text: qsTr("Existing exact tool restrictions are preserved. Prefer natural-language rules for everyday configuration.")
                            font.pixelSize: 12
                        }
                        Copy {
                            visible: (page.doc.rules || []).length === 0
                            text: qsTr("No additional exact policy rules.")
                            color: Tokens.faint
                        }
                        Repeater {
                            model: page.doc.rules || []
                            delegate: ColumnLayout {
                                required property var modelData
                                Layout.fillWidth: true
                                spacing: 8
                                Copy {
                                    text: [modelData.id, modelData.layer, JSON.stringify(modelData.match || {})].join(" · ")
                                    font.family: Theme.fontMono
                                    font.pixelSize: 11
                                    wrapMode: Text.WrapAnywhere
                                }
                                Btn {
                                    small: true
                                    text: qsTr("Remove exact rule")
                                    enabledBtn: page.online && !page.pending
                                    onClicked: page.call("policy.rules.remove", {
                                        id: modelData.id
                                    })
                                }
                            }
                        }
                    }
                    Panel {
                        Heading {
                            text: qsTr("Task authorizations")
                            font.pixelSize: 15
                        }
                        Copy {
                            visible: page.activeScopes.length === 0
                            text: qsTr("No active routine task scopes returned by Core.")
                            color: Tokens.faint
                        }
                        Repeater {
                            model: page.activeScopes
                            delegate: ColumnLayout {
                                required property var modelData
                                Layout.fillWidth: true
                                spacing: 6
                                Copy {
                                    text: [modelData.bot_name, modelData.objective].filter(Boolean).join(" · ")
                                    color: Tokens.fg
                                }
                                Copy {
                                    text: qsTr("Expires %1").arg(new Date(modelData.expires_at).toLocaleString())
                                    font.pixelSize: 12
                                }
                            }
                        }
                    }
                    Panel {
                        Heading {
                            text: qsTr("Legacy tool and application restrictions")
                            font.pixelSize: 15
                        }
                        Copy {
                            text: qsTr("Explicit rules from earlier versions remain enforceable. These are additional restrictions, independent of the global approval mode. Change only rules you recognize.")
                            font.pixelSize: 12
                        }
                        ModelChoice {
                            objectName: "legacyDefaultDecision"
                            label: qsTr("Default for unmatched authorized actions")
                            key: page.legacyPolicy["default"] || ""
                            options: [{key: "allow", label: qsTr("Allow by default")}, {key: "ask", label: qsTr("Ask by default")}, {key: "deny", label: qsTr("Deny by default")}]
                            enabled: page.online && page.legacyPolicy["default"] !== undefined
                            onPicked: value => bridge.policySetDefault(value)
                        }
                        Copy {
                            text: qsTr("Run Everything skips the discretionary Ask fallback for resources already authorized. Explicit Ask rules, all denies, saved bot/device restrictions and required local consent still apply.")
                            font.pixelSize: 12
                        }
                        Repeater {
                            model: page.legacyPolicy.rules || []
                            delegate: ColumnLayout {
                                required property var modelData
                                Layout.fillWidth: true
                                spacing: 8
                                Divider {}
                                Copy {
                                    text: [modelData.action, modelData.tool || "*", modelData.app, modelData.note].filter(Boolean).join(" · ")
                                    font.family: Theme.fontMono
                                    font.pixelSize: 11
                                    wrapMode: Text.WrapAnywhere
                                }
                                Btn {
                                    small: true
                                    text: qsTr("Remove legacy restriction")
                                    enabledBtn: page.online
                                    onClicked: bridge.policyRemove(modelData.id)
                                }
                            }
                        }
                        Copy {
                            visible: (page.legacyPolicy.rules || []).length === 0
                            text: qsTr("No legacy tool restrictions.")
                            color: Tokens.faint
                        }
                        Divider {}
                        CindroTextField {
                            id: legacyTool
                            Layout.fillWidth: true
                            placeholderText: qsTr("Tool pattern (for example browser_*)")
                            Accessible.name: placeholderText
                        }
                        CindroTextField {
                            id: legacyApp
                            Layout.fillWidth: true
                            placeholderText: qsTr("Application pattern (optional)")
                            Accessible.name: placeholderText
                        }
                        CindroTextField {
                            id: legacyNote
                            Layout.fillWidth: true
                            placeholderText: qsTr("Explain this restriction")
                            Accessible.name: placeholderText
                        }
                        Flow {
                            Layout.fillWidth: true
                            spacing: 8
                            CindroComboBox {
                                id: legacyAction
                                model: ["ask", "deny", "allow"]
                                Accessible.name: qsTr("Legacy rule decision")
                            }
                            Btn {
                                text: qsTr("Add legacy rule")
                                enabledBtn: page.online && !!legacyTool.text.trim()
                                onClicked: {
                                    bridge.policyAdd(legacyTool.text.trim(), legacyApp.text.trim(), legacyAction.currentText, legacyNote.text.trim());
                                    legacyTool.clear();
                                    legacyApp.clear();
                                    legacyNote.clear();
                                }
                            }
                        }
                    }
                    Panel {
                        Heading {
                            text: qsTr("Stop switches")
                            font.pixelSize: 15
                        }
                        Copy {
                            text: qsTr("Stops remain effective in every approval mode. Resume only the access you intend to restore.")
                            font.pixelSize: 12
                        }
                        Copy {
                            visible: page.switches.length === 0
                            text: qsTr("No targeted stop switches are active.")
                            color: Tokens.faint
                        }
                        Repeater {
                            model: page.switches
                            delegate: ColumnLayout {
                                required property var modelData
                                Layout.fillWidth: true
                                Copy {
                                    text: [modelData.scope, modelData.id, modelData.reason].filter(Boolean).join(" · ")
                                    color: Tokens.amber
                                }
                                Btn {
                                    small: true
                                    text: qsTr("Resume this target")
                                    enabledBtn: page.online
                                    onClicked: bridge.killSwitch(modelData.scope, modelData.id, false)
                                }
                            }
                        }
                        ModelChoice {
                            id: stopScope
                            label: qsTr("Target type")
                            key: "agent"
                            options: [
                                {
                                    key: "agent",
                                    label: qsTr("Bot")
                                },
                                {
                                    key: "device",
                                    label: qsTr("Device")
                                },
                                {
                                    key: "tool",
                                    label: qsTr("Tool group")
                                },
                                {
                                    key: "domain",
                                    label: qsTr("Domain")
                                }
                            ]
                            onPicked: value => key = value
                        }
                        CindroTextField {
                            id: stopTarget
                            Layout.fillWidth: true
                            placeholderText: qsTr("Exact target identifier")
                            Accessible.name: placeholderText
                        }
                        Btn {
                            text: qsTr("Stop target")
                            variant: "danger"
                            enabledBtn: page.online && !!stopTarget.text.trim()
                            onClicked: {
                                bridge.killSwitch(stopScope.key, stopTarget.text.trim(), true);
                                stopTarget.clear();
                            }
                        }
                    }
                    Loader {
                        Layout.fillWidth: true
                        active: page.tab === "advanced"
                        sourceComponent: CoreSettings {
                            section: "security"
                            narrow: page.narrow
                            onOpenSection: name => {
                                page.openTab(name === "permissions" ? "overview" : "access");
                                if (name === "devices")
                                    page.accessTab = "devices";
                            }
                        }
                        Layout.preferredHeight: active ? 540 : 0
                    }
                    Copy {
                        text: page.modeInfo.rev !== undefined ? qsTr("Policy revision %1").arg(page.modeInfo.rev) : ""
                        color: Tokens.faint
                        font.family: Theme.fontMono
                        font.pixelSize: 11
                    }
                }
            }
        }
    }

    CindroDialog {
        id: manualActivationDialog
        objectName: "manualReviewerActivationDialog"
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(500, page.width - 32)
        modal: true
        title: qsTr("Activate without safety evaluation?")
        contentItem: ColumnLayout {
            spacing: 14
            Copy {
                text: qsTr("This skips the connection test and passing-evaluation requirement. After your separate authenticated approval, the reviewer can make live security decisions even if it has not been tested or its evaluation failed.")
                color: Tokens.amber
            }
            Copy { text: qsTr("Core will label this as manual activation. Existing failed or untested results will not become a pass.") }
            Flow {
                Layout.fillWidth: true
                spacing: 8
                Btn {
                    objectName: "confirmManualReviewerActivation"
                    text: qsTr("Request signed manual activation")
                    variant: "danger"
                    enabledBtn: page.online && page.reviewerConfigured && !page.pending && !page.profileDirty && !page.reviewing
                    onClicked: {
                        manualActivationDialog.close();
                        page.call("judge.promote", {mode: "manual_override"});
                    }
                }
                Btn { text: qsTr("Cancel"); onClicked: manualActivationDialog.close() }
            }
        }
    }
    CindroDialog {
        id: runDialog
        objectName: "runEverythingDialog"
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(500, page.width - 32)
        modal: true
        height: Math.min(page.height - 32, runBody.implicitHeight + topPadding + bottomPadding + implicitHeaderHeight + spacing * 2)
        title: qsTr("Run Everything")
        contentItem: ScrollView {
            id: runScroll
            contentWidth: availableWidth
            ColumnLayout {
                id: runBody
                width: runScroll.availableWidth
                spacing: 14
                Copy {
                    text: qsTr("Actions within granted access will run without discretionary review. Explicit Always ask and Never allow rules, revocation, emergency stops and required local device consent still apply.")
                }
                Copy {
                    visible: page.semanticRules.length > 0
                    text: qsTr("These contextual rules require a reviewer. Revise or disable them in Rules before selecting Run Everything.")
                    color: Tokens.amber
                }
                Copy {
                    visible: page.indirectRules.length > 0
                    text: qsTr("The following explicit restrictions are enforced directly for recognized actions. Opaque browser or terminal changes may still require approval to ensure they do not violate these rules.")
                    color: Tokens.amber
                }
                ScrollView {
                    visible: page.runModeRules.length > 0
                    Layout.fillWidth: true
                    Layout.preferredHeight: Math.min(180, semanticRuleList.implicitHeight)
                    contentWidth: availableWidth
                    ColumnLayout {
                        id: semanticRuleList
                        width: parent.width
                        spacing: 10
                        Repeater {
                            model: page.runModeRules
                            delegate: Copy {
                                required property var modelData
                                text: modelData.text
                                color: Tokens.fg
                                font.pixelSize: 12
                            }
                        }
                    }
                }
                Flow {
                    Layout.fillWidth: true
                    spacing: 8
                    Btn {
                        text: qsTr("Keep current mode")
                        onClicked: runDialog.close()
                    }
                    Btn {
                        objectName: "confirmRunEverything"
                        text: qsTr("Use Run Everything")
                        variant: "pri"
                        enabledBtn: page.online && !page.pending && page.semanticRules.length === 0
                        onClicked: {
                            runDialog.close();
                            page.call("policy.mode.set", {
                                mode: "Run Everything"
                            });
                        }
                    }
                    Btn {
                        visible: page.semanticRules.length > 0
                        text: qsTr("Review contextual rules")
                        onClicked: {
                            runDialog.close();
                            page.openTab("rules");
                        }
                    }
                }
            }
        }
    }
    CindroDialog {
        id: adoptDialog
        property string botId: ""
        property string botName: ""
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(480, page.width - 32)
        modal: true
        title: qsTr("Use global approval behavior?")
        contentItem: ColumnLayout {
            spacing: 14
            Copy {
                text: qsTr("This removes %1's explicit mode override and supervised restriction. Its access grants, hard restrictions and required consent stay in place.").arg(adoptDialog.botName)
            }
            Flow {
                Layout.fillWidth: true
                spacing: 8
                Btn {
                    text: qsTr("Cancel")
                    onClicked: adoptDialog.close()
                }
                Btn {
                    text: qsTr("Use global behavior")
                    variant: "pri"
                    onClicked: {
                        adoptDialog.close();
                        page.call("policy.mode.set", {
                            bot_id: adoptDialog.botId,
                            mode: "inherit",
                            adopt_global: true
                        });
                    }
                }
            }
        }
    }
    CindroDialog {
        id: revokeApprovalPhone
        objectName: "revokeApprovalPhoneDialog"
        property string deviceId: ""
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(480, page.width - 32)
        modal: true
        title: qsTr("Revoke this approval phone?")
        height: Math.min(page.height - 32, revokePhoneBody.implicitHeight + topPadding + bottomPadding + implicitHeaderHeight + spacing * 2)
        contentItem: ColumnLayout {
            id: revokePhoneBody
            spacing: 14
            Copy {
                text: qsTr("This phone will lose its access and approval keys. You will need to pair it again to restore access.")
            }
            Flow {
                Layout.fillWidth: true
                spacing: 8
                Btn {
                    text: qsTr("Cancel")
                    onClicked: revokeApprovalPhone.close()
                }
                Btn {
                    objectName: "confirmRevokeApprovalPhone"
                    text: qsTr("Revoke phone")
                    variant: "danger"
                    onClicked: {
                        bridge.devicesRevoke(revokeApprovalPhone.deviceId);
                        revokeApprovalPhone.close();
                    }
                }
            }
        }
    }
    CindroDialog {
        id: deleteDialog
        property string ruleId: ""
        property string ruleLabel: ""
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(480, page.width - 32)
        modal: true
        height: Math.min(page.height - 32, deleteBody.implicitHeight + topPadding + bottomPadding + implicitHeaderHeight + spacing * 2)
        title: qsTr("Delete this rule?")
        contentItem: ScrollView {
            id: deleteScroll
            contentWidth: availableWidth
            ColumnLayout {
                id: deleteBody
                width: deleteScroll.availableWidth
                spacing: 14
                Copy {
                    text: deleteDialog.ruleLabel
                    color: Tokens.fg
                }
                Copy {
                    text: qsTr("This rule will no longer affect security decisions.")
                }
                Flow {
                    Layout.fillWidth: true
                    spacing: 8
                    Btn {
                        text: qsTr("Cancel")
                        onClicked: deleteDialog.close()
                    }
                    Btn {
                        text: qsTr("Delete rule")
                        variant: "danger"
                        onClicked: {
                            deleteDialog.close();
                            page.call("constitution.remove", {
                                id: deleteDialog.ruleId
                            });
                        }
                    }
                }
            }
        }
    }
    CindroDialog {
        id: ruleDialog
        objectName: "securityRuleDialog"
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(580, page.width - 32)
        height: Math.min(700, page.height - 32)
        modal: true
        title: page.ruleDraft.text ? qsTr("Edit security rule") : qsTr("Add a security rule")
        closePolicy: Popup.CloseOnEscape
        onClosed: {
            page.ruleError = "";
            page.rulePreview = null;
        }
        contentItem: ScrollView {
            id: ruleScroll
            contentWidth: availableWidth
            ColumnLayout {
                id: ruleBody
                width: ruleScroll.availableWidth
                spacing: 14
                Copy {
                    text: qsTr("Write it as you would explain it. Preview how Core will enforce it before saving.")
                }
                CindroComboBox {
                    id: ruleCategory
                    objectName: "ruleCategory"
                    Layout.fillWidth: true
                    model: [qsTr("Always ask"), qsTr("Allow without asking"), qsTr("Never allow")]
                    Accessible.name: qsTr("Rule category")
                    onActivated: page.rulePreviewed = false
                }
                CindroTextArea {
                    id: ruleText
                    objectName: "ruleText"
                    Layout.fillWidth: true
                    implicitHeight: Math.max(120, contentHeight + 20)
                    wrapMode: TextEdit.Wrap
                    placeholderText: qsTr("Ask me before spending money.")
                    Accessible.name: qsTr("Natural-language rule")
                    onTextChanged: page.rulePreviewed = false
                    Keys.onTabPressed: event => {
                        ruleActor.focusControl();
                        event.accepted = true;
                    }
                    Keys.onBacktabPressed: event => {
                        ruleCategory.forceActiveFocus();
                        event.accepted = true;
                    }
                }
                ModelChoice {
                    id: ruleActor
                    objectName: "ruleScope"
                    label: qsTr("Applies to")
                    key: ""
                    options: [
                        {
                            key: "",
                            label: qsTr("All bots")
                        }
                    ].concat(page.effectiveBots.map(b => ({
                                key: b.id,
                                label: b.name || b.id
                            })))
                    onPicked: value => {
                        key = value;
                        page.rulePreviewed = false;
                    }
                }
                CindroCheckBox {
                    id: ruleEnabled
                    objectName: "ruleEnabled"
                    text: qsTr("Enable this rule")
                    checked: true
                    onClicked: page.rulePreviewed = false
                }
                Copy {
                    visible: !!page.ruleError
                    text: page.ruleError
                    color: Tokens.red
                }
                Panel {
                    visible: !!page.rulePreview
                    Heading {
                        text: qsTr("How this rule will work")
                        font.pixelSize: 14
                    }
                    Copy {
                        text: page.rulePreview ? (page.rulePreview.rule || page.rulePreview).interpretation || qsTr("Contextual interpretation requires an active reviewer.") : ""
                    }
                    Copy {
                        text: page.rulePreview && (page.rulePreview.rule || page.rulePreview).enforcement === "deterministic" ? qsTr("Enforced directly by Core") : qsTr("Requires an active independent reviewer")
                        color: page.rulePreview && (page.rulePreview.rule || page.rulePreview).enforcement === "deterministic" ? Tokens.green : Tokens.amber
                        font.pixelSize: 12
                    }
                    Copy {
                        visible: page.rulePreview && (page.rulePreview.conflicts || []).length > 0
                        text: page.rulePreview ? page.conflictSummary(page.rulePreview.conflicts || [], page.ruleDraft.id) + "\n" + qsTr("Never allow takes precedence, then Always ask.") : ""
                        color: Tokens.amber
                        font.pixelSize: 12
                    }
                }
                Flow {
                    Layout.fillWidth: true
                    spacing: 8
                    Btn {
                        objectName: "previewRule"
                        text: page.pending === "constitution.preview" ? qsTr("Checking…") : qsTr("Preview rule")
                        enabledBtn: page.online && !page.pending && !!ruleText.text.trim()
                        onClicked: page.previewRule()
                    }
                    Btn {
                        objectName: "saveRule"
                        text: page.pending === "constitution.set" ? qsTr("Saving…") : qsTr("Save rule")
                        variant: "pri"
                        enabledBtn: page.online && !page.pending && page.rulePreviewed
                        onClicked: page.saveRule()
                    }
                    Btn {
                        text: qsTr("Cancel")
                        enabledBtn: !page.pending
                        onClicked: ruleDialog.close()
                    }
                }
            }
        }
    }
}
