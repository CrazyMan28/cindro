/** Pending bubbles (S05): pure helpers for the composer's sends. */
export interface LayoutKeyed { key: string; text: string; fromChip: boolean }

/** The bubble's shared layout id: a reply chip morphs into it. */
export const bubbleLayoutId = (b: LayoutKeyed): string => `reply:${b.text}`;
