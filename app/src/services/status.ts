/**
 * S01's services hooks for the top bar: devices, latency and mode (the wake's are in wake.ts).
 * Only services/ talks to Core; screens and the shell use these hooks.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { shell } from "../copy/strings";
import { wait } from "../design/motion";
import { qk } from "../query/keys";
import { modeLabel } from "../shell/modeChipText";
import { useConnection, useServices } from "./services";

export interface DeviceDot {
  id: string;
  name: string;
  online: boolean;
}

/** `devices.overview`, refreshed on `devices.changed`; asked only while connected. */
function useOverviewQuery() {
  const { link } = useServices();
  const { state } = useConnection();
  return useQuery({
    queryKey: qk.devices(),
    queryFn: () => {
      if (!link) throw new Error("no link");
      return link.call("devices.overview", {});
    },
    enabled: !!link && state === "connected",
  });
}

/** Core sends `name` always, sometimes empty: then the id names it. */
const toDots = (devices: readonly { id: string; name?: string | undefined; online?: boolean | undefined }[]): DeviceDot[] =>
  devices.map((d) => ({ id: d.id, name: d.name || d.id, online: d.online === true }));

/** The paired devices; none while the link is down (never a stale "online"). */
export function useDeviceDots(): DeviceDot[] {
  const { state } = useConnection();
  const data = useOverviewQuery().data;
  // What was said on an earlier connection says nothing now.
  return state === "connected" && data ? toDots(data.devices) : [];
}

/**
 * The paired devices and whether Core has said them: `known` is false before `devices.overview`
 * answers and when it failed, so nothing claims "no devices" Core never said (X9). `updatedAt` is
 * when Core said them (a saved answer keeps its age offline).
 */
export function useDevices(): { devices: DeviceDot[]; known: boolean; updatedAt: number | undefined } {
  const q = useOverviewQuery();
  return { devices: toDots(q.data?.devices ?? []), known: q.data !== undefined, updatedAt: q.data !== undefined ? q.dataUpdatedAt : undefined };
}

/** The Core's own name (`devices.overview` server), for the pill on a client link. */
export function useServerName(): string | undefined {
  const { state } = useConnection();
  const data = useOverviewQuery().data;
  return state === "connected" ? data?.server?.name || undefined : undefined;
}

/** The active mode (`mode.get_active`), refreshed on `mode.changed`. */
export function useActiveMode() {
  const { link } = useServices();
  const { state } = useConnection();
  const q = useQuery({
    queryKey: qk.mode(),
    queryFn: () => {
      if (!link) throw new Error("no link");
      return link.call("mode.get_active", {});
    },
    enabled: !!link && state === "connected",
  });
  return q.data;
}

type ActiveMode = NonNullable<ReturnType<typeof useActiveMode>>;

/**
 * Ends a mode you turned on (`mode.clear_override`); the chip follows Core's answer. A 6-second
 * Undo (BRIEF §4) turns it back on with what was left of it (`mode.set_override`).
 */
export function useEndMode(): (mode: ActiveMode) => void {
  const { link, toasts } = useServices();
  const client = useQueryClient();
  const m = useMutation({
    mutationFn: () => {
      if (!link) return Promise.reject(new Error("no link"));
      return link.call("mode.clear_override", {});
    },
    onSuccess: (now, before: ActiveMode) => {
      client.setQueryData(qk.mode(), now);
      const name = before.mode;
      if (!link || typeof name !== "string") return;
      const until = typeof before.until === "number" ? before.until : 0;
      toasts.getState().show(shell.modeEnded(modeLabel(before) ?? name), {
        label: shell.undo,
        run: () => {
          // What was left of it, in whole minutes; 0 is "until you end it", as it was.
          const minutes = until > 0 ? Math.max(1, Math.ceil((until - Date.now()) / 60_000)) : 0;
          link.call("mode.set_override", { mode: name, minutes, reason: before.reason ?? "" }).then(
            (back) => { client.setQueryData(qk.mode(), back); },
            () => undefined,
          );
        },
      });
    },
  });
  return (mode) => { m.mutate(mode); };
}

/**
 * The last `ping` round trip in ms while connected, measured every `ping` (FEATURES
 * N.remote-presence-heartbeat); undefined otherwise, and from the start of each connection.
 */
export function useLatency(): number | undefined {
  const { link } = useServices();
  const { state } = useConnection();
  const [rtt, setRtt] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!link || state !== "connected") return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      const t0 = performance.now();
      timer = setTimeout(measure, wait("ping"));
      link
        .call("ping", {})
        .then(() => { if (live) setRtt(performance.now() - t0); })
        .catch(() => undefined);
    };
    measure();
    return () => {
      live = false;
      clearTimeout(timer);
      // A reading from this connection says nothing about the next one.
      setRtt(undefined);
    };
  }, [link, state]);
  return link && state === "connected" ? rtt : undefined;
}
