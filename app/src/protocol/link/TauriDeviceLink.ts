/**
 * Contract C to a paired Cindro Core through the Tauri shell (S01). Rust holds this device's key,
 * the server's pin and the socket (`device_connect`, `device_call`, `device_close`, see
 * src-tauri/src/link/device_cmds.rs); this side sends method names and params and hears
 * `device://state` (idle, connecting, connected, fp_warning, offline, blocked with a reason) and
 * `device://event` back. The outbox and resume steps run here (LocalResume, in the given store).
 */
import type { TauriIpc } from "../../native/ipc";
import { CoreError, OfflineError, type LinkRole } from "../contractA/errors";
import { asCoreError, BaseLink, type CoreEvent, type LinkOpts, type Params } from "./CoreLink";

export const DEVICE_STATE = "device://state";
export const DEVICE_EVENT = "device://event";

interface DeviceStatePayload {
  state: string;
  retryInMs?: number;
  attempt?: number;
  reason?: string;
}

function asPayload(v: unknown): DeviceStatePayload | undefined {
  if (!v || typeof v !== "object") return undefined;
  const { state, retryInMs, attempt, reason } = v as Record<string, unknown>;
  if (typeof state !== "string") return undefined;
  return {
    state,
    ...(typeof retryInMs === "number" ? { retryInMs } : {}),
    ...(typeof attempt === "number" ? { attempt } : {}),
    ...(typeof reason === "string" ? { reason } : {}),
  };
}

export class TauriDeviceLink extends BaseLink {
  private listening: Promise<void> | undefined;
  private active = false;
  /** Bumped by close(): an older connect must not change anything afterwards. */
  private generation = 0;
  private blocked: string | undefined;
  private waiters: { ok: () => void; fail: (e: CoreError) => void }[] = [];

  constructor(
    private readonly ipc: TauriIpc,
    private readonly deviceRole: Exclude<LinkRole, "admin">,
    opts: LinkOpts = {},
  ) {
    super(opts);
  }

  override get role(): LinkRole {
    return this.deviceRole;
  }

  /** Why the link is `blocked` (`fp_mismatch`, `revoked`, `not_paired`, …). */
  override get blockedReason(): string | undefined {
    return this.blocked;
  }

  async connect(): Promise<void> {
    if (this.state === "connected") return;
    const gen = this.generation;
    await this.listen();
    if (gen !== this.generation) throw new OfflineError();
    this.active = true;
    const settled = new Promise<void>((ok, fail) => { this.waiters.push({ ok, fail }); });
    if (this.state !== "connecting") this.setState("connecting");
    try {
      await this.ipc.invoke("device_connect", {});
    } catch (e) {
      const err = asCoreError(e, { role: this.deviceRole });
      if (gen === this.generation) {
        this.setRetry(this.attempt, undefined);
        this.setState(err.code === "not_paired" ? "blocked" : "offline");
        if (err.code === "not_paired") this.blocked = "not_paired";
        this.settle(err);
      }
      throw err;
    }
    return settled;
  }

  /** Rust's device link restarts (and its backoff with it) on device_connect. */
  retryNow(): Promise<void> {
    return this.connect();
  }

  close() {
    this.generation++;
    this.active = false;
    this.settle(new OfflineError());
    void this.ipc.invoke("device_close", {}).catch(() => undefined);
    this.setRetry(0, undefined);
    this.setState("idle");
  }

  protected transmit(method: string, params: Params): Promise<unknown> {
    return this.ipc.invoke("device_call", { method, params });
  }

  private settle(err?: CoreError) {
    for (const w of this.waiters.splice(0)) {
      if (err) w.fail(err);
      else w.ok();
    }
  }

  private listen(): Promise<void> {
    this.listening ??= Promise.all([
      this.ipc.listen(DEVICE_EVENT, (e) => {
        if (this.active) this.emitEvent(e.payload as CoreEvent);
      }),
      this.ipc.listen(DEVICE_STATE, (e) => {
        if (!this.active) return;
        const p = asPayload(e.payload);
        if (p) this.apply(p);
      }),
    ]).then(() => undefined);
    return this.listening;
  }

  private apply(p: DeviceStatePayload) {
    switch (p.state) {
      case "connected":
      case "fp_warning":
        this.blocked = undefined;
        this.setRetry(0, undefined);
        this.setState("connected");
        this.settle();
        return;
      case "connecting":
        this.setState("connecting");
        return;
      case "offline":
        this.setRetry(p.attempt ?? this.attempt, p.retryInMs === undefined ? undefined : Date.now() + p.retryInMs);
        this.setState("offline");
        this.settle(new OfflineError());
        return;
      case "blocked": {
        const reason = p.reason ?? "other";
        this.blocked = reason;
        this.setRetry(0, undefined);
        this.setState("blocked");
        this.settle(new CoreError(reason === "revoked" ? "not_paired" : reason, `the device link is blocked: ${reason}`, { role: this.deviceRole }));
        return;
      }
      case "idle":
        this.setState("idle");
        return;
      default:
        return;
    }
  }
}
