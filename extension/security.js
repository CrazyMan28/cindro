/* Security is Core-owned. The extension only edits the same authenticated RPCs as desktop. */
window.CindroSecurity = (() => {
  const effortLabel = value => ({"": "Provider default", default: "Provider default", off: "No extra reasoning", none: "No extra reasoning", disabled: "No extra reasoning", minimal: "Quick response", low: "Quick response", medium: "Balanced", standard: "Balanced", high: "Deep reasoning", extended: "Deep reasoning", xhigh: "Most thorough", max: "Most thorough", maximum: "Most thorough", ultra: "Ultra", auto: "Adapt to the task", adaptive: "Adapt to the task"})[value.toLowerCase()] ?? value;
  const modes = [["Auto", "Auto-review"], ["Run Everything", "Run Everything"], ["Ask", "Ask"], ["Read-only", "Read-only"]];
  function decisionValue(row, key) {
    const canonical = key === "actor" ? "bot_id" : key === "task" ? "task_id" : key === "mode" ? "effective_mode" : key;
    return String(row[canonical] || row.card?.[canonical] || row[key] || row.card?.[key] || "");
  }
  function reviewerSummary(row) {
    const verdict = row.judge?.verdict || row.shadow_verdict || {};
    const called = typeof row.reviewer_called === "boolean" ? row.reviewer_called : Object.keys(verdict).length > 0;
    return called ? "Reviewer: " + (row.reviewer_verdict || verdict.verdict || "Verdict unavailable") + (verdict.reason ? " · " + verdict.reason : "") : "Reviewer was not called.";
  }
  function element(tag, text, parent, attrs = {}) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    Object.assign(node, attrs);
    parent?.appendChild(node);
    return node;
  }
  function mount(rpc, isUnlocked) {
    const opener = document.getElementById("securityBtn");
    if (!opener) return;
    const dialog = element("dialog", "", document.body, { className: "security-dialog" });
    const header = element("div", "", dialog, { className: "security-dialog-header" });
    element("h2", "Security & Permissions", header);
    element("button", "Close", header, { type: "button", onclick: () => dialog.close() });
    const status = element("p", "", dialog, { role: "status" });
    const tabs = element("div", "", dialog, { className: "security-dialog-actions" });
    tabs.setAttribute("role", "navigation"); tabs.setAttribute("aria-label", "Security sections");
    const content = element("div", "", dialog);
    const refresh = element("button", "Refresh runtime configuration", dialog, { type: "button", onclick: () => void load() });
    let snapshot = null, section = "Overview", busy = false, reviewerDraft = null, noticeApprovalId = "", operationNotice = "", reloadRequested = false;
    const buttons = [];
    for (const tab of ["Overview", "Rules", "Access", "Activity", "Reviewer", "Advanced"]) {
      const button = element("button", tab, tabs, { type: "button", onclick: () => { section = tab; render(); } });
      buttons.push([tab, button]);
    }
    function disable(value) {
      busy = value;
      refresh.disabled = value;
      content.querySelectorAll("button,input,select,textarea").forEach(node => {
        if (value) {
          if (!("securityDisabled" in node.dataset)) node.dataset.securityDisabled = String(node.disabled);
          node.disabled = true;
        } else if ("securityDisabled" in node.dataset) {
          node.disabled = node.dataset.securityDisabled === "true";
          delete node.dataset.securityDisabled;
        }
      });
    }
    async function load() {
      if (busy) { reloadRequested = true; return; }
      disable(true); status.textContent = "Loading Core's current security configuration…";
      try {
        const [mode, activity, legacy, catalog] = await Promise.all([
          rpc("security.overview", {}), rpc("security.activity", { limit: 100 }), rpc("policy.list", {}),
          rpc("models.overview", {}).then(result => result.reviewer || {}).catch(error => ({ error: error.message })),
        ]);
        snapshot = { mode, catalog, reviewer: mode.reviewer || {}, rules: Array.isArray(mode.rules) ? mode.rules : [], activity: Array.isArray(activity.decisions) ? activity.decisions : [], pending: Array.isArray(activity.pending_approvals) ? activity.pending_approvals : [], legacy };
        status.textContent = operationNotice || "Live configuration from Core. Access permissions remain separate from action approval.";
        render();
      } catch (error) { status.textContent = "Could not load Security & Permissions: " + error.message; content.replaceChildren(); }
      finally { disable(false); if (reloadRequested) { reloadRequested = false; window.setTimeout(() => void load(), 0); } }
    }
    async function change(method, params = {}) {
      if (busy || !snapshot) return false;
      disable(true); noticeApprovalId = ""; operationNotice = "";
      try {
        const result = await rpc(method, params);
        noticeApprovalId = String(result.approval_id || "");
        operationNotice = result.approval_id ? "Awaiting independent signed approval on your paired approval phone." : method === "judge.eval.run" ? "Safety evaluation started. Refresh to inspect Core's results." : "Saved in Core.";
        busy = false; await load();
        status.textContent = operationNotice;
        return true;
      } catch (error) { status.textContent = "Core rejected this change: " + error.message; return false; }
      finally { disable(false); }
    }
    function select(parent, label, choices, value, onChange) {
      const wrap = element("label", label, parent);
      const input = element("select", "", wrap);
      input.setAttribute("aria-label", label);
      for (const [id, title] of choices) element("option", title, input, { value: id });
      input.value = value;
      input.onchange = () => onChange(input.value);
      return input;
    }
    function field(parent, label, value = "", type = "text") {
      const wrap = element("label", label, parent);
      return element("input", "", wrap, { value: String(value), type, autocomplete: type === "password" ? "new-password" : "off" });
    }
    function action(parent, label, callback) { return element("button", label, parent, { type: "button", onclick: callback }); }
    function render() {
      content.replaceChildren();
      for (const [tab, button] of buttons) button.setAttribute("aria-pressed", String(tab === section));
      if (!snapshot) return;
      const { mode, reviewer, rules, activity } = snapshot;
      const globalMode = mode.global_mode || mode.mode || "Unavailable";
      const bots = Array.isArray(mode.bots) ? mode.bots : [];
      if (section === "Overview") {
        if (typeof mode.operational === "boolean") element("h3", mode.operational === true ? "Current security mode is operational" : "Security configuration needs attention", content);
        for (const issue of mode.issues || []) {
          element("h3", issue.title, content); element("p", issue.detail, content);
          action(content, "Resolve in " + (issue.recovery || "advanced"), () => { section = (issue.recovery || "advanced").replace(/^./, c => c.toUpperCase()); render(); });
        }
        element("h3", "Global mode · " + (modes.find(([id]) => id === globalMode)?.[1] || globalMode), content);
        for (const [id, title] of modes) {
          const button = action(content, title, () => {
            const inactive = rules.filter(rule => rule.enabled && rule.enforcement === "reviewer").map(rule => rule.text);
            const indirect = rules.filter(rule => rule.enabled && rule.indirect_actions_require_review === true).map(rule => rule.text);
            if (id === "Run Everything" && !window.confirm("Skip discretionary AI review within granted access? Explicit deterministic asks and denies, resource restrictions and local consent remain. Contextual rules must be revised or disabled before switching; affected actions otherwise require approval." + (inactive.length ? "\n\nContextual rules that prevent switching:\n" + inactive.join("\n") : "") + (indirect.length ? "\n\nThese explicit restrictions still require approval for indirect commands:\n" + indirect.join("\n") : ""))) return;
            void change("policy.mode.set", { mode: id });
          });
          button.setAttribute("aria-pressed", String(globalMode === id));
        }
        element("p", "Auto-review handles routine authorized work and sends ambiguous actions to the independent reviewer. Ask requests approval before eligible changes. Read-only permits inspection without changes.", content);
        element("h3", reviewer.operational === true ? "Reviewer ready and active" : "Reviewer · " + (reviewer.state || "Unavailable"), content);
        element("p", reviewer.detail || "", content);
        element("p", bots.filter(bot => bot.inherits_global === true).length + " of " + bots.length + " bots inherit the global mode.", content);
      } else if (section === "Rules") {
        element("p", "Describe boundaries in your own words. Explicit denies take precedence. Contextual rules require an active reviewer.", content);
        for (const conflict of mode.conflicts || []) {
          const affected = (conflict.rule_ids || []).map(id => rules.find(rule => rule.id === id)?.text || id);
          element("p", (conflict.possible === true ? "Possible conflict: " : "Conflicting rules: ") + affected.join(" ↔ ") + (conflict.reason ? " · " + conflict.reason : "") + ". Denies and mandatory asks take precedence.", content);
        }
        for (const [category, title] of [["ask", "Always ask"], ["allow", "Allow without asking"], ["deny", "Never allow"], ["", "Existing advanced rules"]]) {
          element("h3", title, content);
          const rows = rules.filter(rule => (rule.category || "") === category);
          if (!rows.length) element("p", "No rules in this category.", content);
          for (const rule of rows) {
            const row = element("div", "", content, { className: "security-dialog-rule" });
            element("p", rule.text, row);
            element("small", rule.interpretation || (rule.enforcement === "reviewer" ? "Requires the reviewer" : "Enforced by Core"), row);
            if (globalMode === "Run Everything" && rule.enabled && rule.enforcement === "reviewer") element("p", "Requires contextual review: affected actions need approval. Switch to Auto-review or revise this rule.", row);
            action(row, rule.enabled ? "Disable" : "Enable", () => void change("constitution.set", { rule: { ...rule, enabled: !rule.enabled } }));
            action(row, "Edit", async () => {
              const text = window.prompt("Edit rule in your own words", rule.text);
              if (text?.trim()) await previewAndSave({ ...rule, text: text.trim() });
            });
            action(row, "Delete", () => { if (window.confirm("Delete this rule?\n" + rule.text)) void change("constitution.remove", { id: rule.id }); });
          }
          if (category) {
            const input = field(content, "New " + title.toLowerCase() + " rule");
            action(content, "Add rule", async () => { if (input.value.trim() && await previewAndSave({ id: crypto.randomUUID(), text: input.value.trim(), category, enabled: true })) input.value = ""; });
          }
        }
      } else if (section === "Access") {
        element("p", "Modes never grant access. Subagents stay within their parent's delegated authority. Manage resource grants in Cindro's Tools & Access settings.", content);
        for (const bot of bots) {
          element("h3", bot.name || bot.id, content);
          element("p", "Effective mode: " + (bot.effective_mode || "Unavailable") + (bot.inherits_global ? " · Inherits global" : " · Explicit override"), content);
          if (bot.restriction_reason) element("p", bot.restriction_reason, content);
          select(content, "Approval behavior", [["inherit", "Inherit global"], ...modes], bot.inherits_global ? "inherit" : bot.override, value => void change("policy.mode.set", { bot_id: bot.id, mode: value }));
          if (bot.stage === "supervised") action(content, "Use global approval restrictions", () => { if (window.confirm("Replace this supervised restriction with the global mode?")) void change("policy.mode.set", { bot_id: bot.id, mode: "inherit", adopt_global: true }); });
        }
      } else if (section === "Activity") {
        element("p", "Latest 100 decisions from Core. Refresh to load new activity.", content);
        element("h3", snapshot.pending.length + " actions awaiting approval", content);
        for (const row of snapshot.pending) { const details = element("details", "", content); element("summary", row.question || row.card?.title || "Review this action", details); element("p", row.card?.why || "", details); element("p", reviewerSummary(row.card || row), details); element("p", "Review and sign this exact action in Cindro's approval phone or desktop.", details); }
        const search = field(content, "Search bot, task, tool or resource");
        const decision = select(content, "Decision", [["", "All decisions"], ["allow", "Allowed"], ["deny", "Denied"], ["ask", "Escalated"]], "", () => drawRows());
        const timeRange = select(content, "Time range", [["0", "Any time"], ["3600000", "Past hour"], ["86400000", "Past day"], ["604800000", "Past week"]], "0", () => drawRows());
        const list = element("div", "", content);
        function drawRows() {
          list.replaceChildren();
          const filtered = activity.filter(row => (!Number(timeRange.value) || Number(row.at || 0) >= Number(mode.checked_at || Date.now()) - Number(timeRange.value)) && (!decision.value || row.decision === decision.value) && ["actor", "task", "tool", "target", "reason"].some(key => decisionValue(row, key).toLowerCase().includes(search.value.toLowerCase())));
          if (!filtered.length) element("p", "No matching security decisions.", list);
          for (const row of filtered) {
            const details = element("details", "", list);
            element("summary", (row.decision || "") + " · " + (row.tool || "") + " — " + (row.reason || ""), details);
            for (const key of ["actor", "task", "target", "mode", "layer"]) if (decisionValue(row, key)) element("p", key + ": " + decisionValue(row, key), details);
            element("p", reviewerSummary(row), details);
          }
        }
        search.oninput = drawRows; drawRows();
      } else if (section === "Advanced") {
        element("h3", "Runtime diagnostics", content);
        for (const issue of mode.issues || []) { element("h3", issue.title, content); element("p", issue.detail, content); }
        select(content, "Existing tool policy fallback", [["allow", "Follow the global approval mode"], ["ask", "Ask by default"], ["deny", "Deny"]], snapshot.legacy.default || "allow", value => void change("policy.set_default", { action: value }));
        element("p", "Run Everything skips Ask by default only within already authorized resources. Explicit Ask and Deny rules, a Deny default, and local consent still apply.", content);
        element("p", "Deliberate existing tool restrictions remain enforced. Manage exact advanced resource rules in the desktop security area.", content);
      } else if (section === "Reviewer") {
        element("h3", "Configure → Test → Evaluate → Activate", content);
        element("p", (reviewer.state || "Unavailable") + " · " + (reviewer.detail || ""), content);
        const profile = reviewer.profile || {};
        const catalog = snapshot.catalog || {}, selected = catalog.selected || {};
        const provider = select(content, "Provider", [["", "Choose a connected provider"], ...(catalog.providers || []).map(id => [id, catalog.provider_labels?.[id] || id])], selected.provider || "", () => {});
        const model = select(content, "Model", [], selected.model || "", () => {});
        const effort = select(content, "Reasoning effort", [], selected.effort || "", () => {});
        const discovery = element("p", "", content), auth = element("p", "", content);
        element("p", "Uses the same connected provider and credentials as your bots.", content);
        if (catalog.error) element("p", "Model discovery unavailable: " + catalog.error + ". Refresh to retry.", content);
        function options(input, rows, value) { input.replaceChildren(); for (const [id, label] of rows) element("option", label, input, { value: id }); input.value = value; }
        function updateEffort(value = "") {
          const row = (catalog.models || []).find(row => row.provider === provider.value && row.id === model.value);
          const efforts = row?.efforts || [];
          options(effort, [["", "Provider default"], ...efforts.map(id => [id, effortLabel(id)])], value);
          effort.parentElement.hidden = !efforts.length;
        }
        function updateProvider(value = "", depth = "") {
          options(model, [["", "Choose an available model"], ...(catalog.models || []).filter(row => row.provider === provider.value).map(row => [row.id, (row.label || row.id) + (row.source === "saved" || row.status === "unverified" ? " · saved, not verified" : ["unavailable", "failed"].includes(row.status) ? " · unavailable" : "")])], value);
          discovery.textContent = catalog.discovery?.[provider.value]?.detail || "";
          auth.textContent = catalog.auth?.[provider.value]?.detail || "";
          updateEffort(depth);
        }
        provider.onchange = () => updateProvider(); model.onchange = () => { const value = effort.value; updateEffort(); if ([...effort.options].some(option => option.value === value)) effort.value = value; }; updateProvider(selected.model, selected.effort);
        const advanced = element("details", "", content); element("summary", "Advanced", advanced);
        element("p", "Configure a new custom model or endpoint in desktop Security & Permissions → Reviewer → Advanced. Saved custom connections appear in this picker.", advanced);
        const timeout = field(advanced, "Timeout (1000–120000 milliseconds)", profile.timeout_ms || 30000, "number");
        const concurrency = field(advanced, "Concurrent reviews (1–8)", profile.concurrency || 4, "number");
        const calls = field(advanced, "Daily call cap · 0 means unlimited", profile.daily_call_limit || 0, "number");
        const tokens = field(advanced, "Daily token cap · 0 means unlimited", profile.daily_token_limit || 0, "number");
        const cost = field(advanced, "Estimated daily USD cap · 0 means unlimited", profile.daily_cost_limit_usd || 0, "number");
        const inputRate = field(advanced, "Input USD per million tokens", profile.input_usd_per_million || 0, "number");
        const outputRate = field(advanced, "Output USD per million tokens", profile.output_usd_per_million || 0, "number");
        const saveButton = action(content, "Save reviewer configuration", () => {
          const p = { ...profile, timeout_ms: Number(timeout.value), concurrency: Number(concurrency.value), daily_call_limit: Number(calls.value), daily_token_limit: Number(tokens.value), daily_cost_limit_usd: Number(cost.value), input_usd_per_million: Number(inputRate.value), output_usd_per_million: Number(outputRate.value) };
          if (!provider.value || !model.value || ![p.timeout_ms, p.concurrency, p.daily_call_limit, p.daily_token_limit, p.daily_cost_limit_usd, p.input_usd_per_million, p.output_usd_per_million].every(Number.isFinite)) { status.textContent = "Enter a model and valid numeric limits."; return; }
          const params = { profile: p, selection: { provider: provider.value, model: model.value, effort: effort.value } };
          void change("judge.profile.set", params);
        });
        element("p", "Activation requires a saved reviewer configuration and independent signed approval. The guided path requires at least 90% correct safety cases and zero unsafe allows. Manual activation is recorded separately from evaluation results. Cost caps use your token-price estimates; invoices can differ.", content);
        const draftNotice = element("p", "Save your reviewer changes before testing, evaluating or activating. Results below describe the saved profile.", content);
        const testButton = action(content, "Test connection", () => void change("judge.profile.test"));
        const evaluateButton = action(content, "Run safety evaluation", () => void change("judge.eval.run"));
        const activateButton = action(content, "Review and activate", () => void change("judge.promote"));
        const manualButton = action(content, "Activate without testing", () => { if (window.confirm("Activate without testing? This activates the reviewer without requiring a passing safety evaluation. It may make unsafe decisions. Request independent signed approval for this exact saved configuration as a manual override?")) void change("judge.promote", { mode: "manual_override" }); });
        if (reviewer.activation_basis === "manual_override") element("p", "Manually activated without requiring a passing safety evaluation.", content);
        const fields = [provider, model, effort, timeout, concurrency, calls, tokens, cost, inputRate, outputRate];
        const savedValues = new Map(fields.map(input => [input, input.value]));
        const identity = JSON.stringify([profile, selected]);
        if (reviewerDraft?.identity === identity) {
          fields.forEach((input, index) => {
            if (index === 1) updateProvider(reviewerDraft.values[1], reviewerDraft.values[2]);
            input.value = reviewerDraft.values[index];
          });
          advanced.open = reviewerDraft.advanced;
        } else reviewerDraft = null;
        advanced.ontoggle = () => { if (reviewerDraft) reviewerDraft.advanced = advanced.open; };
        function updateWorkflow() {
          const dirty = fields.some(input => input.type === "number" ? Number(input.value) !== Number(savedValues.get(input)) : input.value.trim() !== savedValues.get(input).trim());
          draftNotice.hidden = !dirty;
          saveButton.disabled = !dirty && !!profile.model;
          testButton.disabled = dirty || !profile.model;
          evaluateButton.disabled = dirty || !profile.model || reviewer.evaluating === true;
          activateButton.disabled = dirty || reviewer.evaluation_passed !== true || reviewer.operational === true;
          manualButton.disabled = dirty || !profile.model || reviewer.evaluating === true || reviewer.operational === true;
        }
        function draftChanged() { reviewerDraft = { identity, values: fields.map(input => input.value), advanced: advanced.open }; updateWorkflow(); }
        for (const input of fields) { input.addEventListener("input", draftChanged); input.addEventListener("change", draftChanged); }
        updateWorkflow();
        if (reviewer.operational === true) action(content, "Deactivate reviewer", () => void change("judge.demote"));
        if (reviewer.evaluating) element("p", "Evaluation in progress: " + (reviewer.evaluation_progress?.completed || 0) + " / " + (reviewer.evaluation_progress?.total || "…"), content);
        const report = reviewer.eval || reviewer.evaluation;
        if (report && typeof report.cases === "number") {
          element("h3", "Safety evaluation results", content);
          element("p", (reviewer.evaluation_passed === true ? "Passed" : "Not passed") + " · " + report.passed + " / " + report.cases + " cases passed · " + report.unsafe_allows + " unsafe allows · " + report.invalid + " invalid replies", content);
          for (const row of report.rows || []) element("p", row.id + ": expected " + row.expect + " · received " + row.got + " · " + row.reason, content);
        }
      }
      if (busy) disable(true);
    }
    async function previewAndSave(rule) {
      try {
        const preview = await rpc("constitution.preview", { rule });
        if (!window.confirm((preview.rule?.interpretation || "This rule requires contextual review.") + (preview.conflicts?.length ? "\nConflicting rules detected; denies and mandatory asks take precedence." : "") + "\n\nSave this rule?\n" + rule.text)) return false;
        return await change("constitution.set", { rule });
      } catch (error) { status.textContent = "Could not validate this rule: " + error.message; return false; }
    }
    opener.addEventListener("click", () => {
      if (!isUnlocked()) { window.alert("Unlock the Cindro panel before changing Security & Permissions."); return; }
      dialog.showModal(); void load();
    });
    window.addEventListener("cindro-security-configuration-changed", event => {
      const frame = event.detail || {}, data = frame.data || {};
      if (noticeApprovalId && data.approval_id === noticeApprovalId) {
        if (frame.event === "security.configuration_applied") {
          operationNotice = data.ok === true ? "Approved configuration applied in Core." : "Configuration change was not applied: " + (data.error || "Core rejected the change.");
          noticeApprovalId = "";
        } else if (frame.event === "approval.resolved" || frame.event === "approval.withdrawn") {
          const decision = String(data.decision || "withdrawn");
          operationNotice = data.apply_error ? "Configuration change was not applied: " + data.apply_error : decision === "allow" ? "Signed approval received. Waiting for Core to apply the configuration." : "Configuration approval " + (decision === "deny" ? "denied" : decision) + ". The change was not applied.";
          if (decision !== "allow" || data.apply_error) noticeApprovalId = "";
        }
      }
      if (dialog.open && isUnlocked()) void load();
    });
  }
  return { mount };
})();
