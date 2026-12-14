/**
 * Remote machines and their Virtual machines (P05). outpost-mcp's refusals arrive inside a result
 * (`{error: "machine_offline"}`); `outpostAnswer` makes them errors like any other, and
 * `machineWords` says them plainly (never a raw code). Core sends no event for any of it: the list
 * is read again while shown and on every open, each change reads again, and the slow calls (a
 * command, a VM check, a look over every VM) show progress with the seconds.
 *
 * The pairing code lives only in the part that shows it, never in a query or a store.
 */
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { machines as copy } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import type { PingedRule, RemoteMachine, ScoutResult, ScoutState, Vm, VmQuestion } from "../protocol/contractA/methods/machines";
import type { MethodName, ParamsOf, ResultOf } from "../protocol/contractA/registry";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { usePlaces } from "./folders";
import { isSetupProblem, machineWords, outpostAnswer, type Where } from "./machineWords";
import { useServices } from "./services";

export { outpostAnswer } from "./machineWords";

/** Core's computer by name, and the machine's (for plain words). */
export function useWhere(name: string): Where {
  const { core } = usePlaces();
  return { host: core, name };
}

// ------------------------------------------------------------------ the list

/** What stops the list, and its one fix: set remote machines up, or add their key. */
export interface ListProblem {
  text: string;
  fix: "setUp" | "key" | undefined;
}

const LIST_EVERY_MS = 30_000;

/** The paired machines: read on every open and every 30 s while shown (online must be now). */
export function useMachineList(on: boolean): { list: RemoteMachine[] | undefined; problem: ListProblem | undefined; retry: () => void; host: string } {
  const { core } = usePlaces();
  const client = useQueryClient();
  const q = useCoreQuery(qk.machines(), async (link) => outpostAnswer(await link.call("outpost.list", {})).machines ?? [], {
    when: on,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: LIST_EVERY_MS,
  });
  const retry = useCallback(() => { void client.invalidateQueries({ queryKey: qk.machines(), exact: true }); }, [client]);
  let problem: ListProblem | undefined;
  if (q.error) {
    const code = q.error instanceof CoreError ? q.error.code.toLowerCase() : "";
    problem = {
      text: machineWords(q.error, { host: core, name: core }),
      fix: code === "outpost_unreachable" ? "setUp" : code === "unauthorized" || code === "forbidden" ? "key" : undefined,
    };
  }
  return { list: q.data, problem, retry, host: core };
}

export const osLabel = (os: string): string => copy.os[os.toLowerCase()] ?? (os ? os : copy.osOther);

/** The list read again (exactly the list: never every machine's VMs, each a remote exec). */
export function useRefetchMachines(): () => Promise<void> {
  const client = useQueryClient();
  return useCallback(() => client.invalidateQueries({ queryKey: qk.machines(), exact: true }), [client]);
}

// ------------------------------------------------------------------ one call

export interface Failure {
  text: string;
  code: string;
  /** Remote machines themselves aren't there (not set up, no key). */
  setup: boolean;
}

/**
 * One outpost or proxmox call with its outcome kept: busy, and why it failed in plain words.
 * `drop` stops waiting: the answer, when it comes, is ignored.
 */
export function useCall(host: string, name: string) {
  const { link } = useServices();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const turn = useRef(0);
  const run = useCallback(
    async <M extends MethodName>(method: M, params: ParamsOf<M>, accept?: (r: ResultOf<M>) => boolean): Promise<ResultOf<M> | undefined> => {
      if (!link) return undefined;
      turn.current += 1;
      const mine = turn.current;
      setBusy(true);
      setFailure(undefined);
      try {
        const r = await link.call(method, params);
        if (mine !== turn.current) return undefined;
        return accept?.(r) ? r : outpostAnswer(r);
      } catch (e) {
        if (mine === turn.current) {
          setFailure({ text: machineWords(e, { host, name }), code: e instanceof CoreError ? e.code.toLowerCase() : "", setup: isSetupProblem(e) });
        }
        return undefined;
      } finally {
        if (mine === turn.current) setBusy(false);
      }
    },
    [link, host, name],
  );
  const drop = useCallback(() => {
    turn.current += 1;
    setBusy(false);
  }, []);
  const fail = useCallback((text: string) => { setFailure({ text, code: "", setup: false }); }, []);
  const clear = useCallback(() => { setFailure(undefined); }, []);
  return { run, busy, failure, error: failure?.text, drop, fail, clear };
}

// ------------------------------------------------------------------ Add a machine

export interface MachineCode {
  code: string;
  bootstrap: string;
  expiresAt: number;
  linux: string;
  windows: string;
}

export function useMachineCode(host: string) {
  const call = useCall(host, host);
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
  const tailnet = call.failure?.code === "pairing_needs_tailnet";
  return { code, failure: call.failure, tailnet, busy: call.busy, mint, drop };
}

const FIRST_CHECK_MS = 800;
const CHECK_EVERY_MS = 3000;
/** A rejected check is tried again at most this many times. */
const MAX_FAILED_CHECKS = 3;
/** Past the code's own expiry, the wait ends after this. */
const EXPIRY_GRACE_MS = 30_000;

export type PairEnd = { kind: "paired"; machine: string } | { kind: "ranOut" } | { kind: "refused"; text: string };

/**
 * Whether the machine has paired yet: asked soon after the code shows, then every 3 s, until it
 * paired, the code ran out (`expired`, `unknown` after outpost-mcp restarted, or past its time),
 * or the check itself is refused.
 */
export function usePairStatus(code: MachineCode | undefined, host: string, onPaired: (machine: string) => void): PairEnd | undefined {
  const { link } = useServices();
  const client = useQueryClient();
  const [ended, setEnded] = useState<{ code: MachineCode; end: PairEnd } | undefined>(undefined);
  // The latest handler, without restarting the checks when it changes.
  const paired = useRef(onPaired);
  useEffect(() => {
    paired.current = onPaired;
  }, [onPaired]);
  useEffect(() => {
    if (!link || !code) return;
    let stopped = false;
    let failed = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (e: PairEnd) => {
      stopped = true;
      setEnded({ code, end: e });
    };
    const check = () => {
      if (Date.now() > code.expiresAt + EXPIRY_GRACE_MS) {
        end({ kind: "ranOut" });
        return;
      }
      link
        .call("outpost.pair_status", { bootstrap_id: code.bootstrap })
        .then((raw) => {
          if (stopped) return;
          const r = outpostAnswer(raw);
          if (r.status === "paired") {
            const machine = r.machine_id ?? "";
            end({ kind: "paired", machine });
            void client.invalidateQueries({ queryKey: qk.machines(), exact: true }).then(() => { paired.current(machine); });
          } else if (r.status === "expired" || r.status === "unknown") {
            end({ kind: "ranOut" });
          } else {
            timer = setTimeout(check, CHECK_EVERY_MS);
          }
        })
        .catch((e: unknown) => {
          if (stopped) return;
          failed += 1;
          if (isSetupProblem(e) || failed >= MAX_FAILED_CHECKS) end({ kind: "refused", text: machineWords(e, { host, name: host }) });
          else timer = setTimeout(check, CHECK_EVERY_MS);
        });
    };
    timer = setTimeout(check, FIRST_CHECK_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [link, code, client, host]);
  return ended && ended.code === code ? ended.end : undefined;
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

/**
 * outpost-mcp stops a command after `timeout` s (30 s when none is sent) and Core waits
 * clamp(timeout + 10, 60, 600) s, so 590 lets a command run 590 s within Core's 600 s cap.
 */
export const EXEC_TIMEOUT_S = 590;

export interface Ran {
  output: string;
  exit: number | undefined;
  /** It ran out of time; `output` is what it printed first. */
  timedOut: boolean;
}

export function useRun(machine: string, name: string) {
  const { host } = useWhere(name);
  const call = useCall(host, name);
  const [ran, setRan] = useState<Ran | undefined>(undefined);
  const [stopped, setStopped] = useState(false);
  const run = useCallback(
    (cmd: string) => {
      setRan(undefined);
      setStopped(false);
      void call.run("outpost.exec", { machine, cmd, timeout: EXEC_TIMEOUT_S }, (r) => r.error === "timeout").then((r) => {
        if (!r) return;
        setRan({ output: r.output, exit: r.error === "timeout" ? undefined : r.exit_code, timedOut: r.error === "timeout" });
      });
    },
    [call, machine],
  );
  const stop = useCallback(() => {
    call.drop();
    setStopped(true);
  }, [call]);
  return { run, ran, busy: call.busy, failure: call.failure, stop, stopped };
}

export function useScreen(machine: string, name: string) {
  const { host } = useWhere(name);
  const call = useCall(host, name);
  const [shot, setShot] = useState<{ image: string; at: number } | undefined>(undefined);
  const get = useCallback(() => {
    void call.run("outpost.screenshot", { machine }).then((r) => {
      if (!r) return;
      if (r.ok === false || !r.image_base64) {
        call.fail(copy.noScreen(name));
        return;
      }
      setShot({ image: `data:image/png;base64,${r.image_base64}`, at: Date.now() });
    });
  }, [call, machine, name]);
  return { get, shot, busy: call.busy, failure: call.failure };
}

export function useForgetMachine(name: string) {
  const { host } = useWhere(name);
  const call = useCall(host, name);
  const refetch = useRefetchMachines();
  const forget = useCallback(
    async (machine: string): Promise<boolean> => {
      const r = await call.run("outpost.revoke", { machine });
      if (!r) return false;
      if (r.ok === false || r.revoked === false) {
        call.fail(copy.notForgotten(name));
        return false;
      }
      await refetch();
      return true;
    },
    [call, refetch, name],
  );
  return { forget, busy: call.busy, failure: call.failure };
}

// ------------------------------------------------------------------ Virtual machines

const machineKey = (machine: string) => ["machines", machine] as const;

export function useVms(machine: string, name: string, on: boolean) {
  const { host } = useWhere(name);
  const client = useQueryClient();
  const q = useCoreQuery(qk.vms(machine), async (link) => outpostAnswer(await link.call("proxmox.status", { machine })).vms, { when: on });
  const retry = useCallback(() => { void client.invalidateQueries({ queryKey: qk.vms(machine), exact: true }); }, [client, machine]);
  return {
    vms: q.data,
    asking: q.isFetching && !q.data,
    error: q.error ? machineWords(q.error, { host, name }) : undefined,
    retry,
  };
}

const QUESTIONS_EVERY_MS = 60_000;

/** The helper's questions, read every minute while shown, but never while a change is on its way. */
export function useVmQuestions(machine: string, on: boolean): VmQuestion[] {
  const changing = useIsMutating({ mutationKey: machineKey(machine) }) > 0;
  return (
    useCoreQuery(qk.vmQuestions(machine), async (link) => outpostAnswer(await link.call("proxmox.questions", { machine })).questions, {
      when: on,
      refetchInterval: changing ? false : QUESTIONS_EVERY_MS,
    }).data ?? []
  );
}

export function usePinged(machine: string, name: string, on: boolean): { rules: PingedRule[] | undefined; error: string | undefined; retry: () => void } {
  const { host } = useWhere(name);
  const client = useQueryClient();
  const q = useCoreQuery(qk.pinged(machine), async (link) => outpostAnswer(await link.call("proxmox.pinged_list", { machine })).rules, { when: on });
  const retry = useCallback(() => { void client.invalidateQueries({ queryKey: qk.pinged(machine), exact: true }); }, [client, machine]);
  return { rules: q.data, error: q.error ? machineWords(q.error, { host, name }) : undefined, retry };
}

type Reread = "vms" | "pinged" | "questions" | "none";

/** A change to a machine's VMs (a mutation, so the minute's question read waits for it), then the list it changed is read again. */
export function useVmChange(machine: string, name: string) {
  const { link } = useServices();
  const { host } = useWhere(name);
  const client = useQueryClient();
  const m = useMutation({
    mutationKey: machineKey(machine),
    mutationFn: async ({ method, params }: { method: MethodName; params: unknown; reread: Reread }) => {
      if (!link) throw new Error("no link");
      return outpostAnswer(await link.call(method, params as never));
    },
    onSettled: (_r, _e, v) => {
      if (v.reread === "none") return;
      const key = v.reread === "vms" ? qk.vms(machine) : v.reread === "pinged" ? qk.pinged(machine) : qk.vmQuestions(machine);
      void client.invalidateQueries({ queryKey: key, exact: true });
    },
  });
  const { mutateAsync, reset } = m;
  const change = useCallback(
    async <M extends MethodName>(method: M, params: ParamsOf<M>, reread: Reread): Promise<boolean> => {
      try {
        await mutateAsync({ method, params, reread });
        return true;
      } catch {
        return false;
      }
    },
    [mutateAsync],
  );
  return { change, busy: m.isPending, error: m.error ? machineWords(m.error, { host, name }) : undefined, clear: reset };
}

/**
 * Leave alone: the switch turns at once (the VM list is changed in place) and Core gets the whole
 * list, computed from what is shown now, so a second change never undoes the first. A refusal
 * puts it back and says why.
 */
export function useLeaveAlone(machine: string, name: string) {
  const { link } = useServices();
  const { host } = useWhere(name);
  const client = useQueryClient();
  const m = useMutation({
    mutationKey: machineKey(machine),
    mutationFn: async ({ vmids }: { vmids: number[]; before: Vm[] | undefined }) => {
      if (!link) throw new Error("no link");
      return outpostAnswer(await link.call("proxmox.set_blocklist", { machine, vmids }));
    },
    onError: (_e, v) => { client.setQueryData(qk.vms(machine), v.before); },
    onSettled: () => { void client.invalidateQueries({ queryKey: qk.vms(machine), exact: true }); },
  });
  const { mutate } = m;
  // Shown at once, before the cache's batched notice reaches the row.
  const [pending, setPending] = useState<{ vmid: number; yes: boolean } | undefined>(undefined);
  const leave = useCallback(
    (vmid: number, yes: boolean) => {
      const before = client.getQueryData<Vm[]>(qk.vms(machine));
      const now = (before ?? []).filter((v) => v.blocklisted).map((v) => v.vmid);
      const vmids = yes ? [...now.filter((id) => id !== vmid), vmid] : now.filter((id) => id !== vmid);
      // A read still on its way would put the old list back: stop it, keep what's shown.
      void client.cancelQueries({ queryKey: qk.vms(machine), exact: true }, { revert: false });
      client.setQueryData<Vm[]>(qk.vms(machine), (vms) => vms?.map((v) => ({ ...v, blocklisted: vmids.includes(v.vmid) })));
      setPending({ vmid, yes });
      mutate({ vmids, before }, { onSettled: () => { setPending(undefined); } });
    },
    [client, machine, mutate],
  );
  const now = m.isPending ? pending : undefined;
  const isLeftAlone = useCallback((vm: Vm) => (now && now.vmid === vm.vmid ? now.yes : vm.blocklisted), [now]);
  return { leave, isLeftAlone, busy: m.isPending, pending: now?.vmid, error: m.error ? machineWords(m.error, { host, name }) : undefined };
}

// ------------------------------------------------------------------ Look over every VM

const SCOUT_EVERY_MS = 2000;
/** A start that never shows its own run: given up after this many reads and this long. */
const START_READS = 3;
const START_MS = 5000;
/** A run whose progress doesn't move for this long has stopped. */
const STUCK_MS = 5 * 60_000;
const MAX_FAILED_READS = 3;

export type ScoutView =
  | { phase: "idle" }
  | { phase: "starting" }
  | { phase: "running"; state: ScoutState }
  | { phase: "done"; results: ScoutResult[]; total: number }
  | { phase: "ended"; text: string };

/**
 * Look over every VM: Core starts the runner detached and returns at once, and the runner writes
 * `scout_status.json` only after it starts. So the status from before is read first, and a status
 * counts only once its `started_at` differs (the machine's clock, never compared with ours). A run
 * that never shows, or whose progress stops moving, ends with a way to try again.
 */
export function useScout(machine: string, name: string) {
  const { link } = useServices();
  const { host } = useWhere(name);
  const [view, setView] = useState<ScoutView>({ phase: "idle" });
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  const start = useCallback(() => {
    if (!link) return;
    clearTimeout(timer.current);
    setView({ phase: "starting" });
    const status = async () => outpostAnswer(await link.call("proxmox.scout_status", { machine })).scout;
    void (async () => {
      const before = await status().catch(() => undefined);
      try {
        outpostAnswer(await link.call("proxmox.scout", { machine }));
      } catch (e) {
        if (alive.current) setView({ phase: "ended", text: machineWords(e, { host, name }) });
        return;
      }
      const begun = Date.now();
      let notOurs = 0;
      let failed = 0;
      let progress = "";
      let moved = Date.now();
      const read = () => {
        timer.current = setTimeout(() => {
          void status().then(
            (s) => {
              if (!alive.current) return;
              failed = 0;
              const ours = s.started_at != null && s.started_at !== before?.started_at;
              if (!ours) {
                notOurs += 1;
                if (notOurs >= START_READS && Date.now() - begun >= START_MS) setView({ phase: "ended", text: copy.vms.didntStart });
                else read();
                return;
              }
              if (s.state === "running") {
                const key = `${String(s.done ?? 0)}/${s.current_name ?? ""}`;
                if (key !== progress) {
                  progress = key;
                  moved = Date.now();
                }
                if (Date.now() - moved > STUCK_MS) {
                  setView({ phase: "ended", text: copy.vms.stoppedPartWay });
                  return;
                }
                setView({ phase: "running", state: s });
                read();
                return;
              }
              if (s.state === "done") setView({ phase: "done", results: s.results, total: s.total ?? s.results.length });
              else setView({ phase: "ended", text: copy.vms.stoppedPartWay });
            },
            (e: unknown) => {
              if (!alive.current) return;
              failed += 1;
              if (failed >= MAX_FAILED_READS) setView({ phase: "ended", text: machineWords(e, { host, name }) });
              else read();
            },
          );
        }, SCOUT_EVERY_MS);
      };
      read();
    })();
  }, [link, machine, host, name]);

  return { start, view, busy: view.phase === "starting" || view.phase === "running" };
}
