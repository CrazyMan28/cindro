/**
 * Approvals, the recovery PIN and questions (S06). Shapes as a live jarvisd answers them
 * (ControlServer approval.respond/status/cancel, recovery_pin.status/set, question.answer).
 * `approval.respond` answers `{}`; the card changes only on `approval.resolved`. No request_id:
 * Core answers a repeat with `stale`, and the app then reads `approval.status`.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

/** The app's own limits (Core took an 8001-character note; the question tool caps answers). */
export const NOTE_MAX = 8000;
export const ANSWER_MAX = 2000;
/** Core's `recovery_pin.set` and `approval.respond` take 6 to 12 digits. */
export const PIN_PATTERN = /^\d{6,12}$/;

export const approvalRespond = defineMethod(
  "approval.respond",
  z
    .object({
      session_id: z.string(),
      approval_id: z.string(),
      decision: z.enum(["allow", "deny"]),
      scope: z.string().optional(),
      note: z.string().optional(),
      recovery_pin: z.string().optional(),
    })
    .loose(),
  // `{}`, or `{warning}` when a task or standing grant couldn't be saved (approved once only).
  z.object({ warning: z.string().optional() }).loose(),
);
export const approvalStatus = defineMethod(
  "approval.status",
  z.object({ approval_id: z.string() }).loose(),
  z.object({ approval_id: z.string(), state: z.string() }).loose(),
);
export const approvalCancel = defineMethod("approval.cancel", z.object({ approval_id: z.string() }).loose(), z.object({}).loose());
export const recoveryPinStatus = defineMethod(
  "recovery_pin.status",
  z.object({}).loose(),
  z
    .object({
      set: z.boolean(),
      locked_until: z.number().default(0),
      usable: z.boolean().default(true),
      // One per phone with approval keys: ApprovalKeyStore::info() plus its device_id
      // (`{device_id, biometric, enrolled_at, …}`); older builds sent ids.
      approval_phones: z.array(z.union([z.string(), z.object({ device_id: z.string().default("") }).loose()])).default([]),
    })
    .loose(),
);
/**
 * `{}` when saved. Once host control is exposed it is itself gated (X5): with a phone it answers
 * `{needs_approval:true, applied:false, state:"awaiting_authorization", approval_id}` and the PIN
 * is not saved yet; with no phone and no PIN it is refused `independent_authorization_required`.
 */
export const recoveryPinSet = defineMethod(
  "recovery_pin.set",
  z.object({ pin: z.string(), current_pin: z.string().optional() }).loose(),
  z.object({ needs_approval: z.boolean().optional(), applied: z.boolean().optional() }).loose(),
);
export const questionAnswer = defineMethod(
  "question.answer",
  z.object({ question_id: z.string(), answer: z.string() }).loose(),
  z.object({ answered: z.boolean(), question_id: z.string().optional() }).loose(),
);

declare module "../registry" {
  interface Methods {
    "approval.respond": typeof approvalRespond;
    "approval.status": typeof approvalStatus;
    "approval.cancel": typeof approvalCancel;
    "recovery_pin.status": typeof recoveryPinStatus;
    "recovery_pin.set": typeof recoveryPinSet;
    "question.answer": typeof questionAnswer;
  }
}
