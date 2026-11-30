package com.cindro.app.ui.team

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.Bot
import com.cindro.app.protocol.BotPanel
import com.cindro.app.ui.face.BotFace
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * E13 the team on the phone — the same roster as the desktop Agents page: the
 * executive + specialists (workers only in Detailed), each with its own face and
 * stage; tap one for its panel (bots.panel, server data only) and its one
 * canonical chat.
 */
@Composable
fun TeamSection(repo: JarvisRepository, onOpenChat: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var detailed by remember { mutableStateOf(false) }
    var bots by remember { mutableStateOf<List<Bot>>(emptyList()) }
    var panel by remember { mutableStateOf<BotPanel?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var tick by remember { mutableStateOf(0) }

    fun reloadPanel(id: String) = scope.launch {
        runCatching { withContext(Dispatchers.IO) { repo.botPanel(id) } }
            .onSuccess { panel = it }.onFailure { error = it.message }
    }

    LaunchedEffect(detailed, tick) {
        runCatching { withContext(Dispatchers.IO) { repo.listBots(detailed) } }
            .onSuccess { bots = it; error = null }
            .onFailure { error = it.message }
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Team", style = MaterialTheme.typography.titleMedium, color = JarvisPalette.TextPrimary,
                modifier = Modifier.weight(1f))
            TextButton(onClick = { detailed = !detailed }) {
                Text(if (detailed) "DETAILED" else "SIMPLE",
                    color = if (detailed) JarvisPalette.Accent else JarvisPalette.TextSecondary,
                    style = MaterialTheme.typography.labelSmall)
            }
        }
        error?.let { Text(it, color = JarvisPalette.Error, style = MaterialTheme.typography.bodySmall) }
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            bots.forEach { b ->
                GlowCard(modifier = Modifier.width(120.dp).clickable { reloadPanel(b.id) }) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                        BotFace(body = b.body, color = b.colour, state = b.faceState, size = 48.dp, still = true)
                        Spacer(Modifier.height(4.dp))
                        Text(b.name, style = MaterialTheme.typography.bodyMedium, color = JarvisPalette.TextPrimary, maxLines = 1)
                        Text("${b.kind} · ${b.stage}".uppercase(), style = MaterialTheme.typography.labelSmall,
                            color = if (b.stage == "trusted") JarvisPalette.TextSecondary else JarvisPalette.Warning, maxLines = 1)
                    }
                }
            }
        }
    }

    panel?.let { p ->
        AlertDialog(
            onDismissRequest = { panel = null },
            title = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    BotFace(body = p.bot.body, color = p.bot.colour, state = p.bot.faceState, size = 40.dp)
                    Spacer(Modifier.width(10.dp))
                    Column {
                        Text(p.bot.name)
                        Text("${p.bot.kind} · ${p.bot.stage}".uppercase(), style = MaterialTheme.typography.labelSmall,
                            color = JarvisPalette.TextSecondary)
                    }
                }
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (p.bot.personality.isNotBlank())
                        Text(p.bot.personality, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                    p.rows.forEach { (k, v) ->
                        Row {
                            Text(k.uppercase(), style = MaterialTheme.typography.labelSmall, color = JarvisPalette.Accent,
                                modifier = Modifier.width(76.dp))
                            Text(v, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextPrimary)
                        }
                    }
                    if (p.suggestions.isNotEmpty()) {
                        Text("SUGGESTIONS", style = MaterialTheme.typography.labelSmall, color = JarvisPalette.Accent,
                            modifier = Modifier.padding(top = 6.dp))
                        p.suggestions.forEach { (id, text) ->
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(text, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                                TextButton(onClick = {
                                    scope.launch {
                                        runCatching { withContext(Dispatchers.IO) { repo.hideSuggestion(p.bot.id, id) } }
                                        reloadPanel(p.bot.id)
                                    }
                                }) { Text("Hide") }
                            }
                        }
                    }
                    Row {
                        if (p.bot.stage != "trusted" && p.bot.kind != "worker") TextButton(onClick = {
                            scope.launch {
                                runCatching {
                                    withContext(Dispatchers.IO) {
                                        repo.botStage(p.bot.id, if (p.bot.stage == "observe") "supervised" else "trusted")
                                    }
                                }.onSuccess { aid ->
                                    // Raising to trusted is an approval: it arrives on this phone to sign.
                                    error = if (aid != null) "Approve the stage change with your fingerprint" else null
                                    tick++; reloadPanel(p.bot.id)
                                }.onFailure { error = it.message }
                            }
                        }) { Text(if (p.bot.stage == "observe") "Supervise" else "Trust…") }
                        if (p.bot.kind == "specialist") TextButton(onClick = {
                            scope.launch {
                                runCatching { withContext(Dispatchers.IO) { repo.botArchive(p.bot.id, !p.bot.archived) } }
                                panel = null; tick++
                            }
                        }) { Text(if (p.bot.archived) "Restore" else "Archive") }
                    }
                }
            },
            confirmButton = {
                if (p.bot.kind != "worker") TextButton(onClick = {
                    scope.launch {
                        runCatching { withContext(Dispatchers.IO) { repo.botStanding(p.bot.id) } }
                            .onSuccess { sid -> panel = null; if (sid.isNotEmpty()) onOpenChat(sid) }
                            .onFailure { error = it.message }
                    }
                }) { Text("Open chat") }
            },
            dismissButton = { TextButton(onClick = { panel = null }) { Text("Close") } },
        )
    }
}
