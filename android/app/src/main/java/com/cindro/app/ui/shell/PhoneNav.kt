package com.cindro.app.ui.shell

/**
 * The phone's four destinations (prototype PTABS): Home · Bots · Inbox · More.
 * Search and Settings live inside the More hub. Each tab is the root of its own
 * nested nav graph (see AppNav), so a tab keeps its back stack when you switch away.
 * [icon] is a [com.cindro.app.ui.design.CindroIcons] name.
 *
 * Pure (no Compose types) so the route mapping is unit-tested.
 */
enum class PhoneTab(val graph: String, val root: String, val label: String, val icon: String) {
    HOME("g_home", PhoneRoutes.TAB_HOME, "Home", "home"),
    BOTS("g_bots", PhoneRoutes.TAB_BOTS, "Bots", "chat"),
    INBOX("g_inbox", PhoneRoutes.TAB_INBOX, "Inbox", "inbox"),
    MORE("g_more", PhoneRoutes.TAB_MORE, "More", "grid"),
}

/** Tab-shell route names shared by AppNav and the tests. */
object PhoneRoutes {
    const val TAB_HOME = "tab_home"
    const val TAB_BOTS = "tab_bots"
    const val TAB_INBOX = "tab_inbox"
    const val TAB_MORE = "tab_more"
    // Former tabs, now the first level inside the More graph.
    const val TAB_SEARCH = "tab_search"
    const val TAB_SETTINGS = "tab_settings"

    /** Routes that show the bottom bar: each tab root plus More's two list screens. */
    val barRoutes: Set<String> = setOf(TAB_HOME, TAB_BOTS, TAB_INBOX, TAB_MORE, TAB_SEARCH, TAB_SETTINGS)

    /** Graph names from before the More hub; anything saved under them belongs to More now. */
    private val legacyMoreGraphs = setOf("g_search", "g_settings")

    fun showsBar(route: String?, unlocked: Boolean): Boolean = unlocked && route != null && route in barRoutes

    /**
     * The tab that owns a destination, given its route plus its parents' routes
     * (NavDestination.hierarchy, innermost first). Null when it is outside every tab.
     */
    fun tabFor(hierarchy: Sequence<String?>): PhoneTab? {
        val routes = hierarchy.filterNotNull().toList()
        PhoneTab.entries.firstOrNull { t -> routes.any { it == t.graph || it == t.root } }?.let { return it }
        return if (routes.any { it in legacyMoreGraphs || it == TAB_SEARCH || it == TAB_SETTINGS }) PhoneTab.MORE else null
    }

    fun tabFor(vararg routes: String?): PhoneTab? = tabFor(routes.asSequence())
}

/**
 * The tab badge text: null when nothing is waiting, the count up to 99, then "99+".
 * One digit draws as a 15dp circle; [isPillBadge] text grows into a pill instead of clipping.
 */
fun phoneBadgeText(count: Int): String? = when {
    count <= 0 -> null
    count > 99 -> "99+"
    else -> count.toString()
}

fun isPillBadge(text: String): Boolean = text.length >= 2

/** One row of the More hub. [route] is a nav route ("computer" is mapped by AppNav). */
data class MoreRow(val route: String, val icon: String, val title: String, val desc: String)

val MORE_ROWS = listOf(
    MoreRow(PhoneRoutes.TAB_SEARCH, "search", "Search", "Memories, bots and past conversations"),
    MoreRow("phone", "phone", "Phone tools", "What the phone lets bots do"),
    MoreRow("files", "folder", "Files", "Bot folders on cindro-core"),
    MoreRow("proactive", "moon", "Modes & briefings", "School, Competition, Family… and check-ins"),
    MoreRow("computer", "desk", "Computer", "Watch or take over a bot's desktop"),
    MoreRow(PhoneRoutes.TAB_SETTINGS, "gear", "Settings", "Everything else"),
)

/**
 * "Other ways to call Cindro": only targets the app really has. [action] is handled by AppNav:
 * "voice" opens Cindro's chat listening, "wake" opens Server & connection (the "Hey Cindro"
 * wake word lives there), "widget" opens Canvas & widgets (pin a card to the home screen).
 */
data class CallWay(val action: String, val icon: String, val label: String)

val CALL_WAYS = listOf(
    CallWay("voice", "mic", "Talk by voice"),
    CallWay("wake", "spark", "“Hey Cindro” wake word"),
    CallWay("widget", "grid", "Home-screen widget"),
)

/** The approval scope an inline Allow signs: the first non-deny choice, "once" when none is listed. */
fun inlineAllowScope(choices: List<String>): String? {
    if (choices.isEmpty()) return "once"
    return choices.firstOrNull { it != "deny" }
}

/** A bot row's state line on Home: "Working · <status>", or just the state label. */
fun botStateLine(stateLabel: String, status: String?): String {
    val label = stateLabel.trim().replaceFirstChar { it.uppercase() }
    val detail = status?.trim().orEmpty()
    return when {
        label.isEmpty() -> detail
        detail.isEmpty() || detail.equals(label, ignoreCase = true) -> label
        else -> "$label · $detail"
    }
}

/** The risk chip's kind on an inline approval card ("high" is the default the protocol fills in). */
internal fun approvalRiskKind(risk: String): com.cindro.app.ui.design.CindroKind = when (risk.trim().lowercase()) {
    "low" -> com.cindro.app.ui.design.CindroKind.Neutral
    "medium", "med" -> com.cindro.app.ui.design.CindroKind.Warn
    else -> com.cindro.app.ui.design.CindroKind.Bad
}
