/**
 * A fake Core for Playwright (S11): the page's control WebSocket is routed to this table instead
 * of a jarvisd (`page.routeWebSocket`, no server), so a spec can drive Stage mode, Wake, the setup
 * chat and You're set with exact states. Answers come from the shared setup data (the component
 * tests' FakeCore uses the same table); a spec can add or override methods and push events.
 */
import type { Page, WebSocketRoute } from "@playwright/test";
import { type Obj, setupHandlers, state } from "../fakes/setupData";

const HOST = "127.0.0.1:65530";
const URL = `ws://${HOST}/control/ws`;

type Handler = (p: Obj) => unknown;

export class FakeSetupCore {
  private st: Obj;
  private readonly extra = new Map<string, Handler>();
  private readonly sockets: WebSocketRoute[] = [];
  readonly seen: { method: string; params: Obj }[] = [];

  constructor(initial: Obj = state(), private readonly history: Obj[] = []) {
    this.st = initial;
  }

  get state(): Obj {
    return this.st;
  }

  set(next: Obj): Obj {
    this.st = next;
    return next;
  }

  handle(method: string, fn: Handler): void {
    this.extra.set(method, fn);
  }

  /** Every request of `method` so far, in order. */
  calls(method: string): Obj[] {
    return this.seen.filter((c) => c.method === method).map((c) => c.params);
  }

  emit(event: string, data: Obj): void {
    for (const ws of this.sockets) ws.send(JSON.stringify({ v: 1, event, data }));
  }

  /** Routes the page's Core socket here; open the app with `path(…)`. */
  async attach(page: Page): Promise<void> {
    await page.routeWebSocket(new RegExp(HOST.replace(/\./g, "\\.")), (ws) => {
      this.sockets.push(ws);
      ws.onMessage((m) => { this.answer(ws, String(m)); });
    });
  }

  /** An app path that connects to this Core (the dev link's fragment). */
  path(to: string): string {
    return `${to}#${new URLSearchParams({ core: URL, key: "fake-key" }).toString()}`;
  }

  private answer(ws: WebSocketRoute, raw: string): void {
    const f = JSON.parse(raw) as { id?: number; method?: string; params?: Obj };
    if (typeof f.id !== "number" || typeof f.method !== "string") return;
    const params = f.params ?? {};
    this.seen.push({ method: f.method, params });
    const base = setupHandlers(() => this.st, (n) => this.set(n), this.history);
    const fn = this.extra.get(f.method) ?? base[f.method];
    if (!fn) {
      ws.send(JSON.stringify({ v: 1, id: f.id, ok: false, error: { code: "unknown_method", message: `unknown method ${f.method}` } }));
      return;
    }
    void Promise.resolve(fn(params)).then((result) => { ws.send(JSON.stringify({ v: 1, id: f.id, ok: true, result })); });
  }
}
