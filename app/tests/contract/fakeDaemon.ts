/**
 * A FakeCore behind a real WebSocket server that speaks Contract A like jarvisd: `?token=` on
 * `/control/ws`, close 1008 "unauthorized" for a wrong token, `bad_request` with id 0 for a
 * malformed frame. Lets WsLink run the shared conformance suite without a daemon.
 */
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { FakeCore } from "../../src/protocol/link/FakeLink";
import { rawText } from "./text";

export interface FakeDaemon {
  url: string;
  core: FakeCore;
  /** Sockets ever accepted, refused ones included. */
  connections(): number;
  /** Sends a raw text frame to every client. */
  sendRaw(text: string): void;
  close(): Promise<void>;
}

export async function startFakeDaemon(opts: { token: string }): Promise<FakeDaemon> {
  const core = new FakeCore();
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((r) => wss.once("listening", () => { r(); }));
  const clients = new Set<WebSocket>();
  let accepted = 0;

  const send = (ws: WebSocket, frame: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(frame));
  };

  core.subscribe((e) => {
    for (const ws of clients) send(ws, { v: 1, event: e.event, data: e.data });
  });
  core.onDrop(() => {
    for (const ws of clients) ws.terminate();
    clients.clear();
  });

  wss.on("connection", (ws, req) => {
    accepted++;
    const url = new URL(req.url ?? "/", "ws://127.0.0.1");
    if (url.pathname !== "/control/ws" || url.searchParams.get("token") !== opts.token) {
      ws.close(1008, "unauthorized");
      return;
    }
    clients.add(ws);
    ws.on("close", () => clients.delete(ws));
    ws.on("message", (raw) => {
      let req: { v?: unknown; id?: unknown; method?: unknown; params?: unknown };
      try {
        req = JSON.parse(rawText(raw)) as typeof req;
      } catch {
        send(ws, { v: 1, id: 0, ok: false, error: { code: "bad_request", message: "malformed frame" } }); return;
      }
      if (typeof req.id !== "number" || typeof req.method !== "string") {
        send(ws, { v: 1, id: 0, ok: false, error: { code: "bad_request", message: "missing id or method" } }); return;
      }
      const id = req.id;
      const params = (req.params && typeof req.params === "object" ? req.params : {}) as Record<string, unknown>;
      void core.dispatch(req.method, params).then((r) => { send(ws, r.ok ? { v: 1, id, ok: true, result: r.result } : { v: 1, id, ok: false, error: r.error }); },
      );
    });
  });

  const { port } = wss.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${String(port)}/control/ws`,
    core,
    connections: () => accepted,
    sendRaw: (text) => {
      for (const ws of clients) ws.send(text);
    },
    close: () =>
      new Promise<void>((r) => {
        for (const ws of wss.clients) ws.terminate();
        wss.close(() => { r(); });
      }),
  };
}
