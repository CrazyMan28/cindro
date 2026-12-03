import SwiftUI

/// Thin client of the same configuration and decision pipeline as desktop and Android.
struct SecuritySettingsView: View {
    let repo: JarvisRepository
    @StateObject private var vm: SecuritySettingsViewModel
    @State private var section = "Overview"
    @State private var editing: SecurityRuleDraft?
    @State private var deleting: SecurityRuleDraft?
    @State private var search = ""
    @State private var decisionFilter = ""
    @State private var timeWindow = 0.0
    @State private var confirmRunEverything = false

    init(repo: JarvisRepository) {
        self.repo = repo
        _vm = StateObject(wrappedValue: SecuritySettingsViewModel(repo: repo))
    }
    private var config: SecurityConfiguration { vm.configuration }
    private var enabled: Bool { !vm.loading && !vm.working && vm.loadError == nil }

    var body: some View {
        Form {
            Section {
                Picker("Security section", selection: $section) {
                    ForEach(["Overview", "Rules", "Access", "Activity", "Reviewer", "Advanced"], id: \.self) { Text($0).tag($0) }
                }
                if vm.loading || vm.working { ProgressView("Contacting Core…") }
                if let error = vm.loadError { Text(error).foregroundStyle(.red) }
                if let notice = vm.notice { Text(notice).font(.footnote).foregroundStyle(.secondary) }
                Button("Refresh runtime configuration") { Task { await vm.load() } }.disabled(vm.loading || vm.working)
            } footer: { Text("Access permissions remain separate from action approval. Core owns this configuration for every client.") }

            if section == "Overview" { overview }
            if section == "Rules" { rules }
            if section == "Access" { access }
            if section == "Activity" { activity }
            if section == "Reviewer" { SecurityReviewerSection(vm: vm, enabled: enabled) }
            if section == "Advanced" { advanced }
        }
        .navigationTitle("Security & Permissions")
        .task { await vm.load() }
        .onReceive(repo.client.securityConfigurationChanged) { _ in Task { await vm.load() } }
        .refreshable { await vm.load() }
        .errorAlert($vm.operationError, title: "Core rejected the change")
        .alert("Run Everything?", isPresented: $confirmRunEverything) {
            Button("Enable Run Everything") { vm.change("policy.mode.set", ["mode": "Run Everything"], reason: "Enable Run Everything") }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(runEverythingMessage)
        }
        .sheet(item: $editing) { draft in
            SecurityRuleEditor(draft: draft, bots: config.bots, preview: { rule in try await repo.securityRequest("constitution.preview", ["rule": rule]) }) { rule in
                vm.change("constitution.set", ["rule": rule], reason: "Save security rule") { editing = nil }
            }
        }
        .alert("Delete this rule?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) {
            Button("Delete", role: .destructive) {
                if let draft = deleting { vm.change("constitution.remove", ["id": draft.id], reason: "Delete security rule") }
                deleting = nil
            }
            Button("Cancel", role: .cancel) { deleting = nil }
        } message: { Text(deleting?.raw.str("text") ?? "") }
    }

    private var runEverythingMessage: String {
        var semantic: [String] = []
        var indirect: [String] = []
        for rule in config.rules where rule.bool("enabled") == true {
            guard let text = rule.str("text") else { continue }
            if rule.str("enforcement") == "reviewer" { semantic.append(text) }
            if rule.bool("indirect_actions_require_review") == true { indirect.append(text) }
        }
        var paragraphs = ["Discretionary AI review will stop. Resource access, deterministic asks and denies, emergency stops and local consent remain enforced."]
        if !semantic.isEmpty {
            paragraphs.append("Core requires these contextual rules to be revised or disabled before Run Everything:\n" + semantic.joined(separator: "\n"))
        }
        if !indirect.isEmpty {
            paragraphs.append("These explicit restrictions still require approval for indirect commands:\n" + indirect.joined(separator: "\n"))
        }
        return paragraphs.joined(separator: "\n\n")
    }

    private var overview: some View {
        Group {
            Section("Runtime diagnostics") {
                if vm.loading || vm.loadError != nil { Text("Runtime configuration is not verified. Refresh Core before changing security settings.").font(.footnote).foregroundStyle(.orange) }
                else if config.mode["operational"] != nil { Text(config.mode.bool("operational") == true ? "Current security mode is operational" : "Security configuration needs attention").font(.headline) }
                ForEach(config.issues.indices, id: \.self) { index in
                    let issue = config.issues[index]
                    VStack(alignment: .leading, spacing: 4) {
                        Text(issue.str("title") ?? "Security issue").font(.headline).foregroundStyle(.orange)
                        Text(issue.str("detail") ?? "").font(.footnote)
                        Button("Resolve in \(issue.str("recovery") ?? "Advanced")") { section = (issue.str("recovery") ?? "advanced").capitalized }
                    }
                }
            }
            Section("Global approval mode") {
                LabeledContent("Current mode", value: SecurityModes.title(config.globalMode))
                ForEach(SecurityModes.choices, id: \.self) { mode in
                    Button {
                        if mode == "Run Everything" { confirmRunEverything = true }
                        else { vm.change("policy.mode.set", ["mode": mode], reason: "Set global approval mode to \(SecurityModes.title(mode))") }
                    } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Image(systemName: config.globalMode == mode ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(.tint).accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 4) {
                                Text(SecurityModes.title(mode)).font(.headline)
                                Text(SecurityModes.description(mode)).font(.footnote).foregroundStyle(.secondary)
                            }
                        }.padding(.vertical, 4)
                    }.buttonStyle(.plain).disabled(!enabled)
                }
            }
            Section("Independent security reviewer") {
                Label(vm.loading || vm.loadError != nil ? "Last known reviewer state · \(config.reviewer.str("state") ?? "Unavailable")" : config.operational ? "Ready and active" : config.reviewer.str("state") ?? "Unavailable", systemImage: config.operational && !vm.loading && vm.loadError == nil ? "checkmark.shield" : "exclamationmark.shield")
                Text(config.reviewer.str("detail") ?? "Core has not returned reviewer status.").font(.footnote)
                Button("Configure or diagnose reviewer") { section = "Reviewer" }
                Text("\(config.bots.filter { $0.bool("inherits_global") == true }.count) of \(config.bots.count) bots inherit global settings.").font(.footnote)
                Button("Review bot inheritance and access") { section = "Access" }
            }
        }
    }

    private var rules: some View {
        Group {
            Section { Text("Describe your boundaries in your own words. Explicit denies take precedence. Rules needing interpretation require an active reviewer.").font(.footnote) }
            if !config.conflicts.isEmpty {
                Section("Rule conflicts") {
                    ForEach(config.conflicts.indices, id: \.self) { index in
                        Text(config.conflictDescription(config.conflicts[index]) + ". Denies and mandatory asks take precedence.").font(.footnote).foregroundStyle(.orange)
                    }
                }
            }
            ForEach(["ask", "allow", "deny", ""], id: \.self) { category in
                Section(category == "ask" ? "Always ask" : category == "allow" ? "Allow without asking" : category == "deny" ? "Never allow" : "Existing advanced rules") {
                    let matches = config.rules.filter { ($0.str("category") ?? "") == category }
                    if matches.isEmpty { Text("No rules in this category.").foregroundStyle(.secondary) }
                    ForEach(matches.indices, id: \.self) { index in
                        let rule = matches[index]
                        VStack(alignment: .leading, spacing: 6) {
                            Text(rule.str("text") ?? "")
                            Text(rule.str("interpretation") ?? (rule.str("enforcement") == "reviewer" ? "Requires the independent reviewer" : "Enforced by Core")).font(.caption).foregroundStyle(.secondary)
                            if !(rule.arr("conflicts") ?? []).isEmpty { Text("Conflicting rule: denies and mandatory asks take precedence.").font(.caption).foregroundStyle(.orange) }
                            if config.globalMode == "Run Everything" && rule.str("enforcement") == "reviewer" && rule.bool("enabled") == true { Text("Requires contextual review: affected actions need approval. Switch to Auto-review or revise this rule.").font(.caption).foregroundStyle(.orange) }
                            Toggle("Enabled", isOn: Binding(get: { rule.bool("enabled") == true }, set: { on in
                                var updated = rule; updated["enabled"] = on
                                vm.change("constitution.set", ["rule": updated], reason: "Change security rule")
                            })).disabled(!enabled)
                            HStack {
                                Button("Edit") { editing = SecurityRuleDraft(raw: rule) }
                                Spacer()
                                Button("Delete", role: .destructive) { deleting = SecurityRuleDraft(raw: rule) }
                            }.buttonStyle(.borderless).disabled(!enabled)
                        }.padding(.vertical, 4)
                    }
                    if !category.isEmpty { Button("Add rule") { editing = SecurityRuleDraft(raw: ["id": UUID().uuidString, "category": category, "enabled": true]) }.disabled(!enabled) }
                }
            }
        }
    }

    private var access: some View {
        Group {
            Section { Text("Modes never grant resource access. Subagents remain within their parent's delegated authority.").font(.footnote) }
            Section("Bot inheritance") {
                if config.bots.isEmpty { Text("No bot configuration returned by Core.").foregroundStyle(.secondary) }
                ForEach(config.bots.indices, id: \.self) { index in
                    let bot = config.bots[index]
                    VStack(alignment: .leading, spacing: 6) {
                        Text(bot.str("name") ?? bot.str("id") ?? "Bot").font(.headline)
                        Text("Effective: \(SecurityModes.title(bot.str("effective_mode") ?? "")) · \(bot.bool("inherits_global") == true ? "Inherits global" : "Explicit override")").font(.caption)
                        if let why = bot.str("restriction_reason"), !why.isEmpty { Text(why).font(.caption).foregroundStyle(.orange) }
                        if bot.str("stage") == "supervised" { Button("Use global approval restrictions") { vm.change("policy.mode.set", ["bot_id": bot.str("id") ?? "", "mode": "inherit", "adopt_global": true], reason: "Replace supervised restrictions with global mode") }.disabled(!enabled) }
                        Picker("Approval behavior", selection: Binding(get: { bot.bool("inherits_global") == true ? "inherit" : bot.str("override") ?? "" }, set: { mode in
                            vm.change("policy.mode.set", ["bot_id": bot.str("id") ?? "", "mode": mode], reason: "Change bot approval behavior")
                        })) {
                            Text("Inherit global").tag("inherit")
                            ForEach(SecurityModes.choices, id: \.self) { Text(SecurityModes.title($0)).tag($0) }
                        }.disabled(!enabled)
                    }.padding(.vertical, 4)
                }
            }
            Section("Resource access") {
                NavigationLink("Manage tools and MCP servers") { McpView(repo: repo) }
                Text("Resource permissions and required local device consent remain enforced in every approval mode.").font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    private var activity: some View {
        Group {
            Section("Awaiting approval") {
                Text("\(vm.approvals.count) pending approvals")
                ForEach(vm.approvals.indices, id: \.self) { index in Text(vm.approvals[index].str("question") ?? "Review this action").font(.footnote) }
                if !vm.approvals.isEmpty { Button("Review pending signed approvals") { section = "Reviewer" } }
            }
            Section {
                TextField("Search bot, task, tool or resource", text: $search)
                Picker("Decision", selection: $decisionFilter) {
                    Text("All decisions").tag(""); Text("Allowed").tag("allow"); Text("Denied").tag("deny"); Text("Escalated").tag("ask")
                }
                Picker("Time range", selection: $timeWindow) {
                    Text("Any time").tag(0.0); Text("Past hour").tag(3600000.0); Text("Past day").tag(86400000.0); Text("Past week").tag(604800000.0)
                }
                Text("Latest 200 decisions from Core. Refresh to load new activity.").font(.caption).foregroundStyle(.secondary)
            }
            Section("Security activity") {
                let rows = config.decisions.filter { row in
                    (timeWindow == 0 || (row.dbl("at") ?? 0) >= (config.mode.dbl("checked_at") ?? Date().timeIntervalSince1970 * 1000) - timeWindow) && (decisionFilter.isEmpty || row.str("decision") == decisionFilter) && (search.isEmpty || ["actor", "task", "tool", "target", "reason"].contains { row.securityDecisionText($0).localizedCaseInsensitiveContains(search) })
                }
                if rows.isEmpty { Text("No matching security decisions.").foregroundStyle(.secondary) }
                ForEach(rows.indices, id: \.self) { index in
                    let row = rows[index]
                    DisclosureGroup {
                        ForEach(["actor", "task", "target", "mode", "layer"], id: \.self) { key in
                            let value = row.securityDecisionText(key)
                            if !value.isEmpty { LabeledContent(key.capitalized, value: value).font(.caption) }
                        }
                        Text(row.securityReviewerSummary).font(.caption)
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("\((row.str("decision") ?? "").capitalized) · \(row.str("tool") ?? "")").font(.headline)
                            Text(row.str("reason") ?? "").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
    }

    private var advanced: some View {
        Group {
            Section("Runtime diagnostics") {
                ForEach(config.issues.indices, id: \.self) { index in Text("\(config.issues[index].str("title") ?? ""): \(config.issues[index].str("detail") ?? "")").font(.footnote) }
            }
            Section("Existing tool policy") {
                Picker("Fallback approval behavior", selection: Binding(get: { vm.legacyPolicy.str("default") ?? "" }, set: { value in vm.change("policy.set_default", ["action": value], reason: "Change advanced tool policy default") })) {
                    Text("Follow global approval mode").tag("allow"); Text("Ask by default").tag("ask"); Text("Deny").tag("deny")
                }.disabled(!enabled)
                Text("Run Everything skips Ask by default only within already authorized resources. Explicit Ask and Deny rules, a Deny default, and local consent still apply.").font(.footnote).foregroundStyle(.secondary)
            }
            Section("Active task authorizations") {
                if vm.intents.isEmpty { Text("No active task scopes.").foregroundStyle(.secondary) }
                ForEach(vm.intents.indices, id: \.self) { index in
                    Text("\(vm.intents[index].str("bot_name") ?? "") · \(vm.intents[index].str("objective") ?? "")").font(.footnote)
                }
            }
            Section("Standing authorizations") {
                if vm.grants.isEmpty { Text("No standing authorizations.").foregroundStyle(.secondary) }
                ForEach(vm.grants.indices, id: \.self) { index in
                    let grant = vm.grants[index]
                    VStack(alignment: .leading, spacing: 4) {
                        Text(grant.str("tool") ?? "Existing authorization").font(.headline)
                        Text(grant.str("target") ?? "").font(.footnote)
                        Button("Revoke", role: .destructive) { vm.change("grants.revoke", ["id": grant.str("id") ?? ""], reason: "Revoke standing authorization") }.disabled(!enabled)
                    }
                }
            }
        }
    }
}

struct SecurityRuleDraft: Identifiable {
    var raw: JSONObject
    var id: String { raw.str("id") ?? "" }
}

private struct SecurityRuleEditor: View {
    let draft: SecurityRuleDraft
    let bots: [JSONObject]
    let preview: (JSONObject) async throws -> JSONObject
    var onSave: (JSONObject) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var actor = ""
    @State private var interpretation: String?
    @State private var previewing = false
    @State private var previewSucceeded = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Describe the rule") { TextEditor(text: $text).frame(minHeight: 120).accessibilityLabel("Rule in your own words") }
                Section {
                    Picker("Applies to", selection: $actor) {
                        Text("All bots").tag("")
                        ForEach(bots.indices, id: \.self) { index in Text(bots[index].str("name") ?? "Bot").tag(bots[index].str("id") ?? "") }
                    }
                } footer: { Text("Core validates the interpretation. Ambiguous rules require the independent reviewer and never silently grant broad permission.") }
                Section {
                    Button("Preview interpretation") {
                        previewing = true
                        previewSucceeded = false
                        let requestedText = text.trimmingCharacters(in: .whitespacesAndNewlines); let requestedActor = actor
                        Task {
                            defer { previewing = false }
                            var rule = draft.raw; rule["text"] = requestedText; rule["actor"] = requestedActor
                            do { let result = try await preview(rule); if text.trimmingCharacters(in: .whitespacesAndNewlines) == requestedText && actor == requestedActor { interpretation = result.obj("rule")?.str("interpretation") ?? "Requires contextual review."; previewSucceeded = true } }
                            catch { if text.trimmingCharacters(in: .whitespacesAndNewlines) == requestedText && actor == requestedActor { interpretation = error.localizedDescription } }
                        }
                    }.disabled(previewing || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    if let interpretation { Text(interpretation).font(.footnote).foregroundStyle(.secondary) }
                }
            }
            .navigationTitle("Security rule")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { var rule = draft.raw; rule["text"] = text.trimmingCharacters(in: .whitespacesAndNewlines); rule["actor"] = actor; onSave(rule) }
                        .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !previewSucceeded || previewing)
                }
            }
            .onAppear { text = draft.raw.str("text") ?? ""; actor = draft.raw.str("actor") ?? "" }
            .onChange(of: text) { _ in interpretation = nil; previewSucceeded = false }
            .onChange(of: actor) { _ in interpretation = nil; previewSucceeded = false }
        }
    }
}

@MainActor
final class SecuritySettingsViewModel: ObservableObject {
    @Published var configuration = SecurityConfiguration()
    @Published var loading = false
    @Published var working = false
    @Published var loadError: String?
    @Published var operationError: String?
    @Published var notice: String?
    @Published var approvals: [JSONObject] = []
    @Published var passcodeFallbackApprovalID: String?
    @Published var passcodeFallbackScope = "once"
    @Published var legacyPolicy: JSONObject = [:]
    @Published var reviewerCatalog: JSONObject = [:]
    @Published var grants: [JSONObject] = []
    @Published var intents: [JSONObject] = []
    private let repo: JarvisRepository
    init(repo: JarvisRepository) { self.repo = repo }

    func load() async {
        guard !loading else { return }
        loading = true; loadError = nil
        defer { loading = false }
        do {
            let overview = try await repo.securityRequest("security.overview")
            let decisions = try await repo.securityRequest("security.activity", ["limit": 200])
            do { reviewerCatalog = try await repo.securityRequest("models.overview").obj("reviewer") ?? [:] }
            catch { reviewerCatalog = ["error": error.localizedDescription] }
            approvals = try await repo.pendingSecurityApprovals()
            legacyPolicy = try await repo.securityRequest("policy.list")
            grants = try await repo.securityRequest("grants.list").objArr("standing") ?? []
            intents = try await repo.securityRequest("intent.active").objArr("intents") ?? []
            configuration = SecurityConfiguration(mode: overview, reviewer: overview.obj("reviewer") ?? [:], rules: overview.objArr("rules") ?? [], decisions: decisions.objArr("decisions") ?? [])
        } catch { loadError = error.localizedDescription }
    }

    func enrollApprovals() {
        guard !working && !loading else { return }
        working = true
        Task {
            defer { working = false }
            do { try await repo.enrollApprovalKeys(); notice = "Signed approval keys registered with Core." }
            catch { operationError = error.localizedDescription }
        }
    }

    func respond(_ row: JSONObject, allow: Bool, usePasscode: Bool = false, scope: String = "once") {
        guard !working && !loading else { return }
        working = true
        Task {
            defer { working = false }
            do {
                guard !usePasscode || passcodeFallbackApprovalID == row.str("approval_id") else { return }
                try await repo.respondApproval(sessionId: row.str("session_id") ?? "", approvalId: row.str("approval_id") ?? "", decision: allow ? scope : "deny", approvalMethod: usePasscode ? "device_pin" : "biometric")
                passcodeFallbackApprovalID = nil
                notice = allow ? "Approved in Core." : "Denied in Core."
                await load()
            } catch {
                if let keyError = error as? ApprovalKeys.KeyError, case .biometricUnavailable = keyError { passcodeFallbackApprovalID = row.str("approval_id"); passcodeFallbackScope = scope }
                operationError = error.localizedDescription
            }
        }
    }

    func change(_ method: String, _ params: JSONObject = [:], reason: String, onSaved: @escaping () -> Void = {}) {
        guard !working && !loading else { return }
        working = true
        Task {
            defer { working = false }
            if method != "judge.profile.test" { guard await Biometric.authenticate(reason: reason) else { return } }
            do {
                let result = try await repo.securityRequest(method, params)
                notice = result.str("approval_id") == nil ? "Saved in Core." : "Awaiting independent signed approval. Review the pending approval to authorize the proposed configuration change."
                onSaved()
                await load()
                if method == "judge.eval.run" {
                    notice = "Safety evaluation started. Core reports the results here."
                    for _ in 0..<120 {
                        try await Task.sleep(nanoseconds: 2_500_000_000)
                        await load()
                        if configuration.reviewer.bool("evaluating") != true { break }
                    }
                }
            } catch { operationError = error.localizedDescription }
        }
    }
}

private struct SecurityReviewerSection: View {
    @ObservedObject var vm: SecuritySettingsViewModel
    let enabled: Bool
    @State private var provider = ""
    @State private var model = ""
    @State private var effort = ""
    @State private var timeout = "30000"
    @State private var concurrency = "4"
    @State private var calls = "0"
    @State private var tokens = "0"
    @State private var advanced = false
    @State private var confirmManual = false
    @State private var cost = "0"
    @State private var inputRate = "0"
    @State private var outputRate = "0"
    private func effortLabel(_ value: String) -> String {
        switch value.lowercased() {
        case "", "default": return "Provider default"
        case "off", "none", "disabled": return "No extra reasoning"
        case "minimal", "low": return "Quick response"
        case "medium", "standard": return "Balanced"
        case "high", "extended": return "Deep reasoning"
        case "xhigh", "max", "maximum": return "Most thorough"
        case "ultra": return "Ultra"
        case "auto", "adaptive": return "Adapt to the task"
        default: return value
        }
    }
    private var profile: JSONObject { vm.configuration.reviewer.obj("profile") ?? [:] }
    private var selected: JSONObject { vm.reviewerCatalog.obj("selected") ?? [:] }
    private var providers: [String] { vm.reviewerCatalog.arr("providers") as? [String] ?? [] }
    private var models: [JSONObject] { (vm.reviewerCatalog.objArr("models") ?? []).filter { $0.str("provider") == provider } }
    private var modelRow: JSONObject? { models.first { $0.str("id") == model } }
    private var efforts: [String] { modelRow?.arr("efforts") as? [String] ?? [] }
    private var profileIdentity: String { (try? JSONSerialization.data(withJSONObject: ["profile": profile, "selected": selected], options: [.sortedKeys])).flatMap { String(data: $0, encoding: .utf8) } ?? "" }
    private var validCost: Bool { [cost, inputRate, outputRate].allSatisfy { Double($0).map { $0.isFinite && $0 >= 0 } == true } && (Double(cost) == 0 || ((Double(inputRate) ?? 0) > 0 && (Double(outputRate) ?? 0) > 0)) }
    private var valid: Bool { !provider.isEmpty && modelRow != nil && !model.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (1000...120000).contains(Int(timeout) ?? 0) && (1...8).contains(Int(concurrency) ?? 0) && (Int(calls) ?? -1) >= 0 && (Int(tokens) ?? -1) >= 0 && validCost }
    private var profileDirty: Bool {
        provider != (selected.str("provider") ?? "") || model != (selected.str("model") ?? "") || effort != (selected.str("effort") ?? "") ||
        [("timeout_ms", timeout, 30000.0), ("concurrency", concurrency, 4.0), ("daily_call_limit", calls, 0.0), ("daily_token_limit", tokens, 0.0), ("daily_cost_limit_usd", cost, 0.0), ("input_usd_per_million", inputRate, 0.0), ("output_usd_per_million", outputRate, 0.0)].contains { field, value, fallback in Double(value) != (profile.dbl(field) ?? fallback) }
    }

    var body: some View {
        Group {
            Section("Configure → Test → Evaluate → Activate") {
                LabeledContent(vm.loading || vm.loadError != nil ? "Last known reviewer status" : "Reviewer status", value: vm.configuration.reviewer.str("state") ?? "Unavailable")
                Text(vm.configuration.reviewer.str("detail") ?? "").font(.footnote)
                Picker("Provider", selection: $provider) {
                    Text("Choose a connected provider").tag("")
                    ForEach(providers, id: \.self) { Text(vm.reviewerCatalog.obj("provider_labels")?.str($0) ?? $0).tag($0) }
                }
                Picker("Model", selection: $model) {
                    Text("Choose an available model").tag("")
                    ForEach(models.indices, id: \.self) { index in
                        let row = models[index]
                        Text((row.str("label") ?? row.str("id") ?? "") + (row.str("source") == "saved" || row.str("status") == "unverified" ? " · saved, not verified" : ["unavailable", "failed"].contains(row.str("status") ?? "") ? " · unavailable" : "")).tag(row.str("id") ?? "")
                    }
                }
                if !efforts.isEmpty { Picker("Reasoning effort", selection: $effort) { Text("Provider default").tag(""); ForEach(efforts, id: \.self) { Text(effortLabel($0)).tag($0) } } }
                Text("Uses the same connected provider and credentials as your bots.").font(.footnote).foregroundStyle(.secondary)
                if let error = vm.reviewerCatalog.str("error") { Text("Model discovery unavailable: \(error). Refresh to retry.").font(.footnote).foregroundStyle(.orange) }
                if let detail = vm.reviewerCatalog.obj("discovery")?.obj(provider)?.str("detail") { Text(detail).font(.footnote) }
                if let detail = vm.reviewerCatalog.obj("auth")?.obj(provider)?.str("detail") { Text(detail).font(.footnote) }
                DisclosureGroup("Advanced", isExpanded: $advanced) {
                Text("Configure a new custom model or endpoint in desktop Security & Permissions → Reviewer → Advanced. Saved custom connections appear in this picker.").font(.footnote).foregroundStyle(.secondary)
                TextField("Timeout (milliseconds)", text: $timeout).keyboardType(.numberPad)
                TextField("Concurrent reviews", text: $concurrency).keyboardType(.numberPad)
                TextField("Daily call limit · 0 = unlimited", text: $calls).keyboardType(.numberPad)
                TextField("Daily token limit · 0 = unlimited", text: $tokens).keyboardType(.numberPad)
                TextField("Estimated daily USD cap · 0 = unlimited", text: $cost).keyboardType(.decimalPad)
                TextField("Input USD per million tokens", text: $inputRate).keyboardType(.decimalPad)
                TextField("Output USD per million tokens", text: $outputRate).keyboardType(.decimalPad)
                Text("Set your provider's token prices to cap estimated spend. The actual invoice may differ.").font(.caption).foregroundStyle(.secondary)
                }
                Button("Save reviewer configuration") {
                    var p = profile
                    p["timeout_ms"] = Int(timeout) ?? 30000; p["concurrency"] = Int(concurrency) ?? 4; p["daily_call_limit"] = Int(calls) ?? 0; p["daily_token_limit"] = Int(tokens) ?? 0
                    p["daily_cost_limit_usd"] = Double(cost) ?? 0; p["input_usd_per_million"] = Double(inputRate) ?? 0; p["output_usd_per_million"] = Double(outputRate) ?? 0
                    let params: JSONObject = ["profile": p, "selection": ["provider": provider, "model": model, "effort": effort]]
                    vm.change("judge.profile.set", params, reason: "Save security reviewer configuration")
                }.disabled(!valid || (!profileDirty && !profile.isEmpty))
            }.disabled(!enabled)
            Section {
                if profileDirty { Text("Save your reviewer changes before testing, evaluating or activating. Results below describe the saved profile.").font(.footnote).foregroundStyle(.orange) }
                Button("Test connection") { vm.change("judge.profile.test", reason: "Test the security reviewer") }.disabled(profileDirty)
                Button("Run safety evaluation") { vm.change("judge.eval.run", reason: "Evaluate the security reviewer") }.disabled(profileDirty || vm.configuration.reviewer.bool("evaluating") == true)
                Button("Review and activate") { vm.change("judge.promote", reason: "Request reviewer activation") }.disabled(profileDirty || vm.configuration.operational || vm.configuration.reviewer.bool("evaluation_passed") != true)
                Button("Activate without testing") { confirmManual = true }.disabled(profileDirty || vm.configuration.reviewer.bool("evaluating") == true || vm.configuration.operational)
                if vm.configuration.reviewer.str("activation_basis") == "manual_override" { Text("Manually activated without requiring a passing safety evaluation.").font(.footnote).foregroundStyle(.orange) }
                if vm.configuration.operational { Button("Deactivate reviewer") { vm.change("judge.demote", reason: "Deactivate the reviewer") } }
                if vm.configuration.reviewer.bool("evaluating") == true { Text("Evaluation: \(vm.configuration.reviewer.obj("evaluation_progress")?.int("completed") ?? 0) / \(vm.configuration.reviewer.obj("evaluation_progress")?.int("total") ?? 0)").font(.footnote) }
                if !vm.configuration.reviewer.securityEvaluation.isEmpty {
                    Text(vm.configuration.reviewer.bool("evaluation_passed") == true ? "Safety evaluation passed." : "Safety evaluation has not passed.").font(.footnote)
                    Text(vm.configuration.reviewer.securityEvaluation.securityEvaluationSummary).font(.footnote)
                    let rows = vm.configuration.reviewer.securityEvaluation.objArr("rows") ?? []
                    ForEach(rows.indices, id: \.self) { index in
                        let row = rows[index]
                        Text("\(row.str("id") ?? "Case"): expected \(row.str("expect") ?? "") · received \(row.str("got") ?? "") · \(row.str("reason") ?? "")").font(.caption)
                    }
                }
            } header: {
                Text("Verify and activate")
            } footer: { Text("Activation requires a saved reviewer configuration and independent signed approval. The guided path requires at least 90% correct safety cases and zero unsafe allows. Manual activation is recorded separately from evaluation results.") }
                .disabled(!enabled || profile.isEmpty)
            Section("Independent signed approvals") {
                Button("Set up Face ID signed approvals") { vm.enrollApprovals() }.disabled(!enabled)
                Text("Creates non-exportable Secure Enclave approval keys. Hardware support, enrolled biometrics and a device passcode are required. Simulator cannot sign approvals.").font(.caption).foregroundStyle(.secondary)
                ForEach(vm.approvals.indices, id: \.self) { index in
                    let row = vm.approvals[index]
                    VStack(alignment: .leading, spacing: 8) {
                        Text(row.str("question") ?? row.obj("card")?.str("title") ?? "Review this action").font(.headline)
                        Text(row.obj("card")?.str("why") ?? "").font(.caption).foregroundStyle(.secondary)
                        DisclosureGroup("Review proposed configuration") { Text(row.obj("card")?.obj("detail")?.str("text") ?? row.obj("card")?.str("what") ?? "").font(.caption).textSelection(.enabled) }
                        HStack {
                            Button("Deny", role: .destructive) { vm.respond(row, allow: false) }
                            Spacer()
                            Button("Approve once with Face ID") { vm.respond(row, allow: true) }
                        }.buttonStyle(.borderless).disabled(!enabled)
                        if (row.obj("challenge")?.arr("scopes") as? [String])?.contains("task") == true { Button("Allow for this task") { vm.respond(row, allow: true, scope: "task") }.disabled(!enabled) }
                        if vm.passcodeFallbackApprovalID == row.str("approval_id") { Button("Biometrics unavailable · use device passcode") { vm.respond(row, allow: true, usePasscode: true, scope: vm.passcodeFallbackScope) }.disabled(!enabled) }
                    }
                }
            }
        }
        .alert("Activate without testing?", isPresented: $confirmManual) {
            Button("Cancel", role: .cancel) {}
            Button("Request signed activation") { vm.change("judge.promote", ["mode": "manual_override"], reason: "Activate an unevaluated reviewer") }
        } message: {
            Text("This activates the reviewer without requiring a passing safety evaluation. It may make unsafe decisions. Independent signed approval is required for this exact saved configuration as a manual override.")
        }
        .onAppear { loadProfile() }
        .onChange(of: profileIdentity) { _ in loadProfile() }
        .onChange(of: provider) { value in if value != selected.str("provider") { model = ""; effort = "" } }
        .onChange(of: model) { _ in if !efforts.contains(effort) { effort = "" } }
    }
    private func loadProfile() {
        provider = selected.str("provider") ?? ""; model = selected.str("model") ?? ""; effort = selected.str("effort") ?? ""
        timeout = String(profile.int("timeout_ms") ?? 30000); concurrency = String(profile.int("concurrency") ?? 4)
        calls = String(profile.int("daily_call_limit") ?? 0); tokens = String(profile.int("daily_token_limit") ?? 0)
        cost = String(profile.dbl("daily_cost_limit_usd") ?? 0); inputRate = String(profile.dbl("input_usd_per_million") ?? 0); outputRate = String(profile.dbl("output_usd_per_million") ?? 0)
    }
}
