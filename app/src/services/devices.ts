/**
 * Devices and Coding agents (P04). Core broadcasts `devices.changed` and `coding.changed` (the
 * invalidation map reads them again); what bots may use on a device is held for your OK on an
 * exposed host, then `security.configuration_applied` or `approval.resolved` says how it ended.
 * Core sends nothing when a held ask runs out, so a wait also ends at the approval's expiry and
 * when `approval.pending` (re-read on reconnect and every so often) no longer lists it.
 *
 * A pairing code is a short-lived secret: it lives in the part that shows it, never in a query
 * (queries are persisted) or a store.
 */
import { useQueryClient } from "@tanstack/react-query";
import { createContext, createElement, useCallback, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { devices as copy } from "../copy/strings";
import { ms, wait } from "../design/motion";
import { browserSharing, type ShareChoice, type ShareState, type SharingNative } from "../native/sharing";
import { errorCode } from "../native/connect";
import type { CodingComputer, DeviceLend } from "../protocol/contractA/methods/devices";
import type { LinkRole } from "../protocol/link/CoreLink";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { isHeld, useCaller } from "./howitworks";
import { coreWords } from "./onboarding";
import { useAppData, useServices } from "./services";

type Obj = Record<string, unknown>;
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);
const allowed = (decision: string) => decision.startsWith("allow") || decision.startsWith("approve");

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
  /** Work waiting for this device to come back. */
  waiting: number;
}

/** The paired devices (`devices.overview`, the same read as the status dots), or Core's refusal. */
export function useDevices(): { list: DeviceRow[] | undefined; error: string | undefined } {
  const q = useCoreQuery(qk.devices(), (link) => link.call("devices.overview", {}));
  if (q.isError && !q.data) return { list: undefined, error: coreWords(q.error) };
  if (!q.data) return { list: undefined, error: undefined };
  const rows = ((q.data as Obj).devices ?? []) as Obj[];
  return {
    list: rows.map((d) => ({
      id: str(d.id),
      name: str(d.name, str(d.id)),
      kind: str(d.kind),
      online: d.online === true,
      waiting: typeof d.work_waiting === "number" ? d.work_waiting : 0,
    })),
    error: undefined,
  };
}

export const kindLabel = (kind: string): string => copy.kinds[kind] ?? copy.kindOther;

export function useRefetchDevices(): () => void {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: qk.devices() });
  }, [client]);
}

// ------------------------------------------------------------------ what bots may use

export type LendKey = "files" | "desktop" | "claude" | "exec" | "real" | "paused";
export const SWITCHES = ["files", "desktop", "claude", "exec"] as const;

/** A switch's name, for notes and the fingerprint prompt. */
export const lendLabel = (key: LendKey): string =>
  key === "real" ? copy.realShort : key === "paused" ? copy.paused : copy.switches[key];

export function useLend(deviceId: string, on: boolean): { lend: DeviceLend | undefined; error: string | undefined; retry: () => void } {
  const q = useCoreQuery(qk.lend(deviceId), (link) => link.call("devices.lend.get", { device_id: deviceId }), { when: on });
  const { refetch } = q;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return { lend: q.data?.lend, error: q.isError && !q.data ? coreWords(q.error) : undefined, retry };
}

/** One line for the closed row: what bots may use there, or that it's paused. */
export function lendSummary(lend: DeviceLend): string {
  if (lend.paused) return copy.pausedSub;
  const on: string[] = SWITCHES.filter((k) => lend[k]).map((k) => copy.switches[k]);
  if (lend.real === "ask") on.push(copy.realShort);
  return on.length > 0 ? copy.uses(on.join(", ")) : copy.nothingShared;
}

interface LendWaits {
  /** key → the approval Core holds it for. */
  held: Partial<Record<LendKey, string>>;
  /** Approvals already allowed: they end with configuration_applied, not by leaving the list. */
  allowed: readonly string[];
  /** key → how a held or refused change ended. */
  notes: Partial<Record<LendKey, string>>;
}

type LendAction =
  | { type: "clear"; key: LendKey }
  | { type: "hold"; key: LendKey; id: string }
  | { type: "allowed"; id: string }
  | { type: "applied"; id: string }
  | { type: "ended"; id: string; why: string }
  | { type: "expired"; id: string }
  | { type: "missing"; present: ReadonlySet<string> };

const without = <T>(o: Partial<Record<LendKey, T>>, key: LendKey): Partial<Record<LendKey, T>> =>
  Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

const keyOf = (w: LendWaits, id: string) => (Object.keys(w.held) as LendKey[]).find((k) => w.held[k] === id);

function endKey(w: LendWaits, key: LendKey, why: string | undefined): LendWaits {
  const id = w.held[key];
  const held = without(w.held, key);
  const notes = { ...w.notes };
  if (why !== undefined) notes[key] = copy.notChanged(lendLabel(key), why);
  return { held, notes, allowed: w.allowed.filter((a) => a !== id) };
}

function lendWaits(w: LendWaits, a: LendAction): LendWaits {
  switch (a.type) {
    case "clear": {
      return { ...w, notes: without(w.notes, a.key) };
    }
    case "hold":
      return { ...w, held: { ...w.held, [a.key]: a.id } };
    case "allowed":
      return keyOf(w, a.id) ? { ...w, allowed: [...w.allowed, a.id] } : w;
    case "applied":
    case "ended": {
      const key = keyOf(w, a.id);
      return key ? endKey(w, key, a.type === "ended" ? a.why : undefined) : w;
    }
    case "expired": {
      const key = keyOf(w, a.id);
      return key && !w.allowed.includes(a.id) ? endKey(w, key, copy.why.ranOut) : w;
    }
    case "missing": {
      let out = w;
      for (const k of Object.keys(w.held) as LendKey[]) {
        const id = w.held[k];
        if (id && !a.present.has(id) && !w.allowed.includes(id)) out = endKey(out, k, copy.why.ranOut);
      }
      return out;
    }
  }
}

export interface LendChange {
  set: (key: LendKey, value: boolean | string) => void;
  /** Whether Core holds this switch's change for your OK. */
  pending: (key: LendKey) => boolean;
  /** How this switch's held change ended, in plain words. */
  note: (key: LendKey) => string | undefined;
  /** Core's refusal of the last change. */
  error: string | undefined;
}

/**
 * Each switch waits on its own OK: a held change ends on `security.configuration_applied` for its
 * id, a no, the approval's expiry, or `approval.pending` no longer listing it (after a reconnect,
 * and every `approvalRecheck`); then what bots may use is read again.
 */
export function useLendChange(deviceId: string, name: string): LendChange {
  const { link } = useServices();
  const client = useQueryClient();
  const call = useCaller();
  const [w, dispatch] = useReducer(lendWaits, { held: {}, allowed: [], notes: {} });
  const ids = Object.values(w.held).join(" ");
  const approvals = useAppData((st) => st.approvals);
  const reread = useCallback(() => {
    void client.invalidateQueries({ queryKey: qk.lend(deviceId) });
  }, [client, deviceId]);

  useEffect(() => {
    if (!link || !ids) return;
    const mine = new Set(ids.split(" "));
    return link.onEvent((e) => {
      const d = (e.data ?? {}) as Obj;
      const id = str(d.approval_id);
      if (!mine.has(id)) return;
      if (e.event === "security.configuration_applied") {
        dispatch(d.ok === false ? { type: "ended", id, why: str(d.error) || copy.why.failed } : { type: "applied", id });
        reread();
      } else if (e.event === "approval.resolved") {
        const decision = str(d.decision).toLowerCase();
        if (allowed(decision)) {
          dispatch({ type: "allowed", id });
          return;
        }
        dispatch({ type: "ended", id, why: decision === "expired" ? copy.why.ranOut : copy.why.no });
        reread();
      }
    });
  }, [link, ids, reread]);

  // Core erases an expired ask without an event: end the wait at the approval's own expiry.
  useEffect(() => {
    if (!ids) return;
    const timers = ids.split(" ").flatMap((id) => {
      const at = approvals[id]?.expiresAt;
      if (at === undefined) return [];
      return [setTimeout(() => { dispatch({ type: "expired", id }); reread(); }, Math.max(0, at - Date.now()))];
    });
    return () => { for (const t of timers) clearTimeout(t); };
  }, [ids, approvals, reread]);

  // After a reconnect (Core may have restarted) and every so often, ask Core what still waits.
  useEffect(() => {
    if (!link || !ids) return;
    const recheck = () => {
      link.callRaw("approval.pending", {}).then(
        (r) => {
          const present = new Set(((r as Obj).approvals as Obj[] | undefined ?? []).map((a) => str(a.approval_id)));
          dispatch({ type: "missing", present });
          reread();
        },
        () => undefined,
      );
    };
    let down = false;
    const offState = link.onState((s) => {
      if (s !== "connected") down = true;
      else if (down) {
        down = false;
        recheck();
      }
    });
    const t = setInterval(recheck, wait("approvalRecheck"));
    return () => {
      offState();
      clearInterval(t);
    };
  }, [link, ids, reread]);

  const set = useCallback(
    (key: LendKey, value: boolean | string) => {
      dispatch({ type: "clear", key });
      void call.run("devices.lend.set", { device_id: deviceId, patch: { [key]: value } }, { reason: copy.mayChange(name, lendLabel(key)) }).then((r) => {
        if (!r) return;
        const o = r as Obj;
        if (isHeld(r) && typeof o.approval_id === "string") {
          dispatch({ type: "hold", key, id: o.approval_id });
          return;
        }
        if (r.lend) client.setQueryData(qk.lend(deviceId), { lend: r.lend });
        else reread();
      });
    },
    [call, client, deviceId, name, reread],
  );
  return {
    set,
    pending: (key) => w.held[key] !== undefined,
    note: (key) => w.notes[key],
    error: call.error,
  };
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

/** Core's codes last five minutes (PairingManager). */
export const CODE_TTL_MS = 300_000;

export interface Code {
  code: string;
  /** When it runs out, by this app's clock (counted from receipt: clocks differ). */
  expiresAt: number;
  /** Its life when it arrived (ms), for the ring. */
  life: number;
  qr: string;
  /** This computer's tailnet address with its port, from the pairing link (Add a computer). */
  host: string;
}

/** The host and port from Core's `jarvis://pair?host=…:port&…` link; a bad escape is kept as it is. */
export function hostOf(payload: string): string {
  const m = /[?&]host=([^&]+)/.exec(payload);
  if (!m?.[1]) return "";
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/** An address another computer can't reach (no tailnet: Core falls back to loopback). */
export function isLoopback(hostPort: string): boolean {
  const host = hostPort.startsWith("[") ? hostPort.slice(1, hostPort.indexOf("]")) : hostPort.replace(/:\d+$/, "");
  return host === "" || host === "localhost" || host === "::1" || /^127\./.test(host);
}

/**
 * How long a fresh code lives, from receipt: Core's `expires_at` read with this clock, never past
 * five minutes, and a code that looks gone already means this clock runs ahead (Core never mints
 * an expired code), so it gets the full five minutes.
 */
export function codeLife(expiresAt: number, now: number): number {
  const left = expiresAt - now;
  return left <= 0 ? CODE_TTL_MS : Math.min(left, CODE_TTL_MS);
}

/** "123456" as "123 456". */
export const spaced = (code: string): string => (code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code);

export type CodeKind = "phone" | "client" | "extension";

export type PairState =
  | { step: "idle" }
  | { step: "asking" }
  | { step: "code"; code: Code }
  /** Core holds new codes for your OK (computer use is on). */
  | { step: "held"; id: string }
  /** You said OK; Core made the code but can't send it here (a Core gap). */
  | { step: "heldApplied" }
  | { step: "heldNo" }
  | { step: "error"; error: string };

/**
 * Mints a code when asked (never on its own), and mints again on New code. Each ask is numbered:
 * an answer for an earlier ask (closed, or another kind since) is dropped.
 */
export function usePairCode(): { state: PairState; mint: (kind: CodeKind) => void; drop: () => void } {
  const { link } = useServices();
  const [state, setState] = useState<PairState>({ step: "idle" });
  const seq = useRef(0);
  const heldId = state.step === "held" ? state.id : undefined;

  useEffect(() => {
    if (!link || !heldId) return;
    return link.onEvent((e) => {
      const d = (e.data ?? {}) as Obj;
      if (d.approval_id !== heldId) return;
      if (e.event === "security.configuration_applied") {
        setState(d.ok === false ? { step: "error", error: copy.notChanged(copy.code, str(d.error) || copy.why.failed) } : { step: "heldApplied" });
      } else if (e.event === "approval.resolved" && !allowed(str(d.decision).toLowerCase())) {
        setState({ step: "heldNo" });
      }
    });
  }, [link, heldId]);

  const mint = useCallback(
    (kind: CodeKind) => {
      if (!link) return;
      const n = ++seq.current;
      setState({ step: "asking" });
      const asked = kind === "extension" ? link.call("extension.pair_start", {}) : link.call("devices.pair_start", { role: kind });
      asked.then(
        (r) => {
          if (n !== seq.current) return;
          const o = r as Obj;
          if (isHeld(r) && typeof o.approval_id === "string") {
            setState({ step: "held", id: o.approval_id });
            return;
          }
          const now = Date.now();
          const life = codeLife(Number(o.expires_at) || 0, now);
          setState({ step: "code", code: { code: str(o.code), expiresAt: now + life, life, qr: str(o.qr_svg), host: hostOf(str(o.payload)) } });
        },
        (e: unknown) => {
          if (n === seq.current) setState({ step: "error", error: coreWords(e) });
        },
      );
    },
    [link],
  );
  const drop = useCallback(() => {
    seq.current++;
    setState({ step: "idle" });
  }, []);
  return { state, mint, drop };
}

/** Seconds left until `expiresAt` (ms, this app's clock), ticking once a second; 0 once it ran out. */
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

// ------------------------------------------------------------------ the Devices section's own state

export interface DevicesUi {
  /** Devices is unfolded. */
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The code card that is open, if any. */
  which: CodeKind | undefined;
  pair: PairState;
  /** Opens (or, when it's the open one, closes) a code card and mints its code. */
  start: (kind: CodeKind) => void;
  /** New code for the open card. */
  again: () => void;
  /** Closes the code card. */
  close: () => void;
  /** A device that paired with this card's code (the card closes; a pill says so). */
  paired: string | undefined;
  /** Bumped when another section asks Devices to show itself (Coding's Add a computer). */
  reveal: number;
  /** Unfold Devices, start a code and bring Devices into view. */
  show: (kind: CodeKind) => void;
}

const DevicesUiContext = createContext<DevicesUi | null>(null);

/** Rows that open Devices when the sheet is reached through them (search, the pair card). */
const OPENS_DEVICES: ReadonlySet<string> = new Set(["devices", "pair", "extension"]);

function useDevicesUiState(focusRow: string | undefined): DevicesUi {
  const { link } = useServices();
  const { list } = useDevices();
  const code = usePairCode();
  const [open, setOpen] = useState(() => focusRow !== undefined && OPENS_DEVICES.has(focusRow));
  const [which, setWhich] = useState<CodeKind | undefined>(undefined);
  const [known, setKnown] = useState<ReadonlySet<string>>(() => new Set());
  const [paired, setPaired] = useState<string | undefined>(undefined);
  const [reveal, setReveal] = useState(0);
  const { mint, drop } = code;

  // A new device id that comes online while a phone or computer code is open: it paired.
  useEffect(() => {
    if (!link || !which || which === "extension") return;
    return link.onEvent((e) => {
      if (e.event !== "devices.changed") return;
      const id = str((e.data as Obj | undefined)?.device_id);
      if (!id || known.has(id)) return;
      setPaired(id);
      setWhich(undefined);
      drop();
    });
  }, [link, which, known, drop]);

  // The success pill says so for a moment, then the new row speaks for itself.
  useEffect(() => {
    if (!paired) return;
    const t = setTimeout(() => { setPaired(undefined); }, ms("doneHold"));
    return () => { clearTimeout(t); };
  }, [paired]);

  const close = useCallback(() => {
    setWhich(undefined);
    drop();
  }, [drop]);
  const begin = useCallback(
    (kind: CodeKind) => {
      setOpen(true);
      setWhich(kind);
      setPaired(undefined);
      setKnown(new Set((list ?? []).map((d) => d.id)));
      mint(kind);
    },
    [list, mint],
  );
  const start = useCallback(
    (kind: CodeKind) => {
      if (which === kind) close();
      else begin(kind);
    },
    [which, close, begin],
  );
  const show = useCallback(
    (kind: CodeKind) => {
      begin(kind);
      setReveal((n) => n + 1);
    },
    [begin],
  );
  const again = useCallback(() => {
    if (which) mint(which);
  }, [which, mint]);
  return { open, setOpen, which, pair: code.state, start, again, close, paired, reveal, show };
}

/** Holds Devices' open fold and code card, so Coding agents can open them (ConnectedPanel). */
export function DevicesUiProvider({ focusRow, children }: { focusRow: string | undefined; children: ReactNode }) {
  return createElement(DevicesUiContext, { value: useDevicesUiState(focusRow) }, children);
}

export function useDevicesUi(): DevicesUi {
  const ui = useContext(DevicesUiContext);
  if (!ui) throw new Error("useDevicesUi needs a DevicesUiProvider");
  return ui;
}

// ------------------------------------------------------------------ Sharing

export interface SharingEnv {
  id: string;
  /** In plain words ("your Chrome"), from Core's id; Core's own label when the id is new. */
  place: string;
  /** Unknown values read as on: never show less access than Core has. */
  choice: ShareState;
}

export type SharingView =
  | { kind: "hidden" }
  | { kind: "none" }
  | { kind: "ready"; envs: SharingEnv[]; paused: boolean };

/** What this computer shares; hidden where Core says it can't (and never asked on a phone). */
export function useSharing(on: boolean): SharingView {
  const role = useRole();
  const q = useCoreQuery(qk.sharing(), (link) => link.call("mcp.provider.self.status", {}), { when: on && role !== "phone" });
  if (!q.data || q.isError) return { kind: "hidden" };
  const me = q.data.devices[0];
  if (!me) return { kind: "none" };
  const chosen = me.lend?.provider_environments ?? {};
  const envs = me.environments.map((e) => {
    const c = chosen[e.id];
    const choice: ShareState = c === "ask" ? "ask" : c === undefined || c === "off" ? "off" : "on";
    return { id: e.id, place: copy.places[e.id] ?? (e.label || e.id), choice };
  });
  return { kind: "ready", envs, paused: me.lend?.paused === true };
}

export function useShare(): { share: (env: string, choice: ShareChoice) => void; turnOn: () => void; busy: string | undefined; error: string | undefined } {
  const native = useSharingNative();
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const send = useCallback(
    (what: string, patch: Parameters<SharingNative["configure"]>[0]) => {
      setError(undefined);
      setBusy(what);
      native
        .configure(patch)
        .then(() => client.invalidateQueries({ queryKey: qk.sharing() }))
        .catch((e: unknown) => {
          setError(errorCode(e) === "unsupported" ? copy.sharingNeedsApp : coreWords(e));
        })
        .finally(() => {
          setBusy(undefined);
        });
    },
    [native, client],
  );
  const share = useCallback((env: string, choice: ShareChoice) => { send(env, { environments: { [env]: choice } }); }, [send]);
  const turnOn = useCallback(() => { send("", { enabled: true }); }, [send]);
  return { share, turnOn, busy, error };
}

// ------------------------------------------------------------------ coding agents

export function useCodingAgents(): { computers: CodingComputer[] | undefined; error: string | undefined } {
  const q = useCoreQuery(qk.coding(), (link) => link.call("coding.agents", {}));
  if (q.isError && !q.data) return { computers: undefined, error: coreWords(q.error) };
  return { computers: q.data?.devices, error: undefined };
}

export function useRefetchCoding(): () => void {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: qk.coding() });
  }, [client]);
}

/** The well keeps Core's last few lines (DESIGN §10.6: a 4-line mono well). */
const WELL_LINES = 4;

export type CodingMethod = "coding.install" | "coding.login";

export interface CodingRun {
  /** idle · waiting (for your OK) · running · done · failed · no (you said no). */
  phase: "idle" | "waiting" | "running" | "done" | "failed" | "no";
  action: "install" | "login";
  /** Core's waiting words, when it sent them. */
  message: string;
  /** Core's last lines, oldest first. */
  lines: string[];
}

interface RunState extends CodingRun {
  approvalId: string;
}

const IDLE: RunState = { phase: "idle", action: "install", message: "", lines: [], approvalId: "" };

/**
 * Install or Sign in on one computer, with Core's progress: the reply may carry an `approval_id`
 * (policy waits for your OK), then `coding.install` events say running (with lines, or Core's
 * "Waiting for your OK."), done or failed; a no on that approval ends it.
 */
export function useCodingRun(deviceId: string, agent: string): { run: (method: CodingMethod) => void; state: CodingRun; busy: boolean; error: string | undefined; code: string | undefined } {
  const { link } = useServices();
  const call = useCaller();
  const [state, setState] = useState<RunState>(IDLE);

  useEffect(() => {
    if (!link) return;
    return link.onEvent((e) => {
      const d = (e.data ?? {}) as Obj;
      if (e.event === "approval.resolved") {
        const id = str(d.approval_id);
        if (!id || allowed(str(d.decision).toLowerCase())) return;
        setState((s) => (s.approvalId === id && (s.phase === "waiting" || s.phase === "running") ? { ...s, phase: "no" } : s));
        return;
      }
      if (e.event !== "coding.install" || d.device_id !== deviceId || d.agent !== agent) return;
      const action = d.action === "login" ? "login" : "install";
      const message = str(d.message);
      const approvalId = str(d.approval_id);
      setState((s) => {
        const fresh = s.phase === "done" || s.phase === "failed" || s.phase === "no" || s.phase === "idle";
        const lines = fresh ? [] : s.lines;
        const base: RunState = { ...s, action, approvalId: approvalId || s.approvalId };
        if (d.state === "running") {
          if (approvalId) return { ...base, phase: "waiting", message, lines };
          return { ...base, phase: "running", message: "", lines: message ? [...lines, message].slice(-WELL_LINES) : lines };
        }
        if (d.state === "done") return { ...base, phase: "done", message: "", lines };
        if (d.state === "failed") return { ...base, phase: "failed", message: "", lines: message ? [...lines, message].slice(-WELL_LINES) : lines };
        return s;
      });
    });
  }, [link, deviceId, agent]);

  const run = useCallback(
    (method: CodingMethod) => {
      const action = method === "coding.login" ? "login" : "install";
      setState({ ...IDLE, action });
      void call.run(method, { device_id: deviceId, agent }).then((r) => {
        if (!r) return;
        const id = str((r as Obj).approval_id);
        setState((s) => (id && (s.phase === "idle" || s.phase === "waiting") ? { ...s, phase: "waiting", approvalId: id } : s));
      });
    },
    [call, deviceId, agent],
  );
  return { run, state, busy: call.busy, error: call.error, code: call.code };
}

export { useCaller };

/** Wraps the app in the Sharing native (main.tsx passes the platform's; tests pass a fake). */
export function SharingProvider({ native, children }: { native: SharingNative; children: ReactNode }) {
  return createElement(SharingNativeContext, { value: native }, children);
}
