/**
 * Settings › Connected › Phone calls (P09): setting up calling, who answers, the Twilio number and
 * its verified numbers, screening, texts, each line's voice and the phone permissions. Shapes as
 * ControlServerPhoneCalls, ControlServer's phone.* handlers and PhonePolicyStore answer them
 * (PLAN P09 notes).
 *
 * Secrets only ever go in: the Twilio Account SID and Auth token travel in a secure call. No read
 * here is `mutating`: Core keeps the answer to any call with a `request_id`, and
 * `phone.twilio_verify_start` answers with a one-time code.
 */
import { z } from "zod";
import { CoreError } from "../errors";
import { defineMethod } from "../registry";

const empty = z.object({}).loose();
/** A change Core may hold for an OK (X5) answers with these instead of its result. */
const held = {
  needs_approval: z.boolean().optional(),
  state: z.string().optional(),
  approval_id: z.string().optional(),
};

/** The code for a read Core holds for an OK: the app's own, never Core's. */
export const READ_HELD = "read_held";

/**
 * Core lists `phone.setup` and `phone.config` as authority mutations for every action, so once its
 * computer was open to bots it holds even the reads (`status`, `get`, `test`) for an OK and answers
 * `needs_approval` instead of the data (Core gap). Such an answer is its own error, never data.
 */
export function unheld<T extends { needs_approval?: boolean | undefined; state?: string | undefined }>(r: T): T {
  if (r.needs_approval === true || r.state === "awaiting_authorization") throw new CoreError(READ_HELD, "Core holds this read for an OK");
  return r;
}

// ------------------------------------------------------------------ set up calling

export const SETUP_STEPS = ["mistral", "node", "server", "env", "reachable", "bots"] as const;
/** Core's `label` and `fix` name places and shell lines: the app words each step by its id. */
export const setupStep = z.object({ id: z.string(), ok: z.boolean().default(false) });
export type SetupStep = z.infer<typeof setupStep>;
const lineBot = z
  .object({ bot_id: z.string(), name: z.string().default(""), extension: z.string().default(""), online: z.boolean().default(false) })
  .loose();
export const phoneSetupState = z
  .object({
    ready: z.boolean().default(false),
    configured: z.boolean().default(false),
    steps: z.array(setupStep).default([]),
    bots: z.array(lineBot).default([]),
    user_extension: z.string().default("100"),
    managed: z.boolean().default(false),
    ...held,
  });
export type PhoneSetupState = z.infer<typeof phoneSetupState>;
export const phoneSetup = defineMethod(
  "phone.setup",
  z.object({ action: z.enum(["status", "apply"]), expose_tailnet: z.boolean().optional() }),
  phoneSetupState,
  { timeoutMs: 120_000 },
);

// ------------------------------------------------------------------ who answers

export const callLine = z
  .object({ bot_id: z.string(), name: z.string().default(""), extension: z.string().default(""), enabled: z.boolean().default(true), online: z.boolean().default(false) })
  .loose();
export type CallLine = z.infer<typeof callLine>;
export const callSettings = z
  .object({
    answer_calls: z.boolean().default(true),
    user_extension: z.string().default("100"),
    bots: z.array(callLine).default([]),
    configured: z.boolean().default(false),
  })
  .loose();
export type CallSettings = z.infer<typeof callSettings>;
export const phoneCallsSettings = defineMethod(
  "phone.calls.settings",
  z.object({ action: z.enum(["get", "set"]), answer_calls: z.boolean().optional(), bot_id: z.string().optional(), enabled: z.boolean().optional() }),
  callSettings,
);

// ------------------------------------------------------------------ the phone number (Twilio)

const twilio = z
  .object({
    has_account_sid: z.boolean().default(false),
    has_auth_token: z.boolean().default(false),
    from_number: z.string().default(""),
    public_base_url: z.string().default(""),
    inbound_extension: z.string().default(""),
    screening_extension: z.string().default(""),
    configured: z.boolean().default(false),
  });
/** Tokens' flags, the server's address and Core's note are dropped: only these keys are kept. */
export const phoneConfigState = z
  .object({
    configured: z.boolean().optional(),
    twilio: twilio.optional(),
    // set
    ok: z.boolean().optional(),
    restarted: z.boolean().optional(),
    // test
    reachable: z.boolean().optional(),
    http_status: z.number().optional(),
    auth_failed: z.boolean().optional(),
    twilio_configured: z.boolean().optional(),
    ...held,
  });
export type PhoneConfigState = z.infer<typeof phoneConfigState>;
export const phoneConfig = defineMethod(
  "phone.config",
  z.object({ action: z.enum(["get", "set", "test"]), patch: z.record(z.string(), z.string()).optional() }),
  phoneConfigState,
  { timeoutMs: 60_000 },
);

/** A caller id's Twilio `sid` is dropped. */
export const callerId = z.object({ phone_number: z.string(), friendly_name: z.string().default("") });
export type CallerId = z.infer<typeof callerId>;
export const callerIdsList = defineMethod(
  "phone.twilio_caller_ids_list",
  z.object({ phone_number: z.string().optional() }),
  z.object({ caller_ids: z.array(callerId).default([]) }),
  { timeoutMs: 45_000 },
);
export const verifyStart = defineMethod(
  "phone.twilio_verify_start",
  z.object({ phone_number: z.string(), friendly_name: z.string().optional() }),
  z.object({ phone_number: z.string().default(""), validation_code: z.string().default("") }),
  { timeoutMs: 45_000 },
);
export const verifyStatus = defineMethod(
  "phone.twilio_verify_status",
  z.object({ phone_number: z.string() }),
  z.object({ phone_number: z.string().default(""), verified: z.boolean().default(false) }),
  { timeoutMs: 45_000 },
);

// ------------------------------------------------------------------ phone permissions

const choiceLabel = z.object({ value: z.string(), label: z.string().default("") }).loose();
export const capability = z
  .object({
    id: z.string(),
    label: z.string().default(""),
    value: z.string().default(""),
    default: z.string().default(""),
    choices: z.array(z.string()).default([]),
    choiceLabels: z.array(choiceLabel).default([]),
  })
  .loose();
export type Capability = z.infer<typeof capability>;
const policy = z.object({ capabilities: z.array(capability).default([]), ...held }).loose();
export type PhonePolicy = z.infer<typeof policy>;
export const policyList = defineMethod("phone.policy.list", empty, policy);
export const policySet = defineMethod("phone.policy.set", z.object({ id: z.string(), value: z.string() }), policy);
export const policyReset = defineMethod("phone.policy.reset", empty, policy);

// ------------------------------------------------------------------ the phone server's own settings

/** Only these paths are ever sent (`services/phone.ts`): Core forwards any path with admin rights. */
export const phoneHttp = defineMethod(
  "phone.http",
  z.object({ method: z.enum(["GET", "POST", "PUT"]), path: z.string(), body: z.record(z.string(), z.unknown()).optional() }),
  z.object({ status: z.number().default(0), data: z.unknown().optional() }),
  { timeoutMs: 30_000 },
);

declare module "../registry" {
  interface Methods {
    "phone.setup": typeof phoneSetup;
    "phone.calls.settings": typeof phoneCallsSettings;
    "phone.config": typeof phoneConfig;
    "phone.twilio_caller_ids_list": typeof callerIdsList;
    "phone.twilio_verify_start": typeof verifyStart;
    "phone.twilio_verify_status": typeof verifyStatus;
    "phone.policy.list": typeof policyList;
    "phone.policy.set": typeof policySet;
    "phone.policy.reset": typeof policyReset;
    "phone.http": typeof phoneHttp;
  }
}
