/**
 * Connect's runner (S01): holds machine.ts's state and makes the native call each phase needs,
 * dropping answers that arrive after the phase moved on. The ConnectNative comes from App
 * (main.tsx picks Tauri or the browser one; tests pass a fake).
 */
import { createContext, useContext, useEffect, useReducer, useRef, useState } from "react";
import { browserConnect, type ConnectNative, errorCode, type Lend } from "../native/connect";
import { type ActionId, connect, type ConnectEvent, type ConnectState, initial } from "../screens/connect/machine";

export const ConnectNativeContext = createContext<ConnectNative>(browserConnect());

export function useConnectNative(): ConnectNative {
  return useContext(ConnectNativeContext);
}

export interface ConnectFlow {
  state: ConnectState;
  send: (e: ConnectEvent) => void;
  act: (id: ActionId) => void;
  save: (lend: Lend) => void;
  saving: boolean;
  saveFailed: boolean;
}

export function useConnectFlow(onDone: () => void): ConnectFlow {
  const native = useConnectNative();
  const [state, send] = useReducer(connect, native.platform, initial);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });

  useEffect(() => {
    let live = true;
    const answer = (e: ConnectEvent) => { if (live) send(e); };
    switch (state.phase) {
      case "probing":
        native.probeLocal().then(
          (ok) => { answer({ type: ok ? "local_ok" : "local_none" }); },
          () => { answer({ type: "local_none" }); },
        );
        break;
      case "finding":
        native.discover().then(
          (r) => { answer("servers" in r ? { type: "found", servers: r.servers } : { type: "discover_failed", reason: r.error }); },
          () => { answer({ type: "discover_failed", reason: "error" }); },
        );
        break;
      case "pairing":
        native.pair(state.host, state.code).then(
          (r) => { answer({ type: "pair_ok", lend: r.lend }); },
          (e: unknown) => { answer({ type: "pair_failed", code: errorCode(e) }); },
        );
        break;
      case "done":
        done.current();
        break;
      default:
        break;
    }
    return () => { live = false; };
  }, [state, native]);

  const act = (id: ActionId) => {
    if (id === "open_tailscale") {
      void native.openTailscale().catch(() => undefined);
      return;
    }
    send({ type: id });
  };

  const save = (lend: Lend) => {
    setSaving(true);
    setSaveFailed(false);
    native.setLend(lend).then(
      () => {
        setSaving(false);
        send({ type: "lend_saved" });
      },
      () => {
        setSaving(false);
        setSaveFailed(true);
      },
    );
  };

  return { state, send, act, save, saving, saveFailed };
}
