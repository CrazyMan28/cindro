/**
 * S01's services hooks: the wake's boot status, whether the wake is on, and the top bar's devices,
 * latency and mode. Only services/ talks to Core; screens and the shell use these hooks.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { CoreLink } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import { useConnection, useServices } from "./services";

/** How long the wake gate waits for `ui.prefs.get` before playing the wake anyway (its default). */
const PREFS_WAIT_MS = 1500;
/** FEATURES N.remote-presence-heartbeat: `ping` every 10 s. */
export const PING_EVERY_MS = 10_000;

/** `status.get{boot:true}`'s boot object, once Core answered; undefined until then or on failure. */
export function useBootStatus(link: CoreLink | null): unknown {
  const [boot, setBoot] = useState<unknown>(undefined);
  useEffect(() => {
    if (!link) return;
    let live = true;
    link
      .call("status.get", { boot: true })
      .then((r) => { if (live) setBoot(r.boot); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [link]);
  return boot;
}

export type WakeChoice = "pending" | "wake" | "skip";

/**
 * Whether the app's start plays the wake: on unless `ui.prefs.boot` is false. With no link it
 * plays (it shows no lines). A slow or failed prefs call plays it too, after PREFS_WAIT_MS.
 */
export function useWakeChoice(enabled: boolean): WakeChoice {
  const { link } = useServices();
  const { state } = useConnection();
  // No link: nothing to ask, so the wake plays.
  const [choice, setChoice] = useState<WakeChoice>(enabled ? (link ? "pending" : "wake") : "skip");
  useEffect(() => {
    if (choice !== "pending" || !link) return;
    const timer = setTimeout(() => { setChoice((c) => (c === "pending" ? "wake" : c)); }, PREFS_WAIT_MS);
    if (state !== "connected") return () => { clearTimeout(timer); };
    let live = true;
    link
      .call("ui.prefs.get", {})
      .then((p) => { if (live) setChoice(p.boot === false ? "skip" : "wake"); })
      .catch(() => { if (live) setChoice("wake"); });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [choice, link, state]);
  return choice;
}

export interface DeviceDot {
  id: string;
  name: string;
  online: boolean;
}

/** The paired devices (`devices.overview`), refreshed on `devices.changed`. */
export function useDeviceDots(): DeviceDot[] {
  return useDevices().devices;
}

/**
 * The paired devices and whether Core has said them: `known` is false before `devices.overview`
 * answers and when it failed, so nothing claims "no devices" Core never said (X9). `updatedAt` is
 * when Core said them (a saved answer keeps its age offline).
 */
export function useDevices(): { devices: DeviceDot[]; known: boolean; updatedAt: number | undefined } {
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
  const devices = (q.data?.devices ?? []).map((d) => ({ id: d.id, name: d.name ?? d.id, online: d.online === true }));
  return { devices, known: q.data !== undefined, updatedAt: q.data !== undefined ? q.dataUpdatedAt : undefined };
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
