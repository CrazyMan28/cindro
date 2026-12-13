package com.cindro.app.ui.coding

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.net.JarvisRpcException
import com.cindro.app.protocol.ApprovalCardEvent
import com.cindro.app.ui.design.CindroButton
import com.cindro.app.ui.design.CindroChip
import com.cindro.app.ui.design.CindroIcon
import com.cindro.app.ui.design.CindroKind
import com.cindro.app.ui.design.cindroColors
import com.cindro.app.ui.shell.InlineApprovalCard
import com.cindro.app.ui.theme.JarvisPalette
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Settings › Devices: each laptop with its coding agents (Claude Code, Codex, Cursor)
 * from coding.agents: installed + version and signed in. Install and Sign in run on the
 * laptop through Core (coding.install / coding.login), each after your OK on the approval
 * card shown right on the row (docs/CODING_WORKERS.md). Refreshes on coding.changed and
 * devices.changed, and shows coding.install progress on its row.
 */
@Composable
fun DevicesPanel(repo: JarvisRepository, onBack: () -> Unit) {
    val c = cindroColors()
    val connection by repo.connectionState.collectAsState()
    val connected = connection == DeviceClient.State.CONNECTED
    var devices by remember { mutableStateOf<List<CodingDevice>?>(null) }
    var loadError by remember { mutableStateOf("") }
    var reload by remember { mutableStateOf(0) }
    // (device_id, agent) → the latest coding.install push for that row.
    var installs by remember { mutableStateOf<Map<Pair<String, String>, CodingInstall>>(emptyMap()) }
    val approvals by repo.pendingApprovals.collectAsState()
    val scope = rememberCoroutineScope()

    fun note(install: CodingInstall) {
        val key = install.deviceId to install.agent
        installs = installs + (key to mergeCodingInstall(installs[key], install))
    }

    // Install / Sign in: Core asks for your OK (the card appears on the row), then runs it
    // on the laptop. The start reply carries the approval id in case its push came first.
    fun setup(d: CodingDevice, a: CodingAgentInfo, login: Boolean) {
        val action = if (login) "login" else "install"
        note(CodingInstall(d.deviceId, a.agent, "running", action = action))
        scope.launch {
            try {
                val r = withContext(Dispatchers.IO) { repo.codingSetup(login, d.deviceId, a.agent) }
                val id = r.get("approval_id")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
                if (id.isNotEmpty()) note(CodingInstall(d.deviceId, a.agent, "running", action = action, approvalId = id))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                note(CodingInstall(d.deviceId, a.agent, "failed", e.message.orEmpty(), action = action))
            }
        }
    }

    suspend fun refresh() {
        try {
            devices = parseCodingAgents(withContext(Dispatchers.IO) { repo.codingAgents() })
            loadError = ""
        } catch (e: CancellationException) {
            throw e
        } catch (e: JarvisRpcException) {
            loadError = if (e.code == "unknown_method" || e.code == "forbidden")
                "This Cindro Core doesn’t list coding agents yet." else e.message ?: "Couldn’t load your devices."
        } catch (_: Exception) {
            loadError = "Couldn’t load your devices. Try again."
        }
    }

    LaunchedEffect(repo, connected, reload) {
        if (!connected) return@LaunchedEffect
        launch { repo.devicesChanged.collect { refresh() } }
        refresh()
        repo.codingEvents.collect { (event, data) ->
            if (event == "coding.install") {
                val install = CodingInstall.from(data) ?: return@collect
                note(install)
                if (install.state == "done" || install.state == "failed") refresh()
            } else {
                refresh()
            }
        }
    }

    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
        Row(
            Modifier.statusBarsPadding().fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier.size(40.dp).clip(CircleShape).clickable(onClickLabel = "Back") { onBack() },
                contentAlignment = Alignment.Center,
            ) { CindroIcon("left", 18.dp, JarvisPalette.TextPrimary, contentDescription = "Back") }
            Column {
                Text("Devices", color = JarvisPalette.TextPrimary, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                Text("Laptops and their coding agents", color = JarvisPalette.TextSecondary, fontSize = 12.sp)
            }
        }
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("CODING AGENTS", color = JarvisPalette.TextFaint, fontSize = 11.sp,
                fontWeight = FontWeight.Medium, letterSpacing = 0.8.sp, modifier = Modifier.padding(top = 4.dp))
            Text(
                "Claude Code, Codex and Cursor on your laptops. Your bots start them as jobs; " +
                    "you can watch, answer and stop them from a bot’s panel.",
                color = JarvisPalette.TextSecondary, fontSize = 13.sp, lineHeight = 18.sp,
            )
            val list = devices
            when {
                !connected -> Text("Cindro Core isn’t reachable right now.", color = c.faint, fontSize = 13.sp)
                list == null && loadError.isNotEmpty() -> {
                    Text(loadError, color = JarvisPalette.Warning, fontSize = 13.sp)
                    CindroButton("Try again", { reload++ }, small = true)
                }
                list == null -> Text("Loading…", color = c.faint, fontSize = 13.sp)
                list.isEmpty() -> {
                    Text("No computer shares coding agents yet. Open Cindro on the computer bots " +
                        "should code on and turn on coding there, then check again.", color = c.faint, fontSize = 13.sp)
                    CindroButton("Check again", { reload++ }, small = true)
                }
                else -> list.forEach { d ->
                    DeviceCard(d, installs, approvals, connected, repo, onSetup = { a, login -> setup(d, a, login) })
                }
            }
            if (connected && list != null && loadError.isNotEmpty()) {
                Text(loadError, color = JarvisPalette.Warning, fontSize = 12.sp)
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun DeviceCard(
    d: CodingDevice,
    installs: Map<Pair<String, String>, CodingInstall>,
    approvals: Map<String, ApprovalCardEvent>,
    connected: Boolean,
    repo: JarvisRepository,
    onSetup: (CodingAgentInfo, Boolean) -> Unit,
) {
    val c = cindroColors()
    var details by remember { mutableStateOf(emptySet<String>()) }
    val shape = RoundedCornerShape(14.dp)
    Column(Modifier.fillMaxWidth().background(c.s2, shape).border(1.dp, c.line, shape)) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            CindroIcon("laptop", 16.dp, c.mut)
            Text(d.name, color = c.fg, fontSize = 14.sp, fontWeight = FontWeight.Medium,
                modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            CindroChip(if (d.online) "online" else "off", kind = if (d.online) CindroKind.Ok else CindroKind.Neutral)
        }
        codingDeviceNote(d).takeIf { it.isNotEmpty() }?.let {
            Text(it, color = c.faint, fontSize = 12.5.sp,
                modifier = Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp))
        }
        if (d.agents.isEmpty()) {
            Text("No coding agents reported.", color = c.faint, fontSize = 12.5.sp,
                modifier = Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp))
        }
        d.agents.forEach { a ->
            val row = codingRowState(d, a, installs[d.deviceId to a.agent])
            Box(Modifier.fillMaxWidth().height(1.dp).background(c.line))
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                CodingTermIcon(22.dp)
                Column(Modifier.weight(1f)) {
                    Text(a.label, color = c.fg, fontSize = 13.sp)
                    Text(row.line, color = if (row.failed) c.amber else c.faint,
                        fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                when {
                    row.canInstall -> CindroButton("Install", { onSetup(a, false) }, small = true, enabled = connected)
                    row.canSignIn -> CindroButton("Sign in", { onSetup(a, true) }, small = true, enabled = connected)
                    row.failed && d.online -> CindroButton("Try again", { onSetup(a, row.retry == "login") },
                        small = true, enabled = connected)
                    row.busy -> CindroChip("working", kind = CindroKind.Warn)
                    !a.installed -> CindroChip("not installed")
                    !a.signedIn -> CindroChip("sign in", kind = CindroKind.Warn)
                    else -> CindroChip("ready", kind = CindroKind.Ok)
                }
            }
            // The OK Core asks for, right here instead of a trip to Home.
            approvals[row.approvalId]?.let { card ->
                Box(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp)) {
                    InlineApprovalCard(repo, card, connected)
                }
            }
            if (row.failed && row.details.isNotBlank()) {
                val key = d.deviceId + "/" + a.agent
                val open = key in details
                Column(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp)) {
                    CindroButton(if (open) "Hide details" else "Details",
                        { details = if (open) details - key else details + key }, small = true)
                    if (open) Text(row.details, color = c.faint, fontSize = 11.5.sp, lineHeight = 15.sp)
                }
            }
        }
    }
}
