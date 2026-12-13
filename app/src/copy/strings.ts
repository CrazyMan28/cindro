/**
 * Every user-facing string lives here (DESIGN.md §9 plain words). Components import these;
 * the glossary lint (F10) checks this file.
 */
export const ui = {
  thisWill: (effect: string) => `This will: ${effect}`,
  holdToConfirm: "Hold to confirm",
  holdCountdown: (seconds: string) => `Hold · ${seconds} s`,
  waitingForFingerprint: "Waiting for your fingerprint",
  loading: "Loading",
  stillLoading: "Still loading · cindro-core is slow",
  retry: "Retry",
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Couldn't copy",
  stepDone: "Done",
  stepNow: "Now",
  stepNext: "Next",
  hostOnly: "Some options are only on cindro-core itself",
  aboutThisDevice: "About this device",
  hostOnlyWhy:
    "This app connects to cindro-core from another device. Options that change cindro-core's own computer are set on cindro-core itself.",
  askCindro: "Ask Cindro instead",
  askCindroPrefill: (panel: string) => `Help me with ${panel}: `,
} as const;

/** Contract A error codes in plain words, with the one fix the user can take (FEATURES X3). */
export const errors = {
  forbidden: { title: "This app needs Cindro's admin key", fix: "Repair" },
  bad_request: { title: "Cindro Core couldn't read that request" },
  unknown_method: { title: "Cindro Core is older than this app", fix: "Update Cindro Core" },
  not_found: { title: "That isn't there any more" },
  unavailable: { title: "Cindro Core is restarting", fix: "Retry" },
  no_session: { title: "That chat isn't open any more" },
  stale: { title: "Something changed meanwhile", fix: "Refresh" },
  in_progress: { title: "Still working on it" },
  proof_required: { title: "Confirm it's you first", fix: "Confirm" },
  bad_proof: { title: "That confirmation didn't match", fix: "Try again" },
  bad_pin: { title: "That PIN isn't right", fix: "Try again" },
  locked_out: { title: "Too many tries · wait a moment" },
  independent_authorization_required: { title: "This needs a second way to confirm", fix: "Set a recovery PIN" },
  channel_not_allowed: { title: "This device can't do that" },
  not_confirmed: { title: "You didn't confirm it", fix: "Try again" },
  emergency_stop: { title: "Everything is stopped", fix: "Resume" },
  timeout: { title: "Cindro Core didn't answer", fix: "Retry" },
  offline: { title: "Connect to Cindro Core first", fix: "Retry" },
  unknown: { title: "Something went wrong", fix: "Retry" },
} as const;
