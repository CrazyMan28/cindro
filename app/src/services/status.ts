/**
 * S01's services hooks for the top bar: devices, latency and mode (the wake's are in wake.ts). Only services/ talks to Core; screens and the shell use these hooks.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { qk } from "../query/keys";
import { useConnection, useServices } from "./services";

/** FEATURES N.remote-presence-heartbeat: `ping` every 10 s. */
export const PING_EVERY_MS = 10_000;

export interface DeviceDot {
  id: string;
  name: string;
  online: boolean;
}

/** The paired devices (`devices.overview`), refreshed on `devices.changed`. */
export function useDeviceDots(): DeviceDot[] {
  const { link } = useServices();
  const { state } = useConnection();
  const q = useQuery({
    queryKey: qk.devices(),
    queryFn: () => {
      if (!link) throw new Error("no link");
      return link.call("devices.overview", {});
    },
    enabled: !!link && state === "connected",
  });
  return (q.data?.devices ?? []).map((d) => ({ id: d.id, name: d.name ?? d.id, online: d.online === true }));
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

/** Ends a mode override now (`mode.clear_override`); the chip follows Core's answer. */
export function useEndMode(): () => void {
  const { link } = useServices();
  const client = useQueryClient();
  const m = useMutation({
    mutationFn: () => {
      if (!link) return Promise.reject(new Error("no link"));
      return link.call("mode.clear_override", {});
    },
    onSuccess: (mode) => { client.setQueryData(qk.mode(), mode); },
  });
  return () => { m.mutate(); };
}

/** The last `ping` round trip in ms while connected, measured every PING_EVERY_MS; else undefined. */
export function useLatency(): number | undefined {
  const { link } = useServices();
  const { state } = useConnection();
  const [rtt, setRtt] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!link || state !== "connected") return;
    let live = true;
    const measure = () => {
      const t0 = performance.now();
      link
        .call("ping", {})
        .then(() => { if (live) setRtt(performance.now() - t0); })
        .catch(() => undefined);
    };
    measure();
    const timer = setInterval(measure, PING_EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [link, state]);
  // A reading from an earlier connection says nothing now.
  return link && state === "connected" ? rtt : undefined;
}
