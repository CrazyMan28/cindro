/**
 * The card registry (S06, P.setup-card-kinds): a kind (`approval`, `question`, a session card's
 * `card_type`, later a setup kind) maps to its card; anything unknown renders NoticeCard.
 */
import type { ComponentType } from "react";
import { ApprovalCard } from "./ApprovalCard";
import { NoticeCard } from "./NoticeCard";
import { QuestionCard } from "./QuestionCard";

const KINDS: Record<string, ComponentType<never>> = { approval: ApprovalCard, question: QuestionCard };

export function cardFor(kind: string): ComponentType<never> {
  return Object.hasOwn(KINDS, kind) ? (KINDS[kind] ?? NoticeCard) : NoticeCard;
}

export const knownKinds = (): string[] => Object.keys(KINDS);
