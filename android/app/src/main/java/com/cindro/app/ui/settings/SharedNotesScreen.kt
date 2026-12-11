package com.cindro.app.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.net.JarvisRpcException
import com.cindro.app.net.NotesSnapshot
import com.cindro.app.net.SharedNote
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * Settings › Shared notes: the short notes every agent (the bot you chat with
 * and every job it starts) reads at the start of a task. Same parts as the
 * desktop's Settings › Shared notes: explanation, size meter (amber near the
 * cap), the list, an editor with Save / Delete, and the daemon's errors inline.
 * notes.list / notes.put / notes.remove; notes.changed refreshes the list.
 */
@Composable
fun SharedNotesPanel(repo: JarvisRepository, onBack: () -> Unit) {
    val connection by repo.connectionState.collectAsState()
    val connected = connection == DeviceClient.State.CONNECTED
    val scope = rememberCoroutineScope()
    var snapshot by remember { mutableStateOf<NotesSnapshot?>(null) }
    var loadError by remember { mutableStateOf("") }
    var reload by remember { mutableStateOf(0) }
    // The editor: null = closed; "" = a new note; otherwise the note id.
    var editingId by remember { mutableStateOf<String?>(null) }
    var title by remember { mutableStateOf("") }
    var body by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var info by remember { mutableStateOf("") }

    suspend fun refresh() {
        try {
            snapshot = repo.listNotes()
            loadError = ""
        } catch (e: CancellationException) {
            throw e
        } catch (e: JarvisRpcException) {
            loadError = if (e.code == "unknown_method" || e.code == "forbidden")
                "This Cindro Core doesn’t have shared notes yet." else notesMessage(e)
        } catch (_: Exception) {
            loadError = "Couldn’t load the shared notes. Try again."
        }
    }

    LaunchedEffect(repo, connected, reload) {
        if (!connected) return@LaunchedEffect
        refresh()
        repo.notesChanged.collect { refresh() }
    }

    fun open(note: SharedNote?) {
        editingId = note?.id ?: ""
        title = note?.title.orEmpty()
        body = note?.body.orEmpty()
        error = ""
        info = ""
        confirmDelete = false
    }

    fun closeEditor() {
        editingId = null
        title = ""
        body = ""
        error = ""
        confirmDelete = false
    }

    val notes = snapshot?.notes.orEmpty()
    val selected = notes.firstOrNull { it.id == editingId }
    val used = snapshot?.size ?: 0
    val max = snapshot?.max ?: 0
    val selectedSize = selected?.let { it.title.length + it.body.length } ?: 0
    val projected = used - selectedSize + title.trim().length + body.length
    val dirty = editingId != null && (if (selected != null) title != selected.title || body != selected.body
        else title.isNotEmpty() || body.isNotEmpty())

    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
        Row(Modifier.statusBarsPadding().fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Text("‹", color = JarvisPalette.TextPrimary, fontSize = 26.sp,
                modifier = Modifier.clickable(onClickLabel = "Back") { onBack() }.padding(horizontal = 8.dp))
            Column {
                Text("Shared notes", color = JarvisPalette.TextPrimary, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                Text("Facts every agent reads first", color = JarvisPalette.TextSecondary, fontSize = 12.sp)
            }
        }
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                "Every agent reads these at the start of each task: the bot you chat with and every job it starts. " +
                    "Keep them short: facts, preferences, where things live. Never passwords or keys.",
                color = JarvisPalette.TextSecondary, fontSize = 13.sp, lineHeight = 18.sp,
            )

            val snap = snapshot
            when {
                !connected -> Text("Shared notes live on Cindro Core. It isn’t reachable right now.",
                    color = JarvisPalette.TextFaint, fontSize = 13.sp)
                snap == null && loadError.isNotEmpty() -> {
                    Text(loadError, color = JarvisPalette.Warning, fontSize = 13.sp)
                    TextButton(onClick = { reload++ }) { Text("Try again") }
                }
                snap == null -> Text("Loading notes…", color = JarvisPalette.TextFaint, fontSize = 13.sp)
            }

            if (snap != null && connected) {
                if (snap.max > 0) SizeMeter(snap.size, snap.max)

                GlowCard(Modifier.fillMaxWidth()) {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text("NOTES", color = JarvisPalette.TextFaint, fontSize = 12.sp, fontWeight = FontWeight.Medium,
                                letterSpacing = 0.8.sp, modifier = Modifier.weight(1f))
                            TextButton(onClick = { open(null) }, enabled = !busy) { Text("New note") }
                        }
                        if (snap.notes.isEmpty()) {
                            Text("No notes yet. Add one, or ask a bot to remember something for every agent.",
                                color = JarvisPalette.TextFaint, fontSize = 13.sp)
                        }
                        snap.notes.forEach { note ->
                            val current = editingId == note.id
                            Column(
                                Modifier.fillMaxWidth()
                                    .background(if (current) JarvisPalette.SurfaceVariant else Color.Transparent, RoundedCornerShape(10.dp))
                                    .clickable(enabled = !busy, onClickLabel = "Edit ${note.title}") { open(note) }
                                    .padding(horizontal = 10.dp, vertical = 8.dp),
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(note.title, color = JarvisPalette.TextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium,
                                        maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                                    if (note.updatedBy.isNotEmpty() && note.updatedBy != "user") {
                                        Text("by an agent", color = JarvisPalette.TextFaint, fontSize = 11.sp,
                                            modifier = Modifier.padding(start = 8.dp))
                                    }
                                }
                                Text(preview(note.body), color = JarvisPalette.TextFaint, fontSize = 12.sp,
                                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }

                if (editingId != null) {
                    GlowCard(Modifier.fillMaxWidth()) {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(Modifier.fillMaxWidth()) {
                                Text(if (editingId.isNullOrEmpty()) "NEW NOTE" else "EDIT NOTE", color = JarvisPalette.TextFaint,
                                    fontSize = 12.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.8.sp, modifier = Modifier.weight(1f))
                                Text("${title.trim().length + body.length} characters", color = JarvisPalette.TextFaint, fontSize = 12.sp)
                            }
                            OutlinedTextField(
                                value = title, onValueChange = { title = it.take(80) }, label = { Text("Title") },
                                placeholder = { Text("e.g. Home network") },
                                singleLine = true, enabled = !busy, modifier = Modifier.fillMaxWidth(),
                            )
                            OutlinedTextField(
                                value = body, onValueChange = { body = it }, label = { Text("What every agent should know") },
                                minLines = 5, maxLines = 14, enabled = !busy,
                                modifier = Modifier.fillMaxWidth().heightIn(min = 140.dp),
                            )
                            if (max > 0 && projected > max) {
                                Text("This is ${projected - max} characters over the limit. Shorten it or tidy other notes first.",
                                    color = JarvisPalette.Warning, fontSize = 12.sp)
                            }
                            if (error.isNotEmpty()) Text(error, color = JarvisPalette.Error, fontSize = 12.sp)
                            else if (info.isNotEmpty()) Text(info, color = JarvisPalette.TextFaint, fontSize = 12.sp)
                            if (confirmDelete) {
                                Text("Delete this note for every agent?", color = JarvisPalette.TextPrimary, fontSize = 13.sp)
                            }
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically) {
                                val id = editingId.orEmpty()
                                if (id.isNotEmpty() && !confirmDelete) {
                                    TextButton(onClick = { confirmDelete = true }, enabled = !busy) {
                                        Text("Delete", color = JarvisPalette.Error)
                                    }
                                }
                                if (confirmDelete) {
                                    TextButton(enabled = !busy, onClick = {
                                        scope.launch {
                                            busy = true
                                            error = ""
                                            info = ""
                                            try {
                                                repo.removeNote(id)
                                                closeEditor()
                                                info = "Deleted."
                                                refresh()
                                            } catch (e: CancellationException) {
                                                throw e
                                            } catch (e: Exception) {
                                                error = notesMessage(e)
                                            } finally {
                                                busy = false
                                                confirmDelete = false
                                            }
                                        }
                                    }) { Text("Delete", color = JarvisPalette.Error) }
                                    TextButton(onClick = { confirmDelete = false }, enabled = !busy) { Text("Keep") }
                                }
                                Spacer(Modifier.weight(1f))
                                TextButton(onClick = { closeEditor() }, enabled = !busy) { Text(if (dirty) "Discard" else "Close") }
                                Button(
                                    enabled = !busy && dirty && title.isNotBlank() && body.isNotBlank(),
                                    onClick = {
                                        val sendTitle = title.trim()
                                        val sendBody = body
                                        scope.launch {
                                            busy = true
                                            error = ""
                                            info = ""
                                            try {
                                                val saved = repo.putNote(id.ifEmpty { null }, sendTitle, sendBody)
                                                editingId = saved
                                                title = sendTitle
                                                info = "Saved. Agents see it from their next task."
                                                refresh()
                                            } catch (e: CancellationException) {
                                                throw e
                                            } catch (e: Exception) {
                                                error = notesMessage(e)
                                            } finally {
                                                busy = false
                                            }
                                        }
                                    },
                                ) { Text(if (busy) "Saving…" else "Save") }
                            }
                        }
                    }
                } else if (info.isNotEmpty()) {
                    Text(info, color = JarvisPalette.TextFaint, fontSize = 12.sp)
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun SizeMeter(used: Int, max: Int) {
    val ratio = (used.toFloat() / max).coerceIn(0f, 1f)
    val near = ratio >= 0.85f
    val label = "${"%,d".format(used)} of ${"%,d".format(max)} characters used"
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(label, color = JarvisPalette.TextPrimary, fontSize = 13.sp, modifier = Modifier.weight(1f))
            if (near) Text(if (ratio >= 1f) "Full" else "Nearly full", color = JarvisPalette.Warning, fontSize = 12.sp)
        }
        LinearProgressIndicator(
            progress = { ratio },
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Shared notes size"; stateDescription = label },
            color = if (near) JarvisPalette.Warning else JarvisPalette.Success,
            trackColor = JarvisPalette.Outline2,
        )
    }
}

private fun preview(body: String): String = body.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() }.orEmpty()

/** The daemon's message, as a sentence (e.g. "shared notes are full (16000 characters max)"). */
private fun notesMessage(e: Exception): String {
    if (e is JarvisRpcException && e.code == "unknown_method") return "This Cindro Core doesn’t have shared notes yet."
    val raw = e.message?.trim().orEmpty()
    if (raw.isEmpty()) return "Cindro Core couldn’t change the notes. Try again."
    val sentence = raw.replaceFirstChar { it.uppercase() }
    return if (sentence.endsWith(".")) sentence else "$sentence."
}
