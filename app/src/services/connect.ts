/**
 * Connect's runner (S01): holds machine.ts's state and makes the native call each phase needs,
 * dropping answers that arrive after the phase moved on. The ConnectNative comes from App
 * (main.tsx picks Tauri or the browser one; tests pass a fake). When the flow ends it moves the
 * app onto the Core it chose (`LinkSwitchContext`): the paired Core's device link, or this
 * computer's; a different Core than before starts with nothing saved from the old one.
 */
import { createContext, useContext, useEffect, useReducer, useRef, useState } from "react";
import { browserConnect, type ConnectNative, DEVICE_OUTBOX_KEY, errorCode, type Lend } from "../native/connect";
import type { CoreLink } from "../protocol/link/CoreLink";
import { localPersistStore } from "../query/persist";
import { type ActionId, connect, type ConnectEvent, type ConnectState, initial, type Why } from "../screens/connect/machine";
import { useServices } from "./services";

export const ConnectNativeContext = createContext<ConnectNative>(browserConnect());

export function useConnectNative(): ConnectNative {
  return useContext(ConnectNativeContext);
}

/** Moves the app onto another link; `fresh` when it is another Core (App provides it). */
export type LinkSwitch = (next: CoreLink | null, opts: { fresh: boolean }) => void;
export const LinkSwitchContext = createContext<LinkSwitch>(() => undefined);

/**
 * What a switch to another Core does before the new link's services start: forget what was saved
 * from the old Core (the Query cache, F09 Outcome; the device link's outbox and resume cursor) and
 * close the old link. App calls it, then mounts the new link's services.
 */
export function leaveCore(old: CoreLink | null, next: CoreLink | null, fresh: boolean): void {
  if (fresh) {
    localPersistStore().clear();
    try {
      localStorage.removeItem(DEVICE_OUTBOX_KEY);
    } catch {
      // No storage: nothing was saved.
    }
  }
  if (old && old !== next) old.close();
}

/** A note under an error for something this version can't do yet (N03, N04). */
export type ConnectNote = "tailscale" | "install";

export interface ConnectFlow {
  state: ConnectState;
  send: (e: ConnectEvent) => void;
  act: (id: ActionId) => void;
  save: (lend: Lend) => void;
  saving: boolean;
  saveFailed: boolean;
  note: ConnectNote | undefined;
  /** Whether this build can use a Core on this computer at all. */
  canUseLocal: boolean;
}

/** `onDone` leaves Connect; when it returns a promise (a navigation) the link moves after it. */
export function useConnectFlow(onDone: () => unknown, why?: Why): ConnectFlow {
  const native = useConnectNative();
  const { link } = useServices();
  const switchLink = useContext(LinkSwitchContext);
  const [state, send] = useReducer(connect, undefined, () => initial(native.platform, why));
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [noted, setNoted] = useState<{ note: ConnectNote; phase: string } | undefined>(undefined);
  const live = useRef({ onDone, link, switchLink, forgot: false });
  useEffect(() => {
    live.current.onDone = onDone;
    live.current.link = link;
    live.current.switchLink = switchLink;
  });

  useEffect(() => {
    let on = true;
    const answer = (e: ConnectEvent) => { if (on) send(e); };
    switch (state.phase) {
      case "probing": {
        const l = live.current.link;
        // The app is already on this computer's Core: nothing to look for (and no second
        // link_connect under the live one). The browser build has no "this computer" to go to,
        // so there Connect stays a page you came to on purpose.
        if (native.canUseLocal && l?.role === "admin" && l.state === "connected") {
          answer({ type: "local_ok" });
          break;
        }
        native.probeLocal().then(
          (ok) => { answer({ type: ok ? "local_ok" : "local_none" }); },
          () => { answer({ type: "local_none" }); },
        );
        break;
      }
      case "recall":
        native.saved().then(
          (s) => { answer(s ? { type: "saved", host: s.host } : { type: "no_saved" }); },
          () => { answer({ type: "no_saved" }); },
        );
        break;
      case "identity_changed":
        if (state.host === "") {
          void native.saved().then(
            (s) => { if (s) answer({ type: "identity_changed", host: s.host }); },
            () => undefined,
          );
        }
        break;
      case "finding":
        native.discover().then(
          (r) => { answer("servers" in r ? { type: "found", servers: r.servers } : { type: "discover_failed", reason: r.error }); },
          () => { answer({ type: "discover_failed", reason: "error" }); },
        );
        break;
      case "pairing":
        native.pair(state.host, state.code).then(
          (r) => { answer({ type: "pair_ok", lend: r.lend, deviceId: r.deviceId, sameCore: r.sameCore }); },
          (e: unknown) => { answer({ type: "pair_failed", code: errorCode(e) }); },
        );
        break;
      case "done": {
        const { link: current, switchLink: move, forgot } = live.current;
        const next =
          state.target === "remote"
            ? { link: native.remoteLink(), fresh: state.sameCore !== true }
            : // Back from a paired Core (or none) to this computer's.
              native.canUseLocal && (forgot || current?.role !== "admin")
              ? { link: native.localLink(), fresh: true }
              : undefined;
        // Off Connect first, then onto the new link: moving remounts the services under the
        // router, and Connect must not mount again (and probe this computer) on the way out.
        void Promise.resolve(live.current.onDone()).then(() => {
          if (next) move(next.link, { fresh: next.fresh });
        });
        break;
      }
      default:
        break;
    }
    return () => { on = false; };
  }, [state, native]);

  const act = (id: ActionId) => {
    const phase = state.phase;
    switch (id) {
      case "open_tailscale":
      case "get_tailscale":
        native.openTailscale().catch(() => { setNoted({ note: "tailscale", phase }); });
        return;
      case "set_up_here":
        native.installMode().catch(() => { setNoted({ note: "install", phase }); });
        return;
      case "use_local":
        live.current.forgot = true;
        native.forget().then(
          () => { send({ type: "use_local" }); },
          () => { send({ type: "use_local" }); },
        );
        return;
      default:
        send({ type: id });
    }
  };

  const save = (lend: Lend) => {
    if (state.phase !== "lend") return;
    setSaving(true);
    setSaveFailed(false);
    native.setLend(state.deviceId, lend).then(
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

  // A note belongs to the phase it was made in.
  const note = noted && noted.phase === state.phase ? noted.note : undefined;
  return { state, send, act, save, saving, saveFailed, note, canUseLocal: native.canUseLocal };
}
