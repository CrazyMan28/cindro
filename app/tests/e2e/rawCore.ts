/**
 * A bare Contract A client for live specs' own RPCs (the app's WsLink needs Vite's env, which
 * Playwright's Node side doesn't have).
 */
import WebSocket from "ws";

export class RawCore {
  private next = 1;
  private readonly waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
  private readonly listeners = new Set<(e: { event: string; data: unknown }) => void>();
  private constructor(private readonly ws: WebSocket) {
    ws.on("message", (raw: Buffer) => {
      const f = JSON.parse(raw.toString()) as { id?: number; ok?: boolean; result?: unknown; error?: { message?: string }; event?: string; data?: unknown };
      if (typeof f.event === "string") for (const fn of this.listeners) fn({ event: f.event, data: f.data });
      const w = f.id !== undefined ? this.waiting.get(f.id) : undefined;
      if (!w || f.id === undefined) return;
      this.waiting.delete(f.id);
      if (f.ok === false) w.fail(new Error(f.error?.message ?? "error"));
      else w.ok(f.result);
    });
    // A socket that ends (Core stopped, or close()) fails what is still waiting, so no test hangs.
    const failAll = (why: string) => {
      for (const w of this.waiting.values()) w.fail(new Error(why));
      this.waiting.clear();
    };
    ws.on("close", () => { failAll("the socket closed"); });
    ws.on("error", (e: Error) => { failAll(e.message); });
  }
  static async open(url: string, key: string): Promise<RawCore> {
    const ws = new WebSocket(`${url}?token=${encodeURIComponent(key)}`);
    await new Promise((ok, fail) => { ws.once("open", ok); ws.once("error", fail); });
    return new RawCore(ws);
  }
  callRaw(method: string, params: unknown): Promise<unknown> {
    const id = this.next++;
    return new Promise((ok, fail) => {
      if (this.ws.readyState !== WebSocket.OPEN) {
        fail(new Error("the socket is not open"));
        return;
      }
      this.waiting.set(id, { ok, fail });
      this.ws.send(JSON.stringify({ v: 1, id, method, params }));
    });
  }
  onEvent(fn: (e: { event: string; data: unknown }) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  close(): void { this.ws.close(); }
}
