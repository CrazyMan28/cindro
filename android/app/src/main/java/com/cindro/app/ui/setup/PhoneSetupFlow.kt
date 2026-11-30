package com.cindro.app.ui.setup

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Fingerprint
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.cindro.app.approvals.ApprovalFlow
import com.cindro.app.data.PairingStore
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.security.ApprovalKeys
import com.cindro.app.ui.brains.BotModelSheet
import com.cindro.app.ui.brains.ModelAction
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.face.BotFace
import com.cindro.app.ui.face.FaceStates
import com.cindro.app.ui.util.Biometric
import com.google.gson.JsonObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * M4 / E21.05: what happens on the phone right after the QR pairs it, in the
 * prototype's order (ui-sim.js SetupPhone): paired → notifications (+ full-screen
 * alerts on API 34+) → stay awake (battery-optimisation exemption) → fingerprint
 * approvals (the keystore approval key) → recovery PIN → "what may bots use here?"
 * (devices.lend.set phone categories) → hand off to the server chat.
 *
 * Every step is real and skippable ("Later"); the step reached is persisted so a
 * restart resumes there. The default-assistant step lands with E34.
 */
enum class SetupStep { PAIRED, NOTIFY, BATTERY, KEYS, PIN, LENDS, CHAT }

/** Phone lend categories (LendPolicyStore "phone": {category: off|ask|on}). */
internal val PHONE_LENDS = listOf(
    Triple("notifications", "Read notifications", "So bots can see what needs you"),
    Triple("location", "Location", "Where you are, for reminders and travel"),
    Triple("calendar", "Calendar", "Your phone's calendar"),
    Triple("messages", "Messages", "Read and draft texts"),
    Triple("calls", "Calls", "Place calls for you"),
    Triple("camera", "Camera", "Take a photo when you ask"),
    Triple("files", "Files", "Photos and downloads on this phone"),
)

private val Ease = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

@Composable
fun PhoneSetupFlow(
    repo: JarvisRepository,
    store: PairingStore,
    activity: FragmentActivity,
    onDone: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var step by remember { mutableIntStateOf(store.setupStep.coerceIn(0, SetupStep.entries.size - 1)) }
    fun go(to: Int) { step = to.coerceIn(0, SetupStep.entries.size - 1); store.setupStep = step }
    fun next() = go(step + 1)

    // The executive's real face + name (onboarding.get), so the phone greets you as the same bot.
    var exName by remember { mutableStateOf("Cindro") }
    var showModel by remember { mutableStateOf(false) }
    var exBody by remember { mutableStateOf<String?>(null) }
    var exColour by remember { mutableStateOf<String?>(null) }
    var serverName by remember { mutableStateOf(store.hostPort?.substringBefore(':') ?: "your server") }
    LaunchedEffect(Unit) {
        withTimeoutOrNull(15_000) { repo.connectionState.first { it == DeviceClient.State.CONNECTED } } ?: return@LaunchedEffect
        runCatching { withContext(Dispatchers.IO) { repo.rpc("onboarding.get") } }.getOrNull()?.let { s ->
            s.getAsJsonObject("executive")?.let { ex ->
                ex.get("name")?.asString?.takeIf { it.isNotBlank() }?.let { exName = it }
                ex.getAsJsonObject("face")?.let { f -> exBody = f.get("body")?.asString; exColour = f.get("colour")?.asString }
            }
        }
        runCatching { withContext(Dispatchers.IO) { repo.rpc("devices.status") } }.getOrNull()
            ?.getAsJsonObject("server")?.get("name")?.asString?.takeIf { it.isNotBlank() }?.let { serverName = it }
    }

    // Re-check system settings when we come back from them (battery / full-screen).
    var resumeTick by remember { mutableIntStateOf(0) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) resumeTick++ }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }

    Column(
        Modifier.fillMaxSize().background(DesignTokens.bg).statusBarsPadding().navigationBarsPadding()
            .padding(horizontal = 22.dp, vertical = 14.dp),
    ) {
        Progress(step)
        AnimatedContent(
            targetState = step,
            transitionSpec = {
                val dir = if (targetState > initialState) 1 else -1
                (slideInHorizontally(tween(360, easing = Ease)) { dir * it / 4 } + fadeIn(tween(320))) togetherWith
                    (slideOutHorizontally(tween(260, easing = Ease)) { -dir * it / 5 } + fadeOut(tween(200)))
            },
            modifier = Modifier.weight(1f),
            label = "setup-step",
        ) { s ->
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                when (SetupStep.entries[s]) {
                    SetupStep.PAIRED -> PairedStep(exName, exBody, exColour, serverName, ::next)
                    SetupStep.NOTIFY -> NotifyStep(context, serverName, resumeTick, ::next)
                    SetupStep.BATTERY -> BatteryStep(context, resumeTick, ::next)
                    SetupStep.KEYS -> KeysStep(repo, activity, ::next)
                    SetupStep.PIN -> PinStep(repo, activity, ::next)
                    SetupStep.LENDS -> LendsStep(repo, activity, ::next)
                    SetupStep.CHAT -> ChatStep(exName, exBody, exColour, onModel = { showModel = true }) {
                        scope.launch {
                            // The phone was the "pair" stage of the first-run chat: tell the server
                            // so the desktop's chat moves on too (idempotent; ignored if past it).
                            runCatching {
                                withContext(Dispatchers.IO) {
                                    val st = repo.rpc("onboarding.get")
                                    if (st.get("done")?.asBoolean != true && st.get("stage")?.asString == "pair")
                                        repo.rpc("onboarding.answer", JsonObject().apply {
                                            addProperty("stage", "pair")
                                            add("answer", JsonObject().apply { addProperty("device", repo.deviceId ?: "phone") })
                                        })
                                }
                            }
                            store.setupDone = true
                            store.setupStep = 0
                            onDone()
                        }
                    }
                }
            }
        }
    }
    if (showModel) BotModelSheet(repo, "exec", exName, onDismiss = { showModel = false })
}

@Composable
private fun Progress(step: Int) {
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        SetupStep.entries.forEachIndexed { i, _ ->
            val a by animateFloatAsState(if (i <= step) 1f else 0f, tween(400, easing = Ease), label = "p$i")
            Box(Modifier.weight(1f).height(3.dp).background(DesignTokens.s3, RoundedCornerShape(2.dp))) {
                Box(Modifier.fillMaxWidth(a).height(3.dp).background(DesignTokens.fg, RoundedCornerShape(2.dp)))
            }
        }
    }
}

// ---- building blocks -------------------------------------------------------------

@Composable
private fun StepScaffold(
    top: @Composable () -> Unit,
    title: String,
    body: String,
    extra: (@Composable () -> Unit)? = null,
    primary: String,
    onPrimary: () -> Unit,
    busy: Boolean = false,
    error: String? = null,
    later: (() -> Unit)? = null,
    done: Boolean = false,
) {
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        top()
        Text(title, color = DesignTokens.fg, fontSize = 22.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        Text(body, color = DesignTokens.mut, fontSize = 14.5.sp, textAlign = TextAlign.Center, lineHeight = 20.sp,
            modifier = Modifier.padding(horizontal = 8.dp))
        extra?.invoke()
        if (error != null) Text(error, color = DesignTokens.red, fontSize = 13.sp, textAlign = TextAlign.Center)
        Spacer(Modifier.height(4.dp))
        Btn(if (done) "Continue" else primary, primary = true, busy = busy, onClick = onPrimary)
        if (later != null && !done) Text("Later", color = DesignTokens.faint, fontSize = 14.sp,
            modifier = Modifier.clickable(onClick = later).padding(8.dp))
    }
}

@Composable
private fun Btn(text: String, primary: Boolean, busy: Boolean = false, onClick: () -> Unit) {
    Box(
        Modifier.fillMaxWidth().height(50.dp)
            .background(if (primary) DesignTokens.fg else DesignTokens.s3, RoundedCornerShape(99.dp))
            .clickable(enabled = !busy, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(if (busy) "…" else text, color = if (primary) Color.Black else DesignTokens.fg,
            fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun Face(name: String, body: String?, colour: String?, state: String, size: Int = 96) {
    if (body != null && colour != null)
        BotFace(body = body, color = colour, state = state, size = size.dp, name = name)
    else
        BotFace(state = state, size = size.dp, name = name)
}

@Composable
private fun Glyph(done: Boolean, content: @Composable () -> Unit) {
    val ring by animateFloatAsState(if (done) 1f else 0f, tween(420, easing = Ease), label = "ring")
    Box(
        Modifier.size(88.dp).background(DesignTokens.s2, CircleShape)
            .border(1.5.dp, if (done) DesignTokens.green.copy(alpha = 0.4f + 0.6f * ring) else DesignTokens.line2, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        if (done) Icon(Icons.Filled.Check, null, tint = DesignTokens.green,
            modifier = Modifier.size(38.dp).graphicsLayer { scaleX = 0.6f + 0.4f * ring; scaleY = 0.6f + 0.4f * ring })
        else content()
    }
}

// ---- the steps ---------------------------------------------------------------------

@Composable
private fun PairedStep(name: String, body: String?, colour: String?, server: String, next: () -> Unit) {
    LaunchedEffect(Unit) { delay(2200); next() }
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Face(name, body, colour, FaceStates.HAPPY, 110)
        Text("Paired with $server", color = DesignTokens.fg, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
        Text("over Tailscale", color = DesignTokens.faint, fontSize = 14.sp)
    }
}

private fun notificationsOn(c: Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

private fun fullScreenOn(c: Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE ||
        c.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()

@Composable
private fun NotifyStep(c: Context, server: String, resumeTick: Int, next: () -> Unit) {
    var notif by remember { mutableStateOf(notificationsOn(c)) }
    var full by remember { mutableStateOf(fullScreenOn(c)) }
    LaunchedEffect(resumeTick) { notif = notificationsOn(c); full = fullScreenOn(c) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { notif = notificationsOn(c) }
    val done = notif && full
    StepScaffold(
        top = { Glyph(done) { Text("🔔", fontSize = 34.sp) } },
        title = "Allow notifications",
        body = "So $server can send briefings and approval requests, even when the laptop is off.",
        extra = if (notif && !full) ({
            Text("One more: let approval requests show over the lock screen.", color = DesignTokens.mut,
                fontSize = 13.sp, textAlign = TextAlign.Center)
        }) else null,
        primary = if (!notif) "Allow" else "Allow full-screen alerts",
        onPrimary = {
            when {
                done -> next()
                !notif -> launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE -> runCatching {
                    c.startActivity(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + c.packageName)))
                }
            }
        },
        later = next,
        done = done,
    )
}

private fun batteryExempt(c: Context): Boolean =
    c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName)

@Composable
private fun BatteryStep(c: Context, resumeTick: Int, next: () -> Unit) {
    var ok by remember { mutableStateOf(batteryExempt(c)) }
    LaunchedEffect(resumeTick) { ok = batteryExempt(c) }
    StepScaffold(
        top = { Glyph(ok) { Text("⚡", fontSize = 34.sp) } },
        title = "Keep me awake",
        body = "Android puts apps to sleep to save battery. Let Cindro stay connected so approvals and briefings arrive instantly.",
        primary = "Allow",
        onPrimary = {
            if (ok) next() else runCatching {
                @Suppress("BatteryLife")
                c.startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + c.packageName)))
            }.onFailure { runCatching { c.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) } }
        },
        later = next,
        done = ok,
    )
}

@Composable
private fun KeysStep(repo: JarvisRepository, activity: FragmentActivity, next: () -> Unit) {
    val scope = rememberCoroutineScope()
    var ok by remember { mutableStateOf(ApprovalKeys.exists(ApprovalKeys.BIO)) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    StepScaffold(
        top = { Glyph(ok) { Icon(Icons.Filled.Fingerprint, null, tint = DesignTokens.fg, modifier = Modifier.size(40.dp)) } },
        title = "Approve with your fingerprint",
        body = "Every approval is confirmed here. The phone’s keystore signs each exact action, so nobody else can say yes for you.",
        primary = "Set up fingerprint approvals",
        busy = busy,
        error = err,
        onPrimary = {
            if (ok) { next(); return@StepScaffold }
            busy = true; err = null
            scope.launch {
                withTimeoutOrNull(15_000) { repo.connectionState.first { it == DeviceClient.State.CONNECTED } }
                when (val out = ApprovalFlow.enrol(activity, repo)) {
                    is ApprovalFlow.Outcome.Approved -> ok = true
                    is ApprovalFlow.Outcome.Cancelled -> ApprovalKeys.delete()
                    is ApprovalFlow.Outcome.Failed -> { ApprovalKeys.delete(); err = out.message }
                }
                busy = false
            }
        },
        later = next,
        done = ok,
    )
}

@Composable
private fun PinStep(repo: JarvisRepository, activity: FragmentActivity, next: () -> Unit) {
    val scope = rememberCoroutineScope()
    var already by remember { mutableStateOf(false) }
    var pin by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        runCatching { withContext(Dispatchers.IO) { repo.rpc("recovery_pin.status") } }.getOrNull()
            ?.let { already = it.get("set")?.asBoolean == true }
    }
    StepScaffold(
        top = { Glyph(already) { Text("🔑", fontSize = 34.sp) } },
        title = "A recovery PIN",
        body = if (already) "Your server already has a recovery PIN. Change it any time from Settings › Security."
        else "Only for when no phone can be reached: it unlocks the desktop instead. 6 to 12 digits. Keep it somewhere safe.",
        extra = if (already) null else ({
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                PinField(pin, "PIN") { pin = it.filter(Char::isDigit).take(12) }
                PinField(again, "Again") { again = it.filter(Char::isDigit).take(12) }
            }
        }),
        primary = "Save PIN",
        busy = busy,
        error = err,
        onPrimary = {
            if (already) { next(); return@StepScaffold }
            if (pin.length < 6) { err = "Use 6 to 12 digits"; return@StepScaffold }
            if (pin != again) { err = "The two PINs don’t match"; return@StepScaffold }
            busy = true; err = null
            scope.launch {
                // recovery_pin.set is biometric-tier on the device channel.
                if (Biometric.authenticate(activity, "Set the recovery PIN", "Confirm it’s you")) {
                    runCatching {
                        withContext(Dispatchers.IO) { repo.rpc("recovery_pin.set", JsonObject().apply { addProperty("pin", pin) }) }
                    }.onSuccess { already = true; pin = ""; again = "" }
                        .onFailure { err = it.message ?: "The server refused the PIN" }
                }
                busy = false
            }
        },
        later = next,
        done = already,
    )
}

@Composable
private fun PinField(value: String, hint: String, onChange: (String) -> Unit) {
    Box(
        Modifier.fillMaxWidth().height(50.dp).background(DesignTokens.s2, RoundedCornerShape(14.dp))
            .border(1.dp, DesignTokens.line2, RoundedCornerShape(14.dp)).padding(horizontal = 16.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        if (value.isEmpty()) Text(hint, color = DesignTokens.faint, fontSize = 16.sp)
        BasicTextField(
            value = value, onValueChange = onChange, singleLine = true,
            textStyle = TextStyle(color = DesignTokens.fg, fontSize = 18.sp, letterSpacing = 4.sp),
            cursorBrush = SolidColor(DesignTokens.fg),
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

@Composable
private fun LendsStep(repo: JarvisRepository, activity: FragmentActivity, next: () -> Unit) {
    val scope = rememberCoroutineScope()
    val modes = remember { mutableStateMapOf<String, String>().apply { PHONE_LENDS.forEach { put(it.first, "ask") } } }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        val id = repo.deviceId ?: return@LaunchedEffect
        runCatching {
            withContext(Dispatchers.IO) { repo.rpc("devices.lend.get", JsonObject().apply { addProperty("device_id", id) }) }
        }.getOrNull()?.getAsJsonObject("lend")?.getAsJsonObject("phone")?.entrySet()?.forEach { (k, v) ->
            if (modes.containsKey(k)) modes[k] = v.asString
        }
    }
    StepScaffold(
        top = { Glyph(false) { Text("🤝", fontSize = 34.sp) } },
        title = "What may bots use here?",
        body = "Your phone lends these while it’s on. “Ask” sends you an approval first. Change it any time in Settings › Devices.",
        extra = {
            Column(
                Modifier.fillMaxWidth().background(DesignTokens.s1, RoundedCornerShape(18.dp))
                    .border(1.dp, DesignTokens.line, RoundedCornerShape(18.dp)).padding(vertical = 4.dp),
            ) {
                PHONE_LENDS.forEach { (key, label, hint) ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(label, color = DesignTokens.fg, fontSize = 14.5.sp, fontWeight = FontWeight.Medium)
                            Text(hint, color = DesignTokens.faint, fontSize = 12.sp)
                        }
                        Spacer(Modifier.width(8.dp))
                        Seg(modes[key] ?: "ask") { modes[key] = it }
                    }
                }
            }
        },
        primary = "Save",
        busy = busy,
        error = err,
        onPrimary = {
            val id = repo.deviceId
            if (id == null) { err = "Not connected to your server yet"; return@StepScaffold }
            busy = true; err = null
            scope.launch {
                // devices.lend.set is biometric-tier: what the phone lends is a security setting.
                if (Biometric.authenticate(activity, "Save what bots may use", "Confirm it’s you")) {
                    runCatching {
                        withContext(Dispatchers.IO) {
                            repo.rpc("devices.lend.set", JsonObject().apply {
                                addProperty("device_id", id)
                                add("patch", JsonObject().apply {
                                    add("phone", JsonObject().apply { modes.forEach { (k, v) -> addProperty(k, v) } })
                                })
                            })
                        }
                    }.onSuccess { next() }.onFailure { err = it.message ?: "The server refused it" }
                }
                busy = false
            }
        },
        later = next,
    )
}

@Composable
private fun Seg(value: String, onPick: (String) -> Unit) {
    Row(Modifier.background(DesignTokens.s3, RoundedCornerShape(99.dp)).padding(3.dp)) {
        listOf("off" to "Off", "ask" to "Ask", "on" to "On").forEach { (k, l) ->
            val sel = k == value
            Text(l, color = if (sel) Color.Black else DesignTokens.mut, fontSize = 12.5.sp, fontWeight = FontWeight.Medium,
                modifier = Modifier.background(if (sel) DesignTokens.fg else Color.Transparent, RoundedCornerShape(99.dp))
                    .clickable { onPick(k) }.padding(horizontal = 11.dp, vertical = 5.dp))
        }
    }
}

@Composable
private fun ChatStep(name: String, body: String?, colour: String?, onModel: () -> Unit, onGo: () -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Face(name, body, colour, FaceStates.TALKING, 36)
            Text(name, color = DesignTokens.fg, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        }
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Face(name, body, colour, FaceStates.HAPPY, 28)
            Text(
                "You’re all set. I’ll ping you here when something needs you. Just text me anytime.",
                color = DesignTokens.fg, fontSize = 15.sp, lineHeight = 21.sp,
                modifier = Modifier.background(DesignTokens.s2, RoundedCornerShape(4.dp, 18.dp, 18.dp, 18.dp))
                    .border(1.dp, DesignTokens.line, RoundedCornerShape(4.dp, 18.dp, 18.dp, 18.dp)).padding(14.dp),
            )
        }
        Spacer(Modifier.height(10.dp))
        ModelAction("Choose executive model", onClick = onModel)
        Btn("Say hi", primary = true, onClick = onGo)
    }
}
