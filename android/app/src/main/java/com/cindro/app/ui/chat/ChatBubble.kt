package com.cindro.app.ui.chat

import androidx.compose.animation.AnimatedVisibility
import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cindro.app.JarvisApp
import com.cindro.app.ui.design.CindroIcon
import com.cindro.app.ui.design.CindroKind
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.design.Toasts
import com.cindro.app.ui.design.cindroColors
import com.cindro.app.ui.design.toTextStyle
import com.cindro.app.ui.face.BotFace
import com.cindro.app.ui.face.FaceStates
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.theme.LocalAppearance
import com.cindro.app.ui.util.HapticButton
import com.cindro.app.ui.util.HapticOutlinedButton
import com.cindro.app.widget.WidgetLauncherSnapshot
import com.cindro.app.widget.WidgetPinHelper
import com.cindro.app.widget.WidgetPreviewStore
import kotlinx.coroutines.delay

@Composable
fun ChatBubble(
    item: ChatItem,
    onApprove: (ChatItem.Approval, String) -> Unit,
    selecting: Boolean = false,
    selected: Boolean = false,
    onClick: () -> Unit = {},
    onLongClick: () -> Unit = {},
    onStreamReveal: () -> Unit = {},
    onWidgetAction: (com.google.gson.JsonObject) -> Unit = {},
    onOpenConnectors: (() -> Unit)? = null,
    onOpenContextualConnector: ((ChatItem.ConnectorSettings) -> Unit)? = null,
    onOpenSetup: (() -> Unit)? = null,
    onReviewSpecialist: ((String) -> Unit)? = null,
    /** The turn is still running after this (latest) bot message: its face thinks. */
    botThinking: Boolean = false,
) {
    // Long-press anywhere on a bubble enters / toggles selection; in selecting
    // mode a plain tap toggles too. The selected bubble dims slightly.
    val selectable = Modifier
        .fillMaxWidth()
        .combinedClickable(onClick = onClick, onLongClick = onLongClick)
        .alpha(if (selecting && !selected) 0.55f else 1f)
    Box(selectable) {
        when (item) {
            is ChatItem.Message -> MessageBubble(item, selected, onStreamReveal, botThinking, showCopy = !selecting)
            is ChatItem.Thinking -> {
                if (LocalDetailedChat.current) ThinkingBubble(item)
                else if (item.endedAtMs == null) Text(
                    "Thinking", modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                    style = MaterialTheme.typography.labelMedium, color = JarvisPalette.TextSecondary,
                )
            }
            is ChatItem.ToolCall -> ToolCallBubble(item)
            is ChatItem.Diff -> DiffBubble(item)
            is ChatItem.Approval -> ApprovalCard(item, onApprove)
            is ChatItem.ConnectorSettings -> GlowCard(modifier = Modifier.fillMaxWidth()) {
                Column {
                    val title = when (item.service) {
                        "calendar" -> "Google Calendar"
                        "gmail" -> "Gmail"
                        "drive" -> "Google Drive"
                        "github" -> "GitHub"
                        "canvas" -> "Canvas"
                        else -> ""
                    }
                    Text(if (title.isBlank()) "Connect accounts" else "Connect $title", style = MaterialTheme.typography.titleMedium)
                    if (item.purpose.isNotBlank()) Text(item.purpose, style = MaterialTheme.typography.bodySmall,
                        color = JarvisPalette.TextSecondary, modifier = Modifier.padding(vertical = 4.dp))
                    if (title.isNotBlank() && onOpenContextualConnector != null) {
                        HapticOutlinedButton(onClick = { onOpenContextualConnector(item) }) { Text("Review connection") }
                    } else if (onOpenConnectors != null) {
                        HapticOutlinedButton(onClick = onOpenConnectors) { Text("Open connector settings") }
                    }
                }
            }
            is ChatItem.SetupReview -> GlowCard(modifier = Modifier.fillMaxWidth()) {
                Column {
                    Text(item.name?.let { "Setup proposal for $it" } ?: "Setup card",
                        style = MaterialTheme.typography.titleMedium)
                    val specialist = item.specialistCardId
                    if (specialist != null && onReviewSpecialist != null) {
                        HapticOutlinedButton(onClick = { onReviewSpecialist(specialist) }) { Text("Review specialist") }
                    } else if (specialist == null && onOpenSetup != null) {
                        HapticOutlinedButton(onClick = onOpenSetup) { Text("Review in setup") }
                    }
                }
            }
            is ChatItem.Call -> CallBubble(item)
            is ChatItem.Error -> ErrorBubble(item)
            is ChatItem.FileOffer -> FileOfferBubble(item)
            is ChatItem.Attachment -> AttachmentBubble(item)
            is ChatItem.Widget -> WidgetBubble(item, onWidgetAction)
        }
    }
}

private data class PreviewConfirmation(
    val sessionId: String,
    val authority: String,
    val title: String,
    val spec: com.google.gson.JsonObject,
)

@Composable
internal fun WidgetBubble(item: ChatItem.Widget, onWidgetAction: (com.google.gson.JsonObject) -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val session = item.sessionId.takeIf { item.serverOwned }
    var confirmPin by remember(item.id) { mutableStateOf<PreviewConfirmation?>(null) }
    val preview = remember(item.specJson, item.title, item.liveValues, session) {
        if (session.isNullOrBlank()) null
        else WidgetLauncherSnapshot.create(item.specJson, item.liveValues, item.title)
    }
    confirmPin?.let { draft ->
        AlertDialog(
            onDismissRequest = { confirmPin = null },
            title = { Text("Pin a read-only preview?") },
            text = {
                Column(
                    Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text("Anyone who can see your home screen can read this copy. Tap it to open the conversation in Cindro.")
                    Text(WidgetLauncherSnapshot.spokenSummary(draft.spec), style = MaterialTheme.typography.bodySmall)
                }
            },
            dismissButton = { TextButton(onClick = { confirmPin = null }) { Text("Cancel") } },
            confirmButton = {
                TextButton(onClick = {
                    confirmPin = null
                    val saved = WidgetPreviewStore.save(
                        context, draft.sessionId, draft.authority, draft.title, draft.spec.toString(),
                    )
                    val message = when {
                        saved == null -> "Connect to your paired Cindro Core to save this preview"
                        WidgetPinHelper.requestPreview(context, saved) -> "Confirm the preview in your launcher"
                        else -> "Preview saved. Add Cindro Preview from your home-screen widget picker"
                    }
                    Toasts.show(message, if (saved == null) "alert" else "grid", if (saved == null) CindroKind.Warn else CindroKind.Neutral)
                }) { Text("Save preview") }
            },
        )
    }
    val cardWidth = if (item.serverOwned) Modifier.widthIn(max = 560.dp) else Modifier
    Column(
        cardWidth
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(JarvisPalette.Surface)
            .border(1.dp, JarvisPalette.Outline2, RoundedCornerShape(12.dp))
            .padding(if (item.serverOwned) 16.dp else 12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (item.title.isNotBlank()) {
                Text(item.title, modifier = Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            } else Spacer(Modifier.weight(1f))
            if (!item.serverOwned) TextButton(
                onClick = {
                    val ok = com.cindro.app.widget.WidgetPinHelper.pinToHome(
                        context, item.id, item.specJson, item.title.ifBlank { "Cindro" })
                    Toasts.show(
                        if (ok) "Confirm to add the widget to your home screen"
                        else "Add it from your home-screen widget list",
                        "grid",
                    )
                },
            ) { Text("Pin to Home") }
            else if (preview != null && session != null) {
                val app = context.applicationContext as JarvisApp
                val connection by app.repository.connectionState.collectAsStateWithLifecycle()
                val authority = remember(connection) { WidgetPreviewStore.scopeForSaving(context) }
                if (authority != null) TextButton(onClick = {
                    if (WidgetPreviewStore.scopeForSaving(context) == authority) {
                        confirmPin = PreviewConfirmation(
                            session, authority, WidgetLauncherSnapshot.friendlyTitle(item.title), preview,
                        )
                    }
                }) { Text("Pin preview") }
            }
        }
        if (item.serverOwned) HorizontalDivider(color = JarvisPalette.Outline)
        Spacer(Modifier.height(if (item.serverOwned) 12.dp else 8.dp))
        WidgetRenderer(item.specJson, item.liveValues, item.serverOwned, onWidgetAction)
    }
}

@Composable
private fun FileOfferBubble(item: ChatItem.FileOffer) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val isImage = item.mime?.startsWith("image/") == true && item.b64 != null
    GlowCard(modifier = Modifier.fillMaxWidth(), accent = true) {
        Column {
            Text(
                text = item.name.ifBlank { "file" },
                style = MaterialTheme.typography.titleMedium,
                color = JarvisPalette.Accent,
            )
            item.size?.let { sz ->
                Text(
                    text = humanSize(sz) + (item.mime?.let { "  •  $it" } ?: ""),
                    style = MaterialTheme.typography.bodySmall,
                    color = JarvisPalette.TextSecondary,
                )
            }
            if (isImage && item.b64 != null) {
                // Render images inline (tap to open fullscreen + save).
                val bmp = remember(item.b64) {
                    runCatching {
                        val raw = Base64.decode(item.b64, Base64.DEFAULT)
                        val b = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                        BitmapFactory.decodeByteArray(raw, 0, raw.size, b)
                        var s = 1
                        while (b.outWidth / s > 2048) s *= 2
                        BitmapFactory.decodeByteArray(
                            raw, 0, raw.size, BitmapFactory.Options().apply { inSampleSize = s },
                        )?.asImageBitmap()
                    }.getOrNull()
                }
                if (bmp != null) {
                    var showViewer by remember { mutableStateOf(false) }
                    Spacer(Modifier.height(8.dp))
                    Image(
                        bitmap = bmp,
                        contentDescription = item.name,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 360.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .clickable { showViewer = true },
                    )
                    if (showViewer) {
                        ImageViewerDialog(b64 = item.b64, onDismiss = { showViewer = false })
                    }
                }
            }
            if (item.b64 != null) {
                Spacer(Modifier.height(8.dp))
                HapticOutlinedButton(onClick = {
                    val ok = saveFileToDownloads(context, item.b64, item.name, item.mime)
                    if (ok) Toasts.show("Saved to Downloads", "check", CindroKind.Ok)
                    else Toasts.show("Couldn't save", "alert", CindroKind.Bad)
                }) {
                    Icon(Icons.Filled.Download, contentDescription = null, modifier = Modifier.size(16.dp))
                    Text("  Save to Downloads")
                }
            }
        }
    }
}

private fun humanSize(bytes: Long): String = when {
    bytes >= 1_000_000 -> "%.1f MB".format(bytes / 1_000_000.0)
    bytes >= 1_000 -> "%.0f KB".format(bytes / 1_000.0)
    else -> "$bytes B"
}

@Composable
private fun MessageBubble(
    item: ChatItem.Message,
    selected: Boolean = false,
    onStreamReveal: () -> Unit = {},
    botThinking: Boolean = false,
    /** Off while picking messages: a tap there toggles the selection instead. */
    showCopy: Boolean = true,
) {
    val appearance = LocalAppearance.current
    val isUser = item.role == "user"
    val isTeammate = item.role == "teammate"

    // Typewriter reveal: while streaming, animate the number of visible characters
    // up to the accumulated text length (~ a few hundred chars/sec). When the
    // streaming flag clears (turn final) the full text snaps in.
    var revealed by remember(item.id) { mutableIntStateOf(if (item.streaming) 0 else item.text.length) }
    // Count of WORDS revealed so far — a haptic tick fires once per newly-revealed
    // word (not per character/batch) so the streaming "purr" tracks real typing.
    var wordsRevealed by remember(item.id) { mutableIntStateOf(if (item.streaming) 0 else wordCount(item.text)) }
    LaunchedEffect(item.text, item.streaming) {
        if (!item.streaming || appearance.reducedMotion) {
            revealed = item.text.length
            return@LaunchedEffect
        }
        // Reveal forward toward the current text length. ~16ms/char ≈ 60 chars/sec
        // floor, but we step by a small batch so longer replies feel ChatGPT-fast
        // (~300+ chars/sec). The bubble GROWS as `revealed` climbs and the list
        // auto-scrolls to follow (ChatScreen keys its scroll off the live text),
        // so the reply flows DOWN like real typing.
        // Only animate up to what we actually DISPLAY. Past the cap the bubble shows a
        // truncation notice, so revealing further — and calling wordCount() over an
        // ever-growing prefix every frame — would just burn the main thread and could
        // ANR on a very long live reply even though only 12k chars render (Cursor +
        // Codex review). Bound the reveal target (and thus the word-count prefix) to it.
        val revealCap = item.text.length.coerceAtMost(MAX_MESSAGE_RENDER_CHARS)
        while (revealed < revealCap) {
            val step = (revealCap - revealed).coerceAtMost(REVEAL_BATCH)
            revealed += step
            // Fire a per-WORD haptic tick: when this step crossed one or more word
            // boundaries, tick once (the Haptics layer self-throttles bursts).
            val nowWords = wordCount(item.text.take(revealed))
            if (nowWords > wordsRevealed) {
                wordsRevealed = nowWords
                onStreamReveal()
            }
            delay(REVEAL_FRAME_MS)
        }
        // Longer than the display cap → mark fully revealed so `shown` is the full text
        // (which `display` truncates) and the streaming state clears instead of hanging.
        if (revealed < item.text.length) revealed = item.text.length
    }
    val shown = if (revealed >= item.text.length) item.text else item.text.take(revealed)
    // Guard the string handed to Compose's text layout. A single very long message (a
    // pasted file, a huge code/base64 dump) otherwise measures + wraps in FULL on the
    // main thread the instant the chat opens — the layout allocation OOMs / ANRs the
    // app, which is why a large session crashes while small ones are fine. Every other
    // renderer (tool output .take(2000), diff .take(400)) is capped for exactly this
    // reason; message + thinking text were the two that weren't. The full text stays
    // in item.text, so long-press → select → copy still yields the whole thing.
    val display = shown.take(MAX_MESSAGE_RENDER_CHARS)
    val truncation = "This message has ${item.text.length} characters. Tap copy for the full text."
        .takeIf { shown.length > MAX_MESSAGE_RENDER_CHARS }

    val streamingNow = item.streaming && revealed < item.text.length
    val scale = appearance.chatScale / 100f
    val style = DesignTokens.typeBody.toTextStyle().let {
        it.copy(fontSize = it.fontSize * scale, lineHeight = it.lineHeight * scale)
    }
    if (isUser) {
        // A Column: the caller wraps every bubble in a Box, which would stack the two.
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
            UserBubble(display, truncation, style, selected)
            if (showCopy && !item.streaming) CopyIconButton(item.text, label = "Copy message")
        }
    } else {
        val bot = LocalChatBot.current
        val face = when {
            isTeammate -> null
            streamingNow -> FaceStates.TALKING
            botThinking -> FaceStates.THINKING
            else -> FaceStates.IDLE
        }
        BotMessageRow(
            name = if (isTeammate) item.senderName.ifBlank { "Teammate" }
                else if (item.source.isNotBlank()) "${bot.name} · ${item.source}" else bot.name,
            atMs = item.atMs,
            faceState = face,
            aside = item.aside,
            modifier = Modifier.alpha(if (selected) 0.8f else 1f),
        ) {
            val ink = if (item.aside) cindroColors().mut else cindroColors().fg
            if (isTeammate) Text(display, color = ink, style = style)
            else ChatMarkdown(display, style = style, color = ink)
            if (truncation != null) Text(truncation, color = cindroColors().mut, style = DesignTokens.typeSmall.toTextStyle())
            // One tap copies the whole message (not just the capped display), like desktop.
            // Gated on the real streaming flag: the reveal can catch up mid-stream.
            if (showCopy && !item.streaming) CopyIconButton(item.text, label = "Copy message")
        }
    }
}

/**
 * A small copy icon: one tap puts [text] on the clipboard and the icon turns into a
 * check, like the desktop CopyButton (same icon and words). Android 13+ already shows
 * its own "Copied" confirmation, so a toast only shows on older phones, or when the
 * text was too long to copy whole.
 */
@Composable
internal fun CopyIconButton(text: String, label: String = "Copy", modifier: Modifier = Modifier) {
    if (text.isBlank()) return
    val c = cindroColors()
    val context = androidx.compose.ui.platform.LocalContext.current
    val haptics = com.cindro.app.ui.util.LocalHaptics.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(COPIED_RESET_MS)
            copied = false
        }
    }
    Box(
        modifier
            .size(48.dp) // the design system's minimum touch target; the icon stays small
            .clip(RoundedCornerShape(12.dp))
            .clickable(role = androidx.compose.ui.semantics.Role.Button) {
                haptics?.tap()
                when (com.cindro.app.ui.util.copyPlainText(context, text)) {
                    com.cindro.app.ui.util.CopyOutcome.Copied -> {
                        copied = true
                        if (android.os.Build.VERSION.SDK_INT < 33) Toasts.show("Copied", icon = "check", kind = CindroKind.Ok)
                    }
                    com.cindro.app.ui.util.CopyOutcome.CopiedStart -> {
                        copied = true
                        Toasts.show("Copied the first 100,000 characters", icon = "check", kind = CindroKind.Warn)
                    }
                    com.cindro.app.ui.util.CopyOutcome.Nothing ->
                        Toasts.show("Couldn't copy that", icon = "x", kind = CindroKind.Bad)
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        CindroIcon(
            if (copied) "check" else "copy", 16.dp,
            if (copied) c.green else c.mut,
            contentDescription = if (copied) "Copied" else label,
        )
    }
}

/** How long the copy icon shows its check before going back (desktop uses the same). */
internal const val COPIED_RESET_MS = 1400L

/** The user's bubble: s3 with a line2 hairline, corners 18/18/4/18, padding 14×9, at most 72% wide. */
@Composable
private fun UserBubble(text: String, truncation: String?, style: androidx.compose.ui.text.TextStyle, selected: Boolean) {
    val c = cindroColors()
    val shape = RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp, bottomEnd = 4.dp, bottomStart = 18.dp)
    androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxWidth()) {
        val max = maxWidth * 0.72f
        Box(
            Modifier
                .align(Alignment.CenterEnd)
                .widthIn(max = max)
                .clip(shape)
                .background(c.s3)
                .border(1.dp, c.line2, shape)
                .alpha(if (selected) 0.8f else 1f)
                .padding(horizontal = 14.dp, vertical = 9.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(text, color = c.fg, style = style)
                if (truncation != null) Text(truncation, color = c.mut, style = DesignTokens.typeSmall.toTextStyle())
            }
        }
    }
}

/** Width of the face column plus its gap: text and chips start here. */
internal val BOT_TEXT_INDENT = 36.dp

/**
 * A bot message with no box: a 26dp face with live state, then a who-line
 * (12sp mut: name · time) and the text sitting on the page. [faceState] null leaves
 * the face column empty (teammates).
 */
@Composable
internal fun BotMessageRow(
    name: String,
    atMs: Long,
    faceState: String?,
    modifier: Modifier = Modifier,
    aside: Boolean = false,
    content: @Composable () -> Unit,
) {
    val c = cindroColors()
    val bot = LocalChatBot.current
    val context = androidx.compose.ui.platform.LocalContext.current
    val time = remember(atMs) {
        if (atMs <= 0) "" else android.text.format.DateFormat.getTimeFormat(context).format(java.util.Date(atMs))
    }
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        Box(Modifier.width(BOT_TEXT_INDENT)) {
            if (faceState != null) BotFace(
                body = bot.body, color = bot.colour, personality = bot.personality,
                state = faceState, size = 26.dp,
            )
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                listOf(name, if (aside) "aside" else "", time).filter { it.isNotBlank() }.joinToString(" · "),
                color = c.mut,
                style = DesignTokens.typeTimer.toTextStyle(),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            content()
        }
    }
}

@Composable
fun TypingIndicator(modifier: Modifier = Modifier, label: String = "Preparing a response…") {
    val appearance = LocalAppearance.current
    Surface(
        modifier,
        color = JarvisPalette.Surface,
        shape = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp, bottomStart = 4.dp, bottomEnd = 14.dp),
    ) {
        Row(
            Modifier.padding(horizontal = 14.dp, vertical = 9.dp),
            horizontalArrangement = Arrangement.spacedBy(9.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (appearance.reducedMotion) {
                androidx.compose.foundation.Canvas(Modifier.size(8.dp)) {
                    drawCircle(Color.Gray)
                }
            } else {
                CircularProgressIndicator(modifier = Modifier.size(13.dp), color = JarvisPalette.Accent, strokeWidth = 2.dp)
            }
            Text(label, color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.labelMedium)
        }
    }
}

@Composable
private fun ThinkingBubble(item: ChatItem.Thinking) {
    // Collapsed by default, mirroring ToolCallBubble: a compact header row (a small
    // spinner while the turn is still reasoning, else a check; a ticking/frozen
    // elapsed-seconds label; a chevron) that expands to reveal the accumulated
    // reasoning text. The per-second tick lives HERE (LaunchedEffect), never in the
    // ViewModel — only startedAtMs/endedAtMs are shared state.
    var expanded by remember { mutableStateOf(false) }
    val running = item.endedAtMs == null

    var elapsedSec by remember(item.id) { mutableIntStateOf(thinkingElapsedSeconds(item)) }
    LaunchedEffect(item.id, item.endedAtMs) {
        if (item.endedAtMs == null) {
            while (true) {
                elapsedSec = thinkingElapsedSeconds(item)
                delay(1000)
            }
        } else {
            elapsedSec = thinkingElapsedSeconds(item)
        }
    }

    GlowCard(modifier = Modifier.fillMaxWidth()) {
        Column {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth().clickable { expanded = !expanded },
            ) {
                if (running) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = JarvisPalette.Accent,
                    )
                } else {
                    Icon(
                        Icons.Filled.CheckCircle, contentDescription = null,
                        tint = JarvisPalette.Success, modifier = Modifier.size(18.dp),
                    )
                }
                Text(
                    text = "  " + if (running) "Thinking… ${elapsedSec}s" else "Thought for ${elapsedSec}s",
                    style = MaterialTheme.typography.titleMedium,
                    color = JarvisPalette.TextPrimary,
                    maxLines = 1,
                    modifier = Modifier.weight(1f),
                )
                Icon(
                    Icons.Filled.KeyboardArrowDown,
                    contentDescription = if (expanded) "collapse" else "expand",
                    tint = JarvisPalette.TextSecondary,
                    modifier = Modifier.size(20.dp).rotate(if (expanded) 180f else 0f),
                )
            }
            AnimatedVisibility(visible = expanded) {
                Column {
                    Spacer(Modifier.height(8.dp))
                    // Same unbounded-layout guard as MessageBubble: a huge "thinking"
                    // block would otherwise blow up main-thread text layout on load.
                    // Full text stays selectable (long-press to copy).
                    val display = if (item.text.length > MAX_MESSAGE_RENDER_CHARS)
                        item.text.take(MAX_MESSAGE_RENDER_CHARS) +
                            "\n… (${item.text.length} chars — truncated for display)"
                    else item.text
                    MonoBlock(display)
                }
            }
        }
    }
}

/** Elapsed whole seconds since [item] started thinking — from now if still running
 *  (endedAtMs == null), else frozen at the stamped endedAtMs. */
private fun thinkingElapsedSeconds(item: ChatItem.Thinking): Int {
    val end = item.endedAtMs ?: System.currentTimeMillis()
    return ((end - item.startedAtMs) / 1000).toInt().coerceAtLeast(0)
}

@Composable
private fun ToolCallBubble(item: ChatItem.ToolCall) {
    // Collapsed by default: a compact row with a small spinner (running) / check
    // (done) / error (failed). Tap to expand the params + output. Keeps the
    // transcript clean while every tool call stays inspectable.
    val running = item.output == null && item.ok == null && item.images.isEmpty()
    var expanded by remember { mutableStateOf(false) }
    val detailed = LocalDetailedChat.current
    // Detailed always has something behind the expander: at least the raw tool name.
    val canExpand = detailed
    GlowCard(modifier = Modifier.fillMaxWidth()) {
        Column {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth().clickable(enabled = canExpand, onClickLabel = "Show tool details") { expanded = !expanded },
            ) {
                // status: a small spinning reactor while running, else check / error
                when {
                    running -> CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = JarvisPalette.Accent,
                    )
                    item.ok == false -> Icon(
                        Icons.Filled.Error, contentDescription = null,
                        tint = JarvisPalette.Error, modifier = Modifier.size(18.dp),
                    )
                    else -> Icon(
                        Icons.Filled.CheckCircle, contentDescription = null,
                        tint = JarvisPalette.Success, modifier = Modifier.size(18.dp),
                    )
                }
                // Simple: the server's label. Detailed (I4): one plain sentence from the tool
                // name and its key argument (ToolWords, shared with the desktop through
                // design/tool-words.json); the raw name and JSON sit behind the expander.
                // remember: describe() parses the arguments; don't redo it every recomposition.
                val lbl = remember(detailed, item.name, item.argsJson, running, item.label) {
                    if (detailed) ToolWords.describe(item.name, item.argsJson, !running, item.label)
                    else ToolWords.clean(item.label).ifEmpty { "Used a tool" }
                }
                Column(Modifier.weight(1f)) {
                    Text(
                        text = "  $lbl",
                        style = MaterialTheme.typography.titleMedium,
                        color = JarvisPalette.TextPrimary,
                        maxLines = if (detailed) 2 else 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Text(
                    text = if (running) "In progress" else if (item.ok == false) "Failed" else "Done",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (item.ok == false) JarvisPalette.Error else JarvisPalette.TextSecondary,
                )
                if (canExpand) Icon(
                    Icons.Filled.KeyboardArrowDown,
                    contentDescription = if (expanded) "Collapse details" else "Expand details",
                    tint = JarvisPalette.TextSecondary,
                    modifier = Modifier.size(20.dp).rotate(if (expanded) 180f else 0f),
                )
            }
            if (item.images.isNotEmpty()) ToolCallBody(item, showOutput = false)
            AnimatedVisibility(visible = canExpand && expanded) {
                Column {
                    if (item.detail.isNotEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        item.detail.forEach { (k, v) ->
                            Row {
                                Text(k.uppercase(), style = MaterialTheme.typography.labelSmall,
                                    color = JarvisPalette.Accent, modifier = Modifier.width(72.dp))
                                Text(v, style = MaterialTheme.typography.labelSmall,
                                    color = JarvisPalette.TextSecondary, maxLines = 2)
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    Text("tool", style = MaterialTheme.typography.labelSmall, color = JarvisPalette.Accent)
                    Spacer(Modifier.height(2.dp))
                    // Raw, but never invisible: control and bidi characters show as \uXXXX.
                    MonoBlock(ToolWords.reveal(item.name + (item.server?.takeIf { it.isNotBlank() }?.let { "  · $it" } ?: "")))
                    item.argsJson?.takeIf { it.isNotBlank() && it != "{}" }?.let { args ->
                        Spacer(Modifier.height(8.dp))
                        Text("parameters", style = MaterialTheme.typography.labelSmall,
                            color = JarvisPalette.Accent)
                        Spacer(Modifier.height(2.dp))
                        MonoBlock(ToolWords.reveal(args.take(4000)))
                    }
                    if (item.output?.isNotBlank() == true && item.images.isEmpty()) {
                        Spacer(Modifier.height(8.dp))
                        Text("output", style = MaterialTheme.typography.labelSmall,
                            color = JarvisPalette.Accent)
                    }
                    if (item.images.isEmpty()) ToolCallBody(item, showOutput = true)
                }
            }
        }
    }
}

@Composable
private fun ToolCallBody(item: ChatItem.ToolCall, showOutput: Boolean) {
    Column {
            if (item.images.isNotEmpty()) {
                // Render screenshots / image results as actual pictures. Decode with
                // BitmapFactory (downsampled so a 3-monitor screenshot can't OOM) and
                // draw via Compose Image — Coil 2.x has no ByteArray fetcher, so this
                // is the reliable path for inline base64.
                item.images.forEach { b64 ->
                    val bmp = remember(b64) {
                        runCatching {
                            val raw = Base64.decode(b64, Base64.DEFAULT)
                            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                            BitmapFactory.decodeByteArray(raw, 0, raw.size, bounds)
                            var sample = 1
                            while (bounds.outWidth / sample > 2048) sample *= 2
                            BitmapFactory.decodeByteArray(
                                raw, 0, raw.size,
                                BitmapFactory.Options().apply { inSampleSize = sample },
                            )?.asImageBitmap()
                        }.getOrNull()
                    }
                    if (bmp != null) {
                        var showViewer by remember { mutableStateOf(false) }
                        Spacer(Modifier.height(6.dp))
                        Image(
                            bitmap = bmp,
                            contentDescription = "image result — tap to open",
                            contentScale = ContentScale.Fit,
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 360.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .clickable { showViewer = true },
                        )
                        if (showViewer) {
                            ImageViewerDialog(b64 = b64, onDismiss = { showViewer = false })
                        }
                    }
                }
            } else if (showOutput) {
                item.output?.takeIf { it.isNotBlank() }?.let { out ->
                    Spacer(Modifier.height(6.dp))
                    MonoBlock(ToolWords.reveal(out.take(2000)))
                    // Copies the full output, even past the 2000 shown, so say it was cut.
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            if (out.length > 2000) "Showing 2,000 of ${"%,d".format(out.length)} characters" else "",
                            color = cindroColors().mut, style = DesignTokens.typeSmall.toTextStyle(),
                            modifier = Modifier.weight(1f),
                        )
                        CopyIconButton(out, label = "Copy output")
                    }
                }
            }
        }
}

@Composable
private fun DiffBubble(item: ChatItem.Diff) {
    GlowCard(modifier = Modifier.fillMaxWidth(), accent = true) {
        Column {
            Text(
                text = item.path,
                style = MaterialTheme.typography.titleMedium,
                color = JarvisPalette.Accent,
            )
            Spacer(Modifier.height(6.dp))
            DiffBlock(item.patch)
        }
    }
}

@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun ApprovalCard(item: ChatItem.Approval, onApprove: (ChatItem.Approval, String) -> Unit) {
    // Ids, tool names and policy rules only appear when the user asks for
    // Details — not automatically in Detailed chat — so the card reads plainly.
    var showDetails by remember(item.approvalId) { mutableStateOf(false) }
    // A long command must be opened in full before Allow is offered.
    var codeOpen by remember(item.approvalId) { mutableStateOf(false) }
    val action = item.action
    val legacyActionState = item.actionState.takeIf { action == null }
    val pending = item.resolved == null && legacyActionState == null &&
        (action == null || action.status == "awaiting_approval")
    val riskColor = when (item.risk.lowercase()) {
        "high" -> JarvisPalette.Error
        "medium" -> JarvisPalette.Accent
        else -> JarvisPalette.Success
    }
    GlowCard(modifier = Modifier.fillMaxWidth(), accent = true) {
        Column {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.Warning, contentDescription = null, tint = riskColor, modifier = Modifier.height(18.dp))
                Text(
                    text = "  " + (action?.stateLabel ?: if (pending) "Needs your approval" else "Approval response"),
                    style = MaterialTheme.typography.titleMedium,
                    color = riskColor,
                )
            }
            item.card?.jobTitle?.let(::forJobLabel)?.let {
                Text(it, color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall,
                    maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.height(6.dp))
            val card = item.card
            if (action != null) {
                Text(action.plainTitle, color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.titleSmall)
                com.cindro.app.ui.shell.ActionContext(action, showDetails, codeOpen) { codeOpen = true }
                if (showDetails) {
                    Text(
                        (listOf(action.tool, action.operation, action.target, action.id, action.taskId, action.approvalId) +
                            com.cindro.app.protocol.ApprovalWords.details(action.changeDetail))
                            .filter(String::isNotBlank).joinToString("\n"),
                        color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.labelSmall,
                    )
                }
            } else if (card != null && card.what.isNotBlank()) {
                // E08.09: the same structured card as the desktop.
                val words = com.cindro.app.protocol.ApprovalWords
                val device = words.isDeviceAction(card.detail)
                Text(card.plainTitle, color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.titleSmall)
                // A device card always says how risky it is, like the desktop and the history.
                val risk = words.risk(card.detail, card.risk)
                if (device && risk.isNotBlank())
                    Text("$risk risk", color = if (risk == "high") JarvisPalette.Error else JarvisPalette.TextSecondary,
                        style = MaterialTheme.typography.labelLarge)
                if (card.why.isNotBlank()) {
                    Text(card.why, color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall)
                }
                if (!device && item.summary.isNotBlank() && item.summary != card.title && item.summary != card.why)
                    Text(item.summary, color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.bodyMedium)
                val warning = words.warning(card.detail)
                if (warning.isNotEmpty())
                    Text(warning, color = JarvisPalette.Error, style = MaterialTheme.typography.bodyMedium)
                Spacer(Modifier.height(6.dp))
                com.cindro.app.ui.design.CommandBlock(words.command(card.detail), "Command", words.commandStats(card.detail),
                    codeOpen, { codeOpen = true })
                com.cindro.app.ui.design.CommandBlock(words.stdin(card.detail), "Input", words.stdinStats(card.detail),
                    codeOpen, { codeOpen = true })
                words.lines(card.detail, all = showDetails).forEach {
                    Text(it, color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall)
                }
                if (showDetails) {
                    Text(
                        (listOf("What: ${card.what}" + if (card.target.isNotBlank()) "  →  ${card.target}" else "") +
                            words.details(card.detail)).joinToString("\n"),
                        color = JarvisPalette.TextSecondary,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                card.detailText?.takeIf { it.isNotBlank() }?.let {
                    Spacer(Modifier.height(6.dp))
                    // Shown in full up to a long limit, and always saying when it was cut.
                    if (card.detailKind == "diff") DiffBlock(it) else MonoBlock(words.clip(words.sanitize(it), 4000))
                }
                if (card.destinations.isNotEmpty()) {
                    Text("Goes to: ${card.destinations.joinToString(", ")}", color = JarvisPalette.TextSecondary,
                        style = MaterialTheme.typography.bodySmall)
                }
                if (card.safer.isNotEmpty()) {
                    Text("Safer: ${card.safer.joinToString(" · ")}", color = JarvisPalette.TextSecondary,
                        style = MaterialTheme.typography.labelSmall)
                }
                if (showDetails && card.actionHash.isNotBlank()) {
                    Text("action ${card.actionHash.take(12)} · policy rev ${card.policyRev}",
                        color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.labelSmall)
                }
            } else {
                Text(item.summary, color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.bodyMedium)
            }
            if (action != null || (card != null && card.what.isNotBlank())) {
                TextButton(onClick = { showDetails = !showDetails }) {
                    Text(if (showDetails) "Hide details" else "Details")
                }
            } else {
                Spacer(Modifier.height(12.dp))
            }
            if (legacyActionState != null) {
                val status = when (legacyActionState) {
                    "approved" -> "Approved"
                    "executing" -> "Running the approved action…"
                    "completed" -> "Completed"
                    "denied" -> "Denied"
                    "expired" -> "Expired"
                    "cancelled", "canceled" -> "Canceled"
                    "failed" -> item.actionError?.takeIf { it.isNotBlank() }?.let { "Failed — $it" } ?: "Failed"
                    else -> "Approval outcome unavailable"
                }
                Text(status, color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.labelLarge)
            } else if (pending && card != null) {
                // Allow waits until all of it was seen (long code opened, every setting
                // in Details), and stays off when part of it can't be shown; says why.
                val blockReason = com.cindro.app.protocol.ApprovalWords.blockReason(
                    action?.changeDetail ?: card.detail, codeOpen, detailsOpen = showDetails)
                val ready = blockReason.isEmpty()
                androidx.compose.foundation.layout.FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    card.choices.forEach { choice ->
                        val label = com.cindro.app.protocol.ApprovalCardEvent.label(choice)
                        if (choice == "deny") {
                            HapticOutlinedButton(onClick = { onApprove(item, "deny") }) { Text(label) }
                        } else if (choice == "once") {
                            HapticButton(
                                onClick = { onApprove(item, "once") },
                                enabled = ready,
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = JarvisPalette.Accent, contentColor = JarvisPalette.OnAccent,
                                ),
                            ) { Text(label) }
                        } else {
                            HapticOutlinedButton(onClick = { onApprove(item, choice) }, enabled = ready) { Text(label) }
                        }
                    }
                }
                if (!ready) Text(blockReason, color = JarvisPalette.Warning, style = MaterialTheme.typography.labelSmall)
                if ("once" in card.choices && com.cindro.app.protocol.ApprovalWords.command(action?.changeDetail ?: card.detail).isNotEmpty())
                    Text("Allow once allows only this one command.", color = JarvisPalette.TextSecondary,
                        style = MaterialTheme.typography.labelSmall)
            } else if (!pending && action == null) {
                Text(
                    com.cindro.app.protocol.ApprovalCardEvent.outcomeLabel(item.resolved) ?: "Approval outcome unavailable",
                    color = JarvisPalette.TextSecondary,
                    style = MaterialTheme.typography.labelLarge,
                )
            } else if (pending) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    HapticOutlinedButton(onClick = { onApprove(item, "deny") }) { Text("Deny") }
                    HapticButton(
                        onClick = { onApprove(item, "allow") },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = JarvisPalette.Accent, contentColor = JarvisPalette.OnAccent,
                        ),
                    ) { Text("Allow") }
                    HapticOutlinedButton(onClick = { onApprove(item, "always") }) { Text("Always") }
                }
            }
        }
    }
}

@Composable
private fun ErrorBubble(item: ChatItem.Error) {
    Surface(
        color = JarvisPalette.Error.copy(alpha = 0.12f),
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Error, contentDescription = null, tint = JarvisPalette.Error, modifier = Modifier.height(18.dp))
            Text("  ${item.message}", color = JarvisPalette.Error, style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.weight(1f))
            CopyIconButton(item.message, label = "Copy error")
        }
    }
}

@Composable
private fun MonoBlock(text: String) {
    Box(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(JarvisPalette.Background)
            .horizontalScroll(rememberScrollState())
            .padding(10.dp),
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.bodySmall.copy(fontFamily = com.cindro.app.ui.theme.GeistMono),
            color = JarvisPalette.TextSecondary,
        )
    }
}

@Composable
private fun DiffBlock(patch: String) {
    Box(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(JarvisPalette.Background)
            .horizontalScroll(rememberScrollState())
            .padding(10.dp),
    ) {
        Column {
            patch.lineSequence().take(400).forEach { line ->
                val color = when {
                    line.startsWith("+") && !line.startsWith("+++") -> JarvisPalette.Success
                    line.startsWith("-") && !line.startsWith("---") -> JarvisPalette.Error
                    line.startsWith("@@") -> JarvisPalette.Accent
                    else -> JarvisPalette.TextSecondary
                }
                Text(
                    text = line.ifEmpty { " " },
                    style = MaterialTheme.typography.bodySmall.copy(fontFamily = com.cindro.app.ui.theme.GeistMono),
                    color = color,
                )
            }
        }
    }
}

// Typewriter reveal pacing: reveal up to REVEAL_BATCH chars every REVEAL_FRAME_MS,
// i.e. ~ (REVEAL_BATCH * 1000 / REVEAL_FRAME_MS) chars/sec (≈ 350/sec by default).
private const val REVEAL_BATCH = 7
private const val REVEAL_FRAME_MS = 20L

// Max characters actually handed to a message/thinking Text layout. Compose measures
// and wraps the WHOLE string on the main thread, so an unbounded very-long message
// OOMs/ANRs the app when a large session is opened (small ones are fine). ~12k chars
// (~1,800 words) comfortably shows even long replies; anything past it is truncated
// for DISPLAY only — the full text is retained in the model and stays copyable.
private const val MAX_MESSAGE_RENDER_CHARS = 12_000

/** Number of whitespace-delimited words in [s] (used for per-word streaming
 *  haptics). Cheap; called only on the revealed prefix while streaming. */
private fun wordCount(s: String): Int {
    if (s.isBlank()) return 0
    return s.trim().split(Regex("\\s+")).size
}


/** A finished phone call: who, outcome, length; tap to show the transcript. */
@Composable
internal fun CallBubble(item: ChatItem.Call) {
    var open by androidx.compose.runtime.saveable.rememberSaveable(item.id) { androidx.compose.runtime.mutableStateOf(false) }
    GlowCard(modifier = Modifier.fillMaxWidth().clickable { open = !open }) {
        Column {
            val name = item.botName.ifBlank { "Cindro" }
            Text(
                (if (item.inbound) "↙ You called $name" else "↗ $name called you"),
                style = MaterialTheme.typography.titleMedium,
            )
            val outcome = when (item.outcome) {
                "completed" -> "Completed"; "missed" -> "Missed"; "declined" -> "Declined"
                "cancelled" -> "Cancelled"; "failed" -> "Failed"; "disconnected" -> "Dropped"
                else -> item.outcome
            }
            val length = if (item.durationS > 0) " · %d:%02d".format(item.durationS / 60, item.durationS % 60) else ""
            Text("Phone call · $outcome$length", style = MaterialTheme.typography.bodySmall,
                color = JarvisPalette.TextSecondary)
            if (open && item.transcript.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                item.transcript.forEach { line ->
                    Text(line, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(vertical = 1.dp))
                }
            } else if (item.transcript.isNotEmpty()) {
                Text("Tap for the transcript", style = MaterialTheme.typography.labelSmall,
                    color = JarvisPalette.TextSecondary)
            }
        }
    }
}
