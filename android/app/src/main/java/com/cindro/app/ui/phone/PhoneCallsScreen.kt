package com.cindro.app.ui.phone

import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.background
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette

/**
 * Settings → Phone calls (docs/PHONE_CALLS_PLAN.md): talk to your bots on the phone.
 * Bots answer when you call their extension, and can ring you ("Call me", or a bot's own
 * call_user after you approve the card). Audio rides the built-in phone app (extension 100).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PhoneCallsScreen(viewModel: PhoneCallsViewModel, onBack: () -> Unit) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    fun openPhone() = context.startActivity(Intent(context, com.agentphone.MainActivity::class.java))

    Scaffold(
        containerColor = JarvisPalette.Background,
        topBar = {
            TopAppBar(
                title = { Text("Phone calls") },
                navigationIcon = {
                    IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
                },
                actions = {
                    IconButton(onClick = { viewModel.refresh() }) { Icon(Icons.Filled.Refresh, contentDescription = "Refresh") }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = JarvisPalette.Background,
                    titleContentColor = JarvisPalette.TextPrimary,
                ),
            )
        },
    ) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).padding(16.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                "Call a bot from the phone app, or have one call you. Calls are answered by a quick phone agent that hands real work to the bot.",
                style = MaterialTheme.typography.bodySmall,
                color = JarvisPalette.TextSecondary,
            )
            state.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            state.status?.let { Text(it, color = JarvisPalette.Accent, style = MaterialTheme.typography.bodySmall) }

            if (!state.configured) {
                GlowCard(Modifier.fillMaxWidth()) {
                    Text(
                        "Calling isn't set up yet. Open Cindro on your computer: Phone → Calls → Set up calling (it needs a Mistral key).",
                        color = JarvisPalette.TextPrimary,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            } else if (!state.reachable && !state.loading) {
                Text(
                    "The phone server isn't connected right now; calls will work once it is.",
                    color = JarvisPalette.Warning,
                    style = MaterialTheme.typography.bodySmall,
                )
            }

            if (state.live.isNotEmpty()) {
                Section("Live calls")
                state.live.forEach { c -> LiveCallCard(c, onOpen = ::openPhone, onEnd = { viewModel.end(c.id) }) }
            }

            if (state.configured) {
                Section("Settings")
                GlowCard(Modifier.fillMaxWidth()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("Bots answer calls", color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.bodyMedium)
                            Text(
                                "When off, calls to a bot are logged as missed.",
                                color = JarvisPalette.TextSecondary,
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                        Switch(checked = state.answerCalls, onCheckedChange = viewModel::setAnswerCalls)
                    }
                }

                Section("Phone lines")
                if (state.lines.isEmpty()) {
                    Text("No bots yet.", color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall)
                }
                state.lines.forEach { line ->
                    GlowCard(Modifier.fillMaxWidth()) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Spacer(
                                Modifier.size(8.dp).clip(CircleShape).background(
                                    if (line.enabled && line.online) JarvisPalette.Accent else JarvisPalette.Warning,
                                ),
                            )
                            Spacer(Modifier.width(10.dp))
                            Column(Modifier.weight(1f)) {
                                Text(line.name, color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.bodyMedium)
                                Text(
                                    when {
                                        !line.enabled -> "Line off"
                                        line.extension.isEmpty() -> "No extension yet"
                                        line.online -> "Ext ${line.extension} · answering"
                                        else -> "Ext ${line.extension} · connecting"
                                    },
                                    color = JarvisPalette.TextSecondary,
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                            if (line.enabled) {
                                OutlinedButton(onClick = { viewModel.callMe(line) }) { Text("Call me") }
                                Spacer(Modifier.width(8.dp))
                            }
                            Switch(checked = line.enabled, onCheckedChange = { viewModel.setLine(line.botId, it) })
                        }
                    }
                }
                OutlinedButton(onClick = ::openPhone, modifier = Modifier.fillMaxWidth()) { Text("Open phone to call a bot") }
            }

            if (state.recent.isNotEmpty()) {
                Section("Recent")
                state.recent.take(30).forEach { c -> RecentCallCard(c) }
            }
            Spacer(Modifier.size(24.dp))
        }
    }
}

@Composable
private fun Section(title: String) {
    Text(title.uppercase(), color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.labelSmall)
}

@Composable
private fun LiveCallCard(c: PhoneCallRow, onOpen: () -> Unit, onEnd: () -> Unit) {
    GlowCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                when {
                    c.ringingYou -> "${c.botName} is calling you"
                    c.inbound -> "You're talking to ${c.botName}"
                    else -> "On a call with ${c.botName}"
                },
                color = JarvisPalette.TextPrimary,
                style = MaterialTheme.typography.bodyMedium,
            )
            if (c.reason.isNotEmpty()) {
                Text(c.reason, color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall)
            }
            c.transcript.takeLast(4).forEach {
                Text(it, color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = onOpen,
                    colors = ButtonDefaults.buttonColors(containerColor = JarvisPalette.Accent, contentColor = JarvisPalette.OnAccent),
                ) { Text(if (c.ringingYou) "Answer" else "Open phone") }
                OutlinedButton(onClick = onEnd) { Text(if (c.ringingYou) "Decline" else "End") }
            }
        }
    }
}

@Composable
private fun RecentCallCard(c: PhoneCallRow) {
    var open by rememberSaveable(c.id) { mutableStateOf(false) }
    GlowCard(Modifier.fillMaxWidth().clickable(enabled = c.transcript.isNotEmpty()) { open = !open }) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            val who = if (c.inbound) "You called ${c.botName}" else "${c.botName} called you"
            val len = if (c.durationS > 0) " · ${c.durationS / 60}:${"%02d".format(c.durationS % 60)}" else ""
            Text(who, color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.bodyMedium)
            Text(
                c.outcome.ifEmpty { c.state }.replaceFirstChar { it.uppercase() } + len,
                color = if (c.outcome == "missed" || c.outcome == "rejected") JarvisPalette.Warning else JarvisPalette.TextSecondary,
                style = MaterialTheme.typography.bodySmall,
            )
            if (open) {
                c.transcript.forEach { Text(it, color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall) }
            } else if (c.transcript.isNotEmpty()) {
                Text("Tap for the transcript", color = JarvisPalette.Accent, style = MaterialTheme.typography.labelSmall)
            }
        }
    }
}
