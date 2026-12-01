pragma Singleton
import QtQuick
import CindroSidebar

// ============================================================================
//  THEME — black-first (CINDRO_PLAN 034/035, epic E01)
//  Every value is backed by Tokens.qml (generated from design/tokens.json):
//  true black, quiet surfaces, hairlines, off-white text and semantic colour
//  only — amber = needs you, red = failed, green = verified, blue = info.
//  No cyan, no neon, no HUD display face.
//
//  The property NAMES below are the legacy HUD names, kept as TEMPORARY aliases so
//  the existing pages keep compiling. New code should read Tokens.* directly; the
//  page redesign (E18) migrates call-sites and then retires these aliases.
// ============================================================================
QtObject {
    id: theme

    // ---- Motion preference -------------------------------------------------
    // Honour reduced motion (tokens.motion.reducedMotion): no loops, no tricks.
    // BotFace reads this. main.cpp seeds it (`reducedMotionDefault` context property)
    // from `--reduced-motion` or CINDRO_REDUCED_MOTION=1; settings may flip it.
    // E13.10: Detailed chat (tool names + the per-tool detail record) vs Simple.
    // E18.01: follows ui.prefs (the server-side, cross-device Simple/Detailed);
    // a local toggle writes through bridge.setUiPrefs.
    property bool detailedChat: typeof bridge !== "undefined" && bridge && bridge.uiPrefs
                                && bridge.detailFor("chat") === "detailed"
    // E18.11 Settings › Appearance: faces follow the pointer (ui.prefs.track),
    // and "Replay start-up" / "First-run setup" (Main.qml watches the counters).
    property bool trackPointer: !(typeof bridge !== "undefined" && bridge && bridge.uiPrefs
                                  && bridge.uiPrefs.track === false)
    property int bootReplays: 0
    property int setupReplays: 0
    property int connectReplays: 0   // E21.06: Settings › Connect this computer to a server
    property int onboardingReplays: 0
    signal onboardingReviewRequested()
    property bool reducedMotion: (typeof reducedMotionDefault !== "undefined" && reducedMotionDefault === true)
                                 || (typeof bridge !== "undefined" && bridge && bridge.uiPrefs
                                     && bridge.uiPrefs.motion === "reduced")

    // ---- Base / background -------------------------------------------------
    readonly property color bgTop:     Tokens.bg
    readonly property color bgBottom:  Tokens.bg
    readonly property color bgDeep:    Tokens.bg
    readonly property color base:      Tokens.bg

    // ---- Surfaces ------------------------------------------------------------
    readonly property color panel:         Tokens.s1
    readonly property color panelSoft:     Tokens.s1
    readonly property color surface:       Tokens.s2
    readonly property color surfaceStrong: Tokens.s3
    readonly property color surfaceInput:  Tokens.s1
    readonly property color surfaceDeep:   Tokens.bg

    // ---- Hairlines -------------------------------------------------------------
    readonly property color hairline:      Tokens.line2
    readonly property color hairlineSoft:  Tokens.line
    readonly property color hairlineFaint: Tokens.line

    // ---- Primary (was arc-reactor cyan → now off-white on black) ------------
    readonly property color accent:       Tokens.fg
    readonly property color accentBright: Tokens.fg
    readonly property color accent2:      Tokens.mut
    readonly property color accentDeep:   Tokens.s4
    readonly property color accentDim:    Qt.rgba(Tokens.fg.r, Tokens.fg.g, Tokens.fg.b, 0.14)
    readonly property color accentFaint:  Qt.rgba(Tokens.fg.r, Tokens.fg.g, Tokens.fg.b, 0.06)
    readonly property color accentGlow:   Tokens.line2

    // ---- Semantic colour -------------------------------------------------------
    readonly property color amber:     Tokens.amber      // needs you
    readonly property color amberDim:  Tokens.amberDim
    readonly property color violet:    Tokens.blue       // was decorative violet → info
    readonly property color magenta:   Tokens.mut        // was decorative pink → neutral
    readonly property color pink:      Tokens.mut
    readonly property color success:   Tokens.green      // verified
    readonly property color danger:    Tokens.red        // failed
    readonly property color dangerDim: Tokens.redDim

    // semantic aliases used by older call-sites
    readonly property color ok:    theme.success
    readonly property color warn:  theme.amber

    // ---- Type ------------------------------------------------------------------
    readonly property color text:        Tokens.fg
    readonly property color textMuted:   Tokens.mut
    readonly property color textFaint:   Tokens.faint
    readonly property color inkOnAccent: Tokens.bg       // text drawn ON a primary (off-white) fill

    // Geist everywhere. Static weights (Regular/Medium/SemiBold/Bold, instanced from
    // design/fonts by desktop/fonts/make_static_fonts.py — Qt 6.8 cannot pick weights
    // out of an application variable font on Linux) are bundled in the module and
    // registered HERE: Theme is the first thing every surface touches, so the families
    // exist before any text lays out — on Linux and on the Windows build (which shares
    // this QML but not desktop/src/main.cpp). Local files load synchronously.
    // fontDisplay no longer means a HUD face.
    readonly property list<FontLoader> fontLoaders: [
        FontLoader { source: "../fonts/Geist-Regular.ttf" },
        FontLoader { source: "../fonts/Geist-Medium.ttf" },
        FontLoader { source: "../fonts/Geist-SemiBold.ttf" },
        FontLoader { source: "../fonts/Geist-Bold.ttf" },
        FontLoader { source: "../fonts/GeistMono-Regular.ttf" },
        FontLoader { source: "../fonts/GeistMono-Medium.ttf" },
        FontLoader { source: "../fonts/GeistMono-SemiBold.ttf" },
        FontLoader { source: "../fonts/GeistMono-Bold.ttf" }
    ]
    readonly property string fontDisplay: Tokens.fontSans
    readonly property string fontSans:    Tokens.fontSans
    readonly property string fontMono:    Tokens.fontMono
    // tracking presets — Geist wants little extra letter-spacing
    readonly property real trackWide:   0.6
    readonly property real trackMid:    0.3
    readonly property real trackTight:  0.0

    // ---- Geometry ----------------------------------------------------------------
    readonly property int radius:    Tokens.radiusR2
    readonly property int radiusSm:  Tokens.radiusR1
    readonly property int radiusXs:  Tokens.radiusR1

    readonly property int padPage:   Tokens.spaceS4
    readonly property int gapLg:     Tokens.spaceS4
    readonly property int gapMd:     Tokens.spaceS3
    readonly property int gapSm:     Tokens.spaceS2

    // ---- Glow params (legacy MultiEffect call-sites; black-first = no glow) ----
    readonly property real glowSoft:   0.0
    readonly property real glowMid:    0.0
    readonly property real glowStrong: 0.0
    readonly property real bloomThreshold: 1.0

    // ---- Motion ----------------------------------------------------------------------
    readonly property int durFast:   Tokens.motionFast
    readonly property int durMid:    Tokens.motionBase
    readonly property int durSlow:   Tokens.motionSlow
    readonly property int durPage:   Tokens.motionPage
    // legacy reactor periods (no ArcReactor any more; kept for any stray call-site)
    readonly property int ringSlow:  14000
    readonly property int ringFast:  9000
    readonly property int pulse:     2200

    // ---- Nav rail ----------------------------------------------------------------------
    readonly property int railWidth:  148
    readonly property color railFill:  Tokens.bg
    // translucent: NavRail draws its highlight ABOVE the row (z: 2), so an opaque
    // fill would hide the active label.
    readonly property color navActive: Qt.rgba(Tokens.fg.r, Tokens.fg.g, Tokens.fg.b, 0.07)
}
