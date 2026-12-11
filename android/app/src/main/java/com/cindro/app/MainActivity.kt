package com.cindro.app

import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import androidx.lifecycle.lifecycleScope

import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowCompat
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import com.agentphone.service.AgentPhoneForegroundService
import com.agentphone.state.AgentPhonePreferences
import com.cindro.app.fcm.JarvisNotifier
import com.cindro.app.net.JarvisConnectionService
import com.cindro.app.ui.AppNav
import com.cindro.app.ui.theme.InterfaceAppearance
import com.cindro.app.ui.theme.JarvisTheme
import com.cindro.app.ui.util.HapticController
import com.cindro.app.ui.util.Haptics
import com.cindro.app.ui.util.LocalHaptics
import com.cindro.app.voice.WakeService
import com.cindro.app.widget.WidgetPreviewProvider
import com.cindro.app.widget.WidgetPreviewStore

/**
 * Single-activity host. Extends [FragmentActivity] so the BiometricPrompt (used to gate
 * `biometric`-tier approvals) can attach. The whole UI is Compose; navigation lives in
 * [AppNav]. FCM taps arrive as intent extras and deep-link into a session's chat.
 *
 * Deep-link state is hoisted to Activity-level Compose [mutableStateOf] holders so that a
 * tapped notification works in BOTH activity lifecycles: a cold start / from-background
 * launch (handled in [onCreate]) AND a tap while the app is already in the foreground
 * (delivered to [onNewIntent], which the default `standard`/`singleTop` launch reuses).
 * Without the [onNewIntent] path, an "Unlock Cindro" push tapped while the app was already
 * open would silently fail to open the Approve screen.
 */
class MainActivity : FragmentActivity() {

    // Compose-observable deep-link holders, updated from whichever intent arrives.
    private val deepLinkSession = mutableStateOf<String?>(null)
    private val deepLinkTranscript = mutableStateOf(false)
    private val deepLinkBot = mutableStateOf<String?>(null)
    private val deepLinkWake = mutableStateOf(false)
    private val deepLinkAuth = mutableStateOf<String?>(null)

    // E19.11: the boot plays once per launch (not again on rotation)
    private val bootShown = mutableStateOf(false)

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean("boot_shown", bootShown.value)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        // Edge-to-edge: let WindowInsets (incl. the IME) flow into Compose so the
        // chat input row can dock just above the keyboard via Modifier.imePadding()
        // instead of the whole UI being shoved up by the system.
        WindowCompat.setDecorFitsSystemWindows(window, false)
        JarvisNotifier.ensureChannels(this)

        // Keep notifications flowing WITHOUT Firebase: a foreground service holds the
        // daemon device WS open and posts local notifications (new session, file
        // offer). Paired users only; harmless to call repeatedly.
        if ((application as JarvisApp).pairingStore.isPaired)
            JarvisConnectionService.start(this)

        // Keep the PHONE device (ext 100) ONLINE in the background so incoming VOIP
        // calls/texts reach the user even when the app is closed — start the vendored
        // agent-phone foreground service (it holds the device WS to the phone server)
        // on EVERY Cindro launch, not only when the Phone tab is opened. Idempotent;
        // also (re-)enables the boot receiver so it comes back after a reboot.
        if (AgentPhonePreferences.isAlwaysOnEnabled(this)) {
            AgentPhonePreferences.setAlwaysOnEnabled(this, true)
            AgentPhoneForegroundService.start(this, "jarvis_launch")
        }

        // Seed deep-link state from the launching intent (cold start / from background).
        applyIntentExtras(intent)

        // E10.01: once connected, a paired phone without approval keys sets them up
        // (one fingerprint prompt + one PIN prompt). Without them it cannot approve.
        // During first-run setup PhoneSetupFlow does this as its own step (E21.05).
        if ((application as JarvisApp).pairingStore.isPaired && (application as JarvisApp).pairingStore.setupDone &&
            !com.cindro.app.security.ApprovalKeys.exists("bio")) {
            val repo = (application as JarvisApp).repository
            lifecycleScope.launch {
                repo.connectionState.first { it == com.cindro.app.net.DeviceClient.State.CONNECTED }
                if (!com.cindro.app.security.ApprovalKeys.exists("bio")) {
                    val out = com.cindro.app.approvals.ApprovalFlow.enrol(this@MainActivity, repo)
                    if (out is com.cindro.app.approvals.ApprovalFlow.Outcome.Failed) {
                        com.cindro.app.security.ApprovalKeys.delete() // try again next launch
                        com.cindro.app.ui.design.Toasts.show(
                            "Fingerprint approvals not set up: ${out.message}", "fingerprint",
                            com.cindro.app.ui.design.CindroKind.Warn,
                        )
                    } else if (out is com.cindro.app.approvals.ApprovalFlow.Outcome.Cancelled) {
                        com.cindro.app.security.ApprovalKeys.delete()
                    }
                }
            }
        }

        val app = application as JarvisApp
        // One app-wide Haptics + a live "haptics on?" reader (re-read each tap so
        // the Settings toggle applies immediately). Published via LocalHaptics so
        // every button/control across the app can tick on tap.
        val hapticController = HapticController(
            haptics = Haptics(this),
            enabled = { app.appPrefs.hapticsEnabled },
        )

        bootShown.value = savedInstanceState?.getBoolean("boot_shown") == true
        setContent {
            val prefs by app.repository.uiPrefs.collectAsState()
            JarvisTheme(InterfaceAppearance.from(prefs)) {
                val activity = this
                CompositionLocalProvider(LocalHaptics provides hapticController) {
                    Surface(modifier = Modifier.fillMaxSize()) {
                      androidx.compose.foundation.layout.Box(Modifier.fillMaxSize()) {
                        AppNav(
                            app = app,
                            activity = activity,
                            deepLinkSessionId = deepLinkSession.value,
                            deepLinkTranscript = deepLinkTranscript.value,
                            deepLinkWake = deepLinkWake.value,
                            deepLinkBotId = deepLinkBot.value,
                            deepLinkAuthChallenge = deepLinkAuth.value,
                            onDeepLinkConsumed = {
                                deepLinkSession.value = null
                                deepLinkTranscript.value = false
                                deepLinkBot.value = null
                                deepLinkWake.value = false
                                deepLinkAuth.value = null
                            },
                        )
                        // M4 toasts (Toasts.show), above every screen; 80dp clears the tab bar.
                        com.cindro.app.ui.design.ToastHost(bottomMargin = 80.dp)
                        // M4 / E19.11: the boot sequence, once per launch (off in ui.prefs)
                        val bootOff = prefs?.get("boot")?.takeIf { it.isJsonPrimitive }?.asBoolean == false
                        if (!bootShown.value && !bootOff) {
                            com.cindro.app.ui.boot.BootSequence(repo = app.repository) { bootShown.value = true }
                        }
                      }
                    }
                }
            }
        }
    }

    /**
     * A notification tapped while this Activity is already running (foreground or
     * background-but-alive) is delivered here rather than re-running [onCreate]. Re-point
     * [getIntent] and re-apply the extras so the same deep-link navigation fires.
     */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        applyIntentExtras(intent)
    }

    /** Read deep-link extras from [intent] into the Compose state holders (null-safe;
     *  absent extras never clobber existing pending state). */
    private fun applyIntentExtras(intent: Intent?) {
        intent ?: return
        // This is the exported LAUNCHER activity, so ANY co-installed app can start it
        // with forged deep-link extras — e.g. a challenge id to force the cross-device
        // Approve screen open. As best-effort defense-in-depth we drop extras when the
        // referrer is a DIFFERENT package. This is NOT a security boundary: getReferrer()
        // is documented as spoofable, and the real gate for the auth path is the biometric
        // prompt + server-side challenge validation. It is intentionally lenient — many
        // legitimate internal launches (notification / widget / service PendingIntents)
        // report a null referrer, so a null referrer is TRUSTED; only a present-but-
        // mismatched host is rejected (so we never silently drop a legitimate deep link).
        if (!isTrustedDeepLinkSource()) return
        if (intent.action == WidgetPreviewProvider.ACTION_OPEN_PREVIEW) {
            val appWidgetId = intent.getIntExtra(
                AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID,
            )
            val expected = intent.data?.takeIf { it.scheme == "cindro-widget" && it.authority == "open" }
                ?.lastPathSegment
            deepLinkSession.value = if (expected == null) null else WidgetPreviewStore.placed(this, appWidgetId)
                ?.takeIf { it.id == expected }?.sessionId
            deepLinkTranscript.value = deepLinkSession.value != null
            deepLinkBot.value = null
            deepLinkWake.value = false
            deepLinkAuth.value = null
            return
        }
        deepLinkSession.value = intent.getStringExtra(JarvisNotifier.EXTRA_SESSION_ID)
        deepLinkTranscript.value = false
        deepLinkBot.value = intent.getStringExtra(JarvisNotifier.EXTRA_BOT_ID)
        deepLinkWake.value = intent.getBooleanExtra(WakeService.EXTRA_WAKE, false)
        // 2FA + fingerprint cross-device unlock: a tapped "Unlock Cindro" push carries
        // the challenge id; deep-link into the Approve screen.
        deepLinkAuth.value = intent.getStringExtra(JarvisNotifier.EXTRA_CHALLENGE_ID)
    }

    /** Best-effort (NOT a security boundary — getReferrer() is spoofable) check that the
     *  launch didn't come from a DIFFERENT co-installed app. A null referrer is treated as
     *  trusted because legitimate internal launches (notification/widget/service
     *  PendingIntents) routinely report no referrer; only a present-but-mismatched host
     *  is rejected, so we never drop a legitimate internal deep link. */
    private fun isTrustedDeepLinkSource(): Boolean {
        val ref = referrer ?: return true
        return ref.host == packageName
    }
}
