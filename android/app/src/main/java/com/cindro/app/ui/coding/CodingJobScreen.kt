package com.cindro.app.ui.coding

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.net.JarvisRpcException
import com.cindro.app.ui.design.CindroButton
import com.cindro.app.ui.design.CindroButtonVariant
import com.cindro.app.ui.design.CindroChip
import com.cindro.app.ui.design.CindroIcon
import com.cindro.app.ui.design.cindroColors
import com.google.gson.JsonObject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The full-screen big view of one CLI coding job (the prototype's CCPhone / CCBig):
 * back, the agent's name, "on <laptop>", the job's title and folder, the terminal log
 * built from jobs.get steps (Simple: prose and one-line statuses; Detailed adds each
 * tool's args and output), the permission prompt while one is open, Stop, and a
 * composer ("Tell Claude Code something…") that sends jobs.message. Every job.changed
 * for this job re-reads jobs.get. Black-first: the page is black in both themes.
 */
@Composable
fun CodingJobScreen(repo: JarvisRepository, jobId: String, onBack: () -> Unit) {
    val c = cindroColors()
    val connection by repo.connectionState.collectAsState()
    val connected = connection == DeviceClient.State.CONNECTED
    val prefs by repo.uiPrefs.collectAsState()
    val prefDetailed = remember(prefs) { repo.detailFor("chat") == "detailed" }
    var detailedOverride by remember { mutableStateOf<Boolean?>(null) }
    val detailed = detailedOverride ?: prefDetailed

    val scope = rememberCoroutineScope()
    var job by remember(jobId) { mutableStateOf<CodingJob?>(null) }
    var steps by remember(jobId) { mutableStateOf<List<JsonObject>>(emptyList()) }
    var loaded by remember(jobId) { mutableStateOf(false) }
    var loadError by remember(jobId) { mutableStateOf("") }
    var draft by remember(jobId) { mutableStateOf("") }
    var busy by remember(jobId) { mutableStateOf(false) }
    var note by remember(jobId) { mutableStateOf("") }

    suspend fun refresh() {
        try {
            val r = withContext(Dispatchers.IO) { repo.getJob(jobId) }
            val o = r.get("job")?.takeIf { it.isJsonObject }?.asJsonObject
            CodingJob.from(o)?.let { job = it }
            steps = o?.get("steps")?.takeIf { it.isJsonArray }?.asJsonArray
                ?.mapNotNull { e -> e.takeIf { it.isJsonObject }?.asJsonObject }
                .orEmpty()
            loadError = if (o == null) "This session is gone." else ""
        } catch (e: CancellationException) {
            throw e
        } catch (e: JarvisRpcException) {
            loadError = if (e.code == "not_found") "This session is gone." else e.message ?: "Couldn’t load this session."
        } catch (_: Exception) {
            loadError = "Couldn’t load this session. Check the connection."
        } finally {
            loaded = true
        }
    }

    LaunchedEffect(repo, jobId, connected) {
        if (!connected) return@LaunchedEffect
        refresh()
        // Each job.changed for this job: take its row at once (chip, prompt, tail), then
        // re-read the steps; a burst of changes collapses into one jobs.get.
        repo.jobEvents
            .filter { o -> o.get("id")?.takeIf { it.isJsonPrimitive }?.asString == jobId }
            .collectLatest { o ->
                CodingJob.from(o)?.let { job = it }
                delay(250)
                refresh()
            }
    }

    fun act(what: String, call: suspend () -> Unit, after: () -> Unit = {}) {
        if (busy) return
        busy = true
        note = ""
        scope.launch {
            try {
                withContext(Dispatchers.IO) { call() }
                after()
            } catch (e: CancellationException) {
                throw e
            } catch (e: JarvisRpcException) {
                note = codingErrorText(e, what)
            } catch (_: Exception) {
                note = "Couldn’t $what. Check the connection and try again."
            } finally {
                busy = false
            }
            runCatching { refresh() }
        }
    }

    val j = job
    val label = j?.agentLabel ?: "Coding agent"
    val lines = remember(j, steps, detailed) { terminalLines(j, steps, detailed) }

    Column(Modifier.fillMaxSize().background(Color.Black)) {
        // .ph-head: back, the agent, "on <laptop>", Simple/Detailed.
        Row(
            Modifier.statusBarsPadding().fillMaxWidth().padding(start = 8.dp, end = 10.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(
                Modifier.size(40.dp).clip(CircleShape).clickable(onClickLabel = "Back") { onBack() },
                contentAlignment = Alignment.Center,
            ) { CindroIcon("left", 16.dp, c.fg, contentDescription = "Back") }
            Text(label, color = c.fg, fontSize = 16.sp, fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (j != null) Text("on ${j.laptop}", color = c.faint, fontSize = 11.sp, maxLines = 1)
            CindroButton(
                if (detailed) "Simple" else "Detailed",
                { detailedOverride = !detailed },
                variant = CindroButtonVariant.Ghost,
                small = true,
            )
        }

        Column(
            Modifier.weight(1f).fillMaxWidth().padding(horizontal = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (j == null) {
                Text(
                    when {
                        !connected -> "Cindro Core isn’t reachable right now."
                        loadError.isNotEmpty() -> loadError
                        loaded -> "This isn’t a coding session."
                        else -> "Loading…"
                    },
                    color = c.faint, fontSize = 13.sp, modifier = Modifier.padding(top = 12.dp),
                )
                return@Column
            }
            // Title, folder and how it is doing; Stop while it runs.
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(Modifier.weight(1f)) {
                    Text(j.displayTitle, color = c.fg, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold,
                        maxLines = 2, overflow = TextOverflow.Ellipsis)
                    val sub = listOf(
                        "$label CLI", repoName(j.repo), j.worktree, j.mode.takeIf { it.isNotBlank() }?.let { "$it mode" }.orEmpty(),
                        j.externalSession,
                    ).filter { it.isNotBlank() }.joinToString(" · ")
                    Text(sub, color = c.faint, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                val chip = codingChip(j)
                CindroChip(chip.text, kind = chip.tone.kind())
                if (j.active) {
                    CindroButton("Stop", { act("stop it", { repo.cancelJob(j.id) }) }, small = true, icon = "stop", enabled = !busy)
                }
            }
            j.permissionText?.let { text ->
                CodingPermissionPrompt(
                    text, busy,
                    onAllow = { act("send your answer", { repo.respondJob(j.id, allow = true) }) },
                    onDeny = { act("send your answer", { repo.respondJob(j.id, allow = false) }) },
                )
            }
            if (j.permission == null && j.needsInput && j.question.isNotBlank()) {
                Text("${j.agentLabel} asks: ${j.question}", color = c.amber, fontSize = 12.5.sp)
            }
            CodingTerminal(lines, j.active && j.deviceOnline, Modifier.weight(1f))
            if (note.isNotEmpty()) Text(note, color = c.amber, fontSize = 12.sp)
            if (j.active && !j.deviceOnline) {
                Text("${j.laptop} is off right now. It picks up when the laptop is back.", color = c.faint, fontSize = 12.sp)
            }
        }

        if (j != null && j.active) {
            val send = {
                val text = draft.trim()
                if (text.isNotEmpty()) act("send that", { repo.messageJob(j.id, text) }, after = { draft = "" })
            }
            val shape = RoundedCornerShape(22.dp)
            Row(
                Modifier.fillMaxWidth().imePadding().navigationBarsPadding()
                    .padding(horizontal = 12.dp, vertical = 10.dp)
                    .background(c.s1, shape).border(1.dp, c.line2, shape)
                    .padding(start = 14.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("›", color = c.faint, style = termStyle(13.sp, 18.sp))
                Box(Modifier.weight(1f).heightIn(min = 44.dp), contentAlignment = Alignment.CenterStart) {
                    if (draft.isEmpty()) {
                        Text("Tell $label something…", color = c.faint, style = termStyle(14.sp, 20.sp),
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    BasicTextField(
                        value = draft,
                        onValueChange = { draft = it },
                        textStyle = termStyle(14.sp, 20.sp).copy(color = c.fg),
                        cursorBrush = SolidColor(c.fg),
                        maxLines = 4,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = { send() }),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                CindroButton("Send", { send() }, variant = CindroButtonVariant.Pri, small = true,
                    enabled = !busy && draft.isNotBlank())
            }
        } else {
            Box(Modifier.navigationBarsPadding())
        }
    }
}

/** .term / .ccterm.big: #050506, line2 hairline, radius 14, mono 13sp; follows new output. */
@Composable
private fun CodingTerminal(lines: List<TermLine>, live: Boolean, modifier: Modifier = Modifier) {
    val c = cindroColors()
    val shape = RoundedCornerShape(14.dp)
    val list = rememberLazyListState()
    LaunchedEffect(lines.size) {
        if (lines.isNotEmpty()) list.animateScrollToItem(lines.lastIndex)
    }
    LazyColumn(
        state = list,
        modifier = modifier.fillMaxWidth().clip(shape).background(TermBg).border(1.dp, c.line2, shape),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        if (lines.isEmpty()) {
            item(key = "empty") {
                Text(if (live) "Waiting for output…" else "No output.", color = c.faint, style = termStyle(13.sp, 22.sp))
            }
        }
        // Index-qualified keys: a daemon that repeats a seq must never crash the list.
        itemsIndexed(lines, key = { i, line -> "${line.key}/$i" }) { _, line -> TermRow(line) }
    }
}

@Composable
private fun TermRow(line: TermLine) {
    val c = cindroColors()
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            line.text,
            color = termColor(line.kind, line.ok),
            style = termStyle(13.sp, 22.sp),
            fontWeight = if (line.kind == TermKind.Done) FontWeight.SemiBold else FontWeight.Normal,
        )
        if (line.args.isNotBlank()) {
            Text(line.args, color = c.faint, style = termStyle(11.5.sp, 17.sp), modifier = Modifier.padding(start = 12.dp))
        }
        if (line.output.isNotBlank()) {
            Text(line.output, color = TermInk.copy(alpha = 0.75f), style = termStyle(11.5.sp, 17.sp),
                modifier = Modifier.padding(start = 12.dp), maxLines = 40, overflow = TextOverflow.Ellipsis)
        }
    }
}
