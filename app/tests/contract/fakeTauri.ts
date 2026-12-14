/**
 * A fake Tauri IPC over a FakeCore, mirroring src-tauri/src/link: `link_connect` (returns the
 * authoritative state), `link_call`, `link_close`, and `link://event` / `link://state` events
 * whose payload is `{state, retryInMs?, attempt?}`. A dropped connection rejects every pending
 * call with `{code: "offline"}` and reports `offline` with the first retry, as the Rust side does.
 * A refused key rejects `link_connect` with `{code: "no_token", state: "no_token"}`.
 */
import { LINK_EVENT, LINK_STATE, type TauriIpc } from "../../src/protocol/link/TauriLink";
import type { FakeCore } from "../../src/protocol/link/FakeLink";
import { controlBackoff } from "../../src/protocol/backoff";

/** What Tauri rejects with: the command's serialized `{code, message, state?}` (here also an Error). */
const ipcError = (code: string, message: string, state?: string) =>
  Object.assign(new Error(message), state === undefined ? { code } : { code, state });

export interface StatePayload {
  state: string;
  retryInMs?: number;
  attempt?: number;
}

export interface FakeTauri extends TauriIpc {
  /** How many `listen` handlers are registered for `event` right now. */
  listenerCount(event: string): number;
  /** Emits `link://state` as Rust would. */
  emitState(p: StatePayload): void;
  /** Holds `link_connect` until the returned function is called. */
  holdConnect(): () => void;
  /** Every command invoked, in order. */
  invoked(): string[];
}

export function fakeTauri(core: FakeCore): FakeTauri {
  const fns = new Map<string, Set<(e: { payload: unknown }) => void>>();
  const emit = (event: string, payload: unknown) => {
    for (const fn of [...(fns.get(event) ?? [])]) fn({ payload });
  };
  const pending = new Set<(e: unknown) => void>();
  const cmds: string[] = [];
  let connected = false;
  let generation = 0;
  let held: Promise<void> | undefined;
  let offs: (() => void)[] = [];

  const disconnect = () => {
    connected = false;
    for (const off of offs.splice(0)) off();
    for (const fail of [...pending]) fail(ipcError("offline", "connection lost"));
    pending.clear();
  };

  const connect = async (): Promise<StatePayload> => {
    const gen = generation;
    if (held) await held;
    if (gen !== generation) throw ipcError("offline", "closed", "idle");
    if (core.refusing) {
      emit(LINK_STATE, { state: "no_token" });
      throw ipcError("no_token", "Cindro Core refused the admin key", "no_token");
    }
    if (!connected) {
      connected = true;
      offs = [
        core.subscribe((e) => { emit(LINK_EVENT, e); }),
        core.onDrop(() => {
          disconnect();
          emit(LINK_STATE, { state: "offline", retryInMs: controlBackoff(0, () => 0.5), attempt: 1 });
        }),
      ];
      emit(LINK_STATE, { state: "connected" });
    }
    return { state: "connected" };
  };

  return {
    listen(event, fn) {
      const set = fns.get(event) ?? new Set();
      set.add(fn);
      fns.set(event, set);
      return Promise.resolve(() => void set.delete(fn));
    },
    invoke(cmd, args = {}) {
      cmds.push(cmd);
      if (cmd === "link_connect") return connect();
      if (cmd === "link_close") {
        generation++;
        disconnect();
        emit(LINK_STATE, { state: "idle" });
        return Promise.resolve(null);
      }
      if (cmd === "link_call") {
        if (!connected) return Promise.reject(ipcError("offline", "not connected"));
        const { method, params } = args as { method: string; params: Record<string, unknown> };
        return new Promise((resolve, reject) => {
          pending.add(reject);
          void core.dispatch(method, params).then((r) => {
            if (!pending.delete(reject)) return;
            if (r.ok) resolve(r.result);
            else reject(ipcError(r.error.code, r.error.message));
          });
        });
      }
      return Promise.reject(ipcError("unknown_method", cmd));
    },
    listenerCount: (event) => fns.get(event)?.size ?? 0,
    emitState: (p) => { emit(LINK_STATE, p); },
    holdConnect: () => {
      let release: () => void = () => undefined;
      held = new Promise<void>((r) => { release = r; });
      return () => {
        held = undefined;
        release();
      };
    },
    invoked: () => [...cmds],
  };
}
