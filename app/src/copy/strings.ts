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
