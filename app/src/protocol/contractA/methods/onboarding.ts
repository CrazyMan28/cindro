/**
 * Core's v2 onboarding (S11, PLAN S11 build notes): the executive's setup conversation, its cards,
 * the brain picker's providers, ChatGPT's device code sign-in and provider keys. Shapes as a live
 * jarvisd answers them (ControlServerOnboarding.cpp, ControlServerIntel.cpp auth.chatgpt.*,
 * ControlServer settings.get/set). An older Core's `{done, objectives}` still reads.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

const none = z.object({}).loose();

export const CARD_STATUSES = ["pending", "applied", "dismissed"] as const;

/** A setup card as Core keeps it: its kind, its own fields, and where it stands. */
export const setupCard = z
  .object({
    id: z.string(),
    kind: z.string(),
    status: z.enum(CARD_STATUSES).catch("pending"),
    revision: z.number().default(1),
    result: z.unknown().optional(),
  })
  .loose();
export type SetupCardState = z.infer<typeof setupCard>;

export const providerModel = z.object({ id: z.string(), label: z.string().default(""), efforts: z.array(z.string()).default([]) }).loose();
export const provider = z
  .object({
    id: z.string(),
    label: z.string().default(""),
    status: z.string().default(""),
    available: z.boolean().default(false),
    models: z.array(providerModel).default([]),
  })
  .loose();
export type Provider = z.infer<typeof provider>;

export const PHASES = ["appearance", "active", "suspended", "completed"] as const;
export type Phase = (typeof PHASES)[number];

export const onboardingState = z
  .object({
    rev: z.number().optional(),
    phase: z.enum(PHASES).optional().catch(undefined),
    done: z.boolean().optional(),
    objectives: z.record(z.string(), z.string()).default({}),
    executive: z
      .object({
        name: z.string().default(""),
        face: z.object({ body: z.string().default(""), colour: z.string().default("") }).loose().default({ body: "", colour: "" }),
        personality: z.string().default(""),
      })
      .loose()
      .default({ name: "", face: { body: "", colour: "" }, personality: "" }),
    providers: z.array(provider).default([]),
    selection: z.object({ provider: z.string().default(""), model: z.string().default(""), effort: z.string().default("") }).loose().optional(),
    session_id: z.string().optional(),
    busy: z.boolean().optional(),
    session_state: z.string().optional(),
    cards: z.record(z.string(), setupCard).default({}),
    card_order: z.array(z.string()).default([]),
  })
  .loose();
export type OnboardingState = z.infer<typeof onboardingState>;

const withApproval = onboardingState.extend({ approval_id: z.string().optional() });

export const onboardingGet = defineMethod("onboarding.get", none, onboardingState);
export const onboardingStart = defineMethod(
  "onboarding.start",
  z.object({ body: z.string(), colour: z.string(), personality: z.string(), provider: z.string(), model: z.string(), effort: z.string().optional() }).loose(),
  onboardingState,
);
export const onboardingSelectModel = defineMethod(
  "onboarding.select_model",
  z.object({ provider: z.string(), model: z.string(), effort: z.string().optional() }).loose(),
  onboardingState,
);
export const onboardingCard = defineMethod(
  "onboarding.card",
  z.object({ card_id: z.string(), action: z.enum(["apply", "dismiss"]), changes: z.record(z.string(), z.unknown()), card_revision: z.number() }).loose(),
  withApproval,
);
export const onboardingObjective = defineMethod("onboarding.objective", z.object({ objective: z.string(), status: z.string() }).loose(), onboardingState);
export const onboardingFinish = defineMethod("onboarding.finish", none, onboardingState);
export const onboardingSuspend = defineMethod("onboarding.suspend", none, onboardingState);
export const onboardingReset = defineMethod("onboarding.reset", none, onboardingState);
export const onboardingRetry = defineMethod("onboarding.retry", none, onboardingState);

/**
 * Codex's answer to a device code login (`account/login/start`). Core hands a live code out again
 * (same loginId, `expiresAt` in ms) unless `fresh` asks for a new one ("Get a new code").
 */
export const chatgptLogin = defineMethod(
  "auth.chatgpt.login",
  z.object({ device: z.boolean().optional(), fresh: z.boolean().optional() }).loose(),
  z
    .object({ loginId: z.string().optional(), userCode: z.string().optional(), verificationUrl: z.string().optional(), authUrl: z.string().optional(), expiresAt: z.number().optional() })
    .loose(),
);
export const chatgptStatus = defineMethod(
  "auth.chatgpt.status",
  none,
  z.object({ signed_in: z.boolean().default(false), type: z.unknown().optional(), email: z.unknown().optional(), plan: z.unknown().optional() }).loose(),
);
export const chatgptCancel = defineMethod("auth.chatgpt.cancel", z.object({ login_id: z.string() }).loose(), none);

/**
 * Settings, as far as the app needs them: which provider keys are set (never the keys), the
 * computer switch (S12), and Core's version (`handleSettingsGet`; a client or a phone can read
 * this, unlike `status.get`).
 */
export const settingsGet = defineMethod(
  "settings.get",
  none,
  z
    .object({
      api_keys_set: z.record(z.string(), z.boolean()).default({}),
      let_jarvis_use_computer: z.boolean().optional(),
      user_name: z.string().optional(),
      assistant_name: z.string().optional(),
      wake_notify: z.string().optional(),
      auth_lock_enabled: z.boolean().optional(),
      version: z.string().optional(),
    })
    .loose(),
);
/**
 * A patch. A provider key goes in `api_keys` and must be sent as a secure call. A host-security
 * key (`api_keys` included) may answer `{needs_approval, applied:false, state:"awaiting_authorization",
 * approval_id}`: Core holds it in memory until the phone OKs it (`security.configuration_applied`).
 */
export const settingsSet = defineMethod(
  "settings.set",
  z.object({ patch: z.record(z.string(), z.unknown()) }).loose(),
  z
    .object({
      ok: z.boolean().optional(),
      applied: z.boolean().optional(),
      needs_approval: z.boolean().optional(),
      approval_id: z.string().optional(),
      state: z.string().optional(),
      card: z.unknown().optional(),
    })
    .loose(),
);

declare module "../registry" {
  interface Methods {
    "onboarding.get": typeof onboardingGet;
    "onboarding.start": typeof onboardingStart;
    "onboarding.select_model": typeof onboardingSelectModel;
    "onboarding.card": typeof onboardingCard;
    "onboarding.objective": typeof onboardingObjective;
    "onboarding.finish": typeof onboardingFinish;
    "onboarding.suspend": typeof onboardingSuspend;
    "onboarding.reset": typeof onboardingReset;
    "onboarding.retry": typeof onboardingRetry;
    "auth.chatgpt.login": typeof chatgptLogin;
    "auth.chatgpt.status": typeof chatgptStatus;
    "auth.chatgpt.cancel": typeof chatgptCancel;
    "settings.get": typeof settingsGet;
    "settings.set": typeof settingsSet;
  }
}
