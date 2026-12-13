/**
 * Truthful face states (face-spec `truthfulStates`, first match wins). Core computes a bot's
 * `face_state` from real signals; the client adds only what it alone knows: offline (Core is
 * unreachable), listening (voice open here) and talking (speaking here). A face never shows a
 * state the bot is not really in.
 */
import { faceSpec, type StateName } from "./spec";

/** The ladder, highest first: the spec's rule order. */
export const LADDER: readonly StateName[] = faceSpec.truthfulStates.rules.map((r) => r.state);

const HAPPY_MS = 30_000;
const SURPRISED_MS = 1_000;

export interface FaceSignals {
  now: number;
  unavailable?: boolean;
  urgent?: boolean;
  approvalWaiting?: boolean;
  needsAnswer?: boolean;
  paused?: boolean;
  listening?: boolean;
  talking?: boolean;
  toolInFlight?: boolean;
  workerRunning?: boolean;
  modelTurn?: boolean;
  verifiedAt?: number;
  lastEventAt?: number;
}

const within = (at: number | undefined, now: number, ms: number) => at !== undefined && now - at <= ms;

/** Each rule's test, in ladder order (the spec words them; this is what they mean). */
const RULES: Record<StateName, (s: FaceSignals) => boolean> = {
  offline: (s) => Boolean(s.unavailable),
  alert: (s) => Boolean(s.urgent),
  approval: (s) => Boolean(s.approvalWaiting),
  blocked: (s) => Boolean(s.needsAnswer),
  sleeping: (s) => Boolean(s.paused),
  listening: (s) => Boolean(s.listening),
  talking: (s) => Boolean(s.talking),
  using_tool: (s) => Boolean(s.toolInFlight),
  working: (s) => Boolean(s.workerRunning),
  thinking: (s) => Boolean(s.modelTurn),
  happy: (s) => within(s.verifiedAt, s.now, HAPPY_MS),
  surprised: (s) => within(s.lastEventAt, s.now, SURPRISED_MS),
  idle: () => true,
};

export function truthfulState(s: FaceSignals): StateName {
  return LADDER.find((state) => RULES[state](s)) ?? "idle";
}

const isState = (v: unknown): v is StateName => typeof v === "string" && (faceSpec.states as readonly string[]).includes(v);

/** Core's `face_state`, read safely: anything unknown is idle. */
export function toFaceState(v: unknown): StateName {
  return isState(v) ? v : "idle";
}

export interface ClientSignals {
  offline?: boolean;
  listening?: boolean;
  talking?: boolean;
}

/** Core's state with the client's own signals slotted into the same ladder. */
export function clientFaceState(server: unknown, client: ClientSignals): StateName {
  const candidates: StateName[] = [toFaceState(server)];
  if (client.offline) candidates.push("offline");
  if (client.listening) candidates.push("listening");
  if (client.talking) candidates.push("talking");
  return LADDER.find((s) => candidates.includes(s)) ?? "idle";
}

export const stateLabel = (s: StateName) => faceSpec.stateLabels[s];

/** "Ada, Working, Editing app.tsx": name, state word and (when there is one) the activity. */
export function faceLabel(name: string, state: StateName, activity?: string): string {
  const a = activity?.trim();
  return [name, stateLabel(state), ...(a ? [a] : [])].join(", ");
}
