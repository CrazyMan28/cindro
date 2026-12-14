/** Each Settings row's glyph (BRIEF §5: a row shows what it is at a glance, not a bare word). */
import { AudioLines, Brain, Folder, Globe, KeyRound, Laptop, type LucideIcon, Monitor, Phone, Plug, Repeat, ShieldCheck, Smartphone, Sunrise, UserRound, UsersRound } from "lucide-react";
import type { RowId } from "./registry";

export const ROW_ICONS: Readonly<Record<RowId, LucideIcon>> = {
  names: UserRound,
  brain: Brain,
  voice: AudioLines,
  team: UsersRound,
  briefing: Sunrise,
  routines: Repeat,
  accounts: Plug,
  pair: Smartphone,
  devices: Laptop,
  extension: Globe,
  calls: Phone,
  folders: Folder,
  computer: Monitor,
  botPermissions: ShieldCheck,
  accountAccess: KeyRound,
};
