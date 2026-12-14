/**
 * Devices and Coding agents (P04). Core broadcasts `devices.changed` and `coding.changed` (the
 * invalidation map reads them again); what bots may use on a device is held for your OK on an
 * exposed host, then `security.configuration_applied` or `approval.resolved` says how it ended.
 * A pairing code is a short-lived secret: it lives in the part that shows it, never in a query
 * (queries are persisted) or a store.
 */
import { useQueryClient } from "@tanstack/react-query";
import { createContext, createElement, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { devices as copy } from "../copy/strings";
import { browserSharing, type ShareChoice, type SharingNative } from "../native/sharing";
import { errorCode } from "../native/connect";
import type { DeviceLend } from "../protocol/contractA/methods/devices";
import type { LinkRole } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { isHeld, useCaller } from "./howitworks";
import { coreWords } from "./onboarding";
import { useServices } from "./services";

type Obj = Record<string, unknown>;
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);

export const SharingNativeContext = createContext<SharingNative>(browserSharing());

export function useSharingNative(): SharingNative {
  return useContext(SharingNativeContext);
}

export function useRole(): LinkRole {
  return useServices().link?.role ?? "admin";
}

// ------------------------------------------------------------------ the list

export interface DeviceRow {
  id: string;
  name: string;
  kind: string;
  online: boolean;
}

/** The paired devices (`devices.overview`, the same read as the status dots). */
export function useDeviceList(): DeviceRow[] | undefined {
  const data = useCoreQuery(qk.devices(), (link) => link.call("devices.overview", {})).data;
  if (!data) return undefined;
  const rows = ((data as Obj).devices ?? []) as Obj[];
  return rows.map((d) => ({ id: str(d.id), name: str(d.name, str(d.id)), kind: str(d.kind), online: d.online === true }));
}

export const kindLabel = (kind: string): string => copy.kinds[kind] ?? copy.kindOther;

export function useRefetchDevices(): () => void {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: qk.devices() });
  }, [client]);
}

// ------------------------------------------------------------------ what bots may use

export type LendKey = "files" | "desktop" | "claude" | "exec" | "real";

export function useLend(deviceId: string, on: boolean): DeviceLend | undefined {
  return useCoreQuery(qk.lend(deviceId), (link) => link.call("devices.lend.get", { device_id: deviceId }), { when: on }).data?.lend;
}

export interface LendChange {
  set: (key: LendKey, value: boolean | string) => void;
  /** The key Core holds for your OK. */
  pending: LendKey | undefined;
  /** How a held or refused change ended, in plain words. */
  note: string | undefined;
}

/** One change at a time; a held one waits for Core's word, then reads again. */
export function useLendChange(deviceId: string, name: string): LendChange {
  const { link } = useServices();
  const client = useQueryClient();
  const call = useCaller();
  const [held, setHeld] = useState<{ key: LendKey; id: string } | undefined>(undefined);
  const [ended, setEnded] = useState<string | undefined>(undefined);
  const reread = useCallback(() => {
    void client.invalidateQueries({ queryKey: qk.lend(deviceId) });
  }, [client, deviceId]);

  useEffect(() => {
    if (!link || !held) return;
    return link.onEvent((e) => {
      const d = (e.data ?? {}) as Obj;
      if (d.approval_id !== held.id) return;
      if (e.event === "security.configuration_applied") {
        setHeld(undefined);
        if (d.ok === false) setEnded(copy.notApplied(str(d.error, copy.saidNo)));
        reread();
      } else if (e.event === "approval.resolved") {
        const decision = str(d.decision).toLowerCase();
        if (decision.startsWith("allow") || decision.startsWith("approve")) return;
        setHeld(undefined);
        setEnded(copy.saidNo);
        reread();
      }
    });
  }, [link, held, reread]);

  const set = useCallback(
    (key: LendKey, value: boolean | string) => {
      setEnded(undefined);
      void call.run("devices.lend.set", { device_id: deviceId, patch: { [key]: value } }, { reason: `${copy.may(name)}: ${key}` }).then((r) => {
        if (!r) return;
        const o = r as Obj;
        if (isHeld(r) && typeof o.approval_id === "string") {
          setHeld({ key, id: o.approval_id });
          return;
        }
        if (r.lend) client.setQueryData(qk.lend(deviceId), { lend: r.lend });
        else reread();
      });
    },
    [call, client, deviceId, name, reread],
  );
  return { set, pending: held?.key, note: call.error ?? ended };
}

// ------------------------------------------------------------------ Forget

export function useForget(): { forget: (id: string, name: string) => Promise<boolean>; error: string | undefined } {
  const call = useCaller();
  const refetch = useRefetchDevices();
  const forget = useCallback(
    async (id: string, name: string) => {
      const r = await call.run("devices.revoke", { id }, { reason: copy.forgetThing(name) });
      // Core sends no event when an offline device is forgotten: read the list again.
      refetch();
      return r !== undefined;
    },
    [call, refetch],
  );
  return { forget, error: call.error };
}

// ------------------------------------------------------------------ pairing codes

export interface Code {
  code: string;
  expiresAt: number;
  qr: string;
  /** This computer's tailnet address, from the pairing link (Add a computer). */
  host: string;
}

/** The host from Core's `jarvis://pair?host=…:port&…` link, without the port. */
export function hostOf(payload: string): string {
  const m = /[?&]host=([^&]+)/.exec(payload);
  if (!m?.[1]) return "";
  const hostPort = decodeURIComponent(m[1]);
  if (hostPort.startsWith("[")) return hostPort.slice(1, hostPort.indexOf("]"));
  const at = hostPort.lastIndexOf(":");
  return at > 0 ? hostPort.slice(0, at) : hostPort;
}

/** "123456" as "123 456". */
export const spaced = (code: string): string => (code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code);

export type CodeKind = "phone" | "client" | "extension";

/** Mints a code when asked (never on its own), and mints again on New code. */
export function usePairCode(): { code: Code | undefined; error: string | undefined; busy: boolean; mint: (kind: CodeKind) => void; drop: () => void } {
  const { link } = useServices();
  const [code, setCode] = useState<Code | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const mint = useCallback(
    (kind: CodeKind) => {
      if (!link) return;
      setBusy(true);
      setError(undefined);
      const asked = kind === "extension" ? link.call("extension.pair_start", {}) : link.call("devices.pair_start", { role: kind });
      asked
        .then((r) => {
          const o = r as Obj;
          setCode({ code: str(o.code), expiresAt: Number(o.expires_at) || 0, qr: str(o.qr_svg), host: hostOf(str(o.payload)) });
        })
        .catch((e: unknown) => {
          setCode(undefined);
          setError(coreWords(e));
        })
        .finally(() => {
          setBusy(false);
        });
    },
    [link],
  );
  const drop = useCallback(() => {
    setCode(undefined);
    setError(undefined);
  }, []);
  return { code, error, busy, mint, drop };
}

/**
 * Seconds left until `expiresAt` (ms), ticking once a second; 0 once it ran out. The part that
 * shows it is keyed by the code, so a new code starts a fresh clock.
 */
export function useSecondsLeft(expiresAt: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(t);
    };
  }, [expiresAt]);
  return Math.max(0, Math.ceil((expiresAt - now) / 1000));
}

export const clock = (seconds: number): string => `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, "0")}`;

// ------------------------------------------------------------------ the QR

const SVG_NS = "http://www.w3.org/2000/svg";
const TAGS = new Set(["svg", "g", "rect", "path"]);
const ATTRS: Readonly<Record<string, string>> = {
  viewBox: "viewBox",
  width: "width",
  height: "height",
  x: "x",
  y: "y",
  d: "d",
  fill: "fill",
  stroke: "stroke",
  "stroke-width": "strokeWidth",
  "shape-rendering": "shapeRendering",
  "fill-rule": "fillRule",
  transform: "transform",
};
const SAFE_VALUE = /^[#\w\s.,\-()%]*$/;

/**
 * Core's QR as React elements, built from an allow-list: only svg, g, rect and path, only plain
 * shape attributes. Scripts, handlers, links and anything foreign never make it across, and the
 * SVG text is never put into the page as HTML.
 */
export function qrElements(svg: string): ReactNode {
  if (!svg || typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (root.localName !== "svg" || root.namespaceURI !== SVG_NS) return null;
  let n = 0;
  const walk = (el: Element): ReactNode => {
    if (!TAGS.has(el.localName) || el.namespaceURI !== SVG_NS) return null;
    const props: Obj = { key: n++ };
    for (const a of Array.from(el.attributes)) {
      const name = ATTRS[a.name];
      if (name && SAFE_VALUE.test(a.value)) props[name] = a.value;
    }
    if (el.localName === "svg") {
      props.xmlns = SVG_NS;
      props["aria-hidden"] = true;
      props.focusable = "false";
    }
    const kids = Array.from(el.children).map(walk).filter((k) => k !== null);
    return createElement(el.localName, props, ...kids);
  };
  return walk(root);
}

/** A new device that wasn't there when the code was minted: the pairing worked. */
export function freshDevice(list: DeviceRow[] | undefined, known: ReadonlySet<string> | undefined): DeviceRow | undefined {
  if (!list || !known) return undefined;
  return list.find((d) => !known.has(d.id));
}

// ------------------------------------------------------------------ Sharing

export interface SharingEnv {
  id: string;
  label: string;
  choice: ShareChoice;
}

/** What this computer shares; undefined where Core says it can't (and never asked on a phone). */
export function useSharing(on: boolean): SharingEnv[] | undefined {
  const role = useRole();
  const q = useCoreQuery(qk.sharing(), (link) => link.call("mcp.provider.self.status", {}), { when: on && role !== "phone" });
  const me = q.data?.devices[0];
  if (!me || q.isError) return undefined;
  const chosen = me.lend?.provider_environments ?? {};
  return me.environments.map((e) => ({ id: e.id, label: e.label || e.id, choice: chosen[e.id] === "ask" ? "ask" : "off" }));
}

export function useShare(): { share: (env: string, choice: ShareChoice) => void; error: string | undefined } {
  const native = useSharingNative();
  const client = useQueryClient();
  const [error, setError] = useState<string | undefined>(undefined);
  const share = useCallback(
    (env: string, choice: ShareChoice) => {
      setError(undefined);
      native
        .configure({ environments: { [env]: choice } })
        .then(() => client.invalidateQueries({ queryKey: qk.sharing() }))
        .catch((e: unknown) => {
          setError(errorCode(e) === "unsupported" ? copy.sharingNeedsApp : coreWords(e));
        });
    },
    [native, client],
  );
  return { share, error };
}

// ------------------------------------------------------------------ coding agents

export function useCodingAgents() {
  return useCoreQuery(qk.coding(), (link) => link.call("coding.agents", {})).data?.devices;
}

export function useRefetchCoding(): () => void {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: qk.coding() });
  }, [client]);
}

export interface Progress {
  state: string;
  action: string;
  message: string;
}

/** Core's progress for one agent on one computer (`coding.install` events). */
export function useCodingProgress(deviceId: string, agent: string): Progress | undefined {
  const { link } = useServices();
  const [progress, setProgress] = useState<Progress | undefined>(undefined);
  useEffect(() => {
    if (!link) return;
    return link.onEvent((e) => {
      if (e.event !== "coding.install") return;
      const d = (e.data ?? {}) as Obj;
      if (d.device_id !== deviceId || d.agent !== agent) return;
      setProgress({ state: str(d.state), action: str(d.action, "install"), message: str(d.message) });
    });
  }, [link, deviceId, agent]);
  return progress;
}

export { useCaller };

/** Wraps the app in the Sharing native (main.tsx passes the platform's; tests pass a fake). */
export function SharingProvider({ native, children }: { native: SharingNative; children: ReactNode }) {
  return createElement(SharingNativeContext, { value: native }, children);
}
