/**
 * Setup card kinds (S11, Core's `cleanCard`): each kind's plain title, its why, the fields the
 * user can change, and whether Core applies it itself or the card opens its own place instead.
 */
import { setup } from "../../copy/strings";
import type { SetupCardState } from "../../protocol/contractA/methods/onboarding";

const t = setup.card;

export type FieldKind = "text" | "long" | "time";
export interface FieldSpec {
  key: string;
  kind: FieldKind;
}

interface KindSpec {
  title: (c: Readonly<Record<string, unknown>>) => string;
  /** The fields the card shows; editable ones go back as changes. */
  fields?: readonly FieldSpec[];
  /** The line under the title; a card's own `reason` wins. */
  why?: string;
  /** Core can't apply this kind: the main action opens its place. */
  place?: string;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const nameOr = (c: Readonly<Record<string, unknown>>, fallback: string) => str(c.name) || str(c.bot_id) || fallback;
export const serviceName = (service: string): string => t.services[service] ?? service;

const SPECS: Record<string, KindSpec> = {
  identity: { title: () => "Who we are", fields: [{ key: "name", kind: "text" }, { key: "user_name", kind: "text" }], why: "What I'm called, and what I call you." },
  model: { title: () => "Pick the brain", why: "The model I think with." },
  bot: { title: (c) => `Meet ${nameOr(c, "a new bot")}`, fields: [{ key: "name", kind: "text" }, { key: "responsibilities", kind: "long" }, { key: "personality", kind: "text" }] },
  bot_update: { title: (c) => `Change ${nameOr(c, "a bot")}` },
  bot_permission: { title: (c) => `A permission for ${nameOr(c, "a bot")}` },
  connector_access: { title: (c) => `Account access for ${nameOr(c, "a bot")}` },
  memory: { title: () => "Keep this in mind", fields: [{ key: "text", kind: "long" }] },
  memory_edit: { title: () => "Change a memory", fields: [{ key: "text", kind: "long" }] },
  memory_remove: { title: () => "Forget this" },
  briefing: { title: () => "A morning briefing", fields: [{ key: "time", kind: "time" }, { key: "days", kind: "text" }], why: "A short summary of your day, every morning." },
  objective: { title: () => "Mark a step" },
  connections: { title: (c) => t.connect(serviceName(str(c.service)) || "an account"), place: "connections" },
  pair: { title: () => "Pair your phone", why: t.pairWhy, place: "phone" },
  device: { title: () => "Add a device", place: "device" },
  voice: { title: () => "Pick a voice", place: "voice" },
  calls: { title: () => "Turn on phone calls" },
  workspace: { title: () => "Pick a folder", place: "folder" },
  permissions: { title: () => "What I can do on this PC", place: "permissions" },
  automation: { title: () => "A routine", place: "routine" },
  memory_review: { title: () => "Look over what I remember", place: "memory" },
  progress: { title: () => "Where we are", place: "progress" },
};

export function setupTitle(card: Readonly<Record<string, unknown>>): string {
  const spec = SPECS[str(card.kind)];
  return spec ? spec.title(card) : t.fallback;
}

/** Every card kind Core can put up (S12's registry maps Settings rows to these). */
export function setupKinds(): string[] {
  return Object.keys(SPECS);
}

export function setupSpec(kind: string): KindSpec | undefined {
  return SPECS[kind];
}

/** Only the fields that differ from what Core holds. */
export function changedFields(card: SetupCardState, values: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) if (v !== str((card as Record<string, unknown>)[k])) out[k] = v;
  return out;
}
