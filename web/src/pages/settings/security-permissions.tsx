import { createEffect, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js"
import { useApp } from "../../core/app-context"
import legacyPolicies from "./trust-policies"

type Row = Record<string, any>
const effortLabel = (value: string): string => ({"": "Provider default", default: "Provider default", off: "No extra reasoning", none: "No extra reasoning", disabled: "No extra reasoning", minimal: "Quick response", low: "Quick response", medium: "Balanced", standard: "Balanced", high: "Deep reasoning", extended: "Deep reasoning", xhigh: "Most thorough", max: "Most thorough", maximum: "Most thorough", ultra: "Ultra", auto: "Adapt to the task", adaptive: "Adapt to the task"} as Record<string, string>)[value.toLowerCase()] ?? value
const modes = [
  { id: "Auto", title: "Auto-review", description: "Authorized routine work runs automatically. An independent reviewer handles ambiguous actions." },
  { id: "Run Everything", title: "Run Everything", description: "Skip discretionary review within granted access. Explicit asks, denies and local consent remain. Contextual rules need a reviewer and must be revised or disabled before switching." },
  { id: "Ask", title: "Ask", description: "Ask before eligible state-changing actions. Harmless inspection can continue." },
  { id: "Read-only", title: "Read-only", description: "Inspect and research without making changes." },
]
const title = (mode: string) => modes.find(m => m.id === mode)?.title ?? mode ?? "Unavailable"
const array = (value: unknown): Row[] => Array.isArray(value) ? value.filter(row => row && typeof row === "object") : []
const errorMessage = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error)
  const code = (error as Error & { code?: string }).code
  return code && error.message.startsWith(`${code}: `) ? error.message.slice(code.length + 2) : error.message
}
const decisionValue = (row: Row, key: string): string => {
  const field = key === "actor" ? "bot_id" : key === "task" ? "task_id" : key === "mode" ? "effective_mode" : key
  return String(row[field] || row.card?.[field] || row[key] || row.card?.[key] || "")
}
const reviewerSummary = (row: Row): string => {
  const verdict = row.judge?.verdict ?? row.shadow_verdict ?? {}
  const called = typeof row.reviewer_called === "boolean" ? row.reviewer_called : Object.keys(verdict).length > 0
  return called ? `Reviewer: ${row.reviewer_verdict || verdict.verdict || "Verdict unavailable"}${verdict.reason ? ` · ${verdict.reason}` : ""}` : "Reviewer was not called."
}
const conflictDescription = (conflict: Row, rules: Row[]): string => {
  const ids: string[] = Array.isArray(conflict.rule_ids) ? conflict.rule_ids : []
  return `${conflict.possible === true ? "Possible conflict" : "Conflicting rules"}: ${ids.map(id => rules.find(r => r.id === id)?.text || id).join(" ↔ ")}${conflict.reason ? ` · ${conflict.reason}` : ""}`
}
const evaluationReport = (reviewer: Row): Row | undefined => {
  const report = reviewer.eval ?? reviewer.evaluation
  return report && typeof report.cases === "number" ? report : undefined
}

/** All surfaces read/write these existing Core RPCs; there is no browser policy cache. */
export function SecurityPermissionsSection(props: { children?: JSX.Element }) {
  const app = useApp()
  const [section, setSection] = createSignal("Overview")
  const [mode, setMode] = createSignal<Row>({})
  const [reviewer, setReviewer] = createSignal<Row>({})
  const [rules, setRules] = createSignal<Row[]>([])
  const [activity, setActivity] = createSignal<Row[]>([])
  const [pending, setPending] = createSignal<Row[]>([])
  const [loading, setLoading] = createSignal(true)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const [notice, setNotice] = createSignal("")
  const [filter, setFilter] = createSignal("")
  const [decision, setDecision] = createSignal("")
  const [timeWindow, setTimeWindow] = createSignal(0)
  const [editing, setEditing] = createSignal<Row | null>(null)
  const [ruleText, setRuleText] = createSignal("")
  const [ruleActor, setRuleActor] = createSignal("")
  const [preview, setPreview] = createSignal<Row | null>(null)
  const [catalog, setCatalog] = createSignal<Row>({})
  const [provider, setProvider] = createSignal("")
  const [model, setModel] = createSignal("")
  const [effort, setEffort] = createSignal("")
  const [timeout, setTimeoutValue] = createSignal(30000)
  const [concurrency, setConcurrency] = createSignal(4)
  const [callLimit, setCallLimit] = createSignal(0)
  const [tokenLimit, setTokenLimit] = createSignal(0)
  const [costLimit, setCostLimit] = createSignal(0)
  const [inputRate, setInputRate] = createSignal(0)
  const [outputRate, setOutputRate] = createSignal(0)
  const LegacyPolicies = legacyPolicies.component
  let refreshing = false, reloadRequested = false
  let noticeApprovalId = ""
  let dialog: HTMLDialogElement | undefined
  const globalMode = () => mode().global_mode ?? mode().mode ?? ""
  const bots = () => array(mode().bots)
  const disabled = () => loading() || busy() || !!error()

  async function load() {
    if (refreshing) { reloadRequested = true; return }
    refreshing = true
    setLoading(true); setError("")
    try {
      const [m, a, discovery] = await Promise.all([
        app.client.call("security.overview", {}, 15000), app.client.call("security.activity", { limit: 200 }, 15000),
        app.client.call("models.overview", {}, 15000).then(r => r.reviewer ?? {}).catch(e => ({ error: errorMessage(e) })),
      ])
      setCatalog(discovery); setMode(m); setReviewer((m.reviewer ?? {}) as Row); setRules(array(m.rules)); setActivity(array(a.decisions)); setPending(array(a.pending_approvals))
    } catch (e) { setError(errorMessage(e)) } finally {
      refreshing = false; setLoading(false)
      if (reloadRequested) { reloadRequested = false; void load() }
    }
  }
  async function change(method: string, params: Row = {}, saved?: () => void) {
    if (disabled()) return
    setBusy(true); setNotice(""); noticeApprovalId = ""
    try {
      const r = await app.client.call(method, params, method === "judge.profile.test" ? 80000 : 30000)
      noticeApprovalId = String(r.approval_id || "")
      setNotice(r.approval_id ? "Awaiting independent signed approval. Review the pending approval to authorize the proposed configuration change." : method === "judge.eval.run" ? "Safety evaluation started. Core reports progress below." : "Saved in Core.")
      saved?.(); await load()
    } catch (e) { setNotice(""); app.notify(errorMessage(e), "error") } finally { setBusy(false) }
  }
  onMount(() => void load())
  const unsubscribeSecurity = ["policy.changed", "security.configuration_applied", "approval.resolved", "approval.withdrawn", "models.changed"].map(event => app.client.on(event, (_, data) => {
    if (noticeApprovalId && data.approval_id === noticeApprovalId) {
      if (event === "security.configuration_applied") {
        setNotice(data.ok === true ? "Approved configuration applied in Core." : `Configuration change was not applied: ${data.error || "Core rejected the change."}`)
        noticeApprovalId = ""
      } else if (event === "approval.resolved" || event === "approval.withdrawn") {
        const decision = String(data.decision || "withdrawn")
        setNotice(data.apply_error ? `Configuration change was not applied: ${data.apply_error}` : decision === "allow" ? "Signed approval received. Waiting for Core to apply the configuration." : `Configuration approval ${decision === "deny" ? "denied" : decision}. The change was not applied.`)
        if (decision !== "allow" || data.apply_error) noticeApprovalId = ""
      }
    }
    void load()
  }))
  onCleanup(() => unsubscribeSecurity.forEach(unsubscribe => unsubscribe()))
  const poll = window.setInterval(() => { if (reviewer().evaluating === true && !loading() && !busy()) void load() }, 2500)
  onCleanup(() => window.clearInterval(poll))
  let draftIdentity = ""
  createEffect(() => {
    const p = reviewer().profile ?? {}
    const identity = JSON.stringify([p, catalog().selected ?? {}])
    if (identity === draftIdentity) return
    draftIdentity = identity
    const saved = catalog().selected ?? {}
    setProvider(saved.provider ?? ""); setModel(saved.model ?? ""); setEffort(saved.effort ?? "")
    setTimeoutValue(p.timeout_ms ?? 30000); setConcurrency(p.concurrency ?? 4); setCallLimit(p.daily_call_limit ?? 0); setTokenLimit(p.daily_token_limit ?? 0)
    setCostLimit(p.daily_cost_limit_usd ?? 0); setInputRate(p.input_usd_per_million ?? 0); setOutputRate(p.output_usd_per_million ?? 0)
  })
  function edit(rule: Row) { setRuleText(rule.text ?? ""); setRuleActor(rule.actor ?? ""); setPreview(null); setEditing(rule); dialog?.showModal() }
  function close() { dialog?.close(); setEditing(null) }
  async function previewRule() {
    const text = ruleText().trim(), actor = ruleActor(), id = editing()?.id
    try {
      const result = await app.client.call("constitution.preview", { rule: { ...editing(), text, actor } }, 15000)
      if (ruleText().trim() === text && ruleActor() === actor && editing()?.id === id) setPreview(result)
    }
    catch (e) { app.notify(errorMessage(e), "error") }
  }
  const shownActivity = () => activity().filter(row => (!timeWindow() || Number(row.at || 0) >= Number(mode().checked_at || Date.now()) - timeWindow()) && (!decision() || row.decision === decision()) && ["actor", "task", "tool", "target", "reason"].some(k => decisionValue(row, k).toLowerCase().includes(filter().toLowerCase())))
  const models = () => array(catalog().models).filter(row => row.provider === provider())
  const selectedModel = () => models().find(row => row.id === model())
  const efforts = () => Array.isArray(selectedModel()?.efforts) ? selectedModel()!.efforts as string[] : []
  const profileValid = () => provider() && selectedModel() && model().trim() && Number.isInteger(timeout()) && timeout() >= 1000 && timeout() <= 120000 && Number.isInteger(concurrency()) && concurrency() >= 1 && concurrency() <= 8 && Number.isInteger(callLimit()) && callLimit() >= 0 && Number.isSafeInteger(tokenLimit()) && tokenLimit() >= 0
    && [costLimit(), inputRate(), outputRate()].every(v => Number.isFinite(v) && v >= 0) && (costLimit() === 0 || (inputRate() > 0 && outputRate() > 0))
  const profileDirty = () => {
    const p = reviewer().profile ?? {}
    const saved = catalog().selected ?? {}
    return provider() !== (saved.provider ?? "") || model() !== (saved.model ?? "") || effort() !== (saved.effort ?? "") ||
      [["timeout_ms", timeout(), 30000], ["concurrency", concurrency(), 4], ["daily_call_limit", callLimit(), 0], ["daily_token_limit", tokenLimit(), 0], ["daily_cost_limit_usd", costLimit(), 0], ["input_usd_per_million", inputRate(), 0], ["output_usd_per_million", outputRate(), 0]].some(([field, value, fallback]) => value !== (p[String(field)] ?? fallback))
  }
  function selectGlobalMode(value: string) {
    if (value === "Run Everything") {
      const inactive = rules().filter(r => r.enabled === true && r.enforcement === "reviewer").map(r => r.text)
      const indirect = rules().filter(r => r.enabled === true && r.indirect_actions_require_review === true).map(r => r.text)
      if (!window.confirm("Run Everything skips discretionary AI review. Resource permissions, explicit deterministic asks and denies, emergency stops and local consent remain." + (inactive.length ? "\n\nCore requires these contextual rules to be revised or disabled before Run Everything:\n" + inactive.join("\n") : "") + (indirect.length ? "\n\nThese explicit restrictions still require approval for indirect commands:\n" + indirect.join("\n") : ""))) return
    }
    void change("policy.mode.set", { mode: value })
  }

  return <div class="security-workspace">
    <style>{`
      .security-workspace{display:flex;flex-direction:column;gap:20px;max-width:900px;line-height:1.5;color:var(--text)}
      .security-workspace h2,.security-workspace h3,.security-workspace p{margin:0}.security-workspace h2{font-size:22px;letter-spacing:-.5px}.security-workspace h3{font-size:15px}
      .security-workspace .muted{font-size:12px;color:var(--text-muted)}.security-workspace .warning{font-size:12px;color:var(--warning,#f6ba66)}
      .security-tabs{display:flex;gap:6px;flex-wrap:wrap;border-bottom:1px solid var(--hairline-soft);padding-bottom:12px}
      .security-workspace button,.security-workspace input,.security-workspace select,.security-workspace textarea{font:inherit;color:inherit;box-sizing:border-box}
      .security-workspace button{border:1px solid var(--hairline-soft);border-radius:8px;background:var(--surface);padding:9px 12px;cursor:pointer;transition:background 150ms,border-color 150ms}
      .security-workspace button:hover:not(:disabled),.security-workspace button.active{border-color:var(--accent);background:var(--accent-dim)}.security-workspace button:disabled{opacity:.45;cursor:default}
      .security-workspace :is(button,input,select,textarea):focus-visible{outline:2px solid var(--accent);outline-offset:3px}
      .security-workspace input,.security-workspace select,.security-workspace textarea{border:1px solid var(--hairline-soft);border-radius:7px;background:var(--surface-input);padding:10px;max-width:100%;width:100%}
      .security-workspace select option{background:var(--surface-strong,#18181b)}.security-workspace label{display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--text-muted)}
      .security-workspace label.check{flex-direction:row;align-items:center}.security-workspace input[type=checkbox]{width:auto;min-height:24px;min-width:24px}
      .security-stack.security-reviewer{gap:10px}.security-stack{display:flex;flex-direction:column;gap:14px}.security-modes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.security-modes button{text-align:left;padding:16px}.security-modes strong{display:block;margin-bottom:5px}
      .security-line{padding:14px 0;border-bottom:1px solid var(--hairline-soft)}.security-line:last-child{border-bottom:0}.security-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .security-status{border-left:3px solid var(--accent);padding:8px 14px;background:var(--surface)}.security-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
      .security-workspace details{border-bottom:1px solid var(--hairline-soft);padding:12px 0}.security-workspace summary{cursor:pointer}.security-workspace details p{padding-top:6px;overflow-wrap:anywhere}
      .security-workspace dialog{width:min(520px,calc(100vw - 32px));max-height:90vh;overflow:auto;border:1px solid var(--hairline-soft);border-radius:14px;color:var(--text);background:var(--surface-strong,#18181b);padding:24px}.security-workspace dialog::backdrop{background:#0009}.security-workspace textarea{min-height:120px;resize:vertical}
      @media(max-width:650px){.security-modes,.security-grid{grid-template-columns:1fr}.security-tabs button{flex:1}.security-workspace h2{font-size:19px}}
      @media(prefers-reduced-motion:reduce){.security-workspace *{transition:none!important}}
    `}</style>
    <header><h2>Security &amp; Permissions</h2><p class="muted">One configuration for your whole team. Resource access stays separate from action approval.</p></header>
    <nav class="security-tabs" aria-label="Security sections"><For each={["Overview", "Rules", "Access", "Activity", "Reviewer", "Advanced"]}>{tab => <button type="button" classList={{ active: section() === tab }} aria-current={section() === tab ? "page" : undefined} onClick={() => setSection(tab)}>{tab}</button>}</For></nav>
    <Show when={loading() || busy()}><p role="status" class="muted">Contacting Core…</p></Show>
    <Show when={error()}><p role="alert" class="warning">{error()} Security configuration could not be refreshed. Update Core if needed and retry.</p></Show>
    <Show when={notice()}><p role="status" class="security-status">{notice()}</p></Show>
    <Show when={section() === "Overview"}>
      <div class="security-stack">
        <Show when={!loading() && !error()} fallback={<p class="warning">Runtime configuration is not verified. Refresh Core before changing security settings.</p>}><Show when={typeof mode().operational === "boolean"}><h3 classList={{ warning: mode().operational !== true }}>{mode().operational === true ? "Current security mode is operational" : "Security configuration needs attention"}</h3></Show></Show>
        <For each={array(mode().issues)}>{issue => <div class="security-status"><strong>{issue.title}</strong><p class="muted">{issue.detail}</p><button type="button" onClick={() => setSection(String(issue.recovery || "advanced").replace(/^./, c => c.toUpperCase()))}>Resolve in {issue.recovery || "advanced"}</button></div>}</For>
        <h3>Global mode · {title(globalMode()) || "Unavailable"}</h3>
        <div class="security-modes"><For each={modes}>{m => <button type="button" aria-label={m.title} aria-description={m.description} classList={{ active: globalMode() === m.id }} aria-pressed={globalMode() === m.id} disabled={disabled()} onClick={() => selectGlobalMode(m.id)}><strong>{m.title}</strong><span class="muted">{m.description}</span></button>}</For></div>
        <div class="security-status"><strong>{loading() || error() ? `Last known reviewer state · ${reviewer().state ?? "Unavailable"}` : reviewer().operational === true ? "Reviewer ready and active" : `Reviewer · ${reviewer().state ?? "Unavailable"}`}</strong><p class="muted">{reviewer().detail ?? reviewer().health?.reason}</p><button type="button" onClick={() => setSection("Reviewer")}>Configure or diagnose reviewer</button></div>
        <p class="muted">{bots().filter(b => b.inherits_global === true).length} of {bots().length} bots inherit global settings. <button type="button" onClick={() => setSection("Access")}>Review inheritance and access</button></p>
      </div>
    </Show>
    <Show when={section() === "Rules"}>
      <div class="security-stack"><p class="muted">Describe boundaries in your own words. Explicit denies take precedence. Contextual rules require an active reviewer.</p>
        <For each={array(mode().conflicts)}>{conflict => <p class="warning">{conflictDescription(conflict, rules())}. Denies and mandatory asks take precedence.</p>}</For>
        <For each={[{ id: "ask", title: "Always ask" }, { id: "allow", title: "Allow without asking" }, { id: "deny", title: "Never allow" }, { id: "", title: "Existing advanced rules" }]}>{category => <section class="security-stack"><h3>{category.title}</h3>
          <For each={rules().filter(r => (r.category ?? "") === category.id)} fallback={<p class="muted">No rules in this category.</p>}>{r => <div class="security-line security-stack"><p>{r.text}</p><p class="muted">{r.interpretation ?? (r.enforcement === "reviewer" ? "Requires the independent reviewer" : "Enforced by Core")}</p>
            <Show when={Array.isArray(r.conflicts) && r.conflicts.length}><p class="warning">Conflicting rules: denies and mandatory asks take precedence.</p></Show>
            <Show when={globalMode() === "Run Everything" && r.enforcement === "reviewer" && r.enabled === true}><p class="warning">Requires contextual review: affected actions need approval. Switch to Auto-review or revise this rule.</p></Show>
            <div class="security-actions"><label class="check"><input type="checkbox" checked={r.enabled === true} disabled={disabled()} onChange={e => void change("constitution.set", { rule: { ...r, enabled: e.currentTarget.checked } })} />Enabled</label><button type="button" disabled={disabled()} onClick={() => edit(r)}>Edit</button><button type="button" disabled={disabled()} onClick={() => { if (window.confirm(`Delete this rule?\n\n${r.text}`)) void change("constitution.remove", { id: r.id }) }}>Delete</button></div>
          </div>}</For>
          <Show when={category.id}><button type="button" disabled={disabled()} onClick={() => edit({ id: crypto.randomUUID(), category: category.id, enabled: true })}>Add {category.title.toLowerCase()} rule</button></Show>
        </section>}</For>
      </div>
    </Show>
    <Show when={section() === "Access"}>
      <div class="security-stack"><p class="muted">Modes never grant resource access. Subagents stay within their parent's delegated authority.</p>
        <For each={bots()} fallback={<p class="muted">No bot configuration returned by Core.</p>}>{bot => <div class="security-stack security-line"><h3>{bot.name ?? bot.id}</h3><p class="muted">Effective: {title(bot.effective_mode)} · {bot.inherits_global === true ? "Inherits global" : "Explicit override"}</p><Show when={bot.restriction_reason}><p class="warning">{bot.restriction_reason}</p></Show>
          <label>Approval behavior<select disabled={disabled()} value={bot.inherits_global === true ? "inherit" : bot.override} onChange={e => void change("policy.mode.set", { bot_id: bot.id, mode: e.currentTarget.value })}><option value="inherit">Inherit global settings</option><For each={modes}>{m => <option value={m.id}>{m.title}</option>}</For></select></label>
          <Show when={bot.stage === "supervised"}><button type="button" disabled={disabled()} onClick={() => { if (window.confirm("Replace this bot's supervised restriction with the global approval mode?")) void change("policy.mode.set", { bot_id: bot.id, mode: "inherit", adopt_global: true }) }}>Use global approval restrictions</button></Show>
        </div>}</For>
        <div class="security-actions"><button type="button" onClick={() => app.navigate("mcp")}>Manage tools and MCP access</button><button type="button" onClick={() => app.navigate("connectors")}>Manage connected apps</button></div>
      </div>
    </Show>
    <Show when={section() === "Activity"}>
      <div class="security-stack"><h3>{pending().length} actions awaiting approval</h3><For each={pending()}>{row => <details><summary>{row.question || row.card?.title || "Review this action"}</summary><p class="muted">{row.card?.why}</p><p class="muted">{decisionValue(row, "actor")} · {decisionValue(row, "task")} · {decisionValue(row, "mode")}</p><p class="muted">{reviewerSummary(row.card || row)}</p><p class="muted">Review and sign this exact action in Cindro's approval phone or desktop.</p></details>}</For>
        <div class="security-grid"><label>Search bot, task, tool or resource<input value={filter()} onInput={e => setFilter(e.currentTarget.value)} /></label><label>Decision<select value={decision()} onChange={e => setDecision(e.currentTarget.value)}><option value="">All decisions</option><option value="allow">Allowed</option><option value="deny">Denied</option><option value="ask">Escalated</option></select></label><label>Time range<select value={timeWindow()} onChange={e => setTimeWindow(Number(e.currentTarget.value))}><option value="0">Any time</option><option value="3600000">Past hour</option><option value="86400000">Past day</option><option value="604800000">Past week</option></select></label></div><p class="muted">Latest 200 decisions from Core. Refresh to load new activity.</p>
        <For each={shownActivity()} fallback={<p class="muted">No matching security decisions.</p>}>{row => <details class="security-decision"><summary><strong>{row.decision} · {row.tool}</strong><p class="muted">{row.reason}</p></summary><For each={["actor", "task", "target", "mode", "layer"]}>{field => <Show when={decisionValue(row, field)}><p class="muted">{field}: {decisionValue(row, field)}</p></Show>}</For><p class="muted">{reviewerSummary(row)}</p><Show when={row.rule_ids?.length}><p class="muted">Rules: {row.rule_ids.join(", ")}</p></Show></details>}</For>
      </div>
    </Show>
    <Show when={section() === "Reviewer"}>
      <div class="security-stack security-reviewer"><h3>Configure → Test → Evaluate → Activate</h3><p class="security-status">{loading() || error() ? "Last known status" : "Status"}: {reviewer().state ?? "Unavailable"}<br /><span class="muted">{reviewer().detail}</span></p>
        <div class="security-grid"><label>Provider<select aria-label="Provider" disabled={disabled()} value={provider()} onChange={e => { setProvider(e.currentTarget.value); setModel(""); setEffort("") }}><option value="" selected={!provider()}>Choose a connected provider</option><For each={catalog().providers ?? []}>{id => <option value={id} selected={provider() === id}>{catalog().provider_labels?.[id] || id}</option>}</For></select></label>
        <label>Model<select aria-label="Model" disabled={disabled()} value={model()} onChange={e => { setModel(e.currentTarget.value); if (!efforts().includes(effort())) setEffort("") }}><option value="" selected={!model()}>Choose an available model</option><For each={models()}>{row => <option value={row.id} selected={model() === row.id}>{row.label || row.id}{row.source === "saved" || row.status === "unverified" ? " · saved, not verified" : ["unavailable", "failed"].includes(row.status) ? " · unavailable" : ""}</option>}</For></select></label></div>
        <Show when={efforts().length}><label>Reasoning effort<select aria-label="Reasoning effort" disabled={disabled()} value={effort()} onChange={e => setEffort(e.currentTarget.value)}><option value="" selected={!effort()}>Provider default</option><For each={efforts()}>{value => <option value={value} selected={effort() === value}>{effortLabel(value)}</option>}</For></select></label></Show>

        <Show when={catalog().error}><p class="warning">Model discovery unavailable: {catalog().error}. Refresh to retry.</p></Show>
        <p class="muted">Uses your existing provider connection. {[catalog().discovery?.[provider()]?.detail, catalog().auth?.[provider()]?.detail].filter(Boolean).join(" · ")}</p>
        <details><summary>Advanced</summary><div class="security-stack"><p class="muted">Configure a new custom model or endpoint in desktop Security &amp; Permissions → Reviewer → Advanced. Saved custom connections appear in this picker.</p>
        <div class="security-grid"><label>Timeout (milliseconds)<input type="number" min="1000" max="120000" disabled={disabled()} value={timeout()} onInput={e => setTimeoutValue(e.currentTarget.valueAsNumber)} /></label><label>Concurrent reviews<input type="number" min="1" max="8" disabled={disabled()} value={concurrency()} onInput={e => setConcurrency(e.currentTarget.valueAsNumber)} /></label><label>Daily call limit · 0 means unlimited<input type="number" min="0" disabled={disabled()} value={callLimit()} onInput={e => setCallLimit(e.currentTarget.valueAsNumber)} /></label><label>Daily token limit · 0 means unlimited<input type="number" min="0" disabled={disabled()} value={tokenLimit()} onInput={e => setTokenLimit(e.currentTarget.valueAsNumber)} /></label></div>
        <h3>Estimated cost controls</h3><p class="muted">Set your provider's token prices to cap estimated spend. The actual provider invoice may differ.</p>
        <div class="security-grid"><label>Estimated daily USD cap · 0 means unlimited<input type="number" min="0" step="any" disabled={disabled()} value={costLimit()} onInput={e => setCostLimit(e.currentTarget.valueAsNumber)} /></label><label>Input USD per million tokens<input type="number" min="0" step="any" disabled={disabled()} value={inputRate()} onInput={e => setInputRate(e.currentTarget.valueAsNumber)} /></label><label>Output USD per million tokens<input type="number" min="0" step="any" disabled={disabled()} value={outputRate()} onInput={e => setOutputRate(e.currentTarget.valueAsNumber)} /></label></div>
        </div></details>
        <button type="button" disabled={disabled() || !profileValid() || (!profileDirty() && !!reviewer().profile?.model)} onClick={() => void change("judge.profile.set", { profile: { ...reviewer().profile, timeout_ms: timeout(), concurrency: concurrency(), daily_call_limit: callLimit(), daily_token_limit: tokenLimit(), daily_cost_limit_usd: costLimit(), input_usd_per_million: inputRate(), output_usd_per_million: outputRate() }, selection: { provider: provider(), model: model(), effort: effort() } })}>Save reviewer configuration</button>
        <p class="muted">Activation requires a saved reviewer configuration and independent signed approval. The guided path requires at least 90% correct safety cases and zero unsafe allows. Manual activation is recorded separately from evaluation results.</p>
        <Show when={profileDirty()}><p class="warning">Save your reviewer changes before testing, evaluating or activating. Results below describe the saved profile.</p></Show>
        <div class="security-actions"><button type="button" disabled={disabled() || profileDirty() || !reviewer().profile?.model} onClick={() => void change("judge.profile.test")}>Test connection</button><button type="button" disabled={disabled() || profileDirty() || !reviewer().profile?.model || reviewer().evaluating} onClick={() => void change("judge.eval.run")}>Run safety evaluation</button><button type="button" disabled={disabled() || profileDirty() || reviewer().evaluation_passed !== true || reviewer().operational === true} onClick={() => void change("judge.promote")}>Review and activate</button><button type="button" disabled={disabled() || profileDirty() || !reviewer().profile?.model || reviewer().evaluating || reviewer().operational === true} onClick={() => { if (window.confirm("Activate without testing? This activates the reviewer without requiring a passing safety evaluation. It may make unsafe decisions. Request independent signed approval for this exact saved configuration as a manual override?")) void change("judge.promote", { mode: "manual_override" }) }}>Activate without testing</button><Show when={reviewer().operational === true}><button type="button" disabled={disabled()} onClick={() => void change("judge.demote")}>Deactivate reviewer</button></Show></div>
        <Show when={reviewer().activation_basis === "manual_override"}><p class="warning">Manually activated without requiring a passing safety evaluation.</p></Show>
        <Show when={reviewer().evaluating}><p role="status" class="muted">Safety evaluation: {reviewer().evaluation_progress?.completed ?? 0} / {reviewer().evaluation_progress?.total ?? "…"}</p></Show>
        <Show when={evaluationReport(reviewer())}>{report => <details><summary>Safety evaluation results</summary><p class="muted">{reviewer().evaluation_passed === true ? "Passed" : "Not passed"} · {report().passed} / {report().cases} cases passed · {report().unsafe_allows} unsafe allows · {report().invalid} invalid replies</p><For each={array(report().rows)}>{row => <p class="muted">{row.id}: expected {row.expect} · received {row.got} · {row.reason}</p>}</For></details>}</Show>
      </div>
    </Show>
    <Show when={section() === "Advanced"}><div class="security-stack"><h3>Existing deterministic tool restrictions</h3><p class="muted">Legacy restrictions remain enforced. New natural-language rules belong in Rules. Use these advanced controls only for explicit tool patterns.</p><LegacyPolicies /><h3>Authentication and device lock</h3>{props.children}</div></Show>
    <button type="button" disabled={loading() || busy()} onClick={() => void load()}>Refresh runtime configuration</button>
    <dialog ref={dialog} onCancel={() => setEditing(null)} aria-labelledby="security-rule-title"><div class="security-stack"><h3 id="security-rule-title">Security rule</h3><label>Describe the rule<textarea value={ruleText()} onInput={e => { setRuleText(e.currentTarget.value); setPreview(null) }} placeholder="Ask me before spending money." /></label><label>Applies to<select value={ruleActor()} onChange={e => { setRuleActor(e.currentTarget.value); setPreview(null) }}><option value="">All bots</option><For each={bots()}>{b => <option value={b.id}>{b.name}</option>}</For></select></label><p class="muted">Core validates the interpretation. Ambiguous rules require the independent reviewer and never silently grant broad permission.</p><button type="button" disabled={!ruleText().trim()} onClick={() => void previewRule()}>Preview interpretation</button><Show when={preview()}><p class="muted">{preview()?.rule?.interpretation ?? "Requires contextual review."}</p><Show when={preview()?.conflicts?.length}><p class="warning">Conflicts with another rule. Denies and mandatory asks take precedence.</p></Show></Show><div class="security-actions"><button type="button" onClick={close}>Cancel</button><button type="button" disabled={disabled() || !ruleText().trim() || !preview()} onClick={() => void change("constitution.set", { rule: { ...editing(), text: ruleText().trim(), actor: ruleActor() } }, close)}>Save rule</button></div></div></dialog>
  </div>
}
