/**
 * The icon glossary (DESIGN §5: Lucide line icons, stroke 1.5, round caps, `currentColor`). One
 * meaning per icon across the app; a screen picks by meaning, never by look. Sizes come from the
 * styles (the `size` tokens), not from here.
 */
import {
  AppWindow,
  CircleDot,
  ChevronRight,
  Crosshair,
  Folder,
  Monitor,
  MonitorSmartphone,
  Moon,
  Network,
  Plane,
  Server,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react";

export const ICON_STROKE = 1.5;

export const icons = {
  /** This computer. */
  monitor: Monitor,
  /** Another computer, over the tailnet. */
  network: Network,
  /** A Cindro Core found on the tailnet. */
  server: Server,
  /** Goes on (a tile, a row). */
  chevron: ChevronRight,
  /** Files lent to bots. */
  folder: Folder,
  /** An isolated desktop lent to bots. */
  desktop: AppWindow,
  /** A coding task (Claude Code). */
  terminal: SquareTerminal,
  /** The user's devices. */
  devices: MonitorSmartphone,
  /** Focus mode. */
  focus: Crosshair,
  /** A quiet mode (sleep, do not disturb). */
  quiet: Moon,
  /** Away, travelling. */
  away: Plane,
  /** Any other mode. */
  mode: CircleDot,
} as const satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof icons;
