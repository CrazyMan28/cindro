/**
 * A fake Tauri IPC over a FakeCore, mirroring src-tauri/src/link: `link_connect`, `link_call`,
 * `link_close`, and `link://event` / `link://state` events. A dropped connection rejects every
 * pending call with `{code: "offline"}`, as the Rust side does.
 */
import { LINK_EVENT, LINK_STATE, type TauriIpc } from "../../src/protocol/link/TauriLink";
import type { FakeCore } from "../../src/protocol/link/FakeLink";

/** What Tauri rejects with: the command's serialized `{code, message}` (here also an Error). */
const ipcError = (code: string, message: string) => Object.assign(new Error(message), { code });

export function fakeTauri(core: FakeCore): TauriIpc {
  const fns = new Map<string, Set<(e: { payload: unknown }) => void>>();
  const emit = (event: string, payload: unknown) => {
    for (const fn of [...(fns.get(event) ?? [])]) fn({ payload });
  };
  const pending = new Set<(e: unknown) => void>();
  let connected = false;
  let offs: (() => void)[] = [];

  const disconnect = () => {
    connected = false;
    for (const off of offs.splice(0)) off();
    for (const fail of [...pending]) fail(ipcError("offline", "connection lost"));
    pending.clear();
  };

  return {
    listen(event, fn) {
      const set = fns.get(event) ?? new Set();
      set.add(fn);
      fns.set(event, set);
      return Promise.resolve(() => void set.delete(fn));
    },
    invoke(cmd, args = {}) {
      if (cmd === "link_connect") {
        if (!connected) {
          connected = true;
          offs = [
            core.subscribe((e) => { emit(LINK_EVENT, e); }),
            core.onDrop(() => {
              disconnect();
              emit(LINK_STATE, "offline");
            }),
          ];
        }
        return Promise.resolve(null);
      }
      if (cmd === "link_close") {
        disconnect();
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
  };
}
