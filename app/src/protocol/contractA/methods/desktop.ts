/**
 * Desktop viewing (F12; daemon ControlServer::dispatchDesktopRelay). A watch makes Core send
 * binary `desktop.frame`s (src/protocol/frames); Core clamps the width (thumb 96–320, live
 * 96–1920) and answers the width it granted. `up:false` means the desktop is asleep: the watch
 * stands, and frames start when it wakes.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const target = {
  session_id: z.string().optional(),
  bot_id: z.string().optional(),
  desk_id: z.string().optional(),
};

export const desktopWatch = defineMethod(
  "desktop.watch",
  z.object({ ...target, mode: z.enum(["thumb", "live"]), width: z.number().int().positive(), fps: z.number().int().positive().optional() }),
  z
    .object({
      watch_id: z.string(),
      desk_id: z.string().optional(),
      up: z.boolean().optional(),
      mode: z.enum(["thumb", "live"]).optional(),
      width: z.number(),
      fps: z.number().optional(),
      frame_format: z.literal("jpeg").optional(),
      transport: z.literal("binary").optional(),
    })
    .loose(),
);

export const desktopUnwatch = defineMethod("desktop.unwatch", z.object({ watch_id: z.string() }), z.object({ removed: z.boolean() }));

/** One bot's computer, by bot or by session (Core takes one, never both). */
const byBot = { bot_id: z.string().optional(), session_id: z.string().optional() };

/** L01: where the computer runs. `diagnostic`, `desk_id` and Core's own size fields are stripped. */
export const deskInfo = z.object({
  up: z.boolean().default(false),
  session_id: z.string().optional(),
  bot_id: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  state: z.string().default("asleep"),
  isolated: z.boolean().default(false),
  suspended: z.boolean().default(false),
  location: z.enum(["cindro-core", "local"]).optional(),
});
export type DeskInfo = z.infer<typeof deskInfo>;
export const agentDesktopInfo = defineMethod("agent_desktop.info", z.object({ ...byBot, viewing: z.boolean().optional() }), deskInfo);

/**
 * Who holds the controls. `location` is not kept: Core hard-codes it here (use agent_desktop.info).
 * `controller_connected` says whether the window holding them is still there: Core keeps a lease
 * after its socket closes (the bot stays paused) until an app takes it back or hands it back.
 */
export const takeover = z.object({
  user_control: z.boolean().default(false),
  held_by_you: z.boolean().default(false),
  controller_connected: z.boolean().default(false),
  input_ready: z.boolean().default(false),
  up: z.boolean().default(false),
  suspended: z.boolean().default(false),
  state: z.string().default("asleep"),
  bot_name: z.string().optional(),
});
export type Takeover = z.infer<typeof takeover>;
export const takeoverStatus = defineMethod("desktop.takeover.status", z.object(byBot), takeover);
/** begin/end answer the engine's `{ok, held}`; Core's continuation fields are not kept. */
const held = z.object({ ok: z.boolean().default(true), held: z.boolean().optional(), user_control: z.boolean().optional() });
export const takeoverBegin = defineMethod("desktop.takeover.begin", z.object(byBot), held);
export const takeoverEnd = defineMethod("desktop.takeover.end", z.object(byBot), held);

/** What you do on the computer: points are 0..1 of the picture (Core scales to the desktop). */
export const deskEvent = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("move"), nx: z.number(), ny: z.number() }),
  z.object({ kind: z.literal("click"), nx: z.number(), ny: z.number(), button: z.enum(["left", "right", "middle"]) }),
  z.object({ kind: z.literal("drag"), nx: z.number(), ny: z.number(), nx2: z.number(), ny2: z.number(), button: z.enum(["left", "right", "middle"]) }),
  z.object({ kind: z.literal("scroll"), nx: z.number(), ny: z.number(), dx: z.number().int(), dy: z.number().int() }),
  z.object({ kind: z.literal("key"), key: z.string().min(1).max(100) }),
  z.object({ kind: z.literal("type"), text: z.string().min(1).max(65536) }),
]);
export type DeskEvent = z.infer<typeof deskEvent>;
/** Never mutating: stale input must not be replayed. Always called `secure` (typed text may be a password). */
export const desktopInput = defineMethod("desktop.input", z.object({ ...byBot, event: deskEvent }), z.object({ ok: z.boolean().default(true) }));

/** Apps keep only id, name and words: `exec`, `path`, `argv`, `unit` and windows are host internals. */
export const deskApp = z.object({ id: z.string(), name: z.string(), comment: z.string().default("") });
export type DeskApp = z.infer<typeof deskApp>;
export const desktopApps = defineMethod(
  "desktop.apps",
  z.object({ ...byBot, operation: z.enum(["list", "launch"]), app: z.string().min(1).max(512).optional() }),
  z.object({ apps: z.array(deskApp).optional(), launched: z.boolean().optional() }),
);

/** The computer's limits; only a Core server on Linux enforces them. */
export const budget = z.object({
  cpu_percent: z.number(),
  memory_mib: z.number(),
  enforced: z.boolean().default(false),
  active_cap: z.number().default(0),
});
export type Budget = z.infer<typeof budget>;
export const budgetGet = defineMethod("desktop.budget.get", z.object({}), budget);
/**
 * Biometric on a phone. Core's security gate could hold it (needs_approval), but only a server
 * enforces limits and a server skips that gate, so in practice it is never held.
 */
export const budgetSet = defineMethod(
  "desktop.budget.set",
  z.object({ cpu_percent: z.number().int().min(25).max(100), memory_mib: z.number().int().min(512).max(4096), active_cap: z.number().int().min(1).max(3).optional() }),
  budget.partial().loose(),
  { mutating: true },
);

/** A viewer is looking (`desktop-bot:<id>`): keeps the bot's session from the idle sweep. Lasts 45 s. */
export const widgetViewing = defineMethod(
  "widget.viewing",
  z.object({ scope: z.string(), kind: z.string().optional(), active: z.boolean().optional() }),
  z.object({ ok: z.boolean().default(true) }),
);

/** The phone's live view (device socket only; biometric). Frames come as `mirror.frame` by session. */
export const mirrorStart = defineMethod(
  "mirror.start",
  z.object({ session_id: z.string(), width: z.number().int().positive().optional(), fps: z.number().int().positive().optional() }),
  z.object({ ok: z.boolean().default(true), session_id: z.string().optional(), up: z.boolean().optional() }),
);
export const mirrorStop = defineMethod("mirror.stop", z.object({ session_id: z.string() }), z.object({ ok: z.boolean().default(true) }));

/**
 * L02 the bot's browser (`desktop.browser`): one operation per call, never mutating, never queued,
 * no `request_id` (Core would replay an old screenshot). Reads need no controls; changes do.
 * Host fields (`windowId`, `index`, the loading `status`) are not kept.
 */
export const browserOperation = z.enum(["status", "screenshot", "snapshot", "tabs", "navigate", "back", "forward", "reload", "click", "type", "scroll", "tab_new", "tab_close", "tab_activate"]);
export type BrowserOperation = z.infer<typeof browserOperation>;
export const browserTabInfo = z.object({
  id: z.number(),
  title: z.string().default(""),
  url: z.string().default(""),
  active: z.boolean().default(false),
  can_back: z.boolean().optional(),
  can_forward: z.boolean().optional(),
});
export type BrowserTabInfo = z.infer<typeof browserTabInfo>;
export const browserNode = z.object({ ref: z.string(), role: z.string().default(""), name: z.string().default("") });
export const desktopBrowser = defineMethod(
  "desktop.browser",
  z.object({ bot_id: z.string(), operation: browserOperation, arguments: z.record(z.string(), z.unknown()).default({}) }),
  z.object({
    id: z.number().optional(),
    title: z.string().optional(),
    url: z.string().optional(),
    active: z.boolean().optional(),
    can_back: z.boolean().optional(),
    can_forward: z.boolean().optional(),
    image_b64: z.string().optional(),
    tabs: z.array(browserTabInfo).optional(),
    nodes: z.array(browserNode).optional(),
  }),
);

declare module "../registry" {
  interface Methods {
    "desktop.browser": typeof desktopBrowser;
    "desktop.watch": typeof desktopWatch;
    "desktop.unwatch": typeof desktopUnwatch;
    "agent_desktop.info": typeof agentDesktopInfo;
    "desktop.takeover.status": typeof takeoverStatus;
    "desktop.takeover.begin": typeof takeoverBegin;
    "desktop.takeover.end": typeof takeoverEnd;
    "desktop.input": typeof desktopInput;
    "desktop.apps": typeof desktopApps;
    "desktop.budget.get": typeof budgetGet;
    "desktop.budget.set": typeof budgetSet;
    "widget.viewing": typeof widgetViewing;
    "mirror.start": typeof mirrorStart;
    "mirror.stop": typeof mirrorStop;
  }
}
