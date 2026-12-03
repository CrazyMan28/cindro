package com.cindro.app.ui.settings

import com.cindro.app.net.JarvisRepository
import androidx.fragment.app.FragmentActivity
import com.cindro.app.approvals.ApprovalFlow
import com.cindro.app.protocol.SecurityConfiguration
import com.cindro.app.protocol.securityRows
import com.cindro.app.protocol.securityText
import com.cindro.app.protocol.securityBool
import com.cindro.app.protocol.securityObject
import com.google.gson.JsonObject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class SecuritySettingsState(
    val configuration: SecurityConfiguration = SecurityConfiguration(),
    val loading: Boolean = true,
    val saving: Boolean = false,
    val error: String? = null,
    val notice: String? = null,
    val approvals: List<JsonObject> = emptyList(),
    val grants: List<JsonObject> = emptyList(),
    val intents: List<JsonObject> = emptyList(),
    val legacyPolicy: JsonObject = JsonObject(),
    val configurationCurrent: Boolean = false,
    val reviewerCatalog: JsonObject = JsonObject(),
)

/** Thin settings client: only server-acknowledged snapshots change effective state. */
class SecuritySettingsController(private val repo: JarvisRepository, private val scope: CoroutineScope) {
    private val _state = MutableStateFlow(SecuritySettingsState())
    val state = _state.asStateFlow()
    private var refreshing = false

    init {
        scope.launch {
            repo.modelEvents.collect { (event, _) ->
                if (event == "models.changed") {
                    try { val catalog = repo.modelsOverview().securityObject("reviewer"); _state.update { it.copy(reviewerCatalog = catalog) } }
                    catch (e: CancellationException) { throw e }
                    catch (e: Exception) { _state.update { it.copy(reviewerCatalog = JsonObject().apply { addProperty("error", e.message ?: "Model discovery unavailable. Refresh to retry.") }) } }
                }
            }
        }
    }

    fun refresh() = scope.launch { load() }

    fun preview(rule: JsonObject, result: (JsonObject) -> Unit) = scope.launch {
        try { result(repo.securityRequest("constitution.preview", JsonObject().apply { add("rule", rule) }))
        } catch (e: CancellationException) { throw e
        } catch (e: Exception) { _state.update { it.copy(error = e.message ?: "Could not preview this rule.") } }
    }

    fun enrollApprovals(activity: FragmentActivity) = scope.launch {
        if (_state.value.saving || refreshing) return@launch
        _state.update { it.copy(saving = true, notice = null, error = null) }
        try {
            when (val result = ApprovalFlow.enrol(activity, repo)) {
                ApprovalFlow.Outcome.Approved -> _state.update { it.copy(notice = "Signed approval keys registered with Core.") }
                ApprovalFlow.Outcome.Cancelled -> Unit
                is ApprovalFlow.Outcome.Failed -> _state.update { it.copy(error = result.message) }
            }
        } catch (e: CancellationException) { throw e
        } catch (e: Exception) { _state.update { it.copy(error = e.message ?: "Signed approval setup failed.") }
        } finally { _state.update { it.copy(saving = false) } }
    }

    fun respond(activity: FragmentActivity, approval: JsonObject, allow: Boolean) = scope.launch {
        if (_state.value.saving || refreshing) return@launch
        _state.update { it.copy(saving = true, notice = null, error = null) }
        try {
            val result = if (allow) ApprovalFlow.approve(activity, repo, approval.securityText("session_id"), approval.securityText("approval_id"), approval.getAsJsonObject("challenge"), summary = approval.securityText("question"))
                else ApprovalFlow.deny(repo, approval.securityText("session_id"), approval.securityText("approval_id"))
            when (result) {
                ApprovalFlow.Outcome.Approved -> { _state.update { it.copy(notice = if (allow) "Approved in Core." else "Denied in Core.") }; load() }
                ApprovalFlow.Outcome.Cancelled -> Unit
                is ApprovalFlow.Outcome.Failed -> _state.update { it.copy(error = result.message) }
            }
        } catch (e: CancellationException) { throw e
        } catch (e: Exception) { _state.update { it.copy(error = e.message ?: "Core rejected this approval.") }
        } finally { _state.update { it.copy(saving = false) } }
    }

    private suspend fun load() {
        if (refreshing) return
        refreshing = true
        _state.update { it.copy(loading = true, error = null, configurationCurrent = false) }
        try {
            coroutineScope {
                val modes = async { repo.securityRequest("security.overview") }
                val decisions = async { repo.securityRequest("security.activity", JsonObject().apply { addProperty("limit", 200) }) }
                val approvals = async { repo.approvalPending() }
                val grants = async { repo.securityRequest("grants.list") }
                val intents = async { repo.securityRequest("intent.active") }
                val legacy = async { repo.securityRequest("policy.list") }
                val catalog = async { try { repo.modelsOverview().securityObject("reviewer") } catch (e: CancellationException) { throw e } catch (e: Exception) { JsonObject().apply { addProperty("error", e.message ?: "Model discovery unavailable. Retry refresh.") } } }
                val overview = modes.await()
                val snapshot = SecurityConfiguration(overview, overview.securityObject("reviewer"), overview.securityRows("rules"), decisions.await().securityRows("decisions"))
                val pending = approvals.await().securityRows("approvals")
                val standing = grants.await().securityRows("standing")
                val active = intents.await().securityRows("intents")
                val legacyPolicy = legacy.await()
                val discovered = catalog.await()
                _state.update { it.copy(configuration = snapshot, approvals = pending, grants = standing, intents = active, legacyPolicy = legacyPolicy, reviewerCatalog = discovered, configurationCurrent = true) }
            }
        } catch (e: CancellationException) { throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = e.message ?: "Core could not load Security & Permissions. Update Core and retry.") }
        } finally {
            refreshing = false
            _state.update { it.copy(loading = false) }
        }
    }

    /** Called after the surface clears biometric authentication for mutations. */
    fun change(method: String, params: JsonObject = JsonObject(), onSaved: () -> Unit = {}) = scope.launch {
        if (_state.value.saving || refreshing) return@launch
        _state.update { it.copy(saving = true, error = null, notice = null) }
        try {
            val result = repo.securityRequest(method, params)
            val approval = result.securityText("approval_id")
            _state.update { it.copy(notice = if (approval.isNotBlank())
                "Awaiting independent approval. Open the pending approval to authorize the proposed configuration change."
                else if (method == "judge.eval.run") "Safety evaluation started. Results appear here when Core finishes."
                else "Saved in Core.") }
            onSaved()
            load()
            if (method == "judge.eval.run") {
                repeat(120) {
                    delay(2500)
                    load()
                    if (!_state.value.configuration.reviewer.securityBool("evaluating")) return@launch
                }
            }
        } catch (e: CancellationException) { throw e
        } catch (e: Exception) { _state.update { it.copy(error = e.message ?: "Core rejected this change.") }
        } finally { _state.update { it.copy(saving = false) } }
    }
}
