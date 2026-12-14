/**
 * The frame's layout math (PLAN F09, BRIEF §3). There is no Spine: a top bar on desktop, a
 * bottom bar on compact (Android and the 540 px Dock alike). Columns always add up to the window
 * and there is never a fourth one. Only layout numbers live here; the look's sizes (pills, the
 * ask bar, badges) are tokens (app/design/tokens.json).
 */
import { tokens } from "../design/tokens";

export type SizeClass = "compact" | "medium" | "expanded" | "large";
export type Screen = "home" | "team" | "bot" | "inbox" | "task" | "setup" | "connect";
export type ColumnName = "chatList" | "center" | "side";

export interface Column {
  name: ColumnName;
  width: number;
}

export interface Layout {
  cls: SizeClass;
  bar: "top" | "bottom" | "none";
  barHeight: number;
  /** How the side slot shows: a column, a sheet over the centre, or not at all. */
  side: "column" | "sheet" | "none";
  /** Width of the side sheet on medium; compact sheets rise from the bottom. */
  sheetWidth?: number;
  columns: Column[];
  /** The centre's readable content width. */
  contentMax: number;
  /**
   * Compact only: the bottom bar and the floating ask show. A task (the Stage) is full screen, so
   * they make room for it (the strip with STOP stays).
   */
  bottomNav: boolean;
}

export const BREAKPOINTS = { medium: 600, expanded: 1024, large: 1440 } as const;
export const SIZES = {
  /** The desktop top bar and the compact strip (B+: a tall, airy bar). */
  topBar: 56,
  bottomBar: 64,
  chatList: 280,
  sideExpanded: 320,
  sideLarge: 360,
  sideCollapsed: 56,
  sheet: 360,
  centerMin: 640,
} as const;

/** Stacking order of the frame's layers. */
export const Z = { under: -1, float: 5, scrim: 20, overlay: 21, toast: 30 } as const;

/** Places with a side slot (the activity rail, or the bot panel on a bot page). */
const HAS_SIDE: ReadonlySet<Screen> = new Set(["home", "team", "bot", "inbox"]);

export function sizeClass(width: number): SizeClass {
  if (width < BREAKPOINTS.medium) return "compact";
  if (width < BREAKPOINTS.expanded) return "medium";
  if (width < BREAKPOINTS.large) return "expanded";
  return "large";
}

export function layout(width: number, opts: { screen: Screen; sideOpen?: boolean }): Layout {
  const cls = sizeClass(width);
  const { screen, sideOpen = true } = opts;
  const bar = screen === "setup" ? "none" : cls === "compact" ? "bottom" : "top";
  const barHeight = bar === "none" ? 0 : bar === "top" ? SIZES.topBar : SIZES.bottomBar;
  const bottomNav = bar === "bottom" && screen !== "task";
  const base = { cls, bar, barHeight, contentMax: tokens.size.page, bottomNav } as const;
  const whole: Column[] = [{ name: "center", width }];

  if (!HAS_SIDE.has(screen)) return { ...base, side: "none", columns: whole };
  if (cls === "compact") return { ...base, side: "sheet", columns: whole };
  if (cls === "medium") return { ...base, side: "sheet", sheetWidth: SIZES.sheet, columns: whole };

  const side = !sideOpen ? SIZES.sideCollapsed : cls === "large" ? SIZES.sideLarge : SIZES.sideExpanded;
  const list = cls === "large" && screen === "bot" ? SIZES.chatList : 0;
  const columns: Column[] = [
    ...(list > 0 ? [{ name: "chatList" as const, width: list }] : []),
    { name: "center", width: width - list - side },
    { name: "side", width: side },
  ];
  return { ...base, side: "column", columns };
}
