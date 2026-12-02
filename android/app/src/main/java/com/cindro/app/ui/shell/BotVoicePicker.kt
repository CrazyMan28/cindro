package com.cindro.app.ui.shell

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.voice.TtsPlayer
import com.google.gson.JsonObject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
internal fun BotVoicePicker(repo: JarvisRepository, botId: String, onSaved: suspend () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val player = remember(context) { TtsPlayer(context) }
    DisposableEffect(player) { onDispose { player.stop() } }

    var expanded by remember { mutableStateOf(false) }
    var choices by remember { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
    var picked by remember { mutableStateOf<Pair<String, String>?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }

    Box {
        TextButton(enabled = !busy, onClick = {
            scope.launch {
                busy = true
                error = ""
                try {
                    val catalog = repo.voiceListVoices().getAsJsonArray("voices")?.mapNotNull { item ->
                        val row = item.takeIf { it.isJsonObject }?.asJsonObject ?: return@mapNotNull null
                        val id = row.get("id")?.asString.orEmpty()
                        if (id.isBlank()) null else id to row.get("label")?.asString.orEmpty().ifBlank { id }
                    }.orEmpty()
                    choices = listOf("" to "Server default") + catalog
                    expanded = true
                } catch (e: Exception) {
                    if (e is CancellationException) throw e
                    error = e.message ?: "Could not load voices"
                } finally {
                    busy = false
                }
            }
        }) { Text("Change voice") }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            choices.forEach { choice ->
                DropdownMenuItem(text = { Text(choice.second) }, onClick = {
                    picked = choice
                    error = ""
                    expanded = false
                })
            }
        }
    }
    picked?.let { choice ->
        Text(choice.second, color = JarvisPalette.TextSecondary, fontSize = 12.sp)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (choice.first.isNotBlank()) {
                TextButton(enabled = !busy, onClick = {
                    scope.launch {
                        busy = true
                        error = ""
                        try {
                            val (audio, mime) = checkNotNull(repo.voicePreviewClone(choice.first)) { "Voice preview returned no audio" }
                            player.stop()
                            player.play(audio, mime)
                        } catch (e: Exception) {
                            if (e is CancellationException) throw e
                            error = e.message ?: "Could not preview this voice"
                        } finally {
                            busy = false
                        }
                    }
                }) { Text("Preview") }
            }
            TextButton(enabled = !busy, onClick = {
                scope.launch {
                    busy = true
                    error = ""
                    try {
                        repo.rpc("bots.voice.set", JsonObject().apply {
                            addProperty("id", botId)
                            addProperty("voice_id", choice.first)
                        })
                        picked = null
                        onSaved()
                    } catch (e: Exception) {
                        if (e is CancellationException) throw e
                        error = e.message ?: "Could not save this voice"
                    } finally {
                        busy = false
                    }
                }
            }) { Text("Save voice") }
        }
    }
    if (error.isNotBlank()) Text(error, color = JarvisPalette.TextFaint, fontSize = 12.sp)
}
