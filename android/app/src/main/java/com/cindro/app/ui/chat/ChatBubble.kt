package com.cindro.app.ui.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.util.HapticButton
import com.cindro.app.ui.util.HapticOutlinedButton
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
    onOpenSetup: (() -> Unit)? = null,
) {
    // Long-press anywhere on a bubble enters / toggles selection; in selecting
    // mode a plain tap toggles too. The selected bubble dims slightly.
    val selectable = Modifier
        .fillMaxWidth()
        .combinedClickable(onClick = onClick, onLongClick = onLongClick)
        .alpha(if (selecting && !selected) 0.55f else 1f)
    Box(selectable) {
        when (item) {
            is ChatItem.Message -> MessageBubble(item, selected, onStreamReveal)
            is ChatItem.Thinking -> ThinkingBubble(item)
            is ChatItem.ToolCall -> ToolCallBubble(item)
            is ChatItem.Diff -> DiffBubble(item)
            is ChatItem.Approval -> ApprovalCard(item, onApprove)
            is ChatItem.ConnectorSettings -> GlowCard(modifier = Modifier.fillMaxWidth()) {
                Column {
                    Text("Connect accounts", style = MaterialTheme.typography.titleMedium)
                    if (onOpenConnectors != null) {
                        HapticOutlinedButton(onClick = onOpenConnectors) { Text("Open connector settings") }
                    }
                }
            }
            is ChatItem.SetupReview -> GlowCard(modifier = Modifier.fillMaxWidth()) {
                Column {
                    Text(item.name?.let { "Setup proposal for $it" } ?: "Setup card",
                        style = MaterialTheme.typography.titleMedium)
                    if (onOpenSetup != null) {
                        HapticOutlinedButton(onClick = onOpenSetup) { Text("Review in setup") }
                    }
                }
            }
            is ChatItem.Error -> ErrorBubble(item)
            is ChatItem.FileOffer -> FileOfferBubble(item)
            is ChatItem.Widget -> WidgetBubble(item, onWidgetAction)
        }
    }
}

@Composable
private fun WidgetBubble(item: ChatItem.Widget, onWidgetAction: (com.google.gson.JsonObject) -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(JarvisPalette.Surface)
            .border(1.dp, JarvisPalette.Outline2, RoundedCornerShape(12.dp))
            .padding(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("CANVAS", color = JarvisPalette.TextFaint, fontSize = 8.sp, letterSpacing = 1.2.sp)
            if (item.title.isNotEmpty()) {
                Spacer(Modifier.width(6.dp))
                Text(
                    item.title,
                    color = JarvisPalette.TextPrimary,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.weight(1f))
            // One-tap "pin to home screen" — turns this canvas into a real Android
            // widget that updates live (stashes the spec; the launcher places it).
            Text(
                "📌 PIN",
                color = JarvisPalette.TextSecondary,
                fontSize = 9.sp,
                letterSpacing = 1.0.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier
                    .clip(RoundedCornerShape(6.dp))
                    .clickable {
                        val ok = com.cindro.app.widget.WidgetPinHelper.pinToHome(
                            context, item.id, item.specJson, item.title.ifBlank { "Cindro" })
                        android.widget.Toast.makeText(
                            context,
                            if (ok) "Confirm to add the widget to your home screen"
                            else "Add it from your home-screen widget list",
                            android.widget.Toast.LENGTH_SHORT,
                        ).show()
                    }
                    .padding(horizontal = 6.dp, vertical = 3.dp),
            )
        }
        Spacer(Modifier.height(8.dp))
        WidgetRenderer(item.specJson, onWidgetAction)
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
                    android.widget.Toast.makeText(
                        context,
                        if (ok) "Saved to Downloads" else "Couldn't save",
                        android.widget.Toast.LENGTH_SHORT,
                    ).show()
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
) {
    val isUser = item.role == "user"
    val align = if (isUser) Alignment.End else Alignment.Start

    // Typewriter reveal: while streaming, animate the number of visible characters
    // up to the accumulated text length (~ a few hundred chars/sec). When the
    // streaming flag clears (turn final) the full text snaps in.
    var revealed by remember(item.id) { mutableIntStateOf(if (item.streaming) 0 else item.text.length) }
    // Count of WORDS revealed so far — a haptic tick fires once per newly-revealed
    // word (not per character/batch) so the streaming "purr" tracks real typing.
    var wordsRevealed by remember(item.id) { mutableIntStateOf(if (item.streaming) 0 else wordCount(item.text)) }
    LaunchedEffect(item.text, item.streaming) {
        if (!item.streaming) {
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
    val display = if (shown.length > MAX_MESSAGE_RENDER_CHARS)
        shown.take(MAX_MESSAGE_RENDER_CHARS) +
            "\n\n… (${item.text.length} chars — long message truncated for display; long-press to copy the full text)"
    else shown

    val shape = RoundedCornerShape(
        topStart = 18.dp, topEnd = 18.dp,
        bottomStart = if (isUser) 18.dp else 5.dp,
        bottomEnd = if (isUser) 5.dp else 18.dp,
    )
    Column(Modifier.fillMaxWidth(), horizontalAlignment = align) {
        Box(
            modifier = Modifier
                .widthIn(max = 320.dp)
                .clip(shape)
                .then(
                    // Black-first (prototype `.msg.me .bubble`): user = raised s3 card
                    // with a line2 hairline; assistant = a quieter s2 card, line hairline.
                    if (isUser) Modifier.background(JarvisPalette.SurfaceVariant)
                        .border(1.dp, JarvisPalette.Outline2, shape)
                    else Modifier.background(JarvisPalette.Surface)
                        .border(1.dp, JarvisPalette.Outline, shape)
                )
                .alpha(if (selected) 0.8f else 1f),
        ) {
            val streamingNow = item.streaming && revealed < item.text.length
            Text(
                text = display,
                color = JarvisPalette.TextPrimary,
                modifier = Modifier
                    .padding(horizontal = 15.dp, vertical = 11.dp)
                    .alpha(if (streamingNow) 0.92f else 1f),
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = if (isUser) androidx.compose.ui.text.font.FontWeight.Medium
                             else androidx.compose.ui.text.font.FontWeight.Normal,
            )
        }
    }
}

// Whimsical "working" phrases (Claude-Code flavored) rotated while the brain runs.
private val WORK_PHRASES = listOf(
    "Conquering the world", "Just chillin", "Pondering the universe", "Cooking", "Summoning electrons",
    "Reticulating splines", "Bending spacetime", "Consulting the oracle", "Doing crimes (legal ones)", "Vibing",
    "Untangling the matrix", "Herding photons", "Caffeinating neurons", "Computing the meaning of life", "Manifesting",
    "Hacking the mainframe", "Plotting world domination", "Aligning the stars", "Overthinking it", "Galaxy-braining",
    "Locking in", "Spinning up the hamster wheel", "Bribing the compiler", "Negotiating with the GPU", "Untangling spaghetti code",
    "Counting to infinity (twice)", "Dividing by almost-zero", "Asking the rubber duck", "Polishing the pixels", "Warming up the flux capacitor",
    "Rerouting the neutrinos", "Feeding the neural net", "Petting the algorithm", "Convincing the linter", "Wrangling tensors",
    "Buffering enthusiasm", "Defragmenting thoughts", "Compiling brilliance", "Loading the vibes", "Tuning the antennae",
    "Charging the arc reactor", "Greasing the gears", "Whispering to the kernel", "Consulting ancient scrolls", "Brewing more coffee",
    "Sharpening the pencils", "Rolling for initiative", "Aligning the chakras", "Untwisting the logic", "Counting electrons",
    "Stretching before the sprint", "Booting the brain cells", "Summoning the muse", "Crunching the numbers", "Cross-referencing the cosmos",
    "Tickling the transistors", "Asking nicely", "Reading the fine print", "Triangulating the answer", "Synthesizing wisdom",
    "Doing the math (carrying the one)", "Politely arguing with physics", "Folding the proteins", "Dusting off the manual", "Calibrating the vibes",
    "Reverse-engineering reality", "Threading the needle", "Untangling the headphones", "Chasing the bug", "Following the breadcrumbs",
    "Connecting the dots", "Spinning plates", "Juggling chainsaws (safely)", "Pondering orbs", "Decrypting the universe",
    "Loading the enthusiasm", "Looking busy", "Pretending to think", "Actually thinking", "Thinking very hard",
    "Doing a little dance", "Consulting the spreadsheet", "Counting sheep (the smart ones)", "Rebooting the imagination", "Stacking the bytes",
    "Optimizing the optimizer", "Refactoring the cosmos", "Untangling causality", "Negotiating with entropy", "Bargaining with the deadline",
    "Warming the tubes", "Spooling up", "Engaging warp drive", "Plotting a course", "Scanning the horizon",
    "Reading the room", "Doing recon", "Gathering intel", "Assembling the squad", "Sharpening the axe",
    "Filing the paperwork", "Stamping the forms", "Convincing myself", "Double-checking twice", "Triple-checking once",
    "Measuring twice, cutting once", "Untying the Gordian knot", "Solving for x", "Carrying the remainder", "Rounding up the usual suspects",
    "Herding cats", "Counting the cats", "Naming the cats", "Befriending the firewall", "Sweet-talking the database",
    "Coaxing the cache", "Flattering the framework", "Whittling the wood", "Sketching the blueprint", "Drafting the masterplan",
    "Consulting my notes", "Remembering where I put it", "Finding the thing", "Locating the other thing", "Cross-stitching the logic",
    "Knitting the threads", "Weaving the tapestry", "Tightening the bolts", "Oiling the joints", "Spinning the dials",
    "Flipping the switches", "Pulling the levers", "Pressing the big red button (carefully)", "Reading the tea leaves", "Shaking the magic 8-ball",
    "Rolling the dice", "Drawing the cards", "Casting the runes", "Channeling the energy", "Focusing the beam",
    "Adjusting the dials", "Fine-tuning the model", "Annealing the network", "Backpropagating vibes", "Gradient-descending",
    "Climbing the loss landscape", "Escaping a local minimum", "Avoiding the saddle point", "Embedding the meaning", "Tokenizing the thoughts",
    "Attention is all I need", "Sampling the distribution", "Lowering the temperature", "Raising the stakes", "Doubling down",
    "Hedging my bets", "Reading ahead", "Skipping to the good part", "Saving the best for last", "Connecting to the hive mind",
    "Pinging the satellites", "Bouncing off the moon", "Phoning a friend", "Asking the audience", "Going with my gut",
    "Trusting the process", "Embracing the chaos", "Taming the chaos", "Befriending the chaos", "Surfing the data stream",
    "Riding the wave", "Catching the current", "Sailing the seven C's", "Charting the unknown", "Mapping the territory",
    "Drawing the map", "Folding the map", "Reading the compass", "Finding true north", "Recalculating the route",
    "Taking the scenic path", "Avoiding the traffic", "Beating the rush", "Catching the train of thought", "Boarding the idea express",
    "Connecting the flights", "Packing light", "Checking the luggage", "Going through customs", "Stamping the passport",
    "Touching grass (virtually)", "Stretching the legs", "Taking a deep breath", "Centering myself", "Finding my zen",
    "Channeling my inner genius", "Unleashing the kraken", "Releasing the hounds", "Wrapping it up", "Sprinkling in some magic"
)

@Composable
fun TypingIndicator(modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Surface(
            color = JarvisPalette.Surface,
            shape = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp, bottomStart = 2.dp, bottomEnd = 14.dp),
        ) {
            Row(
                Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val transition = rememberInfiniteTransition(label = "typing")
                // spinning ring
                val angle by transition.animateFloat(
                    initialValue = 0f, targetValue = 360f,
                    animationSpec = infiniteRepeatable(
                        animation = tween(durationMillis = 850, easing = LinearEasing),
                        repeatMode = RepeatMode.Restart,
                    ),
                    label = "spin",
                )
                CircularProgressIndicator(
                    progress = { 0.75f },
                    modifier = Modifier.size(13.dp).graphicsLayer { rotationZ = angle },
                    color = JarvisPalette.Accent,
                    trackColor = JarvisPalette.Accent.copy(alpha = 0.18f),
                    strokeWidth = 2.dp,
                )
                // rotating funny phrase
                var phrase by remember { mutableStateOf(WORK_PHRASES.random()) }
                LaunchedEffect(Unit) {
                    while (true) {
                        // Random gap each change (not a fixed beat) — organic drift.
                        kotlinx.coroutines.delay((5000..14000).random().toLong())
                        phrase = WORK_PHRASES.random()
                    }
                }
                Text(
                    text = "$phrase…",
                    color = JarvisPalette.Accent,
                    style = MaterialTheme.typography.bodySmall.copy(fontFamily = com.cindro.app.ui.theme.GeistMono),
                )
            }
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
    GlowCard(modifier = Modifier.fillMaxWidth()) {
        Column {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth().clickable { expanded = !expanded },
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
                // Simple: the server's label; Detailed: label + the real tool name.
                val detailed = LocalDetailedChat.current
                val lbl = item.label?.takeIf { it.isNotBlank() }
                Column(Modifier.weight(1f)) {
                    Text(
                        text = "  " + (lbl ?: item.name) +
                            (if (lbl == null) item.server?.takeIf { it.isNotBlank() }?.let { "  · $it" } ?: "" else ""),
                        style = MaterialTheme.typography.titleMedium,
                        color = JarvisPalette.TextPrimary,
                        maxLines = 1,
                    )
                    if (detailed && lbl != null) {
                        Text(
                            text = "  ${item.name}" + (item.server?.takeIf { it.isNotBlank() }?.let { "  · $it" } ?: ""),
                            style = MaterialTheme.typography.labelSmall,
                            color = JarvisPalette.TextSecondary,
                            maxLines = 1,
                        )
                    }
                }
                Text(
                    text = if (running) "running…" else if (item.ok == false) "failed" else "done",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (item.ok == false) JarvisPalette.Error else JarvisPalette.TextSecondary,
                )
                Icon(
                    Icons.Filled.KeyboardArrowDown,
                    contentDescription = if (expanded) "collapse" else "expand",
                    tint = JarvisPalette.TextSecondary,
                    modifier = Modifier.size(20.dp).rotate(if (expanded) 180f else 0f),
                )
            }
            if (LocalDetailedChat.current && item.detail.isNotEmpty()) {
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
            AnimatedVisibility(visible = expanded) {
                Column {
                    item.argsJson?.takeIf { it.isNotBlank() && it != "{}" }?.let { args ->
                        Spacer(Modifier.height(8.dp))
                        Text("parameters", style = MaterialTheme.typography.labelSmall,
                            color = JarvisPalette.Accent)
                        Spacer(Modifier.height(2.dp))
                        MonoBlock(args)
                    }
                    if (item.output?.isNotBlank() == true || item.images.isNotEmpty()) {
                        Spacer(Modifier.height(8.dp))
                        Text("output", style = MaterialTheme.typography.labelSmall,
                            color = JarvisPalette.Accent)
                    }
                    ToolCallBody(item)
                }
            }
        }
    }
}

@Composable
private fun ToolCallBody(item: ChatItem.ToolCall) {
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
            } else {
                item.output?.takeIf { it.isNotBlank() }?.let { out ->
                    Spacer(Modifier.height(6.dp))
                    MonoBlock(out.take(2000))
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
                    text = "  Approval needed · ${item.risk.uppercase()}",
                    style = MaterialTheme.typography.titleMedium,
                    color = riskColor,
                )
            }
            Spacer(Modifier.height(6.dp))
            val card = item.card
            if (card != null && card.what.isNotBlank()) {
                // E08.09: the same structured card as the desktop.
                Text(card.title, color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.titleSmall)
                if (card.why.isNotBlank()) {
                    Text("Why: ${card.why}", color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall)
                }
                Text(
                    "What: ${card.what}" + if (card.target.isNotBlank()) "  →  ${card.target}" else "",
                    color = JarvisPalette.TextSecondary,
                    style = MaterialTheme.typography.bodySmall,
                )
                card.detailText?.takeIf { it.isNotBlank() }?.let {
                    Spacer(Modifier.height(6.dp))
                    if (card.detailKind == "diff") DiffBlock(it) else MonoBlock(it.take(4000))
                }
                if (card.destinations.isNotEmpty()) {
                    Text("Goes to: ${card.destinations.joinToString(", ")}", color = JarvisPalette.TextSecondary,
                        style = MaterialTheme.typography.bodySmall)
                }
                if (card.safer.isNotEmpty()) {
                    Text("Safer: ${card.safer.joinToString(" · ")}", color = JarvisPalette.TextSecondary,
                        style = MaterialTheme.typography.labelSmall)
                }
                if (card.actionHash.isNotBlank()) {
                    Text("action ${card.actionHash.take(12)} · policy rev ${card.policyRev}",
                        color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.labelSmall)
                }
            } else {
                Text(item.summary, color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.bodyMedium)
            }
            Spacer(Modifier.height(12.dp))
            if (item.resolved == null && card != null) {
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
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = JarvisPalette.Accent, contentColor = JarvisPalette.OnAccent,
                                ),
                            ) { Text(label) }
                        } else {
                            HapticOutlinedButton(onClick = { onApprove(item, choice) }) { Text(label) }
                        }
                    }
                }
            } else if (item.resolved != null) {
                Text(
                    if (item.resolved == "closed") "No longer pending" else "Responded: ${item.resolved.uppercase()}",
                    color = JarvisPalette.TextSecondary,
                    style = MaterialTheme.typography.labelLarge,
                )
            } else {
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
            Text("  ${item.message}", color = JarvisPalette.Error, style = MaterialTheme.typography.bodyMedium)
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
