/**
 * The card registry (S06, P.setup-card-kinds): a kind (`approval`, `question`, a session card's
 * `card_type`, later a setup kind) maps to its card; anything unknown renders NoticeCard. The
 * thread asks `cardKind` how to draw a transcript card.
 */
import type { ComponentType } from "react";
import { ApprovalCard } from "./ApprovalCard";
import { NoticeCard } from "./NoticeCard";
import { QuestionCard } from "./QuestionCard";

const KINDS = { approval: ApprovalCard, question: QuestionCard } as const satisfies Record<string, ComponentType<never>>;

export type CardKind = keyof typeof KINDS | "notice";

const isKnown = (kind: string): kind is keyof typeof KINDS => Object.hasOwn(KINDS, kind);

export function cardFor(kind: string): ComponentType<never> {
  return isKnown(kind) ? KINDS[kind] : NoticeCard;
}

/** Which card a transcript `card_type` is; `notice` (the fallback) for anything this app doesn't know. */
export function cardKind(kind: string): CardKind {
  return isKnown(kind) ? kind : "notice";
}

export const knownKinds = (): string[] => Object.keys(KINDS);
