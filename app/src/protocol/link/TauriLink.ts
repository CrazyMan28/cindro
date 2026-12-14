/**
 * Contract A through the Tauri shell (ARCHITECTURE 9). Rust reads the admin key from Core's
 * config dir and holds the socket; this side only sends method names and params, and hears
 * events and link state back. Nothing secret ever crosses into the webview.
 */
import type { CoreError } from "../contractA/errors";
import { asCoreError, BaseLink, LINK_STATES, type CoreEvent, type LinkState, type Params } from "./CoreLink";

export interface TauriIpc {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
  listen(event: string, fn: (e: { payload: unknown }) => void): Promise<() => void>;
}

export const LINK_EVENT = "link://event";
export const LINK_STATE = "link://state";

/** What Rust sends on `link://state` and returns from `link_connect` (src-tauri/src/link/tauri_cmds.rs). */
export interface LinkStatePayload {
  state: LinkState;
  /** Set with `offline` while the Rust loop waits to reconnect. */
  retryInMs?: number;
  /** Reconnects scheduled since the link was last connected. */
  attempt?: number;
}

function asPayload(v: unknown): LinkStatePayload | undefined {
  const p = typeof v === "string" ? { state: v } : v;
  if (!p || typeof p !== "object") return undefined;
  const { state, retryInMs, attempt } = p as Record<string, unknown>;
  if (!LINK_STATES.includes(state as LinkState)) return undefined;
  return {
    state: state as LinkState,
    ...(typeof retryInMs === "number" ? { retryInMs } : {}),
    ...(typeof attempt === "number" ? { attempt } : {}),
  };
}

export class TauriLink extends BaseLink {
  private listening: Promise<void> | undefined;
  private opening: Promise<void> | undefined;
  /** Bumped by close(): an older connect must not change the state afterwards. */
  private generation = 0;
  /** Counts link://state events, so a newer event is never overwritten by an older reply. */
  private stateEvents = 0;
  private active = false;

  constructor(private readonly ipc: TauriIpc) {
    super();
  }

  connect(): Promise<void> {
    if (this.state === "connected") return Promise.resolve();
    if (!this.opening) {
      const p = this.open();
      this.opening = p;
      const clear = () => {
        if (this.opening === p) this.opening = undefined;
      };
      p.then(clear, clear);
    }
    return this.opening;
  }

  /** Rust resets its backoff and tries at once when link_connect arrives during its loop. */
  retryNow(): Promise<void> {
    return this.connect();
  }

  close() {
    this.generation++;
    this.active = false;
    this.opening = undefined;
    void this.ipc.invoke("link_close", {}).catch(() => undefined);
    this.apply({ state: "idle" });
  }

  protected transmit(method: string, params: Params): Promise<unknown> {
    return this.ipc.invoke("link_call", { method, params });
  }

  /** Listens once for the link's lifetime; events are ignored while closed. */
  private listen(): Promise<void> {
    this.listening ??= Promise.all([
      this.ipc.listen(LINK_EVENT, (e) => {
        if (this.active) this.emitEvent(e.payload as CoreEvent);
      }),
      this.ipc.listen(LINK_STATE, (e) => {
        if (!this.active) return;
        const p = asPayload(e.payload);
        if (!p) return;
        this.stateEvents++;
        this.apply(p);
      }),
    ]).then(() => undefined);
    return this.listening;
  }

  private async open(): Promise<void> {
    const gen = this.generation;
    const closed = (): CoreError => asCoreError({ code: "offline", message: "closed" });
    await this.listen();
    if (gen !== this.generation) throw closed();
    this.active = true;
    this.apply({ state: "connecting" });
    const seen = this.stateEvents;
    let reply: unknown;
    try {
      reply = await this.ipc.invoke("link_connect", {});
    } catch (e) {
      if (gen !== this.generation) throw closed();
      // Rust says which state a refusal leaves the link in (offline, or the refused-key state).
      const state = asPayload((e as { state?: unknown } | undefined)?.state)?.state ?? "offline";
      if (this.stateEvents === seen) this.apply({ state });
      throw asCoreError(e);
    }
    if (gen !== this.generation) throw closed();
    // A link://state event since the invoke began is newer than this reply.
    if (this.stateEvents === seen) this.apply(asPayload(reply) ?? { state: "connected" });
  }

  private apply(p: LinkStatePayload) {
    const retrying = p.state === "offline" && p.retryInMs !== undefined;
    this.setRetry(p.state === "connected" || p.state === "idle" ? 0 : (p.attempt ?? this.attempt), retrying ? Date.now() + (p.retryInMs ?? 0) : undefined);
    this.setState(p.state);
  }
}
