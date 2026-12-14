/** S06 approve flow (stub for the red commit). */
export type ApprovalFlow =
  | { phase: "idle" }
  | { phase: "sending" }
  | { phase: "phone" }
  | { phase: "pin"; error?: "bad_pin" | "locked_out" | undefined; lockedUntil?: number | undefined }
  | { phase: "set_pin" };
