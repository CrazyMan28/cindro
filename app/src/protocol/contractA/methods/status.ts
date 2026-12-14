/**
 * What the top bar and the wake read (S01): look prefs, the devices overview and the active mode
 * (daemon ControlServerUi dispatchUi, devicesOverview, ControlServerModes), and the mode chip's End now / Undo.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const empty = z.object({}).loose();

export const uiPrefsGet = defineMethod(
  "ui.prefs.get",
  empty,
  z
    .object({ boot: z.boolean().optional(), theme: z.string().optional(), motion: z.string().optional(), pins: z.array(z.string()).optional(), rev: z.number().optional() })
    .loose(),
);

const device = z
  .object({
    id: z.string(),
    name: z.string().optional(),
    kind: z.string().optional(),
    online: z.boolean().optional(),
    state: z.string().optional(),
  })
  .loose();

export const devicesOverview = defineMethod(
  "devices.overview",
  empty,
  z
    .object({
      server: z.object({ name: z.string().optional(), online: z.boolean().optional() }).loose().optional(),
      devices: z.array(device).default([]),
    })
    .loose(),
);

/** Core's ResolvedMode JSON, plus the mode's label. Empty fields when normal. */
export const activeMode = z
  .object({
    mode: z.string().optional(),
    label: z.string().optional(),
    source: z.string().optional(),
    reason: z.string().optional(),
    until: z.number().optional(),
  })
  .loose();

export const modeGetActive = defineMethod("mode.get_active", empty, activeMode);
export const modeClearOverride = defineMethod("mode.clear_override", empty, activeMode, { mutating: true });
/** Turns a mode on (ControlServerModes): `minutes` 0 is until you end it. The chip's Undo uses it. */
export const modeSetOverride = defineMethod(
  "mode.set_override",
  z.object({ mode: z.string(), minutes: z.number().int().min(0), reason: z.string().optional() }),
  activeMode,
  { mutating: true },
);

declare module "../registry" {
  interface Methods {
    "ui.prefs.get": typeof uiPrefsGet;
    "devices.overview": typeof devicesOverview;
    "mode.get_active": typeof modeGetActive;
    "mode.clear_override": typeof modeClearOverride;
    "mode.set_override": typeof modeSetOverride;
  }
}
