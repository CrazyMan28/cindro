package com.cindro.app.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.navigation
import com.cindro.app.ui.chat.PendingFirstMessage
import com.cindro.app.ui.shell.BotsTab
import com.cindro.app.ui.shell.InboxTab
import com.cindro.app.ui.shell.PhoneTab
import com.cindro.app.ui.shell.PhoneTabBar
import com.cindro.app.ui.shell.SearchTab
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.cindro.app.JarvisApp
import com.cindro.app.fcm.PushRegistrar
import com.cindro.app.ui.agents.AgentsScreen
import com.cindro.app.ui.agents.AgentsViewModel
import com.cindro.app.ui.auth.ApproveScreen
import com.cindro.app.ui.auth.GateScreen
import com.cindro.app.ui.canvas.CanvasScreen
import com.cindro.app.ui.canvas.CanvasViewModel
import com.cindro.app.ui.chat.ChatScreen
import com.cindro.app.ui.chat.ChatViewModel
import com.cindro.app.ui.chat.NewChatScreen
import com.cindro.app.ui.computer.ComputerScreen
import com.cindro.app.ui.computer.ComputerViewModel
import com.cindro.app.ui.drawer.AppDrawerContent
import com.cindro.app.ui.files.FilesScreen
import com.cindro.app.ui.home.HomeViewModel
import com.cindro.app.ui.mcp.McpScreen
import com.cindro.app.ui.mcp.McpViewModel
import com.cindro.app.ui.memory.MemoryScreen
import com.cindro.app.ui.memory.MemoryViewModel
import com.cindro.app.ui.pairing.PairScreen
import com.cindro.app.ui.pairing.PairingViewModel
import com.cindro.app.ui.phone.PhoneLaunchScreen
import com.cindro.app.ui.phone.PhonePermissionsScreen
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
import kotlinx.coroutines.launch

/**
 * Flat, drawer-driven route table. The old two-tier nav (an outer graph plus an
 * inner bottom-tab "Shell") is gone — every promoted destination (formerly a
 * bottom tab OR a "More" hub row) is a plain sibling here, reached from ONE
 * sidebar drawer that wraps the whole app (not just chat) exactly like Claude/
 * ChatGPT: the hamburger is reachable from every page, tapping a drawer item
 * replaces whatever screen is showing. See docs/STATUS.md for the design writeup.
 */
private object Routes {
    const val PAIR = "pair"
    const val SETUP = "setup" // E21.05 PhoneSetupFlow
    const val EXECUTIVE_SETUP = "executive_setup?reopen={reopen}"
    fun executiveSetup(reopen: Boolean = false) = "executive_setup?reopen=$reopen"
    const val CHAT_HOME = "chat_home"
    const val SESSIONS = "sessions"
    const val CANVAS = "canvas"
    const val COMPUTER = "computer"
    const val SKILLS = "skills"
    const val AGENTS = "agents"
    const val BRAINS = "brains"
    const val PROACTIVE = "proactive"
    const val SETTINGS = "settings"
    const val QUEUE = "queue"
    const val MCP = "mcp"
    const val PLUGINS = "plugins"
    const val MEMORY = "memory"
    const val FILES = "files"
    const val PHONE = "phone"
    const val PHONE_PERMISSIONS = "phone_permissions"
    const val CHAT = "chat/{sessionId}?wake={wake}"
    fun chat(id: String, wake: Boolean = false) = "chat/$id?wake=$wake"
    // 2FA + fingerprint cross-device unlock — the phone Approve leg.
    const val APPROVE = "approve/{challengeId}"
    // M4 / E19.10: tab roots (each inside its own nested graph, PhoneTab.graph)
    const val TAB_HOME = "tab_home"
    const val TAB_SETTINGS = "tab_settings"
    const val SET_APPEARANCE = "set_appearance"
    const val SET_BOTSTUDIO = "set_botstudio"
    const val TAB_BOTS = "tab_bots"
    const val TAB_INBOX = "tab_inbox"
    const val TAB_SEARCH = "tab_search"
    fun approve(challengeId: String) = "approve/$challengeId"
}

@Composable
fun AppNav(
    app: JarvisApp,
    activity: FragmentActivity,
    deepLinkSessionId: String?,
    deepLinkWake: Boolean,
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

    val start = when {
        !app.pairingStore.isPaired -> Routes.PAIR
        !app.pairingStore.setupDone -> Routes.SETUP
        else -> PhoneTab.HOME.graph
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

    // Deep-link from an FCM tap or a "Hey Cindro" wake into a session's chat.
    LaunchedEffect(deepLinkSessionId, deepLinkWake) {
        val sid = deepLinkSessionId ?: return@LaunchedEffect
        if (app.pairingStore.isPaired) {
            nav.navigate(Routes.chat(sid, deepLinkWake))
            onDeepLinkConsumed()
        }
    }

    // A session created on ANOTHER surface (desktop/MCP/scheduler) must NEVER yank
    // this phone into its chat — starting a chat on the desktop and then opening
    // the app dropped you straight inside that session. The phone's OWN creations
    // navigate from the session.create reply (NewChatScreen/SessionsScreen onCreated),
    // and JarvisConnectionService already posts a notification for every foreign
    // session.opened whose tap deep-links into chat (deepLinkSessionId above). So
    // there is deliberately NO auto-navigation collector here.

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

    // The sidebar's Recents/online data (HomeViewModel, unchanged) and the
    // drawer's own open/close state — hoisted once so the drawer is identical
    // and reachable no matter which screen is showing.
    val homeVm: HomeViewModel = viewModel(factory = HomeViewModel.factory(app))
    val homeState by homeVm.uiState.collectAsStateWithLifecycle()
    val conn by homeVm.connection.collectAsStateWithLifecycle()
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val drawerScope = rememberCoroutineScope()
    val currentBackStackEntry by nav.currentBackStackEntryAsState()
    val currentRoute = currentBackStackEntry?.destination?.route
    val currentSessionId = if (currentRoute == Routes.CHAT) {
        currentBackStackEntry?.arguments?.getString("sessionId")
    } else null

    fun openDrawer() {
        drawerScope.launch { drawerState.open() }
    }

    // A bot's one standing chat (E13.06): bots.standing -> its session.
    fun openStanding(botId: String) {
        drawerScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    app.repository.rpc("bots.standing", com.google.gson.JsonObject().apply { addProperty("id", botId) })
                        .get("session_id")?.asString.orEmpty()
                }
            }.onSuccess { sid -> if (sid.isNotEmpty()) nav.navigate(Routes.chat(sid)) }
        }
    }

    /**
     * Every drawer action replaces whatever's currently showing rather than
     * stacking on top of it — the drawer is reachable from ANY screen now (not
     * just chat), so without this, repeated hops (Settings -> Canvas -> Sessions
     * -> …) would grow the back stack unboundedly. The one exception: CHAT_HOME
     * (the app's true root) is never popped, so back always has somewhere to land
     * instead of exiting the app.
     */
    fun navigateFromDrawer(route: String) {
        drawerScope.launch { drawerState.close() }
        val current = nav.currentBackStackEntry
        val atRoot = current?.destination?.route == Routes.CHAT_HOME
        nav.navigate(route) {
            current?.let { popUpTo(it.destination.id) { inclusive = !atRoot } }
            launchSingleTop = true
        }
    }

    fun openSessionFromDrawer(id: String) {
        if (currentRoute == Routes.CHAT && currentSessionId == id) {
            drawerScope.launch { drawerState.close() }
            return
        }
        navigateFromDrawer(Routes.chat(id))
    }

    fun newChatFromDrawer() {
        drawerScope.launch { drawerState.close() }
        nav.navigate(Routes.CHAT_HOME) {
            popUpTo(Routes.CHAT_HOME) { inclusive = true }
            launchSingleTop = true
        }
    }

    // Soft, dismissible warning if a reconnect's daemon identity fingerprint doesn't
    // match the one pinned at pairing time (see DeviceClient). Never blocks anything —
    // just an advisory the user can dismiss. Used to live inside the old bottom-tab
    // Shell (so it only covered its 6 tabs); hoisted above the WHOLE flat graph now
    // so it's visible no matter which drawer destination is open, not just former tabs.
    val identityWarning by app.repository.identityWarning.collectAsStateWithLifecycle()

    ModalNavigationDrawer(
        drawerState = drawerState,
        // No edge-swipe on the pre-pairing/2FA screens (nothing useful in the
        // drawer yet, no hamburger either), and — critically — none while the
        // app-open biometric gate is locked: `currentRoute` stays "chat_home"
        // even while GateScreen is what's actually showing (Gated() swaps the
        // CONTENT, not the route), so without `appUnlocked` here an edge-swipe
        // could open the drawer OVER the lock screen and expose Recents (chat
        // titles/brains, populated from homeState.sessions before unlock) to
        // anyone holding the phone. Caught by review on the open PR.
        gesturesEnabled = appUnlocked && currentRoute != Routes.PAIR && currentRoute != Routes.SETUP &&
            currentRoute != Routes.APPROVE,
        drawerContent = {
            AppDrawerContent(
                connection = conn,
                recents = homeState.sessions,
                isChatHome = currentRoute == Routes.CHAT_HOME,
                activeSessionId = currentSessionId,
                activeRoute = currentRoute,
                onNewChat = ::newChatFromDrawer,
                onOpenSession = ::openSessionFromDrawer,
                onNavigate = ::navigateFromDrawer,
            )
        },
    ) {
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

        NavHost(
            navController = nav,
            startDestination = start,
            modifier = Modifier.weight(1f),
            // Detail screens (chat, sessions, canvas, …) slide in over whatever was
            // showing; back slides out. Every promoted former-tab/More-hub screen now
            // shares this one transition, instead of the old split between a tab
            // fade-through and a detail-screen slide.
            enterTransition = { slideInHorizontally(tween(220)) { it / 3 } + fadeIn(tween(220)) },
            exitTransition = { fadeOut(tween(140)) },
            popEnterTransition = { fadeIn(tween(180)) },
            popExitTransition = { slideOutHorizontally(tween(200)) { it / 3 } + fadeOut(tween(180)) },
        ) {
            composable(Routes.PAIR) {
                val vm: PairingViewModel = viewModel(factory = PairingViewModel.factory(app))
                PairScreen(
                    viewModel = vm,
                    onPaired = {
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
                        onDone = { nav.popBackStack() },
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
                composable(Routes.CHAT_HOME) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        NewChatScreen(
                            viewModel = homeVm,
                            state = homeState,
                            conn = conn,
                            onOpenDrawer = ::openDrawer,
                            onSessionCreated = { id -> nav.navigate(Routes.chat(id)) },
                            onOpenVoiceSession = { id -> nav.navigate(Routes.chat(id, wake = true)) },
                            onTakeOver = { navigateFromDrawer(Routes.COMPUTER) },
                            onCanvas = { navigateFromDrawer(Routes.CANVAS) },
                        )
                    }
                }
            }
            navigation(route = PhoneTab.BOTS.graph, startDestination = Routes.TAB_BOTS) {
                composable(Routes.TAB_BOTS) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        BotsTab(
                            repo = app.repository,
                            onOpenChat = { sid -> nav.navigate(Routes.chat(sid)) },
                            onOpenComputer = { nav.navigate(Routes.COMPUTER) },
                            onSay = { sid, text ->
                                if (sid.isNotBlank()) {
                                    PendingFirstMessage.stash(sid, text, emptyList())
                                    nav.navigate(Routes.chat(sid))
                                }
                            },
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
            navigation(route = PhoneTab.SEARCH.graph, startDestination = Routes.TAB_SEARCH) {
                composable(Routes.TAB_SEARCH) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        SearchTab(
                            repo = app.repository,
                            onAsk = { text ->
                                homeVm.createSession(onCreated = { id ->
                                    PendingFirstMessage.stash(id, text, emptyList())
                                    nav.navigate(Routes.chat(id))
                                })
                            },
                            onOpenSession = { id -> nav.navigate(Routes.chat(id)) },
                        )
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
                    onDone = {
                        if (!nav.popBackStack()) {
                            nav.navigate(Routes.CHAT_HOME) {
                                popUpTo(Routes.APPROVE) { inclusive = true }
                            }
                        }
                    },
                )
            }

            // Every destination below is gated behind the SAME app-open biometric
            // check as CHAT_HOME/CHAT (`Gated`, defined below AppNav), and every one
            // gets the SAME hamburger (`onOpenDrawer`) — reachable from anywhere,
            // not just chat, so you can jump straight from e.g. Settings to Canvas
            // without detouring back through chat first.
            composable(Routes.QUEUE) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: QueueViewModel = viewModel(factory = QueueViewModel.factory(app))
                    QueueScreen(viewModel = vm, onOpenDrawer = ::openDrawer)
                }
            }
            composable(Routes.MCP) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: McpViewModel = viewModel(factory = McpViewModel.factory(app))
                    McpScreen(viewModel = vm, activity = activity, onOpenDrawer = ::openDrawer)
                }
            }
            composable(Routes.PLUGINS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: PluginsViewModel = viewModel(factory = PluginsViewModel.factory(app))
                    PluginsScreen(viewModel = vm, onOpenDrawer = ::openDrawer)
                }
            }
            composable(Routes.MEMORY) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: MemoryViewModel = viewModel(factory = MemoryViewModel.factory(app))
                    MemoryScreen(viewModel = vm, onOpenDrawer = ::openDrawer)
                }
            }
            composable(Routes.FILES) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    FilesScreen(app = app, onOpenDrawer = ::openDrawer)
                }
            }
            composable(Routes.SKILLS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: SkillsViewModel = viewModel(factory = SkillsViewModel.factory(app))
                    SkillsScreen(viewModel = vm, onOpenDrawer = ::openDrawer)
                }
            }
            composable(Routes.AGENTS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: AgentsViewModel = viewModel(factory = AgentsViewModel.factory(app))
                    AgentsScreen(
                        viewModel = vm,
                        activity = activity,
                        onOpenDrawer = ::openDrawer,
                        // Dispatching opens the spawned child session's chat.
                        onOpenChat = { sid -> nav.navigate(Routes.chat(sid)) },
                    )
                }
            }

            composable(Routes.PROACTIVE) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    com.cindro.app.ui.proactive.ProactiveScreen(repo = app.repository, onOpenDrawer = ::openDrawer)
                }
            }
            composable(Routes.BRAINS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    com.cindro.app.ui.brains.BrainsScreen(repo = app.repository, onOpenDrawer = ::openDrawer)
                }
            }

            // Promoted from the old bottom-tab Shell — same screens/viewmodels as
            // before, just reached from the drawer instead of a tab bar.
            composable(Routes.SESSIONS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: SessionsViewModel = viewModel(factory = SessionsViewModel.factory(app))
                    SessionsScreen(
                        viewModel = vm,
                        onOpenSession = { nav.navigate(Routes.chat(it)) },
                        onOpenDrawer = ::openDrawer,
                    )
                }
            }
            composable(Routes.CANVAS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: CanvasViewModel = viewModel(factory = CanvasViewModel.factory(app))
                    CanvasScreen(viewModel = vm, onOpenDrawer = ::openDrawer)
                }
            }
            composable(Routes.COMPUTER) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val vm: ComputerViewModel = viewModel(factory = ComputerViewModel.factory(app))
                    ComputerScreen(viewModel = vm, activity = activity, onOpenDrawer = ::openDrawer)
                }
            }
            composable(Routes.PHONE) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    // The full Agent Phone app is vendored into this APK; the Phone
                    // destination launches the real com.agentphone.MainActivity (see
                    // PhoneLaunchScreen).
                    PhoneLaunchScreen(onOpenDrawer = ::openDrawer)
                }
            }
            composable(Routes.PHONE_PERMISSIONS) {
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    // Cindro-native "what Cindro may do over the phone" — the
                    // vendored agent-phone app is a SEPARATE activity, so phone
                    // permissions live here as their own drawer destination.
                    val vm: PhonePermissionsViewModel =
                        viewModel(factory = PhonePermissionsViewModel.factory(app))
                    PhonePermissionsScreen(viewModel = vm, activity = activity, onOpenDrawer = ::openDrawer)
                }
            }
            navigation(route = PhoneTab.SETTINGS.graph, startDestination = Routes.TAB_SETTINGS) {
                // E19.06: Grok-style list -> focused panels
                composable(Routes.TAB_SETTINGS) {
                    Gated(appUnlocked, activity, { appUnlocked = true }) {
                        com.cindro.app.ui.shell.SettingsList(onOpen = { route ->
                            nav.navigate(if (route == "executive_setup") Routes.executiveSetup(reopen = true) else route)
                        })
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
                            onOpenDrawer = ::openDrawer,
                            onNavigate = { route -> nav.navigate(route) },
                        )
                    }
                }
            }

            composable(Routes.CHAT) { entry ->
                // The app-open fingerprint gate must hold on EVERY path into chat —
                // a notification tap / "Hey Cindro" wake deep-links straight here, so
                // without this check anyone could read private chat history from the
                // lock screen while CHAT_HOME was still gated underneath.
                Gated(appUnlocked, activity, { appUnlocked = true }) {
                    val sessionId = entry.arguments?.getString("sessionId").orEmpty()
                    val wake = entry.arguments?.getString("wake") == "true"
                    val vm: ChatViewModel = viewModel(
                        key = "chat-$sessionId",
                        factory = ChatViewModel.factory(app, sessionId),
                    )
                    ChatScreen(
                        viewModel = vm,
                        activity = activity,
                        onOpenDrawer = ::openDrawer,
                        autoStartVoice = wake,
                    )
                }
            }
        }

        // ---- M4 / E19.10: Home · Bots · Inbox · Search · Settings ------------
        // Only on a tab's root, only once unlocked (never over the gate / pairing).
        val tabRoots = setOf(Routes.TAB_HOME, Routes.TAB_BOTS, Routes.TAB_INBOX, Routes.TAB_SEARCH, Routes.TAB_SETTINGS)
        if (appUnlocked && currentRoute in tabRoots) {
            val dest = currentBackStackEntry?.destination
            val curTab = PhoneTab.entries.firstOrNull { t -> dest?.hierarchy?.any { it.route == t.graph } == true }
            val approvalsWaiting by app.repository.pendingApprovalCount.collectAsStateWithLifecycle()
            PhoneTabBar(current = curTab, badge = approvalsWaiting) { t ->
                nav.navigate(t.graph) {
                    popUpTo(nav.graph.findStartDestination().id) { saveState = true }
                    launchSingleTop = true
                    restoreState = true
                }
            }
        }
    }
    }
}

/**
 * The app-open biometric/2FA gate every non-pairing, non-approve destination must
 * pass through — same check CHAT_HOME/CHAT apply inline. `appUnlocked` is plain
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
