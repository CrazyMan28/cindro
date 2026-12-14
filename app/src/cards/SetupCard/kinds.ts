/**
 * Setup card kinds (S11, Core's `cleanCard`): the setup-kind registry. Each kind's plain title,
 * its why, the fields the user can change, what the card changes (read-only lines), and whether
 * Core applies it itself or the card opens its own place instead. Copy lives in strings.ts.
 */
import { setup } from "../../copy/strings";
import type { SetupCardState } from "../../protocol/contractA/methods/onboarding";
import { brainName } from "../../services/onboarding";

const t = setup.card;
const k = t.kinds;

export type FieldKind = "text" | "long" | "time";
export interface FieldSpec {
  key: string;
  kind: FieldKind;
}

type Card = Readonly<Record<string, unknown>>;

export interface KindSpec {
  title: (c: Card) => string;
  /** The fields the card shows; editable ones go back as changes. */
  fields?: readonly FieldSpec[];
  /** The line under the title; a card's own `reason` wins. */
  why?: string;
  /** Read-only lines: what applying it changes. */
  details?: (c: Card) => string[];
  /** Core can't apply this kind: the main action opens its place. */
  place?: string;
  /** What the Done pill adds after the title: the value that was applied. */
  applied?: (c: Card) => string;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const nameOr = (c: Card, fallback: string) => str(c.name) || str(c.bot_id) || fallback;
export const serviceName = (service: string): string => t.services[service] ?? service;
const rule = (what: unknown, decision: unknown) => (str(what) && str(decision) ? [t.rule(str(what), str(decision))] : []);
const joined = (...parts: unknown[]) => parts.map(str).filter(Boolean).join(" · ");

const SPECS: Record<string, KindSpec> = {
  identity: { title: () => k.identity, fields: [{ key: "name", kind: "text" }, { key: "user_name", kind: "text" }], why: k.identityWhy, applied: (c) => joined(c.name, c.user_name) },
  model: {
    title: () => k.model,
    why: k.modelWhy,
    details: (c) => [
      ...(str(c.provider) ? [`${t.detail.provider ?? ""}: ${brainName({ id: str(c.provider), label: "" })}`] : []),
      ...(str(c.model) ? [`${t.detail.model ?? ""}: ${str(c.model)}`] : []),
      ...(str(c.effort) ? [`${t.detail.effort ?? ""}: ${str(c.effort)}`] : []),
    ],
    applied: (c) => str(c.model),
  },
  bot: { title: (c) => k.bot(nameOr(c, k.aNewBot)), fields: [{ key: "name", kind: "text" }, { key: "responsibilities", kind: "long" }, { key: "personality", kind: "text" }] },
  bot_update: { title: (c) => k.botUpdate(nameOr(c, k.aBot)), details: (c) => [joined(c.personality, c.responsibilities)].filter(Boolean) },
  bot_permission: { title: (c) => k.botPermission(nameOr(c, k.aBot)), details: (c) => rule(c.tool, c.decision), applied: (c) => rule(c.tool, c.decision)[0] ?? "" },
  connector_access: { title: (c) => k.connectorAccess(nameOr(c, k.aBot)), details: (c) => rule(c.scope, c.decision), applied: (c) => rule(c.scope, c.decision)[0] ?? "" },
  memory: { title: () => k.memory, fields: [{ key: "text", kind: "long" }], applied: (c) => str(c.text) },
  memory_edit: { title: () => k.memoryEdit, fields: [{ key: "text", kind: "long" }], applied: (c) => str(c.text) },
  memory_remove: { title: () => k.memoryRemove, details: (c) => [str(c.text)].filter(Boolean) },
  briefing: { title: () => k.briefing, fields: [{ key: "time", kind: "time" }, { key: "days", kind: "text" }], why: k.briefingWhy, applied: (c) => joined(c.time, c.days) },
  objective: { title: () => k.objective },
  connections: { title: (c) => t.connect(serviceName(str(c.service)) || k.anAccount), place: "connections" },
  pair: { title: () => k.pair, why: t.pairWhy, place: "phone" },
  device: { title: () => k.device, place: "device" },
  voice: { title: () => k.voice, place: "voice" },
  calls: { title: () => k.calls },
  workspace: { title: () => k.workspace, place: "folder" },
  permissions: { title: () => k.permissions, place: "permissions" },
  automation: { title: () => k.automation, place: "routine" },
  memory_review: { title: () => k.memoryReview, place: "memory" },
  progress: { title: () => k.progress, place: "progress" },
};

/** Every kind Core's `cleanCard` keeps (ControlServerOnboarding.cpp). */
export const CORE_KINDS: readonly string[] = Object.keys(SPECS);

export function setupTitle(card: Card): string {
  const spec = SPECS[str(card.kind)];
  return spec ? spec.title(card) : t.fallback;
}

/** Every card kind Core can put up (S12's registry maps Settings rows to these). */
export function setupKinds(): string[] {
  return Object.keys(SPECS);
}

export function setupSpec(kind: string): KindSpec | undefined {
  return Object.hasOwn(SPECS, kind) ? SPECS[kind] : undefined;
}

/** Only the fields that differ from what Core holds. */
export function changedFields(card: SetupCardState, values: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, v] of Object.entries(values)) if (v !== str((card as Record<string, unknown>)[key])) out[key] = v;
  return out;
}
