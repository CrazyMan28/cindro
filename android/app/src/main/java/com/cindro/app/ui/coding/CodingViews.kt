package com.cindro.app.ui.coding

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.net.JarvisRpcException
import com.cindro.app.ui.design.CindroButton
import com.cindro.app.ui.design.CindroButtonVariant
import com.cindro.app.ui.design.CindroChip
import com.cindro.app.ui.design.CindroIcon
import com.cindro.app.ui.design.CindroKind
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.design.cindroColors
import com.cindro.app.ui.theme.GeistMono
import com.cindro.app.ui.theme.JarvisPalette
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// CLI coding workers on the phone (docs/CODING_WORKERS.md): the bot panel's "Coding on
// your laptop" section and its session cards, after the prototype's CCSection / .cc-card /
// .ccterm (black-first). The data logic is in CodingModels.kt.

/** The prototype's terminal accent (.cc-ic, .ccl.cmd). */
internal val TermAccent = Color(0xFFE8A26A)
/** .ccl.you: what you typed. */
internal val TermYou = Color(0xFF7DD3FC)
/** .ccterm text. */
internal val TermInk = Color(0xFFC9C9CE)
/** .term background (the big view). */
internal val TermBg = Color(0xFF050506)

/** .cc-ic: the terminal glyph in #e8a26a on a black 7dp-rounded tile. */
@Composable
internal fun CodingTermIcon(size: Dp = 24.dp) {
    Box(
        Modifier.size(size).background(Color.Black, RoundedCornerShape(7.dp)),
        contentAlignment = Alignment.Center,
    ) { CindroIcon("term", size * 0.54f, TermAccent) }
}

internal fun CodingTone.kind(): CindroKind = when (this) {
    CodingTone.Ok -> CindroKind.Ok
    CodingTone.Warn -> CindroKind.Warn
    CodingTone.Bad -> CindroKind.Bad
    CodingTone.Neutral -> CindroKind.Neutral
}

/** A terminal row's colour (.ccl / .ccl.cmd / .ccl.you / .ccl.stop, .tl.done). */
@Composable
internal fun termColor(kind: TermKind, ok: Boolean? = null): Color {
    val c = cindroColors()
    return when (kind) {
        TermKind.Tool -> if (ok == false) c.red else TermAccent
        TermKind.You -> TermYou
        TermKind.Stop -> c.red
        TermKind.Done -> c.green
        TermKind.Prose -> TermInk
    }
}

internal fun termStyle(size: TextUnit, lineHeight: TextUnit): TextStyle =
    TextStyle(fontFamily = GeistMono, fontSize = size, lineHeight = lineHeight)

/** .ccterm (card): the latest 3 lines, black, mono 10.5sp, one line each, bottom-aligned. */
@Composable
internal fun CodingTail(job: CodingJob) {
    val c = cindroColors()
    val lines = job.tail.ifEmpty { listOfNotNull(job.status.ifBlank { null }) }.takeLast(TAIL_LINES)
    Column(
        Modifier.fillMaxWidth().height(74.dp).background(Color.Black)
            .padding(horizontal = 11.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.Bottom,
    ) {
        if (lines.isEmpty()) {
            Text("Waiting for output…", color = c.faint, style = termStyle(10.5.sp, 16.8.sp), maxLines = 1)
        }
        lines.forEach { line ->
            Text(
                line,
                color = termColor(tailKind(line)),
                style = termStyle(10.5.sp, 16.8.sp),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * The amber "<agent> wants to: <summary>" prompt with Allow / Deny (jobs.respond).
 * Shared by the card and the big view.
 */
@Composable
internal fun CodingPermissionPrompt(text: String, busy: Boolean, onAllow: () -> Unit, onDeny: () -> Unit) {
    val c = cindroColors()
    val shape = RoundedCornerShape(10.dp)
    Column(
        Modifier.fillMaxWidth()
            .background(c.amber.copy(alpha = DesignTokens.tintFill), shape)
            .border(1.dp, c.amber.copy(alpha = DesignTokens.tintBorder), shape)
            .padding(start = 11.dp, end = 6.dp, top = 8.dp, bottom = 2.dp),
    ) {
        Text(text, color = c.amber, fontSize = 12.5.sp, lineHeight = 17.sp)
        Row(verticalAlignment = Alignment.CenterVertically) {
            CindroButton("Allow", onAllow, variant = CindroButtonVariant.Pri, small = true, enabled = !busy)
            Spacer(Modifier.width(6.dp))
            CindroButton("Deny", onDeny, small = true, enabled = !busy)
        }
    }
}

/**
 * One CLI session card (.cc-card): terminal icon, title, `cs_… · repo · laptop`, the
 * live / laptop off chip, the permission prompt while one is open, the 3-line tail and
 * Stop while it runs. Tapping the card opens the big view.
 */
@Composable
fun CodingJobCard(
    job: CodingJob,
    onOpen: () -> Unit,
    onAllow: () -> Unit,
    onDeny: () -> Unit,
    onStop: () -> Unit,
    modifier: Modifier = Modifier,
    busy: Boolean = false,
) {
    val c = cindroColors()
    val shape = RoundedCornerShape(14.dp)
    val chip = codingChip(job)
    Column(
        modifier.fillMaxWidth()
            .background(c.s2, shape)
            .border(1.dp, c.line, shape)
            .clickable(onClickLabel = "Open ${job.agentLabel}") { onOpen() }
            .semantics { contentDescription = "${job.agentLabel}: ${job.displayTitle}, ${chip.text}" },
    ) {
        Row(
            Modifier.fillMaxWidth().padding(start = 11.dp, end = 11.dp, top = 9.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            CodingTermIcon()
            Column(Modifier.weight(1f)) {
                Text(job.displayTitle, color = c.fg, fontSize = 12.5.sp, fontWeight = FontWeight.Medium,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                val sub = job.subtitle.ifBlank { job.agentLabel }
                Text(sub, color = c.faint, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            CindroChip(chip.text, kind = chip.tone.kind())
        }
        job.permissionText?.let { text ->
            Box(Modifier.padding(start = 11.dp, end = 11.dp, bottom = 8.dp)) {
                CodingPermissionPrompt(text, busy, onAllow, onDeny)
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.line))
        CodingTail(job)
        if (job.active) {
            Row(
                Modifier.fillMaxWidth().background(Color.Black).padding(end = 4.dp),
                horizontalArrangement = Arrangement.End,
            ) {
                CindroButton("Stop", onStop, variant = CindroButtonVariant.Ghost, small = true, icon = "stop", enabled = !busy)
            }
        }
    }
}

/**
 * The bot panel's "Coding on your laptop" section: the CLI jobs of [sessionId] (the
 * bot's standing chat) from jobs.list, kept live by job.changed. Shows every running
 * job plus the 3 latest finished ones; renders nothing while the bot has none.
 */
@Composable
fun CodingSection(
    repo: JarvisRepository,
    sessionId: String,
    onOpenJob: (String) -> Unit,
) {
    val c = cindroColors()
    val connection by repo.connectionState.collectAsState()
    val connected = connection == DeviceClient.State.CONNECTED
    val scope = rememberCoroutineScope()
    var jobs by remember(sessionId) { mutableStateOf<List<CodingJob>>(emptyList()) }
    var busyId by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf("") }

    LaunchedEffect(repo, sessionId, connected) {
        if (!connected || sessionId.isBlank()) return@LaunchedEffect
        // job.changed rows that land while jobs.list is in flight are folded on top of it,
        // so a slow list never undoes a live update (same as the chat's status line).
        val seen = mutableListOf<CodingJob>()
        var loaded = false
        launch {
            repo.jobEvents.collect { o ->
                val job = CodingJob.from(o) ?: return@collect
                if (!loaded) seen += job
                jobs = applyCodingJobChange(jobs, job, sessionId)
            }
        }
        runCatching { withContext(Dispatchers.IO) { repo.listJobs(sessionId, activeOnly = false) } }
            .onSuccess { r -> jobs = seen.fold(CodingJob.listFrom(r)) { acc, j -> applyCodingJobChange(acc, j, sessionId) } }
        loaded = true
    }

    fun act(id: String, what: String, call: suspend () -> Unit) {
        if (busyId != null) return
        busyId = id
        error = ""
        scope.launch {
            try {
                withContext(Dispatchers.IO) { call() }
            } catch (e: CancellationException) {
                throw e
            } catch (e: JarvisRpcException) {
                error = codingErrorText(e, what)
            } catch (_: Exception) {
                error = "Couldn’t $what. Check the connection and try again."
            } finally {
                busyId = null
            }
        }
    }

    val shown = visibleCodingJobs(jobs)
    if (shown.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("CODING ON YOUR LAPTOP", color = JarvisPalette.TextFaint, fontSize = 11.sp,
                fontWeight = FontWeight.Medium, letterSpacing = 0.8.sp, modifier = Modifier.weight(1f))
            val running = runningCount(jobs)
            if (running > 0) Text("$running running", color = c.faint, fontSize = 11.sp)
        }
        shown.forEach { job ->
            androidx.compose.runtime.key(job.id) {
                CodingJobCard(
                    job = job,
                    busy = busyId == job.id,
                    onOpen = { onOpenJob(job.id) },
                    onAllow = { act(job.id, "send your answer") { repo.respondJob(job.id, allow = true) } },
                    onDeny = { act(job.id, "send your answer") { repo.respondJob(job.id, allow = false) } },
                    onStop = { act(job.id, "stop it") { repo.cancelJob(job.id) } },
                )
            }
        }
        if (error.isNotEmpty()) Text(error, color = JarvisPalette.Warning, fontSize = 12.sp)
        Text("These run on your laptop, never on the server.", color = c.faint, fontSize = 11.sp)
    }
}

/** A daemon error for a CLI job action, in plain words. */
internal fun codingErrorText(e: JarvisRpcException, what: String): String = when (e.code) {
    "unknown_method" -> "This Cindro Core can’t $what yet."
    "not_found" -> "That session has already ended."
    else -> e.message?.takeIf { it.isNotBlank() } ?: "Couldn’t $what."
}
