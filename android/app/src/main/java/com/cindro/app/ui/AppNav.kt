package com.cindro.app.ui

import android.Manifest
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.scaleIn
import com.cindro.app.ui.theme.LocalAppearance
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.withResumed
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.navigation
import com.cindro.app.ui.shell.BotsTab
import com.cindro.app.ui.shell.InboxTab
import com.cindro.app.ui.shell.MoreTab
import com.cindro.app.ui.shell.PhoneRoutes
import com.cindro.app.ui.shell.PhoneTab
import com.cindro.app.ui.shell.PhoneTabBar
import com.cindro.app.ui.shell.SearchTab
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.cindro.app.JarvisApp
import com.cindro.app.net.BotConversation
import com.cindro.app.net.JarvisConnectionService
import com.cindro.app.net.JarvisRepository
import com.cindro.app.ui.shell.BotPanelDialog
import com.cindro.app.ui.shell.BotSwitcher
import com.cindro.app.fcm.PushRegistrar
import com.cindro.app.ui.agents.AgentsScreen
import com.cindro.app.ui.agents.AgentsViewModel
import com.cindro.app.ui.auth.ApproveScreen
import com.cindro.app.ui.auth.GateScreen
import com.cindro.app.ui.canvas.CanvasScreen
import com.cindro.app.ui.canvas.CanvasViewModel
import com.cindro.app.ui.chat.ChatScreen
import com.cindro.app.ui.chat.ChatViewModel
import com.cindro.app.ui.computer.ComputerScreen
import com.cindro.app.ui.computer.ComputerViewModel
import com.cindro.app.ui.files.FilesScreen
import com.cindro.app.ui.mcp.McpScreen
import com.cindro.app.ui.mcp.McpViewModel
import com.cindro.app.ui.memory.MemoryScreen
import com.cindro.app.ui.memory.MemoryViewModel
import com.cindro.app.ui.pairing.PairScreen
import com.cindro.app.ui.pairing.PairingViewModel
import com.cindro.app.ui.phone.PhoneLaunchScreen
import com.cindro.app.ui.phone.PhonePermissionsScreen
import com.cindro.app.ui.phone.PhoneCallsScreen
import com.cindro.app.ui.phone.PhoneCallsViewModel
import com.cindro.app.ui.phone.PhonePermissionsViewModel
import com.cindro.app.ui.plugins.PluginsScreen
import com.cindro.app.ui.plugins.PluginsViewModel
import com.cindro.app.ui.queue.QueueScreen
import com.cindro.app.ui.queue.QueueViewModel
import com.cindro.app.ui.sessions.SessionsScreen
import com.cindro.app.ui.sessions.SessionsViewModel
import com.cindro.app.ui.settings.SettingsScreen
import com.cindro.app.ui.settings.SettingsViewModel
import com.cindro.app.ui.skills.SkillsScreen
import com.cindro.app.ui.skills.SkillsViewModel
import com.cindro.app.ui.theme.JarvisPalette
import androidx.core.content.ContextCompat
import android.content.pm.PackageManager
import com.cindro.app.voice.WakeService

private object Routes {
    const val PAIR = "pair"
    const val SETUP = "setup" // E21.05 PhoneSetupFlow
    const val EXECUTIVE_SETUP = "executive_setup?reopen={reopen}"
    fun executiveSetup(reopen: Boolean = false) = "executive_setup?reopen=$reopen"
    const val SESSIONS = "sessions"
    const val CANVAS = "canvas"
    const val COMPUTER = "computer?sessionId={sessionId}"
    fun computer(id: String = "") = "computer?sessionId=${Uri.encode(id)}"
    // A CLI coding job's big view (docs/CODING_WORKERS.md).
    const val CODING_JOB = "coding/{jobId}"
    fun codingJob(id: String) = "coding/${Uri.encode(id)}"
    const val BOT_APP = "bot/{botId}/app"
    fun botApp(id: String) = "bot/${Uri.encode(id)}/app"
    const val SKILLS = "skills"
    const val AGENTS = "agents"
    const val BRAINS = "brains"
    const val PROACTIVE = "proactive"
    const val SETTINGS = "settings"
    const val CONNECTORS = "connectors"
    const val QUEUE = "queue"
    const val MCP = "mcp"
    const val PLUGINS = "plugins"
    const val MEMORY = "memory"
    const val FILES = "files"
    const val PHONE = "phone"
    const val PHONE_PERMISSIONS = "phone_permissions"
    const val PHONE_CALLS = "phone_calls"
    const val CHAT = "chat/{sessionId}?archive={archive}"
    fun chat(id: String, archive: Boolean = false) = "chat/${Uri.encode(id)}?archive=$archive"
    const val BOT_CHAT = "bot/{botId}/chat?wake={wake}"
    fun botChat(id: String, wake: Boolean = false) = "bot/${Uri.encode(id)}/chat?wake=$wake"
    // 2FA + fingerprint cross-device unlock — the phone Approve leg.
    const val APPROVE = "approve/{challengeId}"
    // M4 / E19.10: tab roots (each inside its own nested graph, PhoneTab.graph).
    // Search and Settings are no longer tabs: they sit inside the More graph.
    const val TAB_HOME = PhoneRoutes.TAB_HOME
    const val TAB_MORE = PhoneRoutes.TAB_MORE
    const val TAB_SETTINGS = PhoneRoutes.TAB_SETTINGS
    const val SET_APPEARANCE = "set_appearance"
    const val SET_BOTSTUDIO = "set_botstudio"
    const val SET_DESKTOP_BUDGET = "set_desktop_budget"
    const val SET_DEVICES = "set_devices"
    const val SET_NOTES = "set_notes"
    const val SET_AUTO_MODE = "set_auto_mode"
    const val TAB_BOTS = PhoneRoutes.TAB_BOTS
    const val TAB_INBOX = PhoneRoutes.TAB_INBOX
    const val TAB_SEARCH = PhoneRoutes.TAB_SEARCH
    fun approve(challengeId: String) = "approve/$challengeId"
}

@Composable
fun AppNav(
    app: JarvisApp,
    activity: FragmentActivity,
    deepLinkSessionId: String?,
    deepLinkTranscript: Boolean = false,
    deepLinkWake: Boolean,
    deepLinkBotId: String? = null,
    deepLinkAuthChallenge: String? = null,
    onDeepLinkConsumed: () -> Unit,
) {
    val nav = rememberNavController()
    val context = LocalContext.current

    // 2FA + fingerprint app-open gate: when paired AND the gate is enabled, hold
    // the shell behind a BiometricPrompt for THIS app launch. Fail-open lives in
    // GateScreen (Biometric.authenticate returns true when no secure lock exists).
    var appUnlocked by remember {
        mutableStateOf(!(app.pairingStore.isPaired && app.appPrefs.fingerprintGateEnabled))
    }

    val notifLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { /* advisory */ }

    val start = remember {
        when {
            !app.pairingStore.isPaired -> Routes.PAIR
            !app.pairingStore.setupDone -> Routes.SETUP
            else -> PhoneTab.HOME.graph
        }
    }

    LaunchedEffect(app.pairingStore.isPaired) {
        if (app.pairingStore.isPaired) {
            // During first-run setup PhoneSetupFlow asks for notifications itself.
            if (app.pairingStore.setupDone && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            PushRegistrar.syncCurrentToken(context)
            // Resume the "Hey Cindro" wake service if the user left it enabled.
            val micOk = ContextCompat.checkSelfPermission(
                context, Manifest.permission.RECORD_AUDIO,
            ) == PackageManager.PERMISSION_GRANTED
            if (app.voiceSettings.wakeEnabled && micOk) WakeService.start(context)
        }
    }

    LaunchedEffect(deepLinkSessionId, deepLinkTranscript, deepLinkWake, deepLinkBotId) {
        if (!app.pairingStore.isPaired || !app.pairingStore.setupDone) return@LaunchedEffect
        val route = when {
            !deepLinkBotId.isNullOrBlank() -> Routes.botChat(deepLinkBotId)
            !deepLinkSessionId.isNullOrBlank() -> Routes.chat(deepLinkSessionId, archive = deepLinkTranscript)
            deepLinkWake -> Routes.botChat("exec", wake = true)
            else -> return@LaunchedEffect
        }
        nav.navigate(route) { launchSingleTop = true }
        onDeepLinkConsumed()
    }

    // Deep-link from a tapped "Unlock Cindro" push into the Approve screen (the
    // phone leg of the 2FA + fingerprint cross-device unlock).
    LaunchedEffect(deepLinkAuthChallenge) {
        val cid = deepLinkAuthChallenge ?: return@LaunchedEffect
        if (app.pairingStore.isPaired && cid.isNotEmpty()) {
            // The app-open gate must still hold here — ApproveScreen's own
            // BiometricPrompt (the 2FA second factor) is what flips appUnlocked,
            // and only once it actually succeeds (see composable(APPROVE) below).
            nav.navigate(Routes.approve(cid))
            onDeepLinkConsumed()
        }
    }

    val currentBackStackEntry by nav.currentBackStackEntryAsState()
    val currentRoute = currentBackStackEntry?.destination?.route
    var pendingQuestion by remember { mutableStateOf<Pair<String, String>?>(null) }

    fun openStanding(botId: String, question: String? = null) {
        pendingQuestion = question?.let { botId to it }
        nav.navigate(Routes.botChat(botId)) { launchSingleTop = true }
    }

    fun goBack() {
        if (!nav.popBackStack()) {
            nav.navigate(PhoneTab.HOME.graph) { launchSingleTop = true }
        }
    }

    val identityWarning by app.repository.identityWarning.collectAsStateWithLifecycle()

    Column(Modifier.fillMaxWidth()) {
        identityWarning?.let { msg ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .background(JarvisPalette.Error.copy(alpha = 0.15f))
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    msg,
                    color = JarvisPalette.Error,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = { app.repository.dismissIdentityWarning() }) {
                    Text("Dismiss")
                }
            }
        }

        val appearance = LocalAppearance.current
        val pageIn = appearance.duration(210)
        val pageOut = appearance.duration(140)
        NavHost(
            navController = nav,
            startDestination = start,
            modifier = Modifier.weight(1f),
            // Detail screens (chat, sessions, canvas, …) slide in over whatever was
            // showing; back slides out. Every promoted former-tab/More-hub screen now
            // shares this one transition, instead of the old split between a tab
            // fade-through and a detail-screen slide.
            enterTransition = {
                val threadSwitch = initialState.destination.route == targetState.destination.route
                when {
                    pageIn == 0 -> EnterTransition.None
                    threadSwitch -> scaleIn(tween(pageIn), initialScale = 0.985f) + fadeIn(tween(pageIn))
                    else -> slideInHorizontally(tween(pageIn)) { it / 9 } + fadeIn(tween(pageIn))
                }
            },
            exitTransition = {
                if (pageOut == 0) ExitTransition.None else fadeOut(tween(pageOut))
            },
            popEnterTransition = {
                if (pageIn == 0) EnterTransition.None else fadeIn(tween(pageIn))
            },
            popExitTransition = {
                if (pageOut == 0) ExitTransition.None else
                    slideOutHorizontally(tween(pageOut)) { it / 9 } + fadeOut(tween(pageOut))
            },
        ) {
            composable(Routes.PAIR) {
                val vm: PairingViewModel = viewModel(factory = PairingViewModel.factory(app))
                PairScreen(
                    viewModel = vm,
                    onPaired = {
                        // The launch was unpaired, so MainActivity could not start the listener.
                        activity.lifecycleScope.launch {
                            activity.lifecycle.withResumed { JarvisConnectionService.start(activity) }
                        }
                        nav.navigate(Routes.SETUP) {
                            popUpTo(Routes.PAIR) { inclusive = true }
                        }
                    },
                )
            }

            // E21.05: notifications, battery, fingerprint key, recovery PIN, lends,
            // then the server chat. Not Gated(): it follows pairing directly, and
            // each sensitive step (keys, PIN, lends) has its own BiometricPrompt.
            composable(Routes.SETUP) {
                com.cindro.app.ui.setup.PhoneSetupFlow(
                    repo = app.repository,
                    store = app.pairingStore,
                    activity = activity,
                    onDone = {
                        nav.navigate(PhoneTab.HOME.graph) { popUpTo(Routes.SETUP) { inclusive = true } }
                        nav.navigate(Routes.executiveSetup())
                    },
                )
            }

            composable(Routes.EXECUTIVE_SETUP) { entry ->
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    com.cindro.app.ui.setup.ExecutiveOnboardingScreen(
                        repo = app.repository,
                        activity = activity,
                        reopen = entry.arguments?.getString("reopen") == "true",
                        onDone = ::goBack,
                        onCompleted = { goBack(); openStanding("exec") },
                        onOpen = { route -> nav.navigate(route) },
                    )
                }
            }

            // ---- M4 / E19.01: one nested graph per bottom tab -------------------
            // Every destination is still wrapped in Gated(): after process death the
            // restored back stack lands on a tab root, appUnlocked is a plain
            // remember (NOT saveable) so it comes back false, and Gated() shows the
            // fingerprint gate before any tab content — restore stays gated.
            navigation(route = PhoneTab.HOME.graph, startDestination = Routes.TAB_HOME) {
                // E19.03: the Home tab (home.summary); a new chat is one tap away
                composable(Routes.TAB_HOME) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        com.cindro.app.ui.shell.HomeTab(
                            repo = app.repository,
                            onTalk = { openStanding("exec") },
                            onInbox = { nav.navigate(PhoneTab.INBOX.graph) { launchSingleTop = true; restoreState = true } },
                            onOpenBot = { id -> openStanding(id) },
                        )
                    }
                }
            }
            navigation(route = PhoneTab.BOTS.graph, startDestination = Routes.TAB_BOTS) {
                composable(Routes.TAB_BOTS) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        BotsTab(
                            repo = app.repository,
                            onOpenChat = { id -> openStanding(id) },
                            onOpenComputer = { sid -> nav.navigate(Routes.computer(sid)) },
                            onOpenApp = { id -> nav.navigate(Routes.botApp(id)) },
                            onSay = { id, text -> openStanding(id, text) },
                            onOpenCodingJob = { jobId -> nav.navigate(Routes.codingJob(jobId)) },
                        )
                    }
                }
            }
            navigation(route = PhoneTab.INBOX.graph, startDestination = Routes.TAB_INBOX) {
                composable(Routes.TAB_INBOX) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        InboxTab(repo = app.repository, onOpenBot = { botId -> openStanding(botId) })
                    }
                }
            }

            composable(Routes.APPROVE) { entry ->
                val cid = entry.arguments?.getString("challengeId").orEmpty()
                ApproveScreen(
                    app = app,
                    activity = activity,
                    challengeId = cid,
                    // Flip the app-open gate open ONLY once ApproveScreen's own
                    // BiometricPrompt actually succeeds — never preemptively — so a
                    // failed/cancelled approval still re-gates the shell behind GateScreen.
                    onUnlocked = { appUnlocked = true },
                    onDone = ::goBack,
                )
            }

            composable(Routes.QUEUE) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: QueueViewModel = viewModel(factory = QueueViewModel.factory(app))
                    QueueScreen(viewModel = vm, onBack = ::goBack)
                }
            }
            composable(Routes.MCP) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: McpViewModel = viewModel(factory = McpViewModel.factory(app))
                    McpScreen(viewModel = vm, activity = activity, onBack = ::goBack)
                }
            }
            composable(Routes.PLUGINS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: PluginsViewModel = viewModel(factory = PluginsViewModel.factory(app))
                    PluginsScreen(viewModel = vm, onBack = ::goBack)
                }
            }
            composable(Routes.MEMORY) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: MemoryViewModel = viewModel(factory = MemoryViewModel.factory(app))
                    MemoryScreen(viewModel = vm, onBack = ::goBack)
                }
            }
            composable(Routes.FILES) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    FilesScreen(app = app, onBack = ::goBack)
                }
            }
            composable(Routes.SKILLS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: SkillsViewModel = viewModel(factory = SkillsViewModel.factory(app))
                    SkillsScreen(viewModel = vm, onBack = ::goBack)
                }
            }
            composable(Routes.AGENTS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: AgentsViewModel = viewModel(factory = AgentsViewModel.factory(app))
                    AgentsScreen(
                        viewModel = vm,
                        activity = activity,
                        onBack = ::goBack,
                        // Dispatching opens the spawned child session's chat.
                        onOpenChat = { sid -> nav.navigate(Routes.chat(sid)) },
                    )
                }
            }

            composable(Routes.PROACTIVE) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    com.cindro.app.ui.proactive.ProactiveScreen(
                        repo = app.repository, onBack = ::goBack, onConnectors = { nav.navigate(Routes.CONNECTORS) },
                    )
                }
            }
            composable(Routes.BRAINS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    com.cindro.app.ui.brains.BrainsScreen(repo = app.repository, onBack = ::goBack)
                }
            }

            // Promoted from the old bottom-tab Shell — same screens/viewmodels as
            // before, just reached from the drawer instead of a tab bar.
            composable(Routes.SESSIONS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: SessionsViewModel = viewModel(factory = SessionsViewModel.factory(app))
                    SessionsScreen(
                        viewModel = vm,
                        onOpenSession = { row ->
                            val bot = row.standingBotId
                            if (bot.isNullOrBlank()) nav.navigate(Routes.chat(row.id, archive = true))
                            else openStanding(bot)
                        },
                        onBack = ::goBack,
                    )
                }
            }
            composable(Routes.CANVAS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: CanvasViewModel = viewModel(factory = CanvasViewModel.factory(app))
                    CanvasScreen(viewModel = vm, onBack = ::goBack)
                }
            }
            composable(Routes.CODING_JOB) { entry ->
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    com.cindro.app.ui.coding.CodingJobScreen(
                        repo = app.repository,
                        jobId = entry.arguments?.getString("jobId").orEmpty(),
                        onBack = ::goBack,
                    )
                }
            }
            composable(Routes.COMPUTER) { entry ->
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: ComputerViewModel = viewModel(factory = ComputerViewModel.factory(app, entry.arguments?.getString("sessionId").orEmpty()))
                    ComputerScreen(viewModel = vm, activity = activity, onBack = ::goBack)
                }
            }
            composable(Routes.PHONE) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    // The full Agent Phone app is vendored into this APK; the Phone
                    // destination launches the real com.agentphone.MainActivity (see
                    // PhoneLaunchScreen).
                    PhoneLaunchScreen(onBack = ::goBack)
                }
            }
            composable(Routes.PHONE_CALLS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    // Calls with bots (docs/PHONE_CALLS_PLAN.md): lines, answering, Call me.
                    val vm: PhoneCallsViewModel = viewModel(factory = PhoneCallsViewModel.factory(app))
                    PhoneCallsScreen(viewModel = vm, onBack = ::goBack)
                }
            }
            composable(Routes.PHONE_PERMISSIONS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    // Cindro-native "what Cindro may do over the phone" — the
                    // vendored agent-phone app is a SEPARATE activity, so phone
                    // permissions live here as their own drawer destination.
                    val vm: PhonePermissionsViewModel =
                        viewModel(factory = PhonePermissionsViewModel.factory(app))
                    PhonePermissionsScreen(viewModel = vm, activity = activity, onBack = ::goBack)
                }
            }
            // The More tab: its hub, then Search and Settings (former tabs) and Settings'
            // panels, all in one nested graph so More keeps its back stack across tab switches.
            navigation(route = PhoneTab.MORE.graph, startDestination = Routes.TAB_MORE) {
                composable(Routes.TAB_MORE) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        MoreTab(
                            onOpen = { route ->
                                nav.navigate(if (route == "computer") Routes.computer() else route) { launchSingleTop = true }
                            },
                            onCall = { way ->
                                when (way.action) {
                                    "voice" -> nav.navigate(Routes.botChat("exec", wake = true)) { launchSingleTop = true }
                                    "wake" -> nav.navigate(Routes.SETTINGS) { launchSingleTop = true }
                                    "widget" -> nav.navigate(Routes.CANVAS) { launchSingleTop = true }
                                }
                            },
                        )
                    }
                }
                composable(Routes.TAB_SEARCH) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        SearchTab(
                            repo = app.repository,
                            onAsk = { text -> openStanding("exec", text) },
                            onOpenBot = { id -> openStanding(id) },
                            onOpenSession = { id -> nav.navigate(Routes.chat(id, archive = true)) },
                            onBack = { nav.popBackStack() },
                        )
                    }
                }
                // E19.06: Grok-style list -> focused panels
                composable(Routes.TAB_SETTINGS) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        com.cindro.app.ui.shell.SettingsList(onOpen = { route ->
                            nav.navigate(when (route) {
                                "computer" -> Routes.computer()
                                "executive_setup" -> Routes.executiveSetup(reopen = true)
                                else -> route
                            })
                        }, onBack = { nav.popBackStack() })
                    }
                }
                composable(Routes.SET_APPEARANCE) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        com.cindro.app.ui.shell.AppearancePanel(repo = app.repository, onBack = { nav.popBackStack() })
                    }
                }
                composable(Routes.SET_BOTSTUDIO) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        com.cindro.app.ui.shell.BotStudioPanel(repo = app.repository, onBack = { nav.popBackStack() })
                    }
                }
                composable(Routes.SET_DESKTOP_BUDGET) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        com.cindro.app.ui.shell.DesktopBudgetPanel(
                            repo = app.repository, activity = activity, onBack = { nav.popBackStack() },
                        )
                    }
                }
                composable(Routes.SET_DEVICES) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        com.cindro.app.ui.coding.DevicesPanel(repo = app.repository, onBack = { nav.popBackStack() })
                    }
                }
                composable(Routes.SET_NOTES) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        com.cindro.app.ui.settings.SharedNotesPanel(repo = app.repository, onBack = { nav.popBackStack() })
                    }
                }
                composable(Routes.SET_AUTO_MODE) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        com.cindro.app.ui.shell.AutoModeScreen(
                            repo = app.repository, onBack = { nav.popBackStack() },
                            onNavigate = { route -> nav.navigate(route) },
                        )
                    }
                }
                composable(Routes.SETTINGS) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        val vm: SettingsViewModel = viewModel(factory = SettingsViewModel.factory(app))
                        SettingsScreen(
                            viewModel = vm,
                            activity = activity,
                            onUnpaired = {
                                // pop the whole tab graph set (the start is now a nested graph)
                                nav.navigate(Routes.PAIR) {
                                    popUpTo(nav.graph.id) { inclusive = true }
                                }
                            },
                            onBack = ::goBack,
                            onNavigate = { route -> nav.navigate(route) },
                        )
                    }
                }
            }

            composable(Routes.BOT_APP) { entry ->
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val id = entry.arguments?.getString("botId").orEmpty()
                    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
                        TextButton(onClick = ::goBack) { Text("Back") }
                        Text("This bot’s application is unavailable.", modifier = Modifier.padding(16.dp))
                        TextButton(onClick = { openStanding(id) }) { Text("Open conversation") }
                    }
                }
            }
            composable(Routes.CONNECTORS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    com.cindro.app.ui.setup.ConnectAccountsScreen(app.repository, activity, ::goBack)
                }
            }
            composable(Routes.BOT_CHAT) { entry ->
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val id = entry.arguments?.getString("botId").orEmpty()
                    val wake = entry.arguments?.getString("wake") == "true"
                    BotChatDestination(app.repository, id, ::goBack) { conversation ->
                        val sid = conversation.sessionId
                        val vm: ChatViewModel = viewModel(key = "chat-$sid", factory = ChatViewModel.factory(app, sid, serverEcho = conversation.serverEcho))
                        val question = pendingQuestion?.takeIf { it.first == id }?.second
                        LaunchedEffect(question) {
                            if (question != null) {
                                pendingQuestion = null
                                vm.send(question)
                            }
                        }
                        var showPanel by remember { mutableStateOf(false) }
                        ChatScreen(
                            viewModel = vm,
                            activity = activity,
                            onBack = ::goBack,
                            bot = conversation.bot,
                            botSwitcher = {
                                BotSwitcher(app.repository, id) { next ->
                                    if (next != id) {
                                        nav.popBackStack()
                                        openStanding(next)
                                    }
                                }
                            },
                            onOpenPanel = { showPanel = true },
                            autoStartVoice = wake,
                            onOpenConnectors = { nav.navigate(Routes.CONNECTORS) },
                            onOpenSetup = { nav.navigate(Routes.executiveSetup()) },
                            onOpenCodingJob = { jobId -> nav.navigate(Routes.codingJob(jobId)) },
                        )
                        if (showPanel) {
                            BotPanelDialog(
                                repo = app.repository,
                                bot = conversation.bot,
                                onDismiss = { showPanel = false },
                                onOpenComputer = { nav.navigate(Routes.computer(it)) },
                                onOpenApp = { nav.navigate(Routes.botApp(id)) },
                                onSay = vm::send,
                                onOpenCodingJob = { jobId -> nav.navigate(Routes.codingJob(jobId)) },
                                sessionId = sid,
                            )
                        }
                    }
                }
            }
            composable(Routes.CHAT) { entry ->
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val id = entry.arguments?.getString("sessionId").orEmpty()
                    val vm: ChatViewModel = viewModel(key = "chat-$id", factory = ChatViewModel.factory(app, id))
                    ChatScreen(viewModel = vm, activity = activity, onBack = ::goBack,
                        readOnly = entry.arguments?.getString("archive") == "true",
                        onOpenConnectors = { nav.navigate(Routes.CONNECTORS) },
                        onOpenSetup = { nav.navigate(Routes.executiveSetup()) },
                        onOpenCodingJob = { jobId -> nav.navigate(Routes.codingJob(jobId)) })
                }
            }
        }

        // ---- Home · Bots · Inbox · More ---------------------------------------
        // Only on a tab's root (and More's Search / Settings lists), only once
        // unlocked (never over the gate / pairing).
        if (PhoneRoutes.showsBar(currentRoute, appUnlocked)) {
            val dest = currentBackStackEntry?.destination
            val curTab = dest?.let { d -> PhoneRoutes.tabFor(d.hierarchy.map { it.route }) }
            val approvalsWaiting by app.repository.pendingApprovalCount.collectAsStateWithLifecycle()
            PhoneTabBar(current = curTab, badge = approvalsWaiting) { t ->
                nav.navigate(t.graph) {
                    popUpTo(Routes.TAB_HOME) { saveState = true }
                    launchSingleTop = true
                    restoreState = true
                }
            }
        }
    }
}

@Composable
private fun BotChatDestination(
    repo: JarvisRepository,
    botId: String,
    onBack: () -> Unit,
    content: @Composable (BotConversation) -> Unit,
) {
    var conversation by remember(botId) { mutableStateOf<BotConversation?>(null) }
    var error by remember(botId) { mutableStateOf<String?>(null) }
    var attempt by remember(botId) { mutableStateOf(0) }
    LaunchedEffect(botId, attempt) {
        error = null
        try {
            conversation = withContext(Dispatchers.IO) { repo.botConversation(botId) }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "Couldn’t open the conversation."
        }
    }
    val resolved = conversation
    if (resolved != null) {
        content(resolved)
    } else {
        Column(Modifier.fillMaxSize().background(JarvisPalette.Background)
            .padding(horizontal = 16.dp), verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally) {
            val message = error
            if (message == null) {
                CircularProgressIndicator()
            } else {
                Text(message)
                TextButton(onClick = { attempt++ }) { Text("Retry") }
            }
            TextButton(onClick = onBack) { Text("Back") }
        }
    }
}

/**
 * The app-open biometric/2FA gate every non-pairing, non-approve destination must
 * pass through. `appUnlocked` is plain
 * `remember` state (not `rememberSaveable`), so it resets to locked on process
 * recreation; without this wrapper a saved-back-stack restore straight onto e.g.
 * Canvas after process death would render private content with no gate at all.
 */
@Composable
private fun Gated(
    appUnlocked: Boolean,
    activity: FragmentActivity,
    onUnlocked: () -> Unit,
    content: @Composable () -> Unit,
) {
    if (!appUnlocked) GateScreen(activity = activity, onUnlocked = onUnlocked) else content()
}
