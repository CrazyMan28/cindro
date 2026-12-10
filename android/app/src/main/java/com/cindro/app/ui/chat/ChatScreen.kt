package com.cindro.app.ui.chat

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.spring
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ModalBottomSheet
import com.google.gson.JsonObject
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.theme.LocalAppearance
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.ui.graphics.lerp
import com.cindro.app.net.DeviceClient
import com.cindro.app.voice.VoiceController
import kotlinx.coroutines.delay
import com.cindro.app.ui.util.Biometric
import com.cindro.app.ui.util.HapticButton
import com.cindro.app.ui.util.HapticIconButton
import com.cindro.app.ui.util.HapticOutlinedButton
import com.cindro.app.ui.util.ImageEncoding
import com.cindro.app.ui.face.BotFace
import com.cindro.app.ui.face.FaceSignals
import com.cindro.app.ui.face.FaceStates
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Mirrors LazyColumn's own built-in `animateItem()` default placement spring —
 *  used explicitly (not the parameterless default) so it can be swapped for
 *  `null` per-item while a bubble is still streaming (see the message list). */
private val DefaultBubblePlacementSpec: FiniteAnimationSpec<IntOffset> =
    spring(stiffness = Spring.StiffnessMediumLow)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    viewModel: ChatViewModel,
    activity: FragmentActivity,
    onBack: () -> Unit,
    bot: com.cindro.app.protocol.Bot? = null,
    botSwitcher: @Composable () -> Unit = {},
    onOpenPanel: (() -> Unit)? = null,
    readOnly: Boolean = false,
    autoStartVoice: Boolean = false,
    onOpenConnectors: (() -> Unit)? = null,
    onOpenSetup: (() -> Unit)? = null,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val appearance = LocalAppearance.current
    var specialistReview by remember(state.sessionId) { mutableStateOf<String?>(null) }
    var scopedConnector by remember(state.sessionId) { mutableStateOf<ChatItem.ConnectorSettings?>(null) }
    scopedConnector?.let { request ->
        ModalBottomSheet(onDismissRequest = { scopedConnector = null }) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp)) {
                com.cindro.app.ui.setup.OnboardingConnections(
                    (activity.application as com.cindro.app.JarvisApp).repository,
                    activity, enabled = !readOnly,
                    card = JsonObject().apply {
                        addProperty("service", request.service)
                        addProperty("bot_id", request.botId)
                        addProperty("purpose", request.purpose)
                    },
                )
                if (onOpenConnectors != null) TextButton(onClick = { scopedConnector = null; onOpenConnectors() }) {
                    Text("Manage all accounts")
                }
            }
        }
    }
    specialistReview?.let { id ->
        com.cindro.app.ui.setup.SpecialistReviewSheet(
            (activity.application as com.cindro.app.JarvisApp).repository, activity, id, state.sessionId,
            onDismiss = { specialistReview = null },
        )
    }
    val connection by viewModel.connectionState.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(viewModel, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { viewModel.watchLiveWidgets() }
    }
    val voicePhase by viewModel.voicePhase.collectAsStateWithLifecycle()
    val listState = rememberLazyListState()
    var showMemInfo by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    val memInfo by viewModel.memInfo.collectAsStateWithLifecycle()
    if (showMemInfo) {
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { showMemInfo = false },
            containerColor = JarvisPalette.Surface,
            title = { Text("Context", color = JarvisPalette.TextPrimary) },
            text = {
                androidx.compose.foundation.lazy.LazyColumn {
                    item {
                        val b = memInfo.first
                        Text(
                            if (b == null) "…" else "~${b.get("used_tokens")?.asInt ?: 0} of ${b.get("window")?.asInt ?: 0} tokens · " +
                                "memory this turn ${b.get("memory_tokens")?.asInt ?: 0} · compactions ${b.get("compactions")?.asInt ?: 0}",
                            style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary,
                        )
                        Text("WHY IT KNEW THAT", style = MaterialTheme.typography.labelSmall, color = JarvisPalette.Accent)
                        if (memInfo.second.isEmpty()) Text("No memory was injected into this chat yet.", style = MaterialTheme.typography.bodySmall)
                    }
                    items(memInfo.second.size) { i ->
                        val u = memInfo.second[i]
                        Text("turn ${u.get("turn")?.asInt} · ${u.get("reason")?.asString}: " +
                            (u.get("text")?.asString ?: u.get("id")?.asString.orEmpty()),
                            style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextPrimary)
                    }
                }
            },
            confirmButton = { androidx.compose.material3.TextButton(onClick = { showMemInfo = false }) { Text("Close") } },
        )
    }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var draft by remember { mutableStateOf("") }
    var replaceTaskScope by remember(state.sessionId) { mutableStateOf(false) }
    var showModelInfo by remember { mutableStateOf(false) }
    var micGranted by remember {
        mutableStateOf(
            androidx.core.content.ContextCompat.checkSelfPermission(
                context, Manifest.permission.RECORD_AUDIO,
            ) == PackageManager.PERMISSION_GRANTED,
        )
    }

    val pickImage = rememberLauncherForActivityResult(
        ActivityResultContracts.GetContent(),
    ) { uri ->
        if (uri != null) {
            scope.launch {
                val img = withContext(Dispatchers.IO) { ImageEncoding.encode(context, uri) }
                if (img != null) {
                    viewModel.attach(img)
                } else {
                    // Don't let the photo silently vanish — tell the user it failed.
                    android.widget.Toast.makeText(
                        context,
                        "Couldn't attach that photo — try another image.",
                        android.widget.Toast.LENGTH_SHORT,
                    ).show()
                }
            }
        }
    }

    val requestMic = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        micGranted = granted
        // If this permission prompt was triggered by the auto-voice entry below
        // (not the manual mic button), finish that flow once granted.
        if (granted && autoStartVoice) viewModel.startRecording()
    }

    // "Hey Cindro" wake deep-link / the New Chat screen's Voice suggestion chip:
    // start a push-to-talk capture on entry. Used to silently do nothing when mic
    // permission had never been granted (a fresh install) — now requests it, same
    // as the manual mic button already does, instead of looking like a dead button.
    LaunchedEffect(autoStartVoice) {
        if (!autoStartVoice) return@LaunchedEffect
        if (micGranted) viewModel.startRecording() else requestMic.launch(Manifest.permission.RECORD_AUDIO)
    }

    val visibleItems = remember(state.items, state.detailed) { state.items.filter { showChatItem(it, state.detailed) } }
    val activityLines = remember(state.items) { recentActivity(state.items) }
    var activityExpanded by remember(state.sessionId) { mutableStateOf(false) }
    LaunchedEffect(state.busy) { if (!state.busy) activityExpanded = false }
    val newestId = visibleItems.lastOrNull()?.id
    val dragged by listState.interactionSource.collectIsDraggedAsState()
    var follow by remember(state.sessionId) { mutableStateOf(true) }
    LaunchedEffect(dragged) {
        if (dragged) follow = false
    }
    LaunchedEffect(follow, dragged) {
        if (!follow && !dragged && !listState.canScrollForward) follow = true
    }
    LaunchedEffect(newestId, state.detailed, state.busy, state.partial.length, state.historyLoading) {
        if (!follow || dragged || state.historyLoading) return@LaunchedEffect
        val last = visibleItems.lastIndex + (if (state.hasOlder) 1 else 0) + (if (state.busy || state.partial.isNotEmpty()) 1 else 0)
        if (last >= 0) listState.scrollToItem(last)
    }
    val colors = MaterialTheme.colorScheme
    val header = if (appearance.ambient) lerp(colors.background, colors.primary, 0.075f) else colors.background
    var recentlyCompleted by remember(state.sessionId) { mutableStateOf(false) }
    LaunchedEffect(state.completedAt) {
        recentlyCompleted = state.completedAt?.let { System.currentTimeMillis() - it < 1800 } ?: false
        if (recentlyCompleted) {
            delay(1800)
            recentlyCompleted = false
        }
    }
    val latestTool = state.items.lastOrNull { it is ChatItem.ToolCall } as? ChatItem.ToolCall
    val activeTool = state.busy && latestTool != null && latestTool.ok == null
    val approval = state.items.any { it is ChatItem.Approval && it.resolved == null }
    val serverFace = bot?.faceState
    val faceState = FaceStates.from(FaceSignals(
        available = connection == DeviceClient.State.CONNECTED && serverFace != FaceStates.OFFLINE,
        urgent = serverFace == FaceStates.ALERT,
        awaitingApproval = approval || serverFace == FaceStates.APPROVAL,
        awaitingUser = serverFace == FaceStates.BLOCKED,
        paused = serverFace == FaceStates.SLEEPING && !state.busy,
        listening = voicePhase == VoiceController.Phase.RECORDING,
        speaking = voicePhase == VoiceController.Phase.SPEAKING,
        toolRunning = activeTool,
        workerRunning = serverFace == FaceStates.WORKING,
        modelTurn = state.busy,
        verifiedRecently = recentlyCompleted,
    ))
    Scaffold(
        containerColor = JarvisPalette.Background,
        topBar = {
            if (state.selecting) {
                ChatSelectionBar(
                    count = state.selected.size,
                    canDelete = !readOnly,
                    onClose = { viewModel.clearSelection() },
                    onCopy = {
                        copyToClipboard(context, selectedText(state))
                        viewModel.clearSelection()
                    },
                    onDelete = { viewModel.deleteItems(state.selected) },
                )
            } else {
                TopAppBar(
                    title = {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (bot != null) {
                                com.cindro.app.ui.face.BotFace(
                                    body = bot.body, color = bot.colour, personality = bot.personality, size = 32.dp,
                                    state = faceState,
                                )
                            }
                            Column {
                                Text(bot?.name ?: if (readOnly) "Past transcript" else "Conversation", maxLines = 1,
                                    overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium)
                                if (bot != null) Text(
                                    if (bot.kind == "executive") "Executive" else "Specialist",
                                    style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary,
                                )
                            }
                        }
                    },
                    navigationIcon = {
                        HapticIconButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                        }
                    },
                    actions = {
                        if (onOpenPanel != null) {
                            HapticIconButton(onClick = onOpenPanel) {
                                Icon(Icons.Filled.Tune, contentDescription = "Bot panel")
                            }
                        }
                        TextButton(onClick = viewModel::toggleDetailed) {
                            Text(if (state.detailed) "Simple" else "Detailed", style = MaterialTheme.typography.labelSmall)
                        }
                        if (state.busy && !readOnly) {
                            HapticIconButton(onClick = viewModel::cancel) {
                                Icon(Icons.Filled.Stop, contentDescription = "Cancel turn", tint = JarvisPalette.Error)
                            }
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = header,
                        titleContentColor = JarvisPalette.TextPrimary,
                    ),
                )
            }
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
          botSwitcher()
          Box(Modifier.weight(1f).fillMaxWidth()) {
            // Animated empty state for a fresh chat — no more blank "bland" screen.
            if (state.historyLoading) ChatLoadingSkeleton(Modifier.fillMaxWidth().padding(16.dp))
            else if (state.items.isEmpty()) ChatEmptyState(
                Modifier.align(Alignment.Center),
                faceState = faceState,
                bot = bot,
            )
            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(appearance.messageGap.dp),
            ) {
                if (state.hasOlder) item(key = "older") {
                    TextButton(onClick = viewModel::loadOlder, enabled = !state.loadingOlder) {
                        Text(if (state.loadingOlder) "Loading history…" else "Load earlier messages")
                    }
                }
                items(visibleItems, key = { it.id }) { item ->
                    // Each new bubble fades + slides in as it's added (and animates
                    // out of the way on delete) instead of just popping into place.
                    // A streaming assistant bubble's height keeps growing every
                    // ~20ms via ChatBubble's own typewriter reveal — animating ITS
                    // placement too would have the list-item spring fighting that
                    // growth for the whole reveal, so placement animation is
                    // skipped until the bubble finishes (fade in/out still apply).
                    val streaming = item is ChatItem.Message && item.streaming
                    Box(
                        if (appearance.reducedMotion) Modifier else Modifier.animateItem(
                            placementSpec = if (streaming) null else DefaultBubblePlacementSpec,
                        ),
                    ) {
                        androidx.compose.runtime.CompositionLocalProvider(LocalDetailedChat provides state.detailed) {
                        ChatBubble(
                            item = item,
                            onOpenConnectors = onOpenConnectors?.takeUnless { readOnly },
                            onOpenContextualConnector = if (readOnly) null else ({ scopedConnector = it }),
                            onOpenSetup = onOpenSetup?.takeUnless { readOnly },
                            onReviewSpecialist = if (readOnly) null else ({ specialistReview = it }),
                            onApprove = { approval, decision ->
                                // E10: Deny is immediate; any allow is signed with the
                                // approval key behind the fingerprint (no fallbacks).
                                if (!readOnly) viewModel.decideApproval(activity, approval, decision)
                            },
                            selecting = state.selecting,
                            selected = item.id in state.selected,
                            onClick = { if (state.selecting) viewModel.toggleSelection(item.id) },
                            onLongClick = {
                                if (state.selecting) viewModel.toggleSelection(item.id)
                                else viewModel.startSelection(item.id)
                            },
                            onStreamReveal = viewModel::onStreamReveal,
                            onWidgetAction = widget@{ action ->
                                if (readOnly) return@widget
                                val open = action.get("open")?.asString
                                if (!open.isNullOrBlank() &&
                                    (open.startsWith("http://") || open.startsWith("https://"))
                                ) {
                                    runCatching {
                                        context.startActivity(
                                            android.content.Intent(
                                                android.content.Intent.ACTION_VIEW,
                                                android.net.Uri.parse(open),
                                            ),
                                        )
                                    }
                                } else {
                                    viewModel.onWidgetAction(action)
                                }
                            },
                        )
                        }
                    }
                }
                if (state.partial.isNotEmpty() || state.busy) {
                    item(key = "typing") {
                        Column {
                            if (state.partial.isNotEmpty()) ChatMarkdown(state.partial, Modifier.padding(horizontal = 12.dp, vertical = 7.dp))
                            else TypingIndicator(label = if (!state.detailed) "Working…" else if (activeTool) latestTool?.label ?: "Using a tool…" else "Preparing a response…")
                            if (state.busy && !state.detailed) {
                                TextButton(onClick = { activityExpanded = !activityExpanded }) {
                                    Text(if (activityExpanded) "Hide activity" else "Show activity")
                                }
                                if (activityExpanded) {
                                    Text("Recent activity", color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.labelMedium)
                                    if (activityLines.isEmpty()) Text("No recent activity recorded.", color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall)
                                    activityLines.forEach { activity ->
                                        Text(activity, color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall)
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if (!follow && listState.canScrollForward) {
                val scrollScope = rememberCoroutineScope()
                androidx.compose.material3.FilledTonalButton(
                    onClick = {
                        follow = true
                        scrollScope.launch {
                            val last = listState.layoutInfo.totalItemsCount - 1
                            if (last >= 0) listState.scrollToItem(last)
                        }
                    },
                    modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 8.dp),
                ) { Text("Latest messages") }
            }
          }

            // Bottom dock: the model chip, error banner, pending attachments and
            // the input row stay pinned just ABOVE the keyboard (imePadding) and
            // clear of the gesture/nav bar (navigationBarsPadding). The messages
            // list above keeps its place; opening the IME never relocates the
            // input to the top. The model chip lives HERE (part of the chat bar,
            // ChatGPT-style) rather than the top app bar.
            Column(Modifier.imePadding().navigationBarsPadding()) {
                if (!readOnly && state.queuedTurnToken.isNotBlank()) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(when (state.queuedTurnState) {
                            "unverified" -> "Queued message needs review"
                            "unconfirmed" -> "Message may have started · check work"
                            "held" -> "Queued message is held"
                            "awaiting_approval" -> "Queued message awaits approval"
                            "delivering" -> "Sending queued message…"
                            else -> "Message queued"
                        }, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                        TextButton(onClick = viewModel::cancelPendingTurn, enabled = connection == DeviceClient.State.CONNECTED && state.queuedTurnState !in setOf("delivering", "unconfirmed")) { Text("Discard") }
                    }
                }
                if (!readOnly) Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    ChatModelChip(
                        brain = state.brain,
                        model = state.model,
                        onClick = { showModelInfo = true },
                    )
                    TextButton(onClick = { viewModel.loadMemInfo(); showMemInfo = true }) { Text("Context") }
                }
                state.sendNotice?.let { notice ->
                    Text(notice, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                        style = MaterialTheme.typography.bodySmall)
                }
                state.error?.let { err ->
                    Surface(color = JarvisPalette.Error.copy(alpha = 0.15f), modifier = Modifier.fillMaxWidth()) {
                        Text(
                            err,
                            color = JarvisPalette.Error,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }

                if (state.pending.isNotEmpty()) {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        state.pending.forEach { img ->
                            Box {
                                AsyncImage(
                                    model = img.previewUri,
                                    contentDescription = null,
                                    modifier = Modifier.size(56.dp).clip(RoundedCornerShape(8.dp)),
                                )
                                HapticIconButton(
                                    onClick = { viewModel.removeAttachment(img.previewUri) },
                                    modifier = Modifier.size(22.dp).align(Alignment.TopEnd),
                                ) {
                                    Icon(Icons.Filled.Close, contentDescription = "Remove", tint = JarvisPalette.Error)
                                }
                            }
                        }
                    }
                }

                if (!readOnly) {
                    androidx.compose.material3.FilterChip(
                        selected = replaceTaskScope, enabled = !state.sending && !state.busy,
                        onClick = { replaceTaskScope = !replaceTaskScope },
                        label = { Text("Start a new task") },
                        modifier = Modifier.padding(horizontal = 16.dp),
                    )
                    if (replaceTaskScope) Text("Restate the full task in your next message. This replaces the current task scope without granting new resource access.", Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                }
                if (!readOnly) InputRow(
                    draft = draft,
                    onDraftChange = {
                        draft = it
                        // Lazily fetch agents+skills the moment a "/" menu opens.
                        if (it.startsWith("/") && !it.contains(" ")) viewModel.loadSlashCatalog()
                    },
                    sending = state.sending,
                    busy = state.busy,
                    hasAttachment = state.pending.isNotEmpty(),
                    voicePhase = voicePhase,
                    voiceLevel = viewModel.voiceLevel,
                    slashAgents = state.slashAgents,
                    slashSkills = state.slashSkills,
                    onSlashPick = { draft = it },
                    onAttach = { pickImage.launch("image/*") },
                    onPasteImage = {
                        val cm = context.getSystemService(android.content.Context.CLIPBOARD_SERVICE)
                            as android.content.ClipboardManager
                        val clip = cm.primaryClip
                        val uri = if (clip != null && clip.itemCount > 0) clip.getItemAt(0).uri else null
                        if (uri == null) {
                            android.widget.Toast.makeText(
                                context,
                                "No image on the clipboard — copy a photo or screenshot first.",
                                android.widget.Toast.LENGTH_SHORT,
                            ).show()
                        } else {
                            scope.launch {
                                val img = withContext(Dispatchers.IO) { ImageEncoding.encode(context, uri) }
                                if (img != null) {
                                    viewModel.attach(img)
                                } else {
                                    android.widget.Toast.makeText(
                                        context,
                                        "Couldn't read that clipboard image — try copying it again.",
                                        android.widget.Toast.LENGTH_SHORT,
                                    ).show()
                                }
                            }
                        }
                    },
                    onSend = {
                        viewModel.send(draft, replaceTaskScope)
                        replaceTaskScope = false
                        draft = ""
                    },
                    onStop = { viewModel.cancel() },
                    onMicDown = {
                        if (!micGranted) {
                            requestMic.launch(Manifest.permission.RECORD_AUDIO)
                        } else {
                            viewModel.startRecording()
                        }
                    },
                    onMicUp = {
                        viewModel.stopAndTranscribe { text ->
                            draft = if (draft.isBlank()) text else "$draft $text"
                        }
                    },
                    onMicCancel = { viewModel.cancelRecording() },
                    onStopSpeaking = { viewModel.stopSpeaking() },
                )
            }
        }
    }

    if (showModelInfo) {
        val models by viewModel.modelOptions.collectAsStateWithLifecycle()
        var provider by remember { mutableStateOf(state.brain ?: "api") }
        LaunchedEffect(provider) { viewModel.loadModels(provider) }
        AlertDialog(
            onDismissRequest = { showModelInfo = false },
            containerColor = JarvisPalette.Surface,
            title = { Text("Conversation model") },
            text = {
                Column(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
                    Row {
                        listOf("claude" to "Claude", "codex" to "Codex", "api" to "API").forEach { (key, label) ->
                            TextButton(onClick = { provider = key }, enabled = key != provider) { Text(label) }
                        }
                    }
                    models.forEach { model ->
                        TextButton(enabled = !state.busy, onClick = {
                            viewModel.switchModel(provider, model.id)
                            showModelInfo = false
                        }) { Text(model.label ?: model.id) }
                    }
                    if (models.isEmpty()) Text("No models available for this provider.")
                }
            },
            confirmButton = { TextButton(onClick = { showModelInfo = false }) { Text("Done") } },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ChatSelectionBar(
    count: Int,
    canDelete: Boolean,
    onClose: () -> Unit,
    onCopy: () -> Unit,
    onDelete: () -> Unit,
) {
    TopAppBar(
        title = { Text("$count selected") },
        navigationIcon = {
            HapticIconButton(onClick = onClose) {
                Icon(Icons.Filled.Close, contentDescription = "Cancel selection")
            }
        },
        actions = {
            HapticIconButton(onClick = onCopy) {
                Icon(Icons.Filled.ContentCopy, contentDescription = "Copy", tint = JarvisPalette.Accent)
            }
            if (canDelete) HapticIconButton(onClick = onDelete) {
                Icon(Icons.Filled.Delete, contentDescription = "Delete", tint = JarvisPalette.Error)
            }
        },
        colors = TopAppBarDefaults.topAppBarColors(
            containerColor = JarvisPalette.SurfaceVariant,
            titleContentColor = JarvisPalette.TextPrimary,
        ),
    )
}

/** Current provider and model, with a picker that keeps the same transcript. */
@Composable
fun ChatModelChip(brain: String?, model: String?, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(50),
        color = JarvisPalette.SurfaceVariant,
        border = BorderStroke(1.dp, JarvisPalette.Outline),
    ) {
        Row(
            Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                brain?.replaceFirstChar(Char::uppercase) ?: "Cindro",
                style = MaterialTheme.typography.titleSmall,
                color = JarvisPalette.TextPrimary,
                maxLines = 1,
            )
            if (!model.isNullOrBlank()) {
                Text(
                    "  ·  $model",
                    style = MaterialTheme.typography.bodySmall,
                    color = JarvisPalette.TextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.widthIn(max = 140.dp),
                )
            }
            Spacer(Modifier.width(2.dp))
            Icon(
                Icons.Filled.KeyboardArrowDown,
                contentDescription = null,
                tint = JarvisPalette.TextSecondary,
                modifier = Modifier.size(16.dp),
            )
        }
    }
}

@Composable
private fun ChatLoadingSkeleton(modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        listOf(0.76f, 0.55f, 0.86f).forEachIndexed { index, width ->
            Box(
                Modifier.fillMaxWidth(width).height(if (index == 1) 42.dp else 62.dp)
                    .align(if (index == 1) Alignment.End else Alignment.Start)
                    .background(JarvisPalette.SurfaceVariant, RoundedCornerShape(14.dp)),
            )
        }
    }
}

/** Concatenate the text of the currently-selected message bubbles, in order. */
private fun selectedText(state: ChatUiState): String =
    state.items
        .filter { it.id in state.selected }
        .joinToString("\n\n") { item ->
            when (item) {
                is ChatItem.Message -> item.text
                is ChatItem.Thinking -> item.text
                is ChatItem.Error -> item.message
                is ChatItem.Diff -> item.patch
                is ChatItem.ToolCall -> listOfNotNull(item.argsJson, item.output).joinToString("\n")
                is ChatItem.Approval -> item.summary
                is ChatItem.ConnectorSettings -> "Connector settings"
                is ChatItem.SetupReview -> item.name ?: "Setup card"
                is ChatItem.FileOffer -> item.name
                is ChatItem.Attachment -> item.title
                is ChatItem.Widget -> item.title
            }
        }

private fun copyToClipboard(context: Context, text: String) {
    if (text.isBlank()) return
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    cm.setPrimaryClip(ClipData.newPlainText("Cindro chat", text))
}

@Composable
private fun RecordingMeter(source: kotlinx.coroutines.flow.StateFlow<Float>) {
    val appearance = LocalAppearance.current
    val signal by source.collectAsStateWithLifecycle()
    val magnitude by animateFloatAsState(
        signal.coerceIn(0f, 1f), tween(appearance.duration(110)), label = "microphone amplitude",
    )
    val accent = JarvisPalette.Accent
    androidx.compose.foundation.Canvas(Modifier.size(width = 28.dp, height = 20.dp)) {
        listOf(0.53f, 0.76f, 1f, 0.76f, 0.53f).forEachIndexed { index, weight ->
            val height = size.height * (0.14f + magnitude * 0.82f) * weight
            val x = size.width * (index + 1f) / 6f
            drawLine(
                accent, androidx.compose.ui.geometry.Offset(x, (size.height - height) / 2f),
                androidx.compose.ui.geometry.Offset(x, (size.height + height) / 2f),
                strokeWidth = 2.dp.toPx(), cap = androidx.compose.ui.graphics.StrokeCap.Round,
            )
        }
    }
}

@Composable
@OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)
fun InputRow(
    draft: String,
    onDraftChange: (String) -> Unit,
    sending: Boolean,
    busy: Boolean,
    // Whether a photo is already attached — a picture-only message (no typed
    // text) is valid and must still be sendable, not just gated on draft text.
    hasAttachment: Boolean = false,
    voicePhase: com.cindro.app.voice.VoiceController.Phase,
    voiceLevel: kotlinx.coroutines.flow.StateFlow<Float>? = null,
    slashAgents: List<com.cindro.app.protocol.Agent>,
    slashSkills: List<com.cindro.app.protocol.Skill>,
    onSlashPick: (String) -> Unit,
    onAttach: () -> Unit,
    onPasteImage: () -> Unit,
    onSend: () -> Unit,
    onStop: () -> Unit,
    onMicDown: () -> Unit,
    onMicUp: () -> Unit,
    onMicCancel: () -> Unit,
    onStopSpeaking: () -> Unit,
) {
    val recording = voicePhase == com.cindro.app.voice.VoiceController.Phase.RECORDING
    val transcribing = voicePhase == com.cindro.app.voice.VoiceController.Phase.TRANSCRIBING
    val speaking = voicePhase == com.cindro.app.voice.VoiceController.Phase.SPEAKING
    val preparing = voicePhase == com.cindro.app.voice.VoiceController.Phase.PREPARING

    Column(Modifier.fillMaxWidth()) {
        if (recording || transcribing || speaking || preparing) {
            val label = when {
                recording -> "Listening… release to send"
                transcribing -> "Converting speech to text…"
                preparing -> "Preparing audio…"
                else -> "Speaking…"
            }
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (recording && voiceLevel != null) {
                    RecordingMeter(voiceLevel)
                } else Icon(
                    Icons.Filled.GraphicEq,
                    contentDescription = null,
                    tint = JarvisPalette.Accent,
                    modifier = Modifier.size(16.dp),
                )
                Spacer(Modifier.width(8.dp))
                Text(label, color = JarvisPalette.Accent, style = MaterialTheme.typography.bodySmall)
                if (speaking || preparing) {
                    Spacer(Modifier.width(8.dp))
                    HapticIconButton(onClick = onStopSpeaking, modifier = Modifier.size(22.dp)) {
                        Icon(Icons.Filled.VolumeOff, contentDescription = "Stop voice", tint = JarvisPalette.Error)
                    }
                }
            }
        }

        // "/" command palette — rises above the composer when typing a /command.
        SlashPalette(
            draft = draft,
            agents = slashAgents,
            skills = slashSkills,
            onPick = onSlashPick,
        )

        Row(
            modifier = Modifier.fillMaxWidth().padding(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // Tap = gallery picker; LONG-PRESS = paste an image from the
            // clipboard (jarvis#76 bonus). A plain Box, NOT IconButton: the
            // button's internal clickable consumed the tap before our gesture
            // detector could resolve it, so the picker never opened.
            val attach by rememberUpdatedState(onAttach)
            val pasteImg by rememberUpdatedState(onPasteImage)
            Box(
                modifier = Modifier
                    .size(48.dp)
                    .pointerInput(Unit) {
                        detectTapGestures(
                            onTap = { attach() },
                            onLongPress = { pasteImg() },
                        )
                    }
                    // Raw pointerInput is invisible to TalkBack/keyboard focus —
                    // IconButton used to provide the button role + click actions,
                    // so re-establish them explicitly.
                    .semantics(mergeDescendants = true) {
                        role = Role.Button
                        onClick(label = "Attach photo") { attach(); true }
                        onLongClick(label = "Paste image from clipboard") { pasteImg(); true }
                    },
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Filled.Image, contentDescription = "Attach photo (long-press: paste from clipboard)", tint = JarvisPalette.Accent)
            }
            // Push-to-talk: hold to record, release to transcribe + drop into the draft.
            val micUp by rememberUpdatedState(onMicUp)
            val micDown by rememberUpdatedState(onMicDown)
            val micCancel by rememberUpdatedState(onMicCancel)
            IconButton(
                onClick = {},
                modifier = Modifier.pointerInput(Unit) {
                    detectTapGestures(
                        onPress = {
                            micDown()
                            val released = tryAwaitRelease()
                            if (released) micUp() else micCancel()
                        },
                    )
                },
            ) {
                Icon(
                    Icons.Filled.Mic,
                    contentDescription = "Hold to talk",
                    tint = if (recording) JarvisPalette.Error else JarvisPalette.Accent,
                )
            }
            TextField(
                value = draft,
                onValueChange = onDraftChange,
                modifier = Modifier.weight(1f).semantics { testTagsAsResourceId = true }
                    .testTag("conversation-composer"),
                placeholder = { Text("Message Cindro…") },
                maxLines = 5,
                shape = RoundedCornerShape(14.dp),
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = JarvisPalette.Surface,
                    unfocusedContainerColor = JarvisPalette.Surface,
                    focusedIndicatorColor = JarvisPalette.Accent,
                    unfocusedIndicatorColor = JarvisPalette.Outline,
                ),
            )
            Spacer(Modifier.width(6.dp))
            // While a turn is in flight, Stop sits NEXT TO Send instead of replacing
            // it: you can interrupt the model, or type a follow-up and send it (the
            // daemon queues it behind the running turn) — previously Send vanished
            // for the whole turn, and with a Claude brain busy never even turned on.
            if (busy) {
                HapticIconButton(onClick = onStop) {
                    Icon(
                        Icons.Filled.Stop,
                        contentDescription = "Stop",
                        tint = JarvisPalette.Error,
                    )
                }
            }
            if (!busy || draft.isNotBlank() || hasAttachment) {
                HapticIconButton(
                    onClick = onSend,
                    enabled = !sending && (draft.isNotBlank() || hasAttachment),
                ) {
                    Icon(
                        Icons.AutoMirrored.Filled.Send,
                        contentDescription = "Send",
                        tint = if (draft.isNotBlank() || hasAttachment) JarvisPalette.Accent else JarvisPalette.TextSecondary,
                    )
                }
            }
        }
    }
}

@Composable
fun ChatEmptyState(
    modifier: Modifier = Modifier,
    subtitle: String = DEFAULT_EMPTY_SUBTITLE,
    /** The executive's face state, computed by the caller from real signals ([FaceStates]). */
    faceState: String = FaceStates.IDLE,
    bot: com.cindro.app.protocol.Bot? = null,
) {
    val appear = remember { androidx.compose.animation.core.Animatable(0f) }
    LaunchedEffect(Unit) {
        appear.animateTo(1f, androidx.compose.animation.core.tween(420))
    }
    androidx.compose.foundation.layout.Column(
        modifier = modifier
            .padding(32.dp)
            .graphicsLayer {
                alpha = appear.value
                translationY = (1f - appear.value) * 18f
            },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (bot == null) {
            BotFace(state = faceState, size = 104.dp, name = "Cindro")
        } else {
            BotFace(body = bot.body, color = bot.colour, personality = bot.personality,
                state = faceState, size = 104.dp, name = bot.name)
        }
        androidx.compose.foundation.layout.Spacer(Modifier.height(22.dp))
        Text(
            "How can I help?",
            color = JarvisPalette.TextPrimary,
            style = MaterialTheme.typography.headlineSmall,
        )
        androidx.compose.foundation.layout.Spacer(Modifier.height(8.dp))
        Text(
            subtitle,
            color = JarvisPalette.TextSecondary,
            fontSize = 13.sp,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        )
    }
}

private const val DEFAULT_EMPTY_SUBTITLE = "Ask anything, attach a photo, or have Cindro use its computer."
