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

declare module "../registry" {
  interface Methods {
    "desktop.watch": typeof desktopWatch;
    "desktop.unwatch": typeof desktopUnwatch;
  }
}
