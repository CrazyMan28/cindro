/**
 * Remote machines and their Virtual machines (P05). outpost-mcp's refusals arrive inside a
 * result (`{error: "Unauthorized", message}`); `outpostAnswer` makes them errors like any other,
 * so a refusal is never shown as done. Core sends no event for any of it: each change reads the
 * list again, and the slow calls (a command, a VM check, a look over every VM) show progress.
 *
 * The pairing code lives only in the part that shows it, never in a query or a store.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { machines as copy } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import type { PingedRule, RemoteMachine, ScoutState, Vm, VmQuestion } from "../protocol/contractA/methods/machines";
import type { MethodName, ParamsOf, ResultOf } from "../protocol/contractA/registry";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { usePlaces } from "./folders";
import { coreWords } from "./onboarding";
import { useServices } from "./services";

type Obj = Record<string, unknown>;
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);

/** A result that carries outpost-mcp's refusal throws it, as Core's own errors do. */
export function outpostAnswer<T>(r: T): T {
  const o = (r ?? {}) as Obj;
  const err = o.error;
  if (typeof err === "string" && err !== "") throw new CoreError(err, str(o.message, err));
  if (err && typeof err === "object") {
    const e = err as Obj;
    throw new CoreError(str(e.code, "refused"), str(e.message, str(o.message, str(e.code))));
  }
  return r;
}

/** Why the list can't be shown, in plain words. */
function listProblem(e: unknown, host: string): string {
  const code = e instanceof CoreError ? e.code.toLowerCase() : "";
  if (code === "outpost_unreachable") return copy.notRunning(host);
  if (code === "unauthorized" || code === "forbidden") return copy.needKey(host);
  return coreWords(e);
}

export function useMachineList(on: boolean): { list: RemoteMachine[] | undefined; problem: string | undefined; retry: () => void } {
  const { core } = usePlaces();
  const client = useQueryClient();
  const q = useCoreQuery(qk.machines(), async (link) => outpostAnswer(await link.call("outpost.list", {})).machines ?? [], { when: on });
  const retry = useCallback(() => { void client.invalidateQueries({ queryKey: qk.machines() }); }, [client]);
  return { list: q.data, problem: q.error ? listProblem(q.error, core) : undefined, retry };
}

export const osLabel = (os: string): string => copy.os[os.toLowerCase()] ?? (os ? os : copy.osOther);

/** One outpost or proxmox call with its outcome kept: busy, Core's (or outpost-mcp's) error. */
export function useOutpost() {
  const { link } = useServices();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const run = useCallback(
    async <M extends MethodName>(method: M, params: ParamsOf<M>): Promise<ResultOf<M> | undefined> => {
      if (!link) return undefined;
      setBusy(true);
      setError(undefined);
      try {
        return outpostAnswer(await link.call(method, params));
      } catch (e) {
        setError(coreWords(e));
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [link],
  );
  const clear = useCallback(() => { setError(undefined); }, []);
  return { run, busy, error, clear };
}

// ------------------------------------------------------------------ Add a machine

export interface MachineCode {
  code: string;
  bootstrap: string;
  expiresAt: number;
  linux: string;
  windows: string;
}

export function useMachineCode() {
  const call = useOutpost();
  const [code, setCode] = useState<MachineCode | undefined>(undefined);
  const mint = useCallback(() => {
    setCode(undefined);
    void call.run("outpost.pair_start", {}).then((r) => {
      if (!r) return;
      setCode({
        code: r.pairing_code ?? "",
        bootstrap: r.bootstrap_id ?? "",
        expiresAt: r.expires_at ?? Date.now() + 600_000,
        linux: r.install_cmd_linux ?? "",
        windows: r.install_cmd_windows ?? "",
      });
    });
  }, [call]);
  const drop = useCallback(() => { setCode(undefined); }, []);
  const error = call.error === "pairing_needs_tailnet" ? copy.needsTailnet : call.error;
  return { code, error, busy: call.busy, mint, drop };
}

const FIRST_CHECK_MS = 800;
const CHECK_EVERY_MS = 3000;

/** Whether the machine has paired yet: asked soon after the code shows, then every 3 s. */
export function usePairStatus(bootstrap: string | undefined): { paired: string | undefined; expired: boolean } {
  const { link } = useServices();
  const client = useQueryClient();
  const [ended, setEnded] = useState<{ bootstrap: string; paired?: string; expired?: boolean } | undefined>(undefined);
  useEffect(() => {
    if (!link || !bootstrap) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      link
        .call("outpost.pair_status", { bootstrap_id: bootstrap })
        .then((r) => {
          if (stopped) return;
          if (r.status === "paired") {
            setEnded({ bootstrap, paired: r.machine_id ?? "" });
            void client.invalidateQueries({ queryKey: qk.machines() });
          } else if (r.status === "expired") {
            setEnded({ bootstrap, expired: true });
          } else {
            timer = setTimeout(check, CHECK_EVERY_MS);
          }
        })
        .catch(() => {
          if (!stopped) timer = setTimeout(check, CHECK_EVERY_MS);
        });
    };
    timer = setTimeout(check, FIRST_CHECK_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [link, bootstrap, client]);
  const mine = ended?.bootstrap === bootstrap ? ended : undefined;
  return { paired: mine?.paired, expired: mine?.expired === true };
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ one machine

export interface Ran {
  output: string;
  exit: number | undefined;
}

export function useRun(machine: string) {
  const call = useOutpost();
  const [ran, setRan] = useState<Ran | undefined>(undefined);
  const run = useCallback(
    (cmd: string) => {
      setRan(undefined);
      void call.run("outpost.exec", { machine, cmd }).then((r) => {
        if (r) setRan({ output: r.output, exit: r.exit_code });
      });
    },
    [call, machine],
  );
  return { run, ran, busy: call.busy, error: call.error };
}

export function useScreen(machine: string) {
  const call = useOutpost();
  const [image, setImage] = useState<string | undefined>(undefined);
  const get = useCallback(() => {
    void call.run("outpost.screenshot", { machine }).then((r) => {
      if (r?.image_base64) setImage(`data:image/png;base64,${r.image_base64}`);
    });
  }, [call, machine]);
  return { get, image, busy: call.busy, error: call.error };
}

export function useForgetMachine() {
  const call = useOutpost();
  const client = useQueryClient();
  const forget = useCallback(
    async (machine: string) => {
      await call.run("outpost.revoke", { machine });
      void client.invalidateQueries({ queryKey: qk.machines() });
    },
    [call, client],
  );
  return { forget, busy: call.busy, error: call.error };
}

// ------------------------------------------------------------------ Virtual machines

export function useVms(machine: string, on: boolean): { vms: Vm[] | undefined; asking: boolean; error: string | undefined } {
  const q = useCoreQuery(qk.vms(machine), async (link) => outpostAnswer(await link.call("proxmox.status", { machine })).vms, { when: on });
  return { vms: q.data, asking: q.isFetching && !q.data, error: q.error ? coreWords(q.error) : undefined };
}

export function useVmQuestions(machine: string, on: boolean): VmQuestion[] {
  return (
    useCoreQuery(qk.vmQuestions(machine), async (link) => outpostAnswer(await link.call("proxmox.questions", { machine })).questions, {
      when: on,
      refetchInterval: 60_000,
    }).data ?? []
  );
}

export function usePinged(machine: string, on: boolean): PingedRule[] | undefined {
  return useCoreQuery(qk.pinged(machine), async (link) => outpostAnswer(await link.call("proxmox.pinged_list", { machine })).rules, { when: on }).data;
}

const SCOUT_EVERY_MS = 2000;

/** Look over every VM: started here, then Core is asked how far it got every 2 s while it runs. */
export function useScout(machine: string): { start: () => void; state: ScoutState | undefined; busy: boolean; error: string | undefined } {
  const call = useOutpost();
  const client = useQueryClient();
  const [started, setStarted] = useState(false);
  const last = client.getQueryData<ScoutState>(qk.scout(machine));
  const running = !last || last.state === "running";
  const q = useCoreQuery(qk.scout(machine), async (link) => outpostAnswer(await link.call("proxmox.scout_status", { machine })).scout, {
    when: started,
    ...(started && running ? { refetchInterval: SCOUT_EVERY_MS } : {}),
  });
  const start = useCallback(() => {
    void call.run("proxmox.scout", { machine }).then((r) => {
      if (!r) return;
      client.removeQueries({ queryKey: qk.scout(machine) });
      setStarted(true);
    });
  }, [call, client, machine]);
  return { start, state: started ? q.data : undefined, busy: call.busy, error: call.error ?? (q.error ? coreWords(q.error) : undefined) };
}

/** A change to a machine's VMs, then the list it changed is read again. */
export function useVmChange(machine: string) {
  const call = useOutpost();
  const client = useQueryClient();
  const change = useCallback(
    async <M extends MethodName>(method: M, params: ParamsOf<M>, reread: "vms" | "pinged" | "questions"): Promise<boolean> => {
      const r = await call.run(method, params);
      const key = reread === "vms" ? qk.vms(machine) : reread === "pinged" ? qk.pinged(machine) : qk.vmQuestions(machine);
      void client.invalidateQueries({ queryKey: key });
      return r !== undefined;
    },
    [call, client, machine],
  );
  return { change, busy: call.busy, error: call.error, clear: call.clear };
}

