/**
 * A fake Tauri IPC over a FakeCore, mirroring src-tauri/src/link: `link_connect` (returns the
 * authoritative state), `link_call`, `link_close`, and `link://event` / `link://state` events
 * whose payload is `{state, retryInMs?, attempt?}`. A dropped connection rejects every pending
 * call with `{code: "offline"}` and reports `offline` with the first retry, as the Rust side does.
 * A refused key rejects `link_connect` with `{code: "no_token", state: "no_token"}`.
 *
 * F06: the outbox and resume steps run here as Rust runs them (LocalResume over the same store
 * shape): `link_send`, `link_watch` (this window's share), `link_outbox`, `link_outbox_retry`,
 * `link_outbox_discard`, and `link://outbox` with the items on every change. `link_close` drops
 * the window's share of the union, as Rust does.
 */
import { LINK_EVENT, LINK_OUTBOX, LINK_STATE, type TauriIpc } from "../../src/protocol/link/TauriLink";
import type { FakeCore } from "../../src/protocol/link/FakeLink";
import { controlBackoff } from "../../src/protocol/backoff";
import { LocalResume } from "../../src/protocol/link/localResume";
import { memoryStore, type OutboxMessage, type OutboxStore } from "../../src/protocol/outbox";
import type { CallOpts, Params } from "../../src/protocol/link/CoreLink";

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

export interface FakeTauriOpts {
  /** Where the Rust side keeps its outbox file. */
  store?: OutboxStore;
}

const WINDOW = "main";

/** What `channel()` gives here: Rust would hold a Tauri Channel. */
interface FakeChannel {
  deliver(data: ArrayBuffer): void;
}

export function fakeTauri(core: FakeCore, opts: FakeTauriOpts = {}): FakeTauri {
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
  /** F12: the window's frame channel, as `link_frames` gave it; dropped by link_close. */
  let frameSink: ((data: ArrayBuffer) => void) | undefined;
  core.onFrameBytes((bytes) => {
    if (connected) frameSink?.(bytes.slice().buffer);
  });
  /** Windows holding the link (one here); kept to mirror Rust's rules. */
  const holders = new Set<string>();

  /** One call to Core, as the Rust link makes it: offline when not connected. */
  const dispatch = (method: string, params: Params, o: CallOpts = {}): Promise<unknown> => {
    if (!connected) return Promise.reject(ipcError(o.secure ? "offline_secure" : "offline", "not connected"));
    const sent = o.requestId === undefined ? params : { ...params, request_id: o.requestId };
    return new Promise((resolve, reject) => {
      pending.add(reject);
      void core.dispatch(method, sent).then((r) => {
        if (!pending.delete(reject)) return;
        if (r.ok) resolve(r.result);
        else reject(ipcError(r.error.code, r.error.message));
      });
    });
  };
  const engine = new LocalResume(opts.store ?? memoryStore(), {
    call: dispatch,
    emit: (e) => { emit(LINK_EVENT, e); },
    connected: () => connected,
    role: () => "admin",
  });
  engine.box.onChange((items) => { emit(LINK_OUTBOX, items); });

  const disconnect = () => {
    if (connected) engine.disconnected();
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
        core.subscribe((e) => {
          const out = engine.incoming(e);
          if (out) emit(LINK_EVENT, out);
        }),
        core.onDrop(() => {
          disconnect();
          emit(LINK_STATE, { state: "offline", retryInMs: controlBackoff(0, () => 0.5), attempt: 1 });
        }),
      ];
      emit(LINK_STATE, { state: "connected" });
      engine.connected();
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
      if (cmd === "link_connect") {
        holders.add(WINDOW);
        return connect();
      }
      if (cmd === "link_close") {
        // As Rust: the window lets go of the link and of its share of the union.
        generation++;
        holders.delete(WINDOW);
        frameSink = undefined;
        engine.drop(WINDOW);
        disconnect();
        // As Rust: the last holder's close writes a pending cursor save.
        engine.stop();
        emit(LINK_STATE, { state: "idle" });
        return Promise.resolve(null);
      }
      if (cmd === "link_frames_ack") {
        // As Rust: the window read one frame, so the next may go (FrameRouter's credit).
        return Promise.resolve(null);
      }
      if (cmd === "link_frames") {
        const { channel } = args as { channel: FakeChannel };
        frameSink = (data) => { channel.deliver(data); };
        return Promise.resolve(null);
      }
      if (cmd === "link_call") {
        const { method, params } = args as { method: string; params: Record<string, unknown> };
        return dispatch(method, params);
      }
      if (cmd === "link_send") {
        const { msg, secure } = args as { msg: OutboxMessage; secure?: boolean };
        return engine.send(msg, secure === true).catch((e: unknown) => {
          const { code, message } = e as { code?: string; message?: string };
          throw ipcError(code ?? "unknown", message ?? "");
        });
      }
      if (cmd === "link_watch") {
        const { ids, seen } = args as { ids: string[]; seen?: Record<string, number> };
        engine.watch(WINDOW, ids, seen);
        // As Rust: a window watching sessions holds the link; one watching nothing does not.
        if (ids.length > 0) holders.add(WINDOW);
        else holders.delete(WINDOW);
        return Promise.resolve(null);
      }
      if (cmd === "link_outbox") return Promise.resolve(engine.box.items());
      if (cmd === "link_outbox_retry") return engine.retry((args as { requestId: string }).requestId).then(() => null);
      if (cmd === "link_outbox_discard") {
        engine.discard((args as { requestId: string }).requestId);
        return Promise.resolve(null);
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
    channel: (onMessage) => ({ deliver: onMessage }) satisfies FakeChannel,
  };
}
