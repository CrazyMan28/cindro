package com.cindro.app.ui.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.ui.design.CindroButton
import com.cindro.app.ui.design.CindroButtonVariant
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.design.Motion
import com.cindro.app.ui.design.MotionSpec
import com.cindro.app.ui.design.cindroColors
import com.cindro.app.ui.design.cindroMotion
import com.cindro.app.ui.design.isCindroLight
import com.cindro.app.ui.design.needGlow
import com.cindro.app.ui.design.shimmer
import com.cindro.app.ui.design.toTextStyle
import com.cindro.app.ui.face.BotFace
import com.cindro.app.ui.face.FaceStates
import com.cindro.app.ui.theme.GeistMono
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// The talker/worker chat chrome (docs/TALKER_WORKER.md › UI), ported from desktop
// StatusLine.qml and SuggestedReplies.qml. The text/lifecycle logic is in ChatStatus.kt.

/** A finite spec for the AnimatedVisibility / Crossfade APIs (MotionSpec.tween is typed
 *  as AnimationSpec). [duration] already comes from MotionSpec, so 0 under reduced motion. */
internal fun <T> finite(duration: Int, easing: Easing = Motion.Ease, delayMs: Int = 0): FiniteAnimationSpec<T> =
    if (duration <= 0) snap(delayMs) else tween(durationMillis = duration, delayMillis = delayMs, easing = easing)

/**
 * msgIn: a new row rises [MotionSpec.messageRise] and scales from [MotionSpec.messageFrom]
 * over [MotionSpec.message] with the Spring curve. Only when [enabled] (rows appended
 * live, never history or rows recreated by scrolling).
 */
internal fun Modifier.messageIn(enabled: Boolean): Modifier = composed {
    if (!enabled) return@composed Modifier
    val m = cindroMotion()
    if (m.reduced) return@composed Modifier
    val progress = remember { Animatable(0f) }
    LaunchedEffect(Unit) { progress.animateTo(1f, m.tween(m.message, Motion.Spring)) }
    val rise = m.messageRise
    val from = m.messageFrom
    Modifier.graphicsLayer {
        val p = progress.value
        alpha = p.coerceIn(0f, 1f)
        translationY = (1f - p) * rise.dp.toPx()
        val s = from + (1f - from) * p
        scaleX = s
        scaleY = s
    }
}

/**
 * One live row above the composer: a 20dp working face, the status text (13sp,
 * cross-fades over 200 ms) and an m:ss timer (mono 12sp, faint, tabular figures).
 * Amber with the need glow when a job waits on the user; shimmers while running.
 * Appears with the message motion, leaves with a fade + collapse. Tap → [onOpen].
 */
@Composable
internal fun ChatStatusLine(
    line: StatusLineState,
    bot: ChatBotLook,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val m = cindroMotion()
    val risePx = with(LocalDensity.current) { m.messageRise.dp.roundToPx() }
    // Keep the last shown content while the row animates out.
    var last by remember { mutableStateOf(line) }
    if (line.shown) last = line
    AnimatedVisibility(
        visible = line.shown,
        modifier = modifier,
        enter = fadeIn(finite(m.message)) +
            expandVertically(finite(m.message, Motion.Ease), expandFrom = Alignment.Bottom) +
            slideInVertically(finite(m.message, Motion.Spring)) { risePx } +
            scaleIn(finite(m.message, Motion.Spring), initialScale = m.messageFrom),
        exit = fadeOut(finite(m.fast)) + shrinkVertically(finite(m.collapse, Motion.Ease)),
    ) {
        StatusPill(last, bot, m, onOpen)
    }
}

@Composable
private fun StatusPill(line: StatusLineState, bot: ChatBotLook, m: MotionSpec, onOpen: () -> Unit) {
    val c = cindroColors()
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(line.shown) {
        while (line.shown) {
            now = System.currentTimeMillis()
            delay(1000)
        }
    }
    val amber = c.amber
    val fill = if (line.needsYou) amber.copy(alpha = DesignTokens.tintFill) else c.s1
    val edge = if (line.needsYou) amber.copy(alpha = DesignTokens.tintBorder) else c.line
    val ink = if (line.needsYou) amber else c.fg
    Box(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .padding(horizontal = 14.dp)
            .semantics(mergeDescendants = true) {
                liveRegion = LiveRegionMode.Polite
                contentDescription = line.text
            },
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(
            Modifier
                .height(32.dp)
                .needGlow(active = line.needsYou, radius = 16.dp)
                .background(fill, CircleShape)
                .border(1.dp, edge, CircleShape)
                .shimmer(active = !line.needsYou, shape = CircleShape)
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    role = Role.Button,
                    onClickLabel = "Show details",
                    onClick = onOpen,
                )
                .padding(start = 6.dp, end = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BotFace(
                body = bot.body, color = bot.colour, personality = bot.personality,
                state = if (line.needsYou) FaceStates.APPROVAL else FaceStates.WORKING,
                size = 20.dp, still = true,
            )
            Crossfade(
                targetState = line.text,
                modifier = Modifier.weight(1f, fill = false),
                animationSpec = finite(m.crossfade),
                label = "statusText",
            ) { text ->
                Text(
                    text,
                    color = ink,
                    style = DesignTokens.typeStatus.toTextStyle(),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (line.startedMs > 0) {
                Text(
                    clock(now - line.startedMs),
                    color = c.faint,
                    style = DesignTokens.typeTimer.toTextStyle().copy(
                        fontFamily = GeistMono,
                        fontFeatureSettings = "tnum",
                    ),
                    maxLines = 1,
                )
            }
        }
    }
}

/**
 * Detailed mode only: one card per running job of this chat (at most [MAX_JOB_CARDS],
 * then a "+N more" line, so the messages and composer keep their room). Each card shows
 * the job's title, which may elide, then "Worker for <bot>" in its own label, which never
 * does (one chat per bot), the job's state in plain words and a Stop that stays disabled
 * while its stop is in flight ([stopping]). Waiting-on-you jobs come first, in amber.
 * With [onOpen] set, a coding job's card opens its terminal. Mirrors desktop JobCard.qml.
 */
@Composable
internal fun DetailedJobCards(
    jobs: List<ChatJob>,
    botName: String,
    stopping: Set<String>,
    onStop: (ChatJob) -> Unit,
    modifier: Modifier = Modifier,
    onOpen: ((ChatJob) -> Unit)? = null,
) {
    val list = jobsForCards(jobs)
    if (list.cards.isEmpty()) return
    val c = cindroColors()
    val shape = RoundedCornerShape(DesignTokens.radiusR2.dp)
    val worker = workerFor(botName)
    Column(
        modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        list.cards.forEach { job ->
            androidx.compose.runtime.key(job.id) {
                // Only a coding job has somewhere to open (its terminal).
                val open = onOpen?.takeIf { job.isCoding }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .background(if (job.needsInput) c.amber.copy(alpha = DesignTokens.tintFill) else c.s1, shape)
                        .border(1.dp, if (job.needsInput) c.amber.copy(alpha = DesignTokens.tintBorder) else c.line, shape)
                        .then(
                            if (open != null) Modifier.clickable(role = Role.Button, onClickLabel = "Open the job") { open(job) }
                            else Modifier,
                        )
                        .padding(start = 12.dp, end = 4.dp, top = 6.dp, bottom = 6.dp)
                        .semantics(mergeDescendants = true) {},
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                job.title.ifBlank { "Job" },
                                modifier = Modifier.weight(1f, fill = false),
                                color = c.fg,
                                style = DesignTokens.typeButton.toTextStyle(),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (worker.isNotEmpty()) Text(
                                worker,
                                modifier = Modifier.padding(start = 8.dp),
                                color = c.mut,
                                style = DesignTokens.typeSmall.toTextStyle(),
                                maxLines = 1,
                                softWrap = false,
                            )
                        }
                        Text(
                            jobPhrase(job),
                            color = if (job.needsInput) c.amber else c.mut,
                            style = DesignTokens.typeSmall.toTextStyle(),
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    CindroButton(
                        "Stop",
                        { onStop(job) },
                        variant = CindroButtonVariant.Ghost,
                        small = true,
                        icon = "stop",
                        enabled = job.id !in stopping,
                    )
                }
            }
        }
        if (list.more > 0) Text(
            list.moreText,
            modifier = Modifier.padding(start = 12.dp),
            color = c.faint,
            style = DesignTokens.typeSmall.toTextStyle(),
        )
    }
}

/**
 * Suggested-reply chips under the latest talker message: at most 4, one scrollable
 * row, pills (padding 7×12, 12.5sp, line2 border, white at 2%), 8dp apart with 48dp
 * touch targets. They rise in 40 ms apart and press to .95. Tapping one sends it once
 * and the chips fade out over 150 ms.
 */
@Composable
internal fun SuggestedReplies(
    replies: List<String>,
    onPick: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val m = cindroMotion()
    var spent by remember(replies) { mutableStateOf(false) }
    // Keep the last chips while they fade out after the host clears them.
    var shownReplies by remember { mutableStateOf(replies) }
    if (replies.isNotEmpty()) shownReplies = replies
    AnimatedVisibility(
        visible = replies.isNotEmpty() && !spent,
        modifier = modifier,
        enter = fadeIn(snap()),
        exit = fadeOut(finite(m.fast)),
    ) {
        Row(
            Modifier
                .horizontalScroll(rememberScrollState())
                .semantics { contentDescription = "Suggested replies" },
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            shownReplies.take(SuggestionSlot.MAX).forEachIndexed { index, text ->
                androidx.compose.runtime.key(index, text) {
                    SuggestionChip(text, index, m) {
                        if (!spent) {
                            spent = true
                            onPick(text)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SuggestionChip(text: String, index: Int, m: MotionSpec, onClick: () -> Unit) {
    val c = cindroColors()
    val light = isCindroLight()
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(
        if (pressed) m.pressScale else 1f, m.tween(m.fast, Motion.Spring), label = "chipPress",
    )
    val enter = remember { Animatable(if (m.reduced) 1f else 0f) }
    LaunchedEffect(Unit) {
        if (enter.value < 1f) {
            delay(m.stagger(index).toLong())
            launch { enter.animateTo(1f, m.tween(m.base)) }
        }
    }
    val rise = m.riseShift
    Box(
        Modifier
            .heightIn(min = 48.dp)
            .graphicsLayer {
                alpha = enter.value
                translationY = (1f - enter.value) * rise.dp.toPx()
                scaleX = scale
                scaleY = scale
            }
            .clickable(
                interactionSource = interaction,
                indication = null,
                role = Role.Button,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            modifier = Modifier
                .background(if (light) Color.Transparent else Color.White.copy(alpha = 0.02f), CircleShape)
                .border(1.dp, c.line2, CircleShape)
                .padding(horizontal = 12.dp, vertical = 7.dp),
            color = if (light) c.fg else Color(0xFFD6D6DB),
            style = DesignTokens.typeSmall.toTextStyle().copy(fontSize = 12.5.sp),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
