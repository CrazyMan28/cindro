/**
 * A scripted Rust side for Connect's e2e and visual specs (S01): no Core on this computer, one
 * Core to pair with over the device link. Code 000000 is refused as Core refuses an expired code.
 */
import { type Shim, ShimError, noLocalCore } from "./tauriShim";

export const PAIR_LEND = { files: true, desktop: false, claude: true, real: "ask", exec: false, revision: 1 };

/** What a freshly paired Core answers on the device link, enough for the frame to draw. */
const ANSWERS: Record<string, unknown> = {
  ping: { pong: true },
  "status.get": { version: "1.0.0" },
  "ui.prefs.get": { boot: true, rev: 1 },
  "bots.list": { bots: [] },
  "jobs.list": { jobs: [] },
  "approval.pending": { approvals: [] },
  "question.list": { questions: [] },
  "phone.calls.list": { live: [] },
  "events.since": { events: [], has_more: false, last_gseq: 0 },
  "devices.overview": { server: { name: "cindro-core", online: true }, devices: [{ id: "dev-e2e", name: "This PC", kind: "laptop", online: true }] },
  "mode.get_active": {},
  "devices.lend.get": { lend: PAIR_LEND },
};

export interface PairFake {
  handler: (cmd: string, args: Record<string, unknown>) => unknown;
  attach(shim: Shim): void;
  /** Every `devices.lend.set` patch the app sent. */
  lendSets: unknown[];
}

export function pairFake(opts: { saved?: { host: string; deviceId: string } | null; answers?: Record<string, unknown> } = {}): PairFake {
  let shim: Shim | undefined;
  let saved = opts.saved ?? null;
  const lendSets: unknown[] = [];
  const handler = (cmd: string, args: Record<string, unknown>): unknown => {
    switch (cmd) {
      case "device_saved":
        return saved;
      case "device_pair":
        if (args.code === "000000") throw new ShimError("bad_pair_code");
        saved = { host: String(args.host), deviceId: "dev-e2e" };
        return { deviceId: "dev-e2e", sameCore: false, fpWarning: false, capabilities: {} };
      case "device_connect":
        setTimeout(() => { void shim?.emit("device://state", { state: "connected", latencyMs: 23 }); }, 30);
        return null;
      case "device_call": {
        const method = String(args.method);
        if (method === "devices.lend.set") {
          lendSets.push((args.params as { patch?: unknown } | undefined)?.patch);
          return { lend: PAIR_LEND };
        }
        if (method === "session.subscribe") return { subscribed: (args.params as { session_ids?: unknown } | undefined)?.session_ids ?? [] };
        return opts.answers?.[method] ?? ANSWERS[method] ?? {};
      }
      default:
        return noLocalCore(cmd);
    }
  };
  return { handler, attach: (s) => { shim = s; }, lendSets };
}
