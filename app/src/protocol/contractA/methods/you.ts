/**
 * Settings › You (P01): the voice library (daemon ControlServer `handleVoice*`) and the modes
 * editor (ControlServerModes, core/src/Modes.cpp). `ui.prefs.set` lives in ./bots, the prefs read
 * in ./status, `settings.get/set` in ./onboarding.
 */
import { z } from "zod";
import { defineMethod } from "../registry";
import { activeMode } from "./status";

const empty = z.object({}).loose();
const ok = z.object({ ok: z.boolean().optional() }).loose();

export const voiceEntry = z
  .object({
    id: z.string(),
    label: z.string().optional(),
    custom: z.boolean().optional(),
    is_default: z.boolean().optional(),
  })
  .loose();
const voices = z
  .object({
    voices: z.array(voiceEntry).default([]),
    default: z.string().optional(),
  })
  .loose();

export const voiceList = defineMethod("voice.list_voices", empty, voices);
export const voiceSetDefault = defineMethod(
  "voice.set_default",
  z.object({ voice: z.string() }).loose(),
  voices,
);
export const voicePreview = defineMethod(
  "voice.preview_clone",
  z.object({ voice: z.string(), text: z.string().optional() }).loose(),
  z.object({ audio_b64: z.string(), mime: z.string().optional() }).loose(),
);
export const voiceRename = defineMethod(
  "voice.rename_clone",
  z.object({ id: z.string(), name: z.string() }).loose(),
  voices,
);
export const voiceDelete = defineMethod(
  "voice.delete_clone",
  z.object({ id: z.string() }).loose(),
  voices,
);
export const voiceCreate = defineMethod(
  "voice.create_clone",
  z
    .object({
      name: z.string(),
      audio_b64: z.string(),
      format: z.string(),
      source: z.enum(["upload", "record"]),
      clean: z.boolean(),
    })
    .loose(),
  voices.extend({ voice: voiceEntry.optional() }),
  // Creating is not idempotent: a retry must not make the voice twice (X4).
  { mutating: true },
);

export const modeDef = z
  .object({
    name: z.string(),
    label: z.string().optional(),
    allow_from: z.string().optional(),
  })
  .loose();
export const modeRule = z
  .object({
    id: z.string(),
    mode: z.string(),
    kind: z.string().optional(),
    days: z.array(z.number()).default([]),
    start_min: z.number().optional(),
    end_min: z.number().optional(),
    signal: z.string().optional(),
    calendar_match: z.string().optional(),
    priority: z.number().optional(),
    enabled: z.boolean().optional(),
  })
  .loose();

export const modeList = defineMethod(
  "mode.list",
  empty,
  z
    .object({
      modes: z.array(modeDef).default([]),
      rules: z.array(modeRule).default([]),
    })
    .loose(),
);
export const modeSetOverride = defineMethod(
  "mode.set_override",
  z.object({ mode: z.string(), minutes: z.number().optional() }).loose(),
  activeMode,
);
export const modeRulesSet = defineMethod(
  "mode.rules.set",
  z
    .object({
      rule: z
        .object({
          id: z.string(),
          mode: z.string(),
          kind: z.enum(["schedule", "signal", "calendar"]),
          days: z.array(z.number()).optional(),
          start: z.string().optional(),
          end: z.string().optional(),
          signal: z.string().optional(),
          calendar_match: z.string().optional(),
          priority: z.number().optional(),
          enabled: z.boolean().optional(),
        })
        .loose(),
    })
    .loose(),
  ok,
);
export const modeRulesRemove = defineMethod(
  "mode.rules.remove",
  z.object({ id: z.string() }).loose(),
  ok,
);
export const modeDefine = defineMethod(
  "mode.define",
  z
    .object({
      mode: z
        .object({
          name: z.string(),
          label: z.string(),
          allow_from: z.enum(["low", "normal", "high", "critical"]),
        })
        .loose(),
    })
    .loose(),
  ok,
);

declare module "../registry" {
  interface Methods {
    "voice.list_voices": typeof voiceList;
    "voice.set_default": typeof voiceSetDefault;
    "voice.preview_clone": typeof voicePreview;
    "voice.rename_clone": typeof voiceRename;
    "voice.delete_clone": typeof voiceDelete;
    "voice.create_clone": typeof voiceCreate;
    "mode.list": typeof modeList;
    "mode.set_override": typeof modeSetOverride;
    "mode.rules.set": typeof modeRulesSet;
    "mode.rules.remove": typeof modeRulesRemove;
    "mode.define": typeof modeDefine;
  }
}
