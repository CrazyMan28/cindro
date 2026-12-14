/** Each Settings row's glyph (BRIEF §5: a row shows what it is at a glance, not a bare word). */
import { AudioLines, Bell, Brain, Code, Folder, Globe, KeyRound, Laptop, Lock, type LucideIcon, Monitor, MoonStar, Palette, Phone, Plug, Repeat, Server, ServerCog, ShieldCheck, Smartphone, Sunrise, UserRound, UsersRound, Wrench } from "lucide-react";
import type { RowId } from "./registry";

export const ROW_ICONS: Readonly<Record<RowId, LucideIcon>> = {
  names: UserRound,
  look: Palette,
  brain: Brain,
  voice: AudioLines,
  quiet: MoonStar,
  notifications: Bell,
  team: UsersRound,
  briefing: Sunrise,
  routines: Repeat,
  accounts: Plug,
  tools: Wrench,
  pair: Smartphone,
  devices: Laptop,
  extension: Globe,
  coding: Code,
  calls: Phone,
  folders: Folder,
  machines: Server,
  vms: ServerCog,
  computer: Monitor,
  lock: Lock,
  botPermissions: ShieldCheck,
  accountAccess: KeyRound,
};
