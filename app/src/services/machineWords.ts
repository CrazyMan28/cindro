/**
 * outpost-mcp's and Core's answers about remote machines, in plain words (P05, DESIGN §9): a code
 * such as `machine_offline` or Core's "outpost-mcp (:8798) unreachable" is never shown as it is.
 * Pure, so the contract test can check it too.
 */
import { machines as copy } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";

type Obj = Record<string, unknown>;
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);

/** A result that carries outpost-mcp's refusal (`{error: "machine_offline"}`, `{error: {code}}`) throws it. */
export function outpostAnswer<T>(r: T): T {
  const o = (r ?? {}) as Obj;
  const err = o.error;
  if (typeof err === "string" && err !== "") {
    // `exec_not_lent: shell exec is not lent…`: the code is before the colon.
    const code = err.split(":")[0]?.trim() ?? err;
    throw new CoreError(code, str(o.message, err));
  }
  if (err && typeof err === "object") {
    const e = err as Obj;
    throw new CoreError(str(e.code, "refused"), str(e.message, str(o.message, str(e.code))));
  }
  return r;
}

export interface Where {
  /** Core's computer, by name. */
  host: string;
  /** The machine, by name. */
  name: string;
}

/** A word only outpost-mcp's own messages use: such a message is never shown. */
const RAW = /outpost|proxmox-mcp|mcp\b|:\d{4}\b|_/i;

/** Why a remote-machine call didn't work, in plain words; Core's own sentence only when it is plain. */
export function machineWords(e: unknown, where: Where): string {
  const code = e instanceof CoreError ? e.code.toLowerCase() : "";
  const message = e instanceof CoreError ? e.message : e instanceof Error ? e.message : "";
  switch (code) {
    case "outpost_unreachable":
      return copy.notRunning(where.host);
    case "unauthorized":
    case "forbidden":
      return copy.needKey(where.host);
    case "pairing_needs_tailnet":
      return copy.needsTailnet(where.host);
    case "machine_offline":
    case "client_disconnected":
      return copy.problem.offline(where.name);
    case "agent_timeout":
      return copy.problem.noAnswer(where.name);
    case "timeout":
      return copy.problem.timedOut;
    case "unknown_machine":
      return copy.problem.notPaired(where.name);
    case "screenshot_not_lent":
      return copy.problem.screenOff(where.name);
    case "exec_not_lent":
      return copy.problem.execOff(where.name);
    case "fleet_target_changed":
    case "replacement_target_changed":
      return copy.problem.changed(where.name);
    case "scout_not_installed":
      return copy.problem.scoutMissing(where.name);
    default:
      return message && !RAW.test(message) ? message : copy.problem.failed(where.name);
  }
}

/** Whether the problem means remote machines aren't there at all (the list's own fix applies). */
export const isSetupProblem = (e: unknown): boolean => {
  const code = e instanceof CoreError ? e.code.toLowerCase() : "";
  return code === "outpost_unreachable" || code === "unauthorized" || code === "forbidden";
};
