/**
 * Contract A through the Tauri shell (ARCHITECTURE 9). Rust reads the admin key from Core's
 * config dir and holds the socket; this side only sends method names and params, and hears
 * events and link state back. Nothing secret ever crosses into the webview.
 */
import { BaseLink, type CoreEvent, type LinkState, type Params } from "./CoreLink";

export interface TauriIpc {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
  listen(event: string, fn: (e: { payload: unknown }) => void): Promise<() => void>;
}

export const LINK_EVENT = "link://event";
export const LINK_STATE = "link://state";

export class TauriLink extends BaseLink {
  private unlisten: (() => void)[] = [];

  constructor(private readonly ipc: TauriIpc) {
    super();
  }

  async connect(): Promise<void> {
    if (this.state === "connected") return;
    if (this.unlisten.length === 0) {
      this.unlisten = await Promise.all([
        this.ipc.listen(LINK_EVENT, (e) => {
          this.emitEvent(e.payload as CoreEvent);
        }),
        this.ipc.listen(LINK_STATE, (e) => {
          this.setState(e.payload as LinkState);
        }),
      ]);
    }
    this.setState("connecting");
    try {
      await this.ipc.invoke("link_connect", {});
      this.setState("connected");
    } catch (e) {
      // Rust says which state a refusal leaves the link in (offline, or a missing admin key).
      this.setState((e as { state?: LinkState } | undefined)?.state ?? "offline");
      throw e;
    }
  }

  close() {
    for (const off of this.unlisten.splice(0)) off();
    void this.ipc.invoke("link_close", {}).catch(() => undefined);
    this.setState("idle");
  }

  protected transmit(method: string, params: Params): Promise<unknown> {
    return this.ipc.invoke("link_call", { method, params });
  }
}
