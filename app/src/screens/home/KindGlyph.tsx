/**
 * A Coming up row's kind as a small Lucide line icon (DESIGN §4: stroke 1.5, currentColor):
 * a sunrise for a briefing, a sunset for a recap, a clipboard for prep, a loop for a routine.
 * Decorative: the row says the kind in words too.
 */
import { ClipboardList, type LucideIcon, Repeat, Sunrise, Sunset } from "lucide-react";
import { tokens } from "../../design/tokens";
import { type ComingKind, kindOf } from "./model";

const GLYPHS: Record<ComingKind, LucideIcon> = { briefing: Sunrise, recap: Sunset, prep: ClipboardList, routine: Repeat };

export function KindGlyph({ kind, className }: { kind: string; className?: string }) {
  const k = kindOf(kind);
  const Glyph = GLYPHS[k];
  return <Glyph data-kind={k} aria-hidden="true" size={tokens.size.icon} strokeWidth={tokens.size.iconStroke} {...(className ? { className } : {})} />;
}
